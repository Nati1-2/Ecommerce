import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Security regression checks against real application source', async (t) => {
  await t.test('auth-service registerSchema strips or ignores privileged role assignment', () => {
    const validatorSrc = fs.readFileSync(
      path.resolve('backend/services/auth-service/src/validators/auth.validator.ts'),
      'utf8'
    );
    const serviceSrc = fs.readFileSync(
      path.resolve('backend/services/auth-service/src/services/auth.service.ts'),
      'utf8'
    );
    assert.equal(validatorSrc.includes("'ADMIN'"), false);
    assert.match(serviceSrc, /role:\s*'CUSTOMER'/);
  });

  await t.test('payment-service webhook rejects missing stripe-signature and has no unverified fallback', () => {
    const controllerSrc = fs.readFileSync(
      path.resolve('backend/services/payment-service/src/controllers/payment.controller.ts'),
      'utf8'
    );
    const stripeSvcSrc = fs.readFileSync(
      path.resolve('backend/services/payment-service/src/services/stripe.service.ts'),
      'utf8'
    );
    assert.match(controllerSrc, /Missing stripe-signature header/);
    const webhookSection = controllerSrc.slice(
      controllerSrc.indexOf('handleStripeWebhook'),
      controllerSrc.indexOf('handleStripeWebhook') + 1200
    );
    assert.equal(webhookSection.includes('processWebhook('), false);
    assert.match(stripeSvcSrc, /STRIPE_WEBHOOK_SECRET is not configured/);
    assert.equal(stripeSvcSrc.includes('Parsing unverified payload'), false);
  });

  await t.test('frontend /api/payments/confirm enforces orderId, amount, and ADMIN-only privilege', () => {
    const confirmSrc = fs.readFileSync(
      path.resolve('frontend/src/app/api/payments/confirm/route.ts'),
      'utf8'
    );
    assert.match(confirmSrc, /intentOrderId === order\.orderId/);
    assert.match(confirmSrc, /intent\.amount >= expectedCents/);
    assert.match(confirmSrc, /const isAdmin = decoded\.role === "ADMIN"/);
  });

  await t.test('inventory-service uses unique lock ownership tokens and atomic Lua release', () => {
    const invSrc = fs.readFileSync(
      path.resolve('backend/services/inventory-service/src/services/inventory.service.ts'),
      'utf8'
    );
    assert.match(invSrc, /crypto\.randomUUID\(\)/);
    assert.match(invSrc, /redis\.call\("del", KEYS\[1\]\)/);
    assert.match(invSrc, /findOneAndUpdate/);
  });

  await t.test('CI workflows do not use || true to mask failing tests or audits', () => {
    const backendCi = fs.readFileSync(path.resolve('.github/workflows/backend-ci-cd.yml'), 'utf8');
    const frontendCi = fs.readFileSync(path.resolve('.github/workflows/frontend-ci-cd.yml'), 'utf8');
    assert.equal(backendCi.includes('|| true'), false);
    assert.equal(frontendCi.includes('|| true'), false);
  });

  await t.test('mongodb.ts and seed-admin.mjs do not fall back to hardcoded admin credentials', () => {
    const mongoSrc = fs.readFileSync(path.resolve('frontend/src/lib/mongodb.ts'), 'utf8');
    const seedSrc = fs.readFileSync(path.resolve('scripts/seed-admin.mjs'), 'utf8');
    assert.equal(mongoSrc.includes('admin@gmail.com'), false);
    assert.equal(seedSrc.includes('admin@gmail.com'), false);
  });

  await t.test('frontend security, activity, cron, notifications, and login routes enforce hardened controls', () => {
    const secSrc = fs.readFileSync(path.resolve('frontend/src/app/api/users/security/route.ts'), 'utf8');
    const actSrc = fs.readFileSync(path.resolve('frontend/src/app/api/track/activity/route.ts'), 'utf8');
    const cronSrc = fs.readFileSync(path.resolve('frontend/src/app/api/cron/background-tasks/route.ts'), 'utf8');
    const notifSrc = fs.readFileSync(path.resolve('frontend/src/app/api/notifications/route.ts'), 'utf8');
    const loginSrc = fs.readFileSync(path.resolve('frontend/src/app/login/page.tsx'), 'utf8');

    assert.match(secSrc, /Current password is required/);
    assert.match(secSrc, /PASSWORD_COMPLEXITY_REGEX/);
    assert.match(actSrc, /requireAdmin\(req\)/);
    assert.match(cronSrc, /timingSafeEqual/);
    assert.match(notifSrc, /recipientId:\s*\{\s*\$in:\s*recipients\s*\}/);
    assert.match(loginSrc, /isSafeRelativeRedirect/);
    assert.equal(loginSrc.includes('demo_jwt_customer_'), false);
  });

  await t.test('backend microservice env configs fail closed in production without strong JWT secrets', () => {
    const services = [
      'analytics-service',
      'cart-service',
      'notification-service',
      'inventory-service',
      'product-service',
      'user-service',
      'vendor-service',
    ];
    for (const svc of services) {
      const envSrc = fs.readFileSync(path.resolve(`backend/services/${svc}/src/config/env.ts`), 'utf8');
      assert.match(envSrc, /NODE_ENV === 'production'/, `${svc} missing production JWT guard`);
    }
  });
});
