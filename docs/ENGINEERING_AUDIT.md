# Nati Store — Complete Production-Readiness Engineering Audit

> **Audit Date:** 2026-11-28  
> **Scope:** Full repository (`frontend/`, `backend/api-gateway/`, `backend/shared/`, `backend/services/*`, `tests/`, `.github/workflows/*`, `vercel.json`, `render.yaml`, `.env.example`)  
> **Stack:** Next.js 15, React 19, TypeScript, Express microservices, MongoDB/Mongoose, Redis, RabbitMQ, Stripe

---

## Executive Summary

The Nati Store platform has a well-structured multi-vendor architecture (Next.js App Router + Express API Gateway + 9 domain microservices), and prior hardening passes have already improved several Next.js API routes (`POST /api/orders`, `POST /api/payments/webhook`, `POST /api/auth/register`, Edge middleware). However, **critical and high-severity vulnerabilities** remain across:
1. **Payment verification & webhooks** (Next.js `POST /api/payments/confirm` lacks order/amount/currency binding; `backend/services/payment-service` bypasses Stripe webhook signature verification when `stripe-signature` is absent or `STRIPE_WEBHOOK_SECRET` is unset).
2. **Authentication & privilege escalation** (`auth-service` accepts `role` during public registration; `auth-service/src/config/database.ts` unconditionally seeds hardcoded admin credentials in production; `TOKEN_STATUS_URL` points to an unimplemented endpoint).
3. **Inventory concurrency & authorization** (`inventory-service` uses non-atomic read-modify-write stock updates, static `'locked'` Redis lock values with non-atomic `DEL`, allows `CUSTOMER` role to call `/reserve`, `/release`, `/deduct`, and lacks reservation TTL/idempotency).
4. **Authorization / IDOR** (`order-service` `cancelOrder` and `shipOrder` lack ownership checks; `frontend/src/app/api/orders/[id]` exposes all orders to any `VENDOR`; `vendor/profile` allows mass assignment; `stripe-customer` `DELETE` allows detaching arbitrary `pm_*` IDs).
5. **CI/CD & Testing** (`.github/workflows/backend-ci-cd.yml` and `frontend-ci-cd.yml` use `|| true` to mask failing tests and `npm audit` vulnerabilities; `tests/security/security_financial.test.ts` tests inline mock logic instead of real route handlers; `render.yaml` and `.env.example` use legacy `JWT_SECRET` instead of `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`).

---

## Critical Findings

### CRIT-01 — Stripe Webhook Signature Verification Bypass in `payment-service`
- **File & Function:** `backend/services/payment-service/src/controllers/payment.controller.ts` (`PaymentController.handleStripeWebhook`)
- **Root Cause:** `StripeService.constructWebhookEvent(req.body, sig)` is only called `if (sig)` (`stripe-signature` header present). When omitted, the handler parses raw JSON and executes `handleStripeWebhookEvent` or `processWebhook` anyway.
- **Impact:** Any unauthenticated caller can forge payment completion webhooks and mark orders `PAID` without paying.
- **Proposed Solution:** Reject requests missing `stripe-signature` with `400 Bad Request`, always verify via `StripeService.constructWebhookEvent`, and remove the unverified `else if (event?.orderId)` fallback.
- **Verification Method:** Integration test sending unsigned/tampered webhook payloads and asserting `400` response and unchanged payment/order state.

### CRIT-02 — Unenforced `STRIPE_WEBHOOK_SECRET` & Unverified `JSON.parse` Fallback
- **File & Function:** `backend/services/payment-service/src/config/env.ts`, `backend/services/payment-service/src/services/stripe.service.ts` (`StripeService.constructWebhookEvent`), `backend/services/payment-service/.env`
- **Root Cause:** `STRIPE_WEBHOOK_SECRET` defaults to `'whsec_test_secret_for_local_dev'`, is not required in production `env.ts`, and `constructWebhookEvent` falls back to `JSON.parse` if `!env.STRIPE_WEBHOOK_SECRET`. Test keys were also committed in `payment-service/.env`.
- **Impact:** Forged webhook events accepted in production; committed test secrets in repo.
- **Proposed Solution:** Require `STRIPE_WEBHOOK_SECRET` and `STRIPE_SECRET_KEY` on startup in production, remove hardcoded default and `JSON.parse` fallback, and untrack `payment-service/.env`.
- **Verification Method:** Unit test verifying `constructWebhookEvent` throws when `STRIPE_WEBHOOK_SECRET` is missing and rejects invalid signatures.

### CRIT-03 — `POST /api/payments/confirm` Allows Paying Any Order with Any Unrelated/Low-Value Stripe Intent
- **File & Function:** `frontend/src/app/api/payments/confirm/route.ts` (`POST`)
- **Root Cause:** Checks `intent.status === "succeeded"` or `session.payment_status === "paid"` without verifying `metadata.orderId === order.orderId`, `amount >= Math.round(order.grandTotal * 100)`, or `currency`. Also grants `isPrivileged` to `VENDOR`, and returns `200` even if `!order`.
- **Impact:** An attacker can pay $0.50 on one intent and apply its `paymentIntentId` to mark a high-value order `PAID`.
- **Proposed Solution:** Return `404` if `!order`, restrict `isPrivileged` to `ADMIN`, and strictly verify `orderId` metadata, `amount >= expectedCents`, and `currency` match before transitioning to `PAID`.
- **Verification Method:** Security integration test attempting cross-order / underpaid `paymentIntentId` confirmation and asserting `400`/`403` rejection.

### CRIT-04 — Privilege Escalation via Public Registration in `auth-service`
- **File & Function:** `backend/services/auth-service/src/validators/auth.validator.ts` (`registerSchema`), `backend/services/auth-service/src/services/auth.service.ts` (`AuthService.register`)
- **Root Cause:** `registerSchema` accepts `role: z.enum(['CUSTOMER', 'VENDOR', 'ADMIN'])` and `AuthService.register` persists `data.role || 'CUSTOMER'`.
- **Impact:** Any unauthenticated user can self-register as `ADMIN` or `VENDOR`.
- **Proposed Solution:** Strip `role` from public `registerSchema` (or ignore it) and always assign `'CUSTOMER'` in `AuthService.register`.
- **Verification Method:** Unit/integration test submitting `{ role: 'ADMIN' }` to registration and asserting persisted role is `'CUSTOMER'`.

### CRIT-05 — Unconditional Hardcoded Demo Admin Seeding in `auth-service`
- **File & Function:** `backend/services/auth-service/src/config/database.ts` (`connectDB`)
- **Root Cause:** `connectDB()` unconditionally seeds `nati@admin.com` / `nati1234` (`ADMIN`) without checking `NODE_ENV`.
- **Impact:** Exposes a pre-verified admin account with publicly known credentials in production.
- **Proposed Solution:** Gate demo user seeding behind `process.env.NODE_ENV === 'development' && process.env.SEED_DEMO_USERS === 'true'`.
- **Verification Method:** Code inspection and unit test verifying demo seeding does not run when `NODE_ENV === 'production'`.

### CRIT-06 — Broken `TOKEN_STATUS_URL` & Unimplemented `/token-status` Endpoint in `auth-service`
- **File & Function:** `backend/shared/src/security/tokenVerification.ts` (`verifyToken`), `backend/services/auth-service/src/routes/auth.routes.ts`
- **Root Cause:** `verifyToken()` POSTs to `TOKEN_STATUS_URL`, which is not implemented in `auth-service` (`RevokedToken` is never queried).
- **Impact:** Token revocation fails across services and authenticated requests fail with `401` when `TOKEN_STATUS_URL` is misconfigured.
- **Proposed Solution:** Implement `POST /api/v1/auth/token-status` in `auth-service` checking `RevokedToken` (by SHA-256 `tokenHash`) and `User.status`, and point `TOKEN_STATUS_URL` to it.
- **Verification Method:** Integration test revoking a token and verifying `/token-status` and `verifyToken` reject it.

### CRIT-07 — Non-Atomic Stock Updates & Broken Redis Distributed Lock in `inventory-service`
- **File & Function:** `backend/services/inventory-service/src/services/inventory.service.ts` (`acquireLock`, `releaseLock`, `reserveStock`, `releaseStock`, `deductStock`, `replenishStock`)
- **Root Cause:** `acquireLock` sets static `'locked'` and `releaseLock` calls `DEL` unconditionally (deleting another worker's lock after TTL expiry). Stock mutations use read-modify-write `.save()` instead of atomic conditional `findOneAndUpdate`.
- **Impact:** Race conditions under concurrent checkout cause negative stock, overselling, and silent stock drift.
- **Proposed Solution:** Use `crypto.randomUUID()` lock ownership tokens + atomic Lua compare-and-delete in `releaseLock`, and atomic `findOneAndUpdate` with `$expr` preconditions + `$inc` for stock updates.
- **Verification Method:** Unit/concurrency tests for lock token ownership, atomic Lua release, and concurrent `reserveStock` preventing overselling.

### CRIT-08 — IDOR on `PUT /:id/cancel` and `PUT /:id/ship` in `order-service`
- **File & Function:** `backend/services/order-service/src/controllers/order.controller.ts` (`cancelOrder`, `shipOrder`)
- **Root Cause:** `cancelOrder` never checks `req.user.id === order.customerId || isAdmin`; `shipOrder` never verifies the vendor owns an item in `order.items`.
- **Impact:** Any customer can cancel another customer's order; any vendor can ship another vendor's order.
- **Proposed Solution:** Enforce ownership (`order.customerId === req.user.id || isAdmin`) in `cancelOrder` and item vendor ownership (`order.items.some(i => i.vendorId === req.user.id) || isAdmin`) in `shipOrder`.
- **Verification Method:** Integration/controller test asserting `403 Forbidden` for non-owners.

---

## High Findings

| ID | File & Function | Root Cause | Impact | Proposed Solution |
| :--- | :--- | :--- | :--- | :--- |
| **HIGH-01** | `cart-service/src/services/cart.service.ts`, `order-service/src/services/order.service.ts`, `payment-service/src/controllers/payment.controller.ts` | Client-supplied `price`, `tax`, `shippingFee`, `discount`, and payment `amount` are trusted without server-side lookup/calculation. | Attackers can create orders or payment intents for `$0.01`. | Fetch authoritative prices from `product-service`, compute totals/commission server-side, and derive payment amount from the persisted `Order`. |
| **HIGH-02** | `payment-service/src/services/payment.service.ts` (`handleStripeWebhookEvent`, `processWebhook`) | Stripe `event.id` is not deduplicated; `payment.completed` re-emits on retries; late failures overwrite `COMPLETED`. | Double inventory deduction and corrupted payment states. | Persist processed `event.id` with unique index and use atomic state preconditions (`status: { $nin: ['COMPLETED', 'REFUNDED'] }`). |
| **HIGH-03** | `payment-service/src/routes/payment.routes.ts` (`GET /verify/:orderId`) & `payment.controller.ts` (`getPaymentByOrderId`) | Route lacks `authenticateToken`; `verifyAndSyncPayment` runs before auth check. | Unauthenticated IDOR exposing payment/webhook records and triggering syncs. | Add `authenticateToken` and enforce `isOwner \|\| isAdmin` before syncing or returning data. |
| **HIGH-04** | `payment-service/src/routes/payment.routes.ts` (`POST /:paymentId/refund`) & `payment.service.ts` (`refundPayment`) | Allows any `VENDOR` to refund any order; succeeds even without `stripePaymentIntentId`; emits no `payment.refunded` event. | Unauthorized refunds; Stripe/DB state divergence. | Restrict refunds to `ADMIN`, require valid `stripePaymentIntentId`, atomically transition `COMPLETED -> REFUNDED`, and emit `payment.refunded`. |
| **HIGH-05** | `inventory-service/src/routes/inventory.routes.ts` (`/reserve`, `/release`, `/deduct`) & `inventory.service.ts` | Authorizes `CUSTOMER` role; no idempotency check on `StockMovement`. | Customers can lock all stock; duplicate events double-deduct. | Restrict to internal service auth / `ADMIN`; add unique compound index `{ referenceId: 1, productId: 1, type: 1 }` on `StockMovement`. |
| **HIGH-06** | `inventory-service/src/services/inventory.service.ts` & `models/InventoryItem.ts` | No reservation expiration (`expiresAt`) or cleanup sweeper. | Abandoned checkouts lock `reservedStock` permanently. | Track reservation `expiresAt` and implement periodic expiration release. |
| **HIGH-07** | `order-service/src/services/order.service.ts` (`updateOrderStatus`, `updateOrderPaymentCompleted`, `cancelOrder`) | Missing state transition validation; `updateOrderPaymentCompleted` overwrites `CANCELLED` orders. | Out-of-order events resurrect cancelled orders. | Enforce strict state transition map via atomic `findOneAndUpdate`. |
| **HIGH-08** | `inventory.consumer.ts` vs `order.consumer.ts` | Routing key mismatch (`inventory.reservation_failed` vs `inventory.insufficient`). | Failed reservations never cancel `PENDING` orders. | Standardize routing key in `@ecom/shared` `EventTypes.ts`. |
| **HIGH-09** | `order.consumer.ts` & `payment.service.ts` | `payment.failed` immediately cancels order; `createStripeCheckoutSession` overwrites `stripeSessionId` on `COMPLETED` payments. | No retry on transient card decline; completed session overwrite. | Set `order.paymentStatus = 'FAILED'` to allow retries until reservation TTL; reject new sessions if `COMPLETED`. |
| **HIGH-10** | `frontend/src/app/api/vendor/profile/route.ts` (`PUT`) | `$set: body` with `runValidators: false`. | Mass assignment of `verified`, `rating`, `userId`, etc. | Allowlist fields with Zod and enable `runValidators: true`. |
| **HIGH-11** | `frontend/src/app/api/orders/[id]/route.ts` (`GET`) | Treats any `VENDOR` as `isPrivileged` for all orders. | Any vendor can read any customer's order PII. | Restrict `isPrivileged` to `ADMIN`, or scope `VENDOR` to orders containing their items (redacting other vendors' items). |
| **HIGH-12** | `frontend/src/app/api/payments/stripe-customer/route.ts` (`DELETE`) | Detaches `pm_*` without verifying ownership. | Any user can detach another user's Stripe payment method. | Verify `pm.customer === user.stripeCustomerId` before detaching. |
| **HIGH-13** | `user-service/src/services/user.service.ts` (`updateUserStatus`) | Blocking a user does not propagate to `auth-service`. | Blocked users retain valid login/refresh capabilities. | Publish `user.status_updated` event and consume in `auth-service` to update status & clear `refreshToken`. |
| **HIGH-14** | `vendor-service/src/routes/store.routes.ts` & `store.service.ts` | `store.routes.ts` omits `requireRole`; `updateStore` skips `vendor.status === 'ACTIVE'` check and allows `rating`/`totalProducts` mutation. | Suspended vendors can edit stores; derived fields can be overwritten. | Apply `requireRole(['VENDOR', 'ADMIN'])`, enforce `vendor.status === 'ACTIVE'`, and strip `rating`/`totalProducts`. |
| **HIGH-15** | `product-service`, `user-service`, `vendor-service` controllers | Unvalidated `req.query` and `:id` params; unbounded `limit`; `qs` object injection. | NoSQL operator injection (`?status[$ne]=ACTIVE`) and OOM DoS. | Validate all query/path params with Zod (strict strings, ObjectId regex, `limit <= 100`). |
| **HIGH-16** | `.github/workflows/backend-ci-cd.yml`, `frontend-ci-cd.yml` | `|| true` on `npm audit` and microservice tests; `--dry-run` on `next build`; missing lint step. | Security vulnerabilities and failing tests pass CI silently. | Remove all `|| true`, fix build/lint/test commands, and standardize Node 22.x. |
| **HIGH-17** | `.env.example`, `render.yaml`, `.github/workflows/ci-security.yml` | Legacy `JWT_SECRET` instead of `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET`. | Production startup fails `validateProductionEnv()`. | Update all configs to `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`. |

---

## Medium & Low Findings

- **MED-01:** `product-service` `GET /products` accepts `req.query.status`, exposing `PENDING_APPROVAL`/`DRAFT` items publicly (`controllers/product.controller.ts`).
- **MED-02:** Legacy unauthenticated `backend/services/product-service/src/index.ts` contains hardcoded DB creds and unauthenticated `POST /`.
- **MED-03:** `auth-service` stores `verificationToken` and `resetPasswordToken` in plaintext, has no expiry on `verificationToken`, and does not clear `refreshToken` on password reset.
- **MED-04:** `auth-service` returns `refreshToken` in JSON alongside `HttpOnly` cookie; downstream `env.ts` files have unused weak `jwtSecret` defaults.
- **MED-05:** Inconsistent error handling across services (throwing plain `Error` instead of `@ecom/shared` `CustomError` subclasses; missing `ZodError`/`CastError`/`11000` mapping).
- **MED-06:** `auth-service/src/models/User.ts` sensitive fields (`password`, `refreshToken`, tokens) lack `select: false` and `toJSON` sanitization.
- **MED-07:** Permissive `cors({ origin: true, credentials: true })` on downstream microservices; `api-gateway` lacks `trust proxy` and rate limiting on `/forgot-password`, `/reset-password`, `/verify-email`, `/refresh-token`.
- **MED-08:** Silent error swallowing in `vendor.service.ts` (`createVendorEarning`), `email.service.ts`, RabbitMQ publishers (`order`, `payment`, `product`, `vendor`, `auth`), `frontend/src/app/api/payments/confirm/route.ts`, `payments/webhook/route.ts`, `orders/route.ts`, and `payments/checkout-session/route.ts`.
- **MED-09:** `frontend/src/app/api/products/[id]/route.ts` `PUT` lacks `price >= 0` / `Number.isFinite` check; `frontend/src/app/api/vendor/inventory/route.ts` `PATCH` lacks `Number.isInteger(stock) && stock >= 0`.
- **MED-10:** `frontend/src/app/api/vendor/orders/[id]/route.ts` passes `ORD-...` IDs into `_id: id` without `mongoose.isValidObjectId(id)`, causing `CastError` 500s, and allows one vendor to overwrite global multi-vendor `orderStatus`.
- **MED-11:** `frontend/src/app/api/payments/checkout-session/route.ts` falls back to untrusted `req.headers.get("origin")` if `NEXT_PUBLIC_APP_URL` is unset.
- **MED-12:** Missing MongoDB compound indexes (`Order`: `items.vendorId`, `{ customerId: 1, createdAt: -1 }`; `StockMovement`: unique `{ referenceId: 1, productId: 1, type: 1 }`; `Payment`: unique sparse `idempotencyKey`; `Commission`: unique `{ vendorId: 1, orderId: 1 }`; `Product`: `{ status: 1, categoryId: 1, createdAt: -1 }`).
- **MED-13:** `cart-service` falls back to shared `'guest:default-anon-session'` and performs non-atomic read-modify-write Redis updates.
- **MED-14:** `tests/security/security_financial.test.ts` tests inline mock helpers rather than real route handlers; `tests/e2e/checkout.spec.ts` only checks shallow navigation.
- **LOW-01:** Shallow `/health` checks (no DB readiness check) and missing `SIGTERM`/`SIGINT` graceful shutdown handlers across backend services.
- **LOW-02:** `product-service/src/routes/category.routes.ts` line 10 routes `GET /:id/products` to `CategoryController.getAllCategories` instead of `ProductController.getProductsByCategory`.
- **LOW-03:** `vercel.json` uses `npm install` instead of `npm ci`; root `package.json` has redundant `next` `devDependency`.


---

## Remediation & Verification Status (Updated 2026-11-28)

All Critical and High findings above affecting **Stripe checkout/webhooks**, **inventory atomicity & locking**, **order lifecycle & RBAC**, **auth registration & seeding**, and **CI/CD pipelines** have been remediated:

- **Payment & Checkout (`payment-service` & Next.js `/api/payments/*`):**
  - Server-authoritative line items, amounts, and currencies fetched from `order-service` (`ORDER_SERVICE_URL` required in production).
  - `WebhookEvent` state machine (`PROCESSING` → `PROCESSED` / `FAILED`) with atomic deduplication and safe retry of `FAILED` events.
  - Strict payment state transitions (`PENDING` → `COMPLETED`/`FAILED`; `COMPLETED` → `REFUNDED`), rejecting amount/currency/customer mismatches and zero-value fallbacks.
- **Inventory (`inventory-service`):**
  - Unique Redis lock ownership tokens (`crypto.randomUUID()`) + atomic Lua compare-and-delete release.
  - Atomic MongoDB `$expr` / `$inc` stock updates and unique `{ referenceId, productId, type }` `StockMovement` index for idempotent reservations/releases/deductions.
  - Background reservation expiry sweeper (`releaseExpiredReservations`) that skips `PAID`/`SHIPPED`/`DELIVERED` orders.
  - Vendor ownership verification on `replenish` via `PRODUCT_SERVICE_URL`.
- **Orders (`order-service`):**
  - Server-side pricing via `PRODUCT_SERVICE_URL` (`createOrder`), ownership enforcement on `shipOrder`/`cancelOrder`, and strict `ALLOWED_ORDER_TRANSITIONS` state machine.
- **Service-Level Integration Tests:**
  - Added `tests/integration/services_lifecycle.test.ts` exercising the compiled `PaymentController`, `PaymentService`, `WebhookEvent`, `InventoryService`, `InventoryController`, `OrderService`, and `OrderController`.
