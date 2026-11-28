import { Request, Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { PaymentService } from '../services/payment.service.js';
import { StripeService } from '../services/stripe.service.js';
import { createPaymentIntentSchema, webhookPayloadSchema, refundPaymentSchema } from '../validators/payment.validator.js';
import { logger } from '../utils/logger.js';

export class PaymentController {
  /**
   * Creates a Stripe Checkout Session for order payment
   */
  public static async createCheckoutSession(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, message: 'Authentication required' });
        return;
      }

      const { orderId, amount, currency, items, successUrl, cancelUrl } = req.body;
      if (!orderId) {
        res.status(400).json({ success: false, message: 'orderId is required' });
        return;
      }

      let authoritativeAmount = Number(amount);
      const orderServiceUrl = process.env.ORDER_SERVICE_URL;
      if (orderServiceUrl) {
        const orderRes = await fetch(`${orderServiceUrl}/api/v1/orders/${encodeURIComponent(orderId)}`, {
          headers: req.headers.authorization ? { Authorization: req.headers.authorization } : {},
        });
        if (!orderRes.ok) {
          res.status(404).json({ success: false, message: 'Order not found' });
          return;
        }
        const orderJson = (await orderRes.json()) as { data?: { customerId?: string; pricing?: { total?: number } } };
        const orderData = orderJson?.data;
        if (!orderData || (orderData.customerId && orderData.customerId !== req.user.id)) {
          res.status(403).json({ success: false, message: 'Forbidden: Order belongs to another customer' });
          return;
        }
        if (typeof orderData.pricing?.total !== 'number' || orderData.pricing.total <= 0) {
          res.status(400).json({ success: false, message: 'Invalid authoritative order total' });
          return;
        }
        if (amount !== undefined && Math.abs(Number(amount) - orderData.pricing.total) > 0.01) {
          res.status(400).json({ success: false, message: 'Client amount does not match authoritative order total' });
          return;
        }
        authoritativeAmount = orderData.pricing.total;
      } else if (!Number.isFinite(authoritativeAmount) || authoritativeAmount <= 0) {
        res.status(400).json({ success: false, message: 'Valid positive amount is required' });
        return;
      }

      const result = await PaymentService.createStripeCheckoutSession({
        orderId,
        userId: req.user.id,
        customerEmail: req.user.email,
        amount: authoritativeAmount,
        currency: currency || 'USD',
        items,
        successUrl,
        cancelUrl
      });

      res.status(200).json({
        success: true,
        message: 'Stripe checkout session created',
        data: {
          checkoutUrl: result.checkoutUrl,
          sessionId: result.sessionId,
          payment: result.payment
        }
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Public Stripe Webhook Callback endpoint with Signature Verification
   */
  public static async handleStripeWebhook(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const sig = req.headers['stripe-signature'] as string | undefined;
      if (!sig) {
        res.status(400).json({ success: false, error: 'Missing stripe-signature header' });
        return;
      }

      let event: any;
      try {
        const rawPayload = Buffer.isBuffer(req.body)
          ? req.body
          : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body);
        event = StripeService.constructWebhookEvent(rawPayload, sig);
      } catch (err: any) {
        logger.error(`Webhook Signature Verification Failed: ${err.message}`);
        res.status(400).send(`Webhook Signature Error: ${err.message}`);
        return;
      }

      const payment = await PaymentService.handleStripeWebhookEvent(event);

      res.status(200).json({
        received: true,
        success: true,
        data: payment
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Legacy / Generic Webhook Handler
   */
  public static async handleWebhook(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const validated = webhookPayloadSchema.parse(req.body);
      const payment = await PaymentService.processWebhook(validated);

      res.status(200).json({
        success: true,
        message: 'Webhook processed successfully',
        data: payment
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Initializes a payment intent
   */
  public static async createIntent(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, message: 'Authentication required' });
        return;
      }

      const validated = createPaymentIntentSchema.parse(req.body);
      const payment = await PaymentService.createPaymentIntent({
        customerId: req.user.id,
        customerEmail: validated.customerEmail || req.user.email,
        ...validated
      });

      res.status(201).json({
        success: true,
        message: 'Payment intent created successfully',
        clientSecret: (payment as any).clientSecret,
        paymentIntentId: (payment as any).stripePaymentIntentId,
        data: payment
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Confirms payment and verifies status with Stripe directly
   */
  public static async confirmPayment(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, message: 'Authentication required' });
        return;
      }

      const { orderId, paymentIntentId, sessionId } = req.body;
      if (!orderId) {
        res.status(400).json({ success: false, message: 'orderId is required' });
        return;
      }

      const existingPayment = await PaymentService.getPaymentByOrderId(orderId);
      if (!existingPayment) {
        res.status(404).json({ success: false, message: 'Payment record not found for this order' });
        return;
      }
      const isAdmin = req.user.role?.toLowerCase() === 'admin';
      const isOwner = existingPayment.customerId === req.user.id || existingPayment.userId === req.user.id;
      if (!isAdmin && !isOwner) {
        res.status(403).json({ success: false, message: 'Forbidden: You cannot confirm payment for another user\'s order' });
        return;
      }

      const payment = await PaymentService.verifyAndSyncPayment(orderId, paymentIntentId, sessionId);
      if (!payment) {
        res.status(404).json({ success: false, message: 'Payment record not found for this order' });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Payment confirmed and verified successfully',
        data: payment
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Fetches payment record for an order
   */
  public static async getPaymentByOrderId(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const { orderId } = req.params;
      const sessionId = req.query.session_id as string | undefined;
      const paymentIntentId = (req.query.payment_intent || req.query.paymentIntentId) as string | undefined;

      if (!req.user) {
        res.status(401).json({ success: false, message: 'Authentication required' });
        return;
      }

      let payment = await PaymentService.getPaymentByOrderId(orderId as string);
      if (!payment) {
        res.status(404).json({ success: false, message: 'Payment record not found for this order' });
        return;
      }

      const isAdmin = req.user.role?.toLowerCase() === 'admin';
      const isOwner = payment.customerId === req.user.id || payment.userId === req.user.id;
      if (!isAdmin && !isOwner) {
        res.status(403).json({ success: false, message: 'Forbidden: Access denied to this payment' });
        return;
      }

      if (sessionId || paymentIntentId) {
        payment = await PaymentService.verifyAndSyncPayment(orderId as string, paymentIntentId, sessionId);
      }

      res.status(200).json({ success: true, data: payment });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Refunds a payment
   */
  public static async refundPayment(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const { paymentId } = req.params;
      const validated = refundPaymentSchema.parse(req.body);

      const payment = await PaymentService.refundPayment(paymentId as string, validated.reason);

      res.status(200).json({
        success: true,
        message: 'Payment refunded successfully',
        data: payment
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Paginated list of all system payments (Admin)
   */
  public static async getAllPayments(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 20;

      const result = await PaymentService.getAllPayments(page, limit);

      res.status(200).json({
        success: true,
        data: result.payments,
        pagination: {
          page,
          limit,
          total: result.total,
          pages: Math.ceil(result.total / limit)
        }
      });
    } catch (error) {
      next(error);
    }
  }
}
