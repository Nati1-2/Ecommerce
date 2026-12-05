# 🛍️ Nati. — Enterprise Multi-Vendor E-Commerce Microservices Platform

> **A production-hardened multi-vendor e-commerce platform built with Next.js 15 (App Router), React 19, TypeScript, 10 decoupled Express microservices, MongoDB, Redis Redlock, RabbitMQ, and Stripe.**

[![Next.js](https://img.shields.io/badge/Next.js-15.x-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.0-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![TailwindCSS](https://img.shields.io/badge/Tailwind_CSS-3.4-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)
[![Node.js](https://img.shields.io/badge/Node.js-22_LTS-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express.js](https://img.shields.io/badge/Express.js-4.x-black?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-7%2F8-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Redis](https://img.shields.io/badge/Redis-Redlock-DC382D?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io/)
[![RabbitMQ](https://img.shields.io/badge/RabbitMQ-AMQP-FF6600?style=for-the-badge&logo=rabbitmq&logoColor=white)](https://www.rabbitmq.com/)
[![Stripe](https://img.shields.io/badge/Stripe-Payments-635BFF?style=for-the-badge&logo=stripe&logoColor=white)](https://stripe.com/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)
[![Terraform](https://img.shields.io/badge/Terraform-IaC-7B42BC?style=for-the-badge&logo=terraform&logoColor=white)](https://www.terraform.io/)
[![Playwright](https://img.shields.io/badge/Playwright-E2E-2EAD33?style=for-the-badge&logo=playwright&logoColor=white)](https://playwright.dev/)
[![License](https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge)](LICENSE)

---

## 🎯 Recruiter & Engineering Summary (30-Second Overview)

**Nati.** is an end-to-end distributed commerce platform engineered to solve real-world production challenges: **flash-sale race conditions**, **payment tampering**, **cross-tenant privilege escalation**, and **mobile-first performance**.

### What This Project Demonstrates
| Engineering Area | Implementation in This Repository |
| :--- | :--- |
| **Distributed Systems** | 10 domain microservices + API Gateway + `@ecom/shared` contracts communicating asynchronously via **RabbitMQ** (`ecommerce_events` topic exchange). |
| **Concurrency Control** | **Redis Redlock** with unique lock ownership tokens and atomic **Lua script release** (`inventory-service`) + atomic MongoDB `findOneAndUpdate` transitions (`order-service`) to prevent overselling and state races. |
| **Financial Integrity** | **Server-authoritative pricing** (`OrderService` fetches live prices from `ProductService`), Stripe raw-body webhook signature verification, underpayment detection, and `WebhookEvent` idempotency. |
| **Defense-in-Depth Security** | Dual-token JWT rotation (15m access / 7d refresh), fail-closed revocation checks, Gateway ingress `x-user-*` header stripping, CSP with per-request nonces, strict RBAC/IDOR guards, and production fail-closed secret checks across all services. |
| **Frontend Architecture** | **Next.js 15 App Router** + **React 19** + **Zustand** + **TanStack React Query v5**, mobile-first 320px+ UI, and dynamic code-splitting (`next/dynamic`). |
| **Quality & DevOps** | 50+ automated unit/integration/security tests (`node --test` + Jest), Playwright E2E, k6 load tests, Terraform IaC, and GitHub Actions CI/CD & security pipelines. |

---

## 📑 Table of Contents

- [Visual Showcase](#-visual-showcase)
- [System Architecture & Topology](#-system-architecture--topology)
- [Core Engineering Deep Dives](#-core-engineering-deep-dives)
- [Comprehensive Feature Matrix](#-comprehensive-feature-matrix)
- [Project Directory Structure](#-project-directory-structure)
- [Quick Start & Local Setup](#-quick-start--local-setup)
- [Environment Variables](#-environment-variables)
- [Testing & Quality Assurance](#-testing--quality-assurance)
- [CI/CD & Cloud Deployment](#-cicd--cloud-deployment)
- [Architectural Decision Records (ADRs) & Docs](#-architectural-decision-records-adrs--docs)
- [License & Contact](#-license--contact)

---

## 📸 Visual Showcase

| Desktop Storefront Experience | Mobile 320px Zero-Shift Responsive View |
| :---: | :---: |
| [![Desktop Storefront View](docs/screenshots/desktop-storefront.jpg)](docs/screenshots/desktop-storefront.jpg) | [![Mobile Responsive View](docs/screenshots/mobile-view.jpg)](docs/screenshots/mobile-view.jpg) |
| *Dynamic catalog, interactive variant matrices, and slide-over cart drawer.* | *Fluid 320px–480px layout with no horizontal overflow and touch-friendly targets.* |

| Super Admin Telemetry Mesh (`/admin`) | Seller Vendor Portal (`/vendor`) |
| :---: | :---: |
| [![Super Admin Dashboard](docs/screenshots/admin-dashboard.jpg)](docs/screenshots/admin-dashboard.jpg) | [![Seller Vendor Portal](docs/screenshots/vendor-portal.jpg)](docs/screenshots/vendor-portal.jpg) |
| *Live platform telemetry, GMV metrics, active users, and microservice health.* | *Multi-variant SKU stock adjustments, product catalog uploads, and order dispatch.* |

---

## 🏗️ System Architecture & Topology

### High-Level Architecture

```mermaid
graph TD
    Client["Next.js 15 App Router Frontend (:3000)"] -->|HTTPS / REST| Gateway["Express API Gateway (:8000)"]
    Client -->|WebSockets / Socket.IO| NotificationService["Notification Service (:8008)"]

    Gateway -->|/api/v1/auth| AuthService["Auth Service (:8001)"]
    Gateway -->|/api/v1/users| UserService["User Service (:8002)"]
    Gateway -->|/api/v1/products| ProductService["Product Service (:8003)"]
    Gateway -->|/api/v1/vendors & /admin/vendors| VendorService["Vendor Service (:8004)"]
    Gateway -->|/api/v1/cart| CartService["Cart Service (:8005)"]
    Gateway -->|/api/v1/orders| OrderService["Order Service (:8006)"]
    Gateway -->|/api/v1/payments| PaymentService["Payment Service (:8007)"]
    Gateway -->|/api/v1/notifications| NotificationService
    Gateway -->|/api/v1/analytics| AnalyticsService["Analytics Service (:8009)"]
    Gateway -->|/api/v1/inventory| InventoryService["Inventory Service (:8011)"]

    AuthService -.-> AuthDB[(MongoDB: auth_db)]
    UserService -.-> UserDB[(MongoDB: user_db)]
    ProductService -.-> ProductDB[(MongoDB: product_db)]
    VendorService -.-> VendorDB[(MongoDB: vendor_db)]
    CartService -.-> RedisCart[(Redis: Cart Sessions)]
    OrderService -.-> OrderDB[(MongoDB: order_db)]
    PaymentService -.-> PayDB[(MongoDB: payment_db)]
    InventoryService -.-> InvDB[(MongoDB: inventory_db)]
    InventoryService -.-> Redlock[(Redis: Redlock Locks)]
    AnalyticsService -.-> AnalyticsDB[(MongoDB: analytics_db)]

    subgraph Event Broker
        RabbitMQ["RabbitMQ AMQP Broker (Topic Exchange: ecommerce_events)"]
    end

    AuthService <==> RabbitMQ
    ProductService <==> RabbitMQ
    OrderService <==> RabbitMQ
    PaymentService <==> RabbitMQ
    InventoryService <==> RabbitMQ
    NotificationService <==> RabbitMQ
    AnalyticsService <==> RabbitMQ
```

### Microservices Catalog & Port Allocation

| Service | Port | Persistence | Core Responsibilities |
| :--- | :---: | :--- | :--- |
| **API Gateway** | `8000` | In-Memory Rate Limiter | Reverse proxy, Helmet, CORS whitelist, `trust proxy`, JWT verification, header stripping |
| **Auth Service** | `8001` | MongoDB (`auth_db`) | Registration, bcryptjs hashing, JWT access/refresh rotation, token revocation |
| **User Service** | `8002` | MongoDB (`user_db`) | Customer profiles, address book, security settings |
| **Product Service** | `8003` | MongoDB (`product_db`) | Product catalog, category taxonomy, variant matrices, ratings & reviews |
| **Vendor Service** | `8004` | MongoDB (`vendor_db`) | Seller onboarding, KYC approval queue, store management, commission calculations |
| **Cart Service** | `8005` | Redis | Low-latency cart sessions and guest-to-user cart merging |
| **Order Service** | `8006` | MongoDB (`order_db`) | Server-authoritative pricing, order state machine, checkout lifecycle |
| **Payment Service** | `8007` | MongoDB (`payment_db`) | Stripe PaymentIntents, raw-buffer webhook verification, idempotent `WebhookEvent` log |
| **Notification Service** | `8008` | Socket.IO | Real-time order/payment WebSocket notifications & alerts |
| **Analytics Service** | `8009` | MongoDB (`analytics_db`) | GMV aggregation, active visitor telemetry, health metrics |
| **Inventory Service** | `8011` | MongoDB + Redis | SKU stock reservations, expiry sweeps, Redis Redlock concurrency control |
| **Shared (`@ecom/shared`)** | `—` | TypeScript Package | `CustomError` hierarchy, event contracts, shared security/token verification utilities |

---

## ⚙️ Core Engineering Deep Dives

### 1. Checkout, Inventory Reservation & Payment Flow

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant OrderSvc as Order Service (:8006)
    participant RabbitMQ as RabbitMQ (ecommerce_events)
    participant InvSvc as Inventory Service (:8011)
    participant PaySvc as Payment Service (:8007)
    participant NotifSvc as Notification Service (:8008)

    Customer->>OrderSvc: POST /api/v1/orders
    OrderSvc->>OrderSvc: Fetch authoritative prices from Product Service
    OrderSvc->>RabbitMQ: Publish "order.created"

    par Reserve Stock
        RabbitMQ->>InvSvc: Consume "order.created"
        InvSvc->>InvSvc: Acquire Redis Redlock (unique token + TTL) & reserve SKU
        InvSvc->>RabbitMQ: Publish "stock.updated"
    and Notify Customer
        RabbitMQ->>NotifSvc: Consume "order.created"
        NotifSvc-->>Customer: Socket.IO Push ("Order Received")
    end

    Customer->>PaySvc: Stripe Webhook (raw buffer + stripe-signature)
    PaySvc->>PaySvc: Verify signature & deduplicate via WebhookEvent
    PaySvc->>RabbitMQ: Publish "payment.completed"

    par Finalize Order & Stock
        RabbitMQ->>OrderSvc: Transition Order -> PAID
        RabbitMQ->>InvSvc: Commit reserved stock & release lock via Lua
        RabbitMQ->>NotifSvc: Push "Payment Confirmed"
    end
```

### 2. Security & Integrity Controls
- **Zero-Trust Ingress (`backend/api-gateway/src/index.ts`)**: Strips any client-supplied `x-user-id`, `x-user-email`, and `x-user-role` headers on ingress before verifying the JWT and injecting trusted identity headers.
- **Tiered Rate Limiting & CORS**: Global ingress limiter (100 req / 15m per IP) + strict auth limiter (10 req / 15m per IP on `/api/v1/auth/login` and `/register`) with `app.set('trust proxy', 1)` and `ALLOWED_ORIGINS` whitelisting.
- **Fail-Closed Token & Secret Enforcement**: Revocation checks fail closed when the revocation store is unavailable; all backend microservices and Next.js edge/server routes fail closed in production if `JWT_ACCESS_SECRET` / `JWT_SECRET` (< 32 chars) or `CRON_SECRET` is missing.
- **Edge & API Route Hardening**: Per-request cryptographic CSP nonces (`frontend/src/middleware.ts`), `HttpOnly` session cookies, timing-safe secret comparisons (`crypto.timingSafeEqual`), open-redirect prevention on login, current-password verification on password updates, and strict `ADMIN` / owner scoping on activity telemetry, metrics, reviews, and notifications.
- **Server-Authoritative Pricing & Webhook Idempotency**: `OrderService` ignores client-supplied item prices and totals, recomputing subtotals, shipping, and tax from `ProductService`. `PaymentService` persists `stripeEventId` in `WebhookEvent` (`PROCESSING` / `PROCESSED` / `FAILED`) to guarantee idempotent processing and safe retries.

### 3. API Gateway Surface Overview
| Domain | Base Route | Key Capabilities |
| :--- | :--- | :--- |
| **Auth** | `/api/v1/auth` | Register, login, refresh token rotation, logout, password reset |
| **Users** | `/api/v1/users` | Profile CRUD, address book, password & session security |
| **Products** | `/api/v1/products` | Faceted catalog search, categories, variant matrices, reviews |
| **Vendors** | `/api/v1/vendors` | Seller onboarding, KYC status, storefront profiles, admin moderation |
| **Cart** | `/api/v1/cart` | Redis-backed cart sessions and guest-to-user cart merge |
| **Orders** | `/api/v1/orders` | Authoritative checkout, order lifecycle, tracking, cancellations |
| **Payments** | `/api/v1/payments` | Stripe PaymentIntents, Checkout Sessions, raw-body webhooks, refunds |
| **Inventory** | `/api/v1/inventory` | Stock lookup, Redlock reservations, vendor replenishment |
| **Analytics** | `/api/v1/analytics` | Admin platform GMV/revenue telemetry & vendor-scoped metrics |
| **Notifications** | `/api/v1/notifications` | Real-time Socket.IO alerts and owner-scoped read-state updates |

---

## 🎯 Comprehensive Feature Matrix

- **Customer Storefront (`/`)**: Multi-device responsive layout (320px+ mobile to 4K), dynamic variant matrices (color/storage/size), faceted search & filters, persistent Zustand cart & wishlist, multi-step Stripe Elements checkout, order tracking, and PDF receipts.
- **Seller Vendor Portal (`/vendor`)**: KYC onboarding workflow, multi-variant SKU & inventory management, order fulfillment state transitions (`PENDING` → `PAID` → `SHIPPED` → `DELIVERED`), commission tracking, and customer review replies.
- **Super Admin Telemetry Center (`/admin`)**: Real-time GMV & revenue analytics, live device/activity monitor (`/admin/devices`), microservice health probes, product moderation queue, seller approval workflow, and RBAC user management.

---

## 📁 Project Directory Structure

```text
Ecommerce/
├── .github/workflows/          # CI/CD, security scanning & deploy pipelines
├── backend/
│   ├── api-gateway/            # Express ingress proxy, Helmet, CORS, rate-limiting (:8000)
│   ├── shared/                 # @ecom/shared (errors, events, security, middlewares)
│   ├── services/               # 10 isolated domain microservices (:8001–:8011)
│   └── package.json            # Backend npm workspaces
├── frontend/                   # Next.js 15 App Router + React 19 + Tailwind CSS
│   ├── src/app/                # Storefront, /vendor, /admin, and Next.js API routes
│   ├── src/components/         # Modular UI primitives & feature components
│   ├── src/store/              # Zustand state stores
│   └── src/services/           # Typed API clients & Stripe helpers
├── docs/                       # System architecture, API, security & ADR docs (ADR-001..008)
├── infra/terraform/production/ # Terraform IaC for MongoDB Atlas & cloud provisioning
├── load-tests/ & performance/  # k6 load & stress test suites
├── scripts/                    # dev-backend.js runner & seed-admin.mjs
├── tests/                      # Unit, integration, security & Playwright E2E suites
├── docker-compose.yml          # Local MongoDB 7, Redis 7 & RabbitMQ 3.13 infrastructure
├── render.yaml                 # Render backend deployment blueprint
└── vercel.json                 # Vercel frontend deployment configuration
```

---

## 🚀 Quick Start & Local Setup

### Prerequisites
- **Node.js** `>= 20.0.0` (`22.x LTS` recommended for `--experimental-strip-types` test execution)
- **npm** `>= 10.0.0`
- **Docker & Docker Compose** (for MongoDB, Redis, and RabbitMQ)

### 1. Clone & Start Backing Infrastructure
```bash
git clone https://github.com/Nati1-2/Ecommerce.git
cd Ecommerce

# Start MongoDB 7, Redis 7, and RabbitMQ 3.13 (Management UI on :15672)
docker compose up -d
```

### 2. Install Dependencies & Build Backend Services
```bash
# Install frontend and backend workspace dependencies
npm ci --prefix frontend
npm ci --prefix backend

# Compile @ecom/shared, API Gateway, and all 10 microservices
npm run build:services --prefix backend
```

### 3. Configure Environment & Seed Admin
Copy `.env.example` to `.env` (and configure `frontend/.env.local`), then optionally seed an initial admin user:
```bash
cp .env.example .env
node scripts/seed-admin.mjs
```

### 4. Run Development Servers
```bash
# Terminal 1: Start API Gateway + all 10 microservices
npm run dev:backend

# Terminal 2: Start Next.js 15 frontend
npm run dev:frontend
```
- **Storefront**: `http://localhost:3000`
- **Seller Portal**: `http://localhost:3000/vendor`
- **Admin Telemetry**: `http://localhost:3000/admin`
- **API Gateway**: `http://localhost:8000/health`

---

## ⚙️ Environment Variables

See [`.env.example`](.env.example) for the complete template. Key variables:

| Variable | Scope | Description |
| :--- | :--- | :--- |
| `MONGODB_URI` | Backend / Edge | MongoDB connection string |
| `JWT_ACCESS_SECRET` | Backend / Edge | 32+ char secret for 15-minute access tokens |
| `JWT_REFRESH_SECRET` | Backend / Edge | Distinct 32+ char secret for 7-day refresh tokens |
| `REDIS_URL` | Backend | Redis connection URL (Redlock & Cart sessions) |
| `RABBITMQ_URL` | Backend | RabbitMQ AMQP connection URL |
| `STRIPE_SECRET_KEY` | Backend | Stripe server secret key |
| `STRIPE_WEBHOOK_SECRET` | Backend | Stripe webhook signing secret (`whsec_...`) |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Frontend | Stripe publishable key (`pk_test_...`) |
| `NEXT_PUBLIC_API_URL` | Frontend | API Gateway or Next.js API base URL |
| `ALLOWED_ORIGINS` | Gateway | Comma-separated CORS origin whitelist |

---

## 🧪 Testing & Quality Assurance

The repository includes multi-layered automated verification:

```bash
# 1. Root Unit, Integration & Security Suites (Node.js native test runner)
npm test

# 2. Backend Microservice Jest Suites
npm run test --workspace=services/auth-service --prefix backend
npm run test --workspace=services/user-service --prefix backend
npm run test --workspace=services/product-service --prefix backend
npm run test --workspace=services/vendor-service --prefix backend

# 3. TypeScript & Linting
npm run build:services --prefix backend
npx tsc --noEmit --project frontend/tsconfig.json
npm run lint --prefix frontend

# 4. Production Frontend Build
npm run build --prefix frontend

# 5. Playwright End-to-End & k6 Load Tests
npx playwright test
k6 run load-tests/k6-load-test.js
```

---

## ☁️ CI/CD & Cloud Deployment

- **GitHub Actions (`.github/workflows/`)**:
  - `ci.yml` — Backend compilation, unit/integration/security tests, frontend TypeScript & ESLint checks, secret scanning, and production build.
  - `backend-ci-cd.yml` / `frontend-ci-cd.yml` — Path-scoped service & UI pipelines with `npm audit --audit-level=high`.
  - `ci-security.yml` — Security & dependency vulnerability gate.
  - `deploy.yml` — Automated release deployment pipeline.
- **Cloud Blueprints**: `vercel.json` (Frontend Edge deployment), `render.yaml` (Backend services), and `infra/terraform/production/main.tf` (MongoDB Atlas IaC).

---

## 📚 Architectural Decision Records (ADRs) & Docs

| Resource | Description |
| :--- | :--- |
| [ADR-001](docs/adr/ADR-001-database-architecture.md) | Database-per-Service Architecture |
| [ADR-002](docs/adr/ADR-002-event-architecture.md) | RabbitMQ AMQP Topic Exchange |
| [ADR-003](docs/adr/ADR-003-service-boundaries.md) | Domain-Driven Service Boundaries |
| [ADR-004](docs/adr/ADR-004-infrastructure-decisions.md) | Containerized Monorepo Deployment |
| [ADR-005](docs/adr/ADR-005-database-selection.md) | MongoDB & Redis Storage Selection |
| [ADR-006](docs/adr/ADR-006-modular-monolith.md) | Decoupled Microservices in Monorepo |
| [ADR-007](docs/adr/ADR-007-event-architecture.md) | Transactional Outbox Pattern |
| [ADR-008](docs/adr/ADR-008-caching-strategy.md) | Multi-Tier Redis Caching Strategy |
| [`docs/`](docs/) | Full guides: `ARCHITECTURE.md`, `API.md`, `DATABASE.md`, `SECURITY.md`, `TESTING.md`, `DEPLOYMENT.md` |

---

## 📄 License & Contact

Licensed under the **MIT License** — see [`LICENSE`](LICENSE).

**Nati** — *Full-Stack & Distributed Systems Engineer*  
- **GitHub**: [@Nati1-2](https://github.com/Nati1-2)  
- **Repository**: [github.com/Nati1-2/Ecommerce](https://github.com/Nati1-2/Ecommerce)  
- **Email**: [natnaelsolomon571@gmail.com](mailto:natnaelsolomon571@gmail.com)
