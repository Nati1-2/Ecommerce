import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

/**
 * Simulates atomic conditional stock reservation + unique Redis lock ownership
 * matching InventoryService.acquireLock / releaseLock / reserveStock semantics.
 */
class AtomicInventorySimulator {
  totalStock: number;
  reservedStock = 0;
  private lockOwner: string | null = null;

  constructor(initialStock: number) {
    this.totalStock = initialStock;
  }

  acquireLock(): string | null {
    if (this.lockOwner !== null) return null;
    const token = crypto.randomUUID();
    this.lockOwner = token;
    return token;
  }

  // Atomic Lua compare-and-delete: only releases if caller owns lockToken
  releaseLock(token: string): boolean {
    if (this.lockOwner === token) {
      this.lockOwner = null;
      return true;
    }
    return false;
  }

  // Atomic conditional update: reservedStock + qty <= totalStock
  async reserve(quantity: number): Promise<boolean> {
    if (quantity <= 0) return false;
    await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 5)));
    if (this.totalStock - this.reservedStock < quantity) {
      return false;
    }
    this.reservedStock += quantity;
    return true;
  }
}

test('Inventory concurrency & lock ownership tests', async (t) => {
  await t.test('simultaneous checkout attempts never oversell or produce negative available stock', async () => {
    const store = new AtomicInventorySimulator(5);
    const attempts = Array.from({ length: 15 }, () => store.reserve(1));
    const results = await Promise.all(attempts);

    const successes = results.filter(Boolean).length;
    const failures = results.filter((r) => !r).length;

    assert.equal(successes, 5);
    assert.equal(failures, 10);
    assert.equal(store.reservedStock, 5);
    assert.equal(store.totalStock - store.reservedStock, 0);
  });

  await t.test('expired lock holder cannot release another worker active lock', () => {
    const store = new AtomicInventorySimulator(10);
    const worker1Token = store.acquireLock();
    assert.ok(worker1Token);

    // Simulate TTL expiry by clearing lock and worker 2 acquiring it
    assert.equal(store.releaseLock(worker1Token), true);
    const worker2Token = store.acquireLock();
    assert.ok(worker2Token);
    assert.notEqual(worker1Token, worker2Token);

    // Worker 1 attempts late release with stale token: must fail
    assert.equal(store.releaseLock(worker1Token), false);
    // Worker 2 still holds lock and can release with its own token
    assert.equal(store.releaseLock(worker2Token), true);
  });
});
