import { Order, IOrder, OrderStatus, PaymentStatus } from '../models/Order.js';
import { publishOrderCreated, publishOrderCancelled, publishOrderStatusUpdated } from '../events/order.publisher.js';
import { logger } from '../utils/logger.js';

export interface CreateOrderPayload {
  customerId: string;
  items: Array<{
    productId: string;
    vendorId?: string;
    productName: string;
    price: number;
    quantity: number;
  }>;
  shippingAddress: {
    fullName: string;
    phone: string;
    street: string;
    city: string;
    state: string;
    zipCode: string;
    country: string;
  };
  tax?: number;
  shippingFee?: number;
  discount?: number;
}

const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['RESERVED', 'PAID', 'CANCELLED'],
  RESERVED: ['PAID', 'CANCELLED'],
  PAID: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export class OrderService {
  /**
   * Generates a human-readable unique order ID (e.g. ORD-20260726-8942)
   */
  private static generateOrderId(): string {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    return `ORD-${dateStr}-${randomSuffix}`;
  }

  /**
   * Creates a new customer order (Checkout) with server-authoritative pricing
   */
  public static async createOrder(payload: CreateOrderPayload): Promise<IOrder> {
    const { customerId, items, shippingAddress } = payload;

    const productServiceUrl = process.env.PRODUCT_SERVICE_URL;
    if (process.env.NODE_ENV === 'production' && !productServiceUrl) {
      throw new Error('PRODUCT_SERVICE_URL is required in production to verify authoritative product prices');
    }
    const processedItems = await Promise.all(
      items.map(async (item) => {
        let authoritativePrice = item.price;
        let authoritativeVendorId = item.vendorId;
        let authoritativeName = item.productName;

        if (productServiceUrl) {
          const res = await fetch(`${productServiceUrl}/api/v1/products/${encodeURIComponent(item.productId)}`);
          if (!res.ok) {
            throw new Error(`Product ${item.productId} not found or unavailable`);
          }
          const body = (await res.json()) as { data?: { price?: number; vendorId?: string; name?: string; status?: string } };
          const prod = body?.data;
          if (!prod || (prod.status && prod.status !== 'ACTIVE')) {
            throw new Error(`Product ${item.productId} is not active`);
          }
          if (typeof prod.price !== 'number' || prod.price < 0) {
            throw new Error(`Invalid authoritative price for product ${item.productId}`);
          }
          authoritativePrice = prod.price;
          authoritativeVendorId = prod.vendorId || authoritativeVendorId;
          authoritativeName = prod.name || authoritativeName;
        }

        if (!Number.isFinite(authoritativePrice) || authoritativePrice < 0) {
          throw new Error(`Invalid price for product ${item.productId}`);
        }
        if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
          throw new Error(`Invalid quantity for product ${item.productId}`);
        }

        return {
          productId: item.productId,
          vendorId: authoritativeVendorId,
          productName: authoritativeName,
          price: authoritativePrice,
          quantity: item.quantity,
          subtotal: Math.round(authoritativePrice * item.quantity * 100) / 100,
        };
      })
    );

    const subtotal = Math.round(processedItems.reduce((acc, item) => acc + item.subtotal, 0) * 100) / 100;
    const shippingFee = subtotal >= 50 || subtotal === 0 ? 0 : 9.99;
    const tax = Math.round(subtotal * 0.08 * 100) / 100;
    const discount = 0; // Discounts must be validated server-side, never trusted from client
    const total = Math.round(Math.max(0, subtotal + tax + shippingFee - discount) * 100) / 100;

    const orderId = this.generateOrderId();

    const order = await Order.create({
      orderId,
      customerId,
      items: processedItems,
      shippingAddress,
      pricing: {
        subtotal,
        tax,
        shippingFee,
        discount,
        total
      },
      status: 'PENDING',
      paymentStatus: 'UNPAID'
    });

    logger.info(`Order created successfully: ${order.orderId} for customer: ${customerId}`);

    // Emit event for inventory reservation and saga processing
    await publishOrderCreated({
      orderId: order.orderId,
      customerId: order.customerId,
      items: order.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      totalAmount: order.pricing.total
    });

    return order;
  }

  /**
   * Gets an order by its unique orderId
   */
  public static async getOrderById(orderId: string): Promise<IOrder | null> {
    return Order.findOne({ orderId });
  }

  /**
   * Fetches orders placed by a specific customer
   */
  public static async getOrdersByCustomer(customerId: string): Promise<IOrder[]> {
    return Order.find({ customerId }).sort({ createdAt: -1 });
  }

  /**
   * Fetches orders containing items supplied by a specific vendor
   */
  public static async getOrdersByVendor(vendorId: string): Promise<IOrder[]> {
    return Order.find({ 'items.vendorId': vendorId }).sort({ createdAt: -1 });
  }

  /**
   * Updates order status with validation against allowed transitions
   */
  public static async updateOrderStatus(
    orderId: string,
    newStatus: OrderStatus,
    reason?: string
  ): Promise<IOrder> {
    const existing = await Order.findOne({ orderId });
    if (!existing) {
      throw new Error(`Order not found: ${orderId}`);
    }

    if (existing.status === newStatus) {
      return existing;
    }

    const allowedNext = ALLOWED_ORDER_TRANSITIONS[existing.status] || [];
    if (!allowedNext.includes(newStatus)) {
      throw new Error(`Invalid order status transition: ${existing.status} -> ${newStatus}`);
    }

    const prevStatus = existing.status;
    const update: Record<string, any> = { status: newStatus };
    if (reason) update.cancelReason = reason;

    const updated = await Order.findOneAndUpdate(
      { orderId, status: prevStatus },
      { $set: update },
      { new: true }
    );
    if (!updated) {
      throw new Error(`Concurrent order status transition conflict for ${orderId}`);
    }

    logger.info(`Order ${orderId} status updated: ${prevStatus} -> ${newStatus}`);
    await publishOrderStatusUpdated(orderId, prevStatus, newStatus);
    return updated;
  }

  /**
   * Records payment failure without cancelling the order while reservation is active
   */
  public static async markOrderPaymentFailed(orderId: string, reason: string): Promise<void> {
    const updated = await Order.findOneAndUpdate(
      { orderId, status: { $in: ['PENDING', 'RESERVED'] }, paymentStatus: { $ne: 'PAID' } },
      { $set: { paymentStatus: 'FAILED', cancelReason: reason } },
      { new: true }
    );
    if (updated) {
      logger.warn(`Order ${orderId} payment marked FAILED: ${reason}`);
    }
  }

  /**
   * Updates order payment status to PAID and status to PAID
   */
  public static async updateOrderPaymentCompleted(orderId: string): Promise<IOrder> {
    const existing = await Order.findOne({ orderId });
    if (!existing) {
      throw new Error(`Order not found: ${orderId}`);
    }
    if (existing.status === 'PAID' && existing.paymentStatus === 'PAID') {
      return existing;
    }
    if (!['PENDING', 'RESERVED'].includes(existing.status)) {
      throw new Error(`Cannot mark order ${orderId} PAID from status ${existing.status}`);
    }

    const prevStatus = existing.status;
    const updated = await Order.findOneAndUpdate(
      { orderId, status: { $in: ['PENDING', 'RESERVED'] } },
      { $set: { paymentStatus: 'PAID', status: 'PAID' } },
      { new: true }
    );
    if (!updated) {
      throw new Error(`Concurrent payment completion conflict for order ${orderId}`);
    }

    logger.info(`Order ${orderId} marked as PAID`);
    await publishOrderStatusUpdated(orderId, prevStatus, 'PAID');
    return updated;
  }

  /**
   * Updates shipping details and marks order status as SHIPPED
   */
  public static async shipOrder(
    orderId: string,
    carrier: string,
    trackingNumber: string,
    estimatedDelivery?: Date
  ): Promise<IOrder> {
    const order = await Order.findOne({ orderId });
    if (!order) {
      throw new Error(`Order not found: ${orderId}`);
    }

    if (order.status !== 'PAID' && order.status !== 'RESERVED') {
      throw new Error(`Cannot ship order ${orderId} with status ${order.status}. Order must be PAID or RESERVED.`);
    }

    const prevStatus = order.status;
    const updated = await Order.findOneAndUpdate(
      { orderId, status: prevStatus },
      {
        $set: {
          status: 'SHIPPED',
          tracking: {
            carrier,
            trackingNumber,
            estimatedDelivery
          }
        }
      },
      { new: true }
    );
    if (!updated) {
      throw new Error(`Order ${orderId} status changed concurrently during shipping update.`);
    }

    logger.info(`Order ${orderId} marked as SHIPPED (Carrier: ${carrier}, Tracking: ${trackingNumber})`);

    await publishOrderStatusUpdated(orderId, prevStatus, 'SHIPPED');
    return updated;
  }

  /**
   * User/Admin manual cancellation of an order
   */
  public static async cancelOrder(orderId: string, reason: string): Promise<IOrder> {
    const order = await Order.findOne({ orderId });
    if (!order) {
      throw new Error(`Order not found: ${orderId}`);
    }

    if (order.status === 'SHIPPED' || order.status === 'DELIVERED' || order.status === 'CANCELLED') {
      throw new Error(`Cannot cancel order ${orderId} because it has already been ${order.status.toLowerCase()}`);
    }

    const prevStatus = order.status;
    const updated = await Order.findOneAndUpdate(
      { orderId, status: prevStatus },
      { $set: { status: 'CANCELLED', cancelReason: reason } },
      { new: true }
    );
    if (!updated) {
      throw new Error(`Order ${orderId} status changed concurrently during cancellation.`);
    }

    logger.info(`Order ${orderId} cancelled. Reason: ${reason}`);

    // Emit event to release reserved stock
    await publishOrderCancelled(
      orderId,
      updated.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      reason
    );

    await publishOrderStatusUpdated(orderId, prevStatus, 'CANCELLED');
    return updated;
  }

  /**
   * System cancellation (e.g. payment failed or insufficient stock)
   */
  public static async cancelOrderSystem(orderId: string, reason: string): Promise<void> {
    const order = await Order.findOne({ orderId });
    if (!order || order.status === 'CANCELLED') return;

    order.status = 'CANCELLED';
    order.cancelReason = reason;
    await order.save();

    await publishOrderCancelled(
      orderId,
      order.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      reason
    );
  }

  /**
   * Returns a paginated list of all orders (Admin overview)
   */
  public static async getAllOrders(page = 1, limit = 20): Promise<{ orders: IOrder[]; total: number }> {
    const skip = (page - 1) * limit;
    const [orders, total] = await Promise.all([
      Order.find().sort({ createdAt: -1 }).skip(skip).limit(limit),
      Order.countDocuments()
    ]);
    return { orders, total };
  }
}
