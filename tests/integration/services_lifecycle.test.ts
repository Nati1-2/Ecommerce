import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.resolve('backend/package.json'));
const { PaymentController } = require(path.resolve('backend/services/payment-service/dist/controllers/payment.controller.js'));
const { PaymentService } = require(path.resolve('backend/services/payment-service/dist/services/payment.service.js'));
const { Payment } = require(path.resolve('backend/services/payment-service/dist/models/Payment.js'));
const { WebhookEvent } = require(path.resolve('backend/services/payment-service/dist/models/WebhookEvent.js'));

const { InventoryService } = require(path.resolve('backend/services/inventory-service/dist/services/inventory.service.js'));
const { InventoryController } = require(path.resolve('backend/services/inventory-service/dist/controllers/inventory.controller.js'));
const { InventoryItem } = require(path.resolve('backend/services/inventory-service/dist/models/InventoryItem.js'));
const { StockMovement } = require(path.resolve('backend/services/inventory-service/dist/models/StockMovement.js'));
const redisConfig = require(path.resolve('backend/services/inventory-service/dist/config/redis.js'));

const { OrderService } = require(path.resolve('backend/services/order-service/dist/services/order.service.js'));
const { OrderController } = require(path.resolve('backend/services/order-service/dist/controllers/order.controller.js'));
const { Order } = require(path.resolve('backend/services/order-service/dist/models/Order.js'));

function makeRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    send(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test('Real Service-Level Integration Tests: Payment, Inventory, and Order Lifecycles', async (t) => {
  await t.test('PaymentController.createCheckoutSession rejects paying another customer order and client amount tampering', async () => {
    const origFetch = globalThis.fetch;
    process.env.ORDER_SERVICE_URL = 'http://order-service.local';
    try {
      globalThis.fetch = (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              customerId: 'cust-owner-1',
              status: 'RESERVED',
              paymentStatus: 'UNPAID',
              currency: 'USD',
              items: [{ productName: 'Laptop', price: 100, quantity: 1 }],
              pricing: { total: 108 },
            },
          }),
        }) as any);

      // 1. Different customer -> 403
      const reqOther: any = {
        user: { id: 'cust-attacker-2', email: 'attacker@example.com', role: 'CUSTOMER' },
        headers: {},
        body: { orderId: 'ORD-1', amount: 108 },
      };
      const resOther = makeRes();
      await PaymentController.createCheckoutSession(reqOther, resOther, () => {});
      assert.equal(resOther.statusCode, 403);

      // 2. Owner with tampered client amount -> 400
      const reqTamper: any = {
        user: { id: 'cust-owner-1', email: 'owner@example.com', role: 'CUSTOMER' },
        headers: {},
        body: { orderId: 'ORD-1', amount: 1 },
      };
      const resTamper = makeRes();
      await PaymentController.createCheckoutSession(reqTamper, resTamper, () => {});
      assert.equal(resTamper.statusCode, 400);
      assert.match(resTamper.body.message, /does not match authoritative order total/);
    } finally {
      globalThis.fetch = origFetch;
      delete process.env.ORDER_SERVICE_URL;
    }
  });

  await t.test('PaymentController.handleStripeWebhook rejects missing or invalid signature', async () => {
    const reqNoSig: any = { headers: {}, body: Buffer.from('{}') };
    const resNoSig = makeRes();
    await PaymentController.handleStripeWebhook(reqNoSig, resNoSig, () => {});
    assert.equal(resNoSig.statusCode, 400);

    const reqBadSig: any = {
      headers: { 'stripe-signature': 't=123,v1=bad' },
      body: Buffer.from(JSON.stringify({ id: 'evt_bad', type: 'payment_intent.succeeded' })),
    };
    const resBadSig = makeRes();
    await PaymentController.handleStripeWebhook(reqBadSig, resBadSig, () => {});
    assert.equal(resBadSig.statusCode, 400);
  });

  await t.test('PaymentService.processWebhook rejects wrong amount/currency and protects COMPLETED/REFUNDED states', async () => {
    const origFindOne = Payment.findOne;
    const origFindOneAndUpdate = Payment.findOneAndUpdate;
    try {
      let currentStatus = 'PENDING';
      Payment.findOne = (async () => ({
        paymentId: 'PAY-1',
        orderId: 'ORD-PAY-1',
        customerId: 'cust-1',
        amount: 50,
        currency: 'USD',
        provider: 'STRIPE',
        status: currentStatus,
      })) as any;

      // Wrong amount
      await assert.rejects(
        () =>
          PaymentService.processWebhook({
            event: 'payment_intent.succeeded',
            transactionId: 'pi_1',
            orderId: 'ORD-PAY-1',
            expectedAmountCents: 100,
            expectedCurrency: 'usd',
            status: 'COMPLETED',
          }),
        /Stripe amount mismatch/
      );

      // Wrong currency
      await assert.rejects(
        () =>
          PaymentService.processWebhook({
            event: 'payment_intent.succeeded',
            transactionId: 'pi_1',
            orderId: 'ORD-PAY-1',
            expectedAmountCents: 5000,
            expectedCurrency: 'eur',
            status: 'COMPLETED',
          }),
        /Stripe currency mismatch/
      );

      // COMPLETED cannot be overwritten by FAILED
      currentStatus = 'COMPLETED';
      let updateCalled = false;
      Payment.findOneAndUpdate = (async () => {
        updateCalled = true;
        return null;
      }) as any;
      const resFailed = await PaymentService.processWebhook({
        event: 'payment_intent.payment_failed',
        transactionId: 'pi_1',
        orderId: 'ORD-PAY-1',
        status: 'FAILED',
      });
      assert.equal(resFailed.status, 'COMPLETED');
      assert.equal(updateCalled, false);

      // REFUNDED cannot become COMPLETED again
      currentStatus = 'REFUNDED';
      const resRefunded = await PaymentService.processWebhook({
        event: 'payment_intent.succeeded',
        transactionId: 'pi_1',
        orderId: 'ORD-PAY-1',
        expectedAmountCents: 5000,
        expectedCurrency: 'usd',
        status: 'COMPLETED',
      });
      assert.equal(resRefunded.status, 'REFUNDED');
      assert.equal(updateCalled, false);
    } finally {
      Payment.findOne = origFindOne;
      Payment.findOneAndUpdate = origFindOneAndUpdate;
    }
  });

  await t.test('PaymentService.handleStripeWebhookEvent deduplicates PROCESSED events and retries FAILED events', async () => {
    const origEvtFindOne = WebhookEvent.findOne;
    const origEvtCreate = WebhookEvent.create;
    const origEvtUpdate = WebhookEvent.findOneAndUpdate;
    const origPayFindOne = Payment.findOne;
    const origPayUpdate = Payment.findOneAndUpdate;

    const eventStore = new Map<string, any>();
    let processCount = 0;
    let shouldFail = true;

    try {
      WebhookEvent.findOne = (async ({ stripeEventId }: any) => eventStore.get(stripeEventId) || null) as any;
      WebhookEvent.create = (async (doc: any) => {
        if (eventStore.has(doc.stripeEventId)) {
          const err: any = new Error('Duplicate');
          err.code = 11000;
          throw err;
        }
        const rec = { ...doc };
        eventStore.set(doc.stripeEventId, rec);
        return rec;
      }) as any;
      WebhookEvent.findOneAndUpdate = (async (filter: any, update: any) => {
        const rec = eventStore.get(filter.stripeEventId);
        if (!rec) return null;
        if (filter.status && rec.status !== filter.status) return null;
        Object.assign(rec, update.$set);
        return rec;
      }) as any;

      Payment.findOne = (async () => {
        if (shouldFail) throw new Error('Transient DB error');
        return {
          paymentId: 'PAY-2',
          orderId: 'ORD-2',
          customerId: 'cust-2',
          amount: 25,
          currency: 'USD',
          provider: 'STRIPE',
          status: 'PENDING',
        };
      }) as any;
      Payment.findOneAndUpdate = (async () => {
        processCount++;
        return {
          paymentId: 'PAY-2',
          orderId: 'ORD-2',
          customerId: 'cust-2',
          amount: 25,
          currency: 'USD',
          provider: 'STRIPE',
          status: 'COMPLETED',
          transactionId: 'pi_2',
        };
      }) as any;

      const stripeEvt: any = {
        id: 'evt_retry_1',
        type: 'payment_intent.succeeded',
        data: { object: { id: 'pi_2', amount: 2500, currency: 'usd', metadata: { orderId: 'ORD-2' } } },
      };

      // 1st attempt fails -> marked FAILED
      await assert.rejects(() => PaymentService.handleStripeWebhookEvent(stripeEvt), /Transient DB error/);
      assert.equal(eventStore.get('evt_retry_1').status, 'FAILED');

      // 2nd attempt (retry) succeeds -> marked PROCESSED
      shouldFail = false;
      await PaymentService.handleStripeWebhookEvent(stripeEvt);
      assert.equal(eventStore.get('evt_retry_1').status, 'PROCESSED');
      assert.equal(processCount, 1);

      // 3rd attempt (duplicate) ignored -> processCount stays 1
      const dupRes = await PaymentService.handleStripeWebhookEvent(stripeEvt);
      assert.equal(dupRes, null);
      assert.equal(processCount, 1);
    } finally {
      WebhookEvent.findOne = origEvtFindOne;
      WebhookEvent.create = origEvtCreate;
      WebhookEvent.findOneAndUpdate = origEvtUpdate;
      Payment.findOne = origPayFindOne;
      Payment.findOneAndUpdate = origPayUpdate;
    }
  });

  await t.test('Real InventoryService prevents overselling, duplicate reservations, duplicate releases, and paid-order expiry', async () => {
    const origInvFindOne = InventoryItem.findOne;
    const origInvCreate = InventoryItem.create;
    const origInvUpdate = InventoryItem.findOneAndUpdate;
    const origMovFind = StockMovement.find;
    const origMovFindOne = StockMovement.findOne;
    const origMovCreate = StockMovement.create;
    const origFetch = globalThis.fetch;

    const locks = new Map<string, string>();
    const stock = { productId: 'prod-1', totalStock: 3, reservedStock: 0, lowStockThreshold: 1 };
    const movements: any[] = [];

    try {
      redisConfig.setRedisClient({
        set: async (key: string, val: string) => {
          if (locks.has(key)) return null;
          locks.set(key, val);
          return 'OK';
        },
        eval: async (_script: string, _n: number, key: string, val: string) => {
          if (locks.get(key) === val) {
            locks.delete(key);
            return 1;
          }
          return 0;
        },
      });

      InventoryItem.findOne = (async () => ({ ...stock })) as any;
      InventoryItem.create = (async (doc: any) => doc) as any;
      InventoryItem.findOneAndUpdate = (async (filter: any, update: any) => {
        const inc = update.$inc || {};
        if (filter.$expr && stock.totalStock - stock.reservedStock < inc.reservedStock) {
          return null;
        }
        if (filter.reservedStock?.$gte && stock.reservedStock < filter.reservedStock.$gte) {
          return null;
        }
        if (typeof inc.reservedStock === 'number') stock.reservedStock += inc.reservedStock;
        if (typeof inc.totalStock === 'number') stock.totalStock += inc.totalStock;
        return { ...stock };
      }) as any;

      StockMovement.findOne = (async (q: any) =>
        movements.find(
          (m) =>
            (!q.referenceId || m.referenceId === q.referenceId) &&
            (!q.productId || m.productId === q.productId) &&
            (!q.type || (q.type.$in ? q.type.$in.includes(m.type) : m.type === q.type))
        ) || null) as any;
      StockMovement.find = (() => ({
        limit: async () =>
          movements.filter((m) => m.type === 'RESERVATION' && m.expiresAt && m.expiresAt <= new Date()),
      })) as any;
      StockMovement.create = (async (doc: any) => {
        const dup = movements.find(
          (m) => m.referenceId === doc.referenceId && m.productId === doc.productId && m.type === doc.type
        );
        if (dup) {
          const err: any = new Error('Duplicate movement');
          err.code = 11000;
          throw err;
        }
        movements.push(doc);
        return doc;
      }) as any;

      // 1. Concurrent reserveStock calls against 3 totalStock -> exactly 3 succeed
      const attempts = Array.from({ length: 6 }, (_, i) =>
        InventoryService.reserveStock(`ORD-C-${i}`, [{ productId: 'prod-1', quantity: 1 }])
          .then(() => true)
          .catch(() => false)
      );
      const results = await Promise.all(attempts);
      assert.equal(results.filter(Boolean).length, 3);
      assert.equal(stock.reservedStock, 3);

      // 2. Duplicate reserveStock for same orderId is idempotent
      await InventoryService.reserveStock('ORD-C-0', [{ productId: 'prod-1', quantity: 1 }]);
      assert.equal(stock.reservedStock, 3);

      // 3. Duplicate releaseStock for same orderId only decrements once
      await InventoryService.releaseStock('ORD-C-0', [{ productId: 'prod-1', quantity: 1 }]);
      await InventoryService.releaseStock('ORD-C-0', [{ productId: 'prod-1', quantity: 1 }]);
      assert.equal(stock.reservedStock, 2);

      // 4. Expired reservation for PAID order is NOT released
      movements.push({
        productId: 'prod-1',
        quantity: 1,
        type: 'RESERVATION',
        referenceId: 'ORD-PAID-EXP',
        expiresAt: new Date(Date.now() - 60_000),
      });
      process.env.ORDER_SERVICE_URL = 'http://order-service.local';
      globalThis.fetch = (async () => ({
        ok: true,
        json: async () => ({ data: { status: 'PAID', paymentStatus: 'PAID' } }),
      })) as any;
      const releasedExpired = await InventoryService.releaseExpiredReservations();
      assert.equal(releasedExpired, 0);
      assert.equal(stock.reservedStock, 2);
    } finally {
      redisConfig.setRedisClient(null);
      InventoryItem.findOne = origInvFindOne;
      InventoryItem.create = origInvCreate;
      InventoryItem.findOneAndUpdate = origInvUpdate;
      StockMovement.find = origMovFind;
      StockMovement.findOne = origMovFindOne;
      StockMovement.create = origMovCreate;
      globalThis.fetch = origFetch;
      delete process.env.ORDER_SERVICE_URL;
    }
  });

  await t.test('InventoryController.replenish blocks vendor from modifying another vendor product', async () => {
    const origFetch = globalThis.fetch;
    process.env.PRODUCT_SERVICE_URL = 'http://product-service.local';
    try {
      globalThis.fetch = (async () => ({
        ok: true,
        json: async () => ({ data: { vendorId: 'vendor-owner-1' } }),
      })) as any;

      const req: any = {
        user: { id: 'vendor-other-2', role: 'VENDOR' },
        body: { productId: 'prod-1', quantity: 10 },
      };
      const res = makeRes();
      await InventoryController.replenish(req, res, () => {});
      assert.equal(res.statusCode, 403);
    } finally {
      globalThis.fetch = origFetch;
      delete process.env.PRODUCT_SERVICE_URL;
    }
  });

  await t.test('OrderController & OrderService enforce ownership and valid state transitions', async () => {
    const origOrderFindOne = Order.findOne;
    try {
      Order.findOne = (async () => ({
        orderId: 'ORD-OWN-1',
        customerId: 'cust-owner',
        status: 'CANCELLED',
        items: [],
      })) as any;

      // Customer cannot cancel another customer's order -> 403
      const req: any = {
        params: { id: 'ORD-OWN-1' },
        user: { id: 'cust-attacker', role: 'CUSTOMER' },
        body: { reason: 'hijack' },
      };
      const res = makeRes();
      await OrderController.cancelOrder(req, res, () => {});
      assert.equal(res.statusCode, 403);

      // Invalid transition CANCELLED -> PAID rejected
      await assert.rejects(
        () => OrderService.updateOrderStatus('ORD-OWN-1', 'PAID'),
        /Invalid order status transition: CANCELLED -> PAID/
      );
    } finally {
      Order.findOne = origOrderFindOne;
    }
  });
});
