import crypto from 'node:crypto';
import { getRedisClient } from '../config/redis.js';
import { InventoryItem, IInventoryItem } from '../models/InventoryItem.js';
import { StockMovement, MovementType } from '../models/StockMovement.js';
import { publishInventoryLowStock, publishInventoryReserved } from '../events/inventory.publisher.js';
import { logger } from '../utils/logger.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const RELEASE_LOCK_LUA = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

export class InventoryService {
  /**
   * Acquires a distributed lock on a product using Redis NX PX with a unique ownership token
   */
  private static async acquireLock(
    productId: string,
    ttlMs = 5000,
    retryDelayMs = 100,
    maxRetries = 30
  ): Promise<string | null> {
    const client = getRedisClient();
    const lockKey = `lock:inventory:${productId}`;
    const lockToken = crypto.randomUUID();

    for (let i = 0; i < maxRetries; i++) {
      try {
        const result = await client.set(lockKey, lockToken, 'PX', ttlMs, 'NX');
        if (result === 'OK') {
          return lockToken;
        }
      } catch (err) {
        logger.error(`Error acquiring Redis lock for ${productId}:`, err);
      }
      await sleep(retryDelayMs);
    }
    return null;
  }

  /**
   * Atomically releases a distributed lock only if the caller owns lockToken
   */
  private static async releaseLock(productId: string, lockToken: string): Promise<void> {
    try {
      const client = getRedisClient();
      const lockKey = `lock:inventory:${productId}`;
      await client.eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken);
    } catch (err) {
      logger.error(`Error releasing Redis lock for ${productId}:`, err);
    }
  }

  /**
   * Fetches an inventory item, lazily creating it if not present
   */
  public static async getInventoryByProductId(productId: string): Promise<IInventoryItem> {
    let item = await InventoryItem.findOne({ productId });
    if (!item) {
      logger.info(`Lazy-creating inventory item for product: ${productId}`);
      item = await InventoryItem.create({
        productId,
        totalStock: 0,
        reservedStock: 0,
        lowStockThreshold: 5
      });
    }
    return item;
  }

  /**
   * Replenishes stock for a product
   */
  public static async replenishStock(
    productId: string,
    quantity: number,
    warehouseLocation?: string,
    notes?: string
  ): Promise<IInventoryItem> {
    const lockToken = await this.acquireLock(productId);
    if (!lockToken) {
      throw new Error(`Failed to acquire inventory lock for product ${productId}`);
    }

    try {
      await this.getInventoryByProductId(productId);
      const update: Record<string, any> = { $inc: { totalStock: quantity } };
      if (warehouseLocation) {
        update.$set = { warehouseLocation };
      }
      const item = await InventoryItem.findOneAndUpdate({ productId }, update, { new: true });
      if (!item) {
        throw new Error(`Inventory item not found for product ${productId}`);
      }

      await StockMovement.create({
        productId,
        quantity,
        type: 'REPLENISHMENT',
        notes: notes || 'Manual replenishment'
      });

      logger.info(`Stock replenished for ${productId}: +${quantity}. New total: ${item.totalStock}`);
      return item;
    } finally {
      await this.releaseLock(productId, lockToken);
    }
  }

  /**
   * Reserves stock for an order (with lock & rollback mechanism)
   */
  public static async reserveStock(
    orderId: string,
    items: Array<{ productId: string; quantity: number }>
  ): Promise<void> {
    const reservedItems: Array<{ productId: string; quantity: number }> = [];

    try {
      for (const item of items) {
        const { productId, quantity } = item;
        
        const lockToken = await this.acquireLock(productId);
        if (!lockToken) {
          throw new Error(`Concurrency Lock Timeout: Could not reserve stock for ${productId}`);
        }

        try {
          const existingMovement = await StockMovement.findOne({
            referenceId: orderId,
            productId,
            type: 'RESERVATION',
          });
          if (existingMovement) {
            continue;
          }

          await this.getInventoryByProductId(productId);
          const updatedInv = await InventoryItem.findOneAndUpdate(
            {
              productId,
              $expr: { $gte: [{ $subtract: ['$totalStock', '$reservedStock'] }, quantity] },
            },
            { $inc: { reservedStock: quantity } },
            { new: true }
          );

          if (!updatedInv) {
            throw new Error(`Insufficient stock for product ${productId} (requested: ${quantity})`);
          }

          await StockMovement.create({
            productId,
            quantity,
            type: 'RESERVATION',
            referenceId: orderId,
            expiresAt: new Date(Date.now() + 15 * 60 * 1000),
            notes: `Checkout reservation for order: ${orderId}`
          });

          reservedItems.push({ productId, quantity });
          logger.info(`Stock reserved for product ${productId}: ${quantity} items (Order: ${orderId})`);
        } finally {
          await this.releaseLock(productId, lockToken);
        }
      }

      // Publish success event
      await publishInventoryReserved(orderId, items);

    } catch (error: any) {
      logger.error(`Stock reservation failed for order ${orderId}. Rolling back...`, error);
      
      // Rollback already reserved items
      if (reservedItems.length > 0) {
        await this.releaseStock(orderId, reservedItems);
      }
      
      throw error;
    }
  }

  /**
   * Releases stock reservation (e.g. order cancelled)
   */
  public static async releaseStock(
    orderId: string,
    items: Array<{ productId: string; quantity: number }>
  ): Promise<void> {
    for (const item of items) {
      const { productId, quantity } = item;
      
      const lockToken = await this.acquireLock(productId);
      if (!lockToken) {
        throw new Error(`Concurrency Lock Timeout: Failed to acquire lock to release stock for ${productId}`);
      }

      try {
        try {
          await StockMovement.create({
            productId,
            quantity: -quantity,
            type: 'RELEASE',
            referenceId: orderId,
            notes: `Reservation release for order: ${orderId}`
          });
        } catch (err: any) {
          if (err?.code === 11000) {
            logger.info(`Duplicate release ignored idempotently for ${productId} (Order: ${orderId})`);
            continue;
          }
          throw err;
        }

        await this.getInventoryByProductId(productId);
        await InventoryItem.findOneAndUpdate(
          { productId, reservedStock: { $gte: quantity } },
          { $inc: { reservedStock: -quantity } },
          { new: true }
        );

        logger.info(`Released reservation for ${productId}: -${quantity} items (Order: ${orderId})`);
      } finally {
        await this.releaseLock(productId, lockToken);
      }
    }
  }

  /**
   * Deducts stock permanently (e.g. payment completed)
   */
  public static async deductStock(
    orderId: string,
    items: Array<{ productId: string; quantity: number }>
  ): Promise<void> {
    for (const item of items) {
      const { productId, quantity } = item;
      
      const lockToken = await this.acquireLock(productId);
      if (!lockToken) {
        throw new Error(`Concurrency Lock Timeout: Failed to acquire lock to deduct stock for ${productId}`);
      }

      try {
        const existingDeduction = await StockMovement.findOne({
          referenceId: orderId,
          productId,
          type: 'DEDUCTION',
        });
        if (existingDeduction) {
          continue;
        }

        await this.getInventoryByProductId(productId);
        const inv = await InventoryItem.findOneAndUpdate(
          { productId, totalStock: { $gte: quantity }, reservedStock: { $gte: quantity } },
          { $inc: { totalStock: -quantity, reservedStock: -quantity } },
          { new: true }
        );

        if (!inv) {
          throw new Error(`Atomic stock deduction failed for product ${productId} (Order: ${orderId})`);
        }

        await StockMovement.create({
          productId,
          quantity: -quantity,
          type: 'DEDUCTION',
          referenceId: orderId,
          notes: `Sale deduction for order: ${orderId}`
        });

        logger.info(`Deducted stock permanently for ${productId}: -${quantity} items (Order: ${orderId})`);

        // Check low-stock threshold
        if (inv.availableStock <= inv.lowStockThreshold) {
          logger.warn(`⚠️ Low Stock Alert for ${productId}! Available: ${inv.availableStock}`);
          await publishInventoryLowStock(productId, inv.availableStock, inv.lowStockThreshold);
        }
      } finally {
        await this.releaseLock(productId, lockToken);
      }
    }
  }

  /**
   * Retrieves items that are currently low in stock
   */
  public static async getLowStockItems(): Promise<IInventoryItem[]> {
    // We need to fetch items where availableStock <= lowStockThreshold.
    // Since availableStock is virtual, we do it via aggregation or direct query using $expr
    return InventoryItem.find({
      $expr: {
        $lte: [{ $subtract: ['$totalStock', '$reservedStock'] }, '$lowStockThreshold']
      }
    });
  }

  /**
   * Releases expired stock reservations that were never completed or manually released
   */
  public static async releaseExpiredReservations(): Promise<number> {
    const expired = await StockMovement.find({
      type: 'RESERVATION',
      expiresAt: { $lte: new Date() },
    }).limit(100);

    let releasedCount = 0;
    const orderServiceUrl = process.env.ORDER_SERVICE_URL;
    for (const resv of expired) {
      if (!resv.referenceId) continue;
      const settled = await StockMovement.findOne({
        referenceId: resv.referenceId,
        productId: resv.productId,
        type: { $in: ['RELEASE', 'DEDUCTION'] },
      });
      if (settled) continue;

      if (orderServiceUrl) {
        try {
          const orderRes = await fetch(`${orderServiceUrl}/api/v1/orders/${encodeURIComponent(resv.referenceId)}`);
          if (orderRes.ok) {
            const orderJson = (await orderRes.json()) as { data?: { status?: string; paymentStatus?: string } };
            const status = orderJson?.data?.status;
            const paymentStatus = orderJson?.data?.paymentStatus;
            if (paymentStatus === 'PAID' || ['PAID', 'SHIPPED', 'DELIVERED'].includes(status || '')) {
              continue;
            }
          }
        } catch (err: any) {
          logger.warn(`Skipping expiry release for ${resv.referenceId} while Order Service unreachable: ${err?.message}`);
          continue;
        }
      }

      await this.releaseStock(resv.referenceId, [
        { productId: resv.productId, quantity: resv.quantity },
      ]);
      releasedCount++;
    }
    return releasedCount;
  }
}
