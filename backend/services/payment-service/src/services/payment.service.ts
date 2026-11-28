import { Payment, IPayment, PaymentProvider } from '../models/Payment.js';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { publishPaymentCompleted, publishPaymentFailed } from '../events/payment.publisher.js';
import { StripeService, CreateCheckoutSessionParams } from './stripe.service.js';
import { logger } from '../utils/logger.js';
import Stripe from 'stripe';

export interface CreatePaymentIntentPayload {
  orderId: string;
  customerId: string;
  amount: number;
  currency?: string;
  provider?: PaymentProvider;
  idempotencyKey?: string;
}

export class PaymentService {
  /**
   * Generates a unique payment ID (e.g. PAY-20260726-9912)
   */
  private static generatePaymentId(): string {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    return `PAY-${dateStr}-${randomSuffix}`;
  }

  /**
   * Initializes Stripe Checkout Session & creates local PENDING payment record
   */
  public static async createStripeCheckoutSession(params: CreateCheckoutSessionParams): Promise<{ checkoutUrl: string | null; sessionId: string; payment: IPayment }> {
    const existing = await Payment.findOne({ orderId: params.orderId });
    if (existing) {
      if (existing.customerId && existing.customerId !== params.userId) {
        throw new Error('Forbidden: You cannot pay for another customer order');
      }
      if (existing.status === 'COMPLETED' || existing.status === 'REFUNDED') {
        throw new Error(`Order ${params.orderId} is already ${existing.status.toLowerCase()}`);
      }
      if (existing.status === 'PENDING' && existing.stripeSessionId) {
        return {
          checkoutUrl: null,
          sessionId: existing.stripeSessionId,
          payment: existing,
        };
      }
    }

    const session = await StripeService.createCheckoutSession(params);

    let payment = existing;
    if (!payment) {
      payment = await Payment.create({
        paymentId: this.generatePaymentId(),
        orderId: params.orderId,
        customerId: params.userId,
        userId: params.userId,
        amount: params.amount,
        currency: (params.currency || 'USD').toUpperCase(),
        provider: 'STRIPE',
        status: 'PENDING',
        stripeSessionId: session.id
      });
    } else {
      payment.stripeSessionId = session.id;
      payment.provider = 'STRIPE';
      payment.status = 'PENDING';
      await payment.save();
    }

    return {
      checkoutUrl: session.url,
      sessionId: session.id,
      payment
    };
  }

  /**
   * Handles verified Stripe Webhook Events with event.id idempotency
   */
  public static async handleStripeWebhookEvent(event: Stripe.Event): Promise<IPayment | null> {
    logger.info(`Processing Stripe Webhook Event: ${event.type} (${event.id})`);

    if (event.id) {
      try {
        await WebhookEvent.create({
          stripeEventId: event.id,
          eventType: event.type,
        });
      } catch (err: any) {
        if (err?.code === 11000) {
          logger.info(`Duplicate Stripe webhook event ignored idempotently: ${event.id}`);
          return null;
        }
        throw err;
      }
    }

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const orderId = session.client_reference_id || session.metadata?.orderId;
        const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
        
        if (!orderId) {
          logger.warn(`Stripe session ${session.id} missing orderId metadata.`);
          return null;
        }

        return this.processWebhook({
          event: event.type,
          transactionId: paymentIntentId || session.id,
          orderId,
          status: 'COMPLETED',
          stripeSessionId: session.id,
          stripePaymentIntentId: paymentIntentId
        });
      }

      case 'payment_intent.succeeded': {
        const intent = event.data.object as Stripe.PaymentIntent;
        const orderId = intent.metadata?.orderId;
        if (!orderId) return null;

        return this.processWebhook({
          event: event.type,
          transactionId: intent.id,
          orderId,
          status: 'COMPLETED',
          stripePaymentIntentId: intent.id
        });
      }

      case 'payment_intent.payment_failed': {
        const intent = event.data.object as Stripe.PaymentIntent;
        const orderId = intent.metadata?.orderId;
        if (!orderId) return null;

        return this.processWebhook({
          event: event.type,
          transactionId: intent.id,
          orderId,
          status: 'FAILED',
          failureReason: intent.last_payment_error?.message || 'Payment intent failed',
          stripePaymentIntentId: intent.id
        });
      }

      default:
        logger.info(`Unhandled Stripe event type: ${event.type}`);
        return null;
    }
  }

  /**
   * Initializes a payment intent (Idempotent)
   */
  public static async createPaymentIntent(payload: CreatePaymentIntentPayload): Promise<IPayment & { clientSecret?: string }> {
    const { orderId, customerId, amount, currency = 'USD', provider = 'STRIPE', idempotencyKey } = payload;

    if (idempotencyKey) {
      const existingKeyPayment = await Payment.findOne({ idempotencyKey });
      if (existingKeyPayment) {
        logger.info(`Returning existing payment for idempotency key: ${idempotencyKey}`);
        return existingKeyPayment;
      }
    }

    const existingOrderPayment = await Payment.findOne({ orderId, status: { $in: ['PENDING', 'COMPLETED'] } });
    if (existingOrderPayment) {
      if (existingOrderPayment.customerId && existingOrderPayment.customerId !== customerId) {
        throw new Error('Forbidden: You cannot pay for another customer order');
      }
      logger.info(`Payment already exists for order ${orderId}`);
      return existingOrderPayment;
    }

    let clientSecret: string | undefined = undefined;
    let stripePaymentIntentId: string | undefined = undefined;

    if (provider === 'STRIPE') {
      const stripeIntent = await StripeService.createPaymentIntent({
        orderId,
        userId: customerId,
        amount,
        currency,
      });
      clientSecret = stripeIntent.client_secret || undefined;
      stripePaymentIntentId = stripeIntent.id;
    }

    const paymentId = this.generatePaymentId();
    const payment = await Payment.create({
      paymentId,
      orderId,
      customerId,
      userId: customerId,
      stripePaymentIntentId,
      amount,
      currency,
      provider,
      status: 'PENDING',
      idempotencyKey: idempotencyKey || `IK-${paymentId}`
    });

    logger.info(`Payment intent created: ${payment.paymentId} for Order: ${orderId} (Amount: $${amount})`);
    
    // Attach clientSecret transiently for response
    const result = payment as IPayment & { clientSecret?: string };
    if (clientSecret) {
      result.clientSecret = clientSecret;
    }
    return result;
  }

  /**
   * Verifies payment status with Stripe directly and syncs local payment record
   */
  public static async verifyAndSyncPayment(orderId: string, paymentIntentId?: string, sessionId?: string): Promise<IPayment | null> {
    const payment = await Payment.findOne({ orderId });
    const stripePiId = paymentIntentId || payment?.stripePaymentIntentId;
    const stripeSession = sessionId || payment?.stripeSessionId;
    const expectedCents = payment ? Math.round(Number(payment.amount) * 100) : 0;
    const expectedCurrency = (payment?.currency || 'usd').toLowerCase();

    if (stripePiId) {
      try {
        const intent = await StripeService.retrievePaymentIntent(stripePiId);
        const intentOrderId = intent.metadata?.orderId;
        const intentCurrency = (intent.currency || '').toLowerCase();
        if (
          intent.status === 'succeeded' &&
          intentOrderId === orderId &&
          (!expectedCents || intent.amount >= expectedCents) &&
          (!intentCurrency || intentCurrency === expectedCurrency)
        ) {
          return this.processWebhook({
            event: 'payment_intent.succeeded',
            transactionId: intent.id,
            orderId,
            status: 'COMPLETED',
            stripePaymentIntentId: intent.id
          });
        }
      } catch (err: any) {
        logger.warn(`Could not verify PaymentIntent ${stripePiId}: ${err.message}`);
      }
    }

    if (stripeSession) {
      try {
        const session = await StripeService.retrieveCheckoutSession(stripeSession);
        const sessionOrderId = session.metadata?.orderId || session.client_reference_id;
        const sessionCurrency = (session.currency || '').toLowerCase();
        if (
          session.payment_status === 'paid' &&
          sessionOrderId === orderId &&
          (!expectedCents || (session.amount_total ?? 0) >= expectedCents) &&
          (!sessionCurrency || sessionCurrency === expectedCurrency)
        ) {
          const piId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
          return this.processWebhook({
            event: 'checkout.session.completed',
            transactionId: piId || session.id,
            orderId,
            status: 'COMPLETED',
            stripeSessionId: session.id,
            stripePaymentIntentId: piId
          });
        }
      } catch (err: any) {
        logger.warn(`Could not verify CheckoutSession ${stripeSession}: ${err.message}`);
      }
    }

    return payment;
  }

  /**
   * Processes asynchronous gateway webhooks and publishes RabbitMQ events
   */
  public static async processWebhook(payload: {
    event: string;
    transactionId: string;
    orderId: string;
    status: 'COMPLETED' | 'FAILED';
    failureReason?: string;
    stripeSessionId?: string;
    stripePaymentIntentId?: string;
  }): Promise<IPayment | null> {
    const { transactionId, orderId, status, failureReason, stripeSessionId, stripePaymentIntentId } = payload;

    const existing = await Payment.findOne({ orderId });
    if (!existing) {
      logger.warn(`No payment record found for unknown order ${orderId} during webhook processing.`);
      return null;
    }

    const setFields: Record<string, any> = {
      transactionId,
      rawWebhookPayload: payload,
    };
    if (stripeSessionId) setFields.stripeSessionId = stripeSessionId;
    if (stripePaymentIntentId) setFields.stripePaymentIntentId = stripePaymentIntentId;

    if (status === 'COMPLETED') {
      if (existing.status === 'COMPLETED') {
        return existing;
      }
      if (existing.status === 'REFUNDED') {
        logger.warn(`Ignored COMPLETED webhook for already REFUNDED order ${orderId}`);
        return existing;
      }

      const updated = await Payment.findOneAndUpdate(
        { orderId, status: { $in: ['PENDING', 'FAILED'] } },
        { $set: { ...setFields, status: 'COMPLETED' } },
        { new: true }
      );
      if (!updated) return existing;

      logger.info(`Payment COMPLETED for Order: ${orderId} (Txn: ${transactionId})`);
      await publishPaymentCompleted({
        paymentId: updated.paymentId,
        orderId: updated.orderId,
        customerId: updated.customerId,
        userId: updated.userId || updated.customerId,
        amount: updated.amount,
        provider: updated.provider,
        transactionId: updated.transactionId
      });
      return updated;
    }

    // FAILED transition: only allowed from PENDING (never overwrite COMPLETED or REFUNDED)
    if (existing.status !== 'PENDING') {
      logger.warn(`Ignored FAILED webhook for order ${orderId} because status is ${existing.status}`);
      return existing;
    }

    const updated = await Payment.findOneAndUpdate(
      { orderId, status: 'PENDING' },
      { $set: { ...setFields, status: 'FAILED', failureReason: failureReason || 'Gateway payment declined' } },
      { new: true }
    );
    if (!updated) return existing;

    logger.warn(`Payment FAILED for Order: ${orderId}. Reason: ${updated.failureReason}`);
    await publishPaymentFailed({
      paymentId: updated.paymentId,
      orderId: updated.orderId,
      customerId: updated.customerId,
      userId: updated.userId || updated.customerId,
      amount: updated.amount,
      reason: updated.failureReason || 'Gateway payment declined'
    });
    return updated;
  }

  /**
   * Fetches payment details by orderId
   */
  public static async getPaymentByOrderId(orderId: string): Promise<IPayment | null> {
    return Payment.findOne({ orderId });
  }

  /**
   * Processes a refund for a completed payment via Stripe API & DB
   */
  public static async refundPayment(paymentId: string, reason: string): Promise<IPayment> {
    const payment = await Payment.findOne({ paymentId });
    if (!payment) {
      throw new Error(`Payment not found: ${paymentId}`);
    }

    if (payment.status !== 'COMPLETED') {
      throw new Error(`Cannot refund payment ${paymentId} because status is ${payment.status}`);
    }

    if (payment.provider === 'STRIPE') {
      if (!payment.stripePaymentIntentId) {
        throw new Error(`Cannot refund Stripe payment ${paymentId}: missing stripePaymentIntentId`);
      }
      await StripeService.refundPayment(payment.stripePaymentIntentId, payment.amount, reason);
    }

    const updated = await Payment.findOneAndUpdate(
      { paymentId, status: 'COMPLETED' },
      { $set: { status: 'REFUNDED', refundReason: reason } },
      { new: true }
    );
    if (!updated) {
      throw new Error(`Concurrent refund conflict for payment ${paymentId}`);
    }

    logger.info(`Payment ${paymentId} REFUNDED. Reason: ${reason}`);
    return updated;
  }

  /**
   * Auto-initializes payment record when order is created
   */
  public static async handleOrderCreatedEvent(orderId: string, customerId: string, totalAmount: number): Promise<void> {
    await this.createPaymentIntent({
      orderId,
      customerId,
      amount: totalAmount
    });
  }

  /**
   * Marks pending payment as failed when order is cancelled
   */
  public static async handleOrderCancelledEvent(orderId: string, reason: string): Promise<void> {
    const payment = await Payment.findOne({ orderId, status: 'PENDING' });
    if (payment) {
      payment.status = 'FAILED';
      payment.failureReason = `Order cancelled: ${reason}`;
      await payment.save();
      logger.info(`Pending payment for order ${orderId} set to FAILED due to order cancellation`);
    }
  }

  /**
   * Paginated list of all system payment transactions (Admin)
   */
  public static async getAllPayments(page = 1, limit = 20): Promise<{ payments: IPayment[]; total: number }> {
    const skip = (page - 1) * limit;
    const [payments, total] = await Promise.all([
      Payment.find().sort({ createdAt: -1 }).skip(skip).limit(limit),
      Payment.countDocuments()
    ]);
    return { payments, total };
  }
}
