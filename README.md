# PixelMart — Digital Product Marketplace (Backend API Server)

The standalone **Express 5 + TypeScript + MongoDB/Mongoose** REST API powering **PixelMart** — handling catalog discovery, cryptographic Better Auth JWT verification, strict 3-role RBAC, MongoDB aggregation analytics, private digital asset storage (**Google Drive API v3**), server-verified dual-gateway payments (**Stripe USD** + **SSLCommerz Bangladesh BDT**), and Gemini AI streaming recommendations.

| Resource | Link |
|---|---|
| **Live API URL** | [https://assignment-10-server-chi-sage.vercel.app](https://assignment-10-server-chi-sage.vercel.app) |
| **Live Frontend URL** | [https://assignment-10-client-sigma.vercel.app](https://assignment-10-client-sigma.vercel.app) |
| **Server Repository** | [muhammadsakib-dev/assignment-10-server](https://github.com/muhammadsakib-dev/assignment-10-server) |
| **Client Repository** | [muhammadsakib-dev/assignment-10-client](https://github.com/muhammadsakib-dev/assignment-10-client) |

---

## Overview & Purpose

This repository runs independently from the Next.js frontend client and acts as the single authoritative boundary for business logic, database access, role-based security, payment verification, and private file delivery. Every response follows a standardized contract:

```ts
// Success
{ success: true, data: T, meta?: PaginationMeta, message?: string }

// Error
{ success: false, message: string, error?: unknown }
```

---

## Mandatory Challenges Coverage (Server Side)

| Challenge | Implementation in `server/` |
|---|---|
| **1. Server-Side Search, Filtering & Sorting** | `src/services/read/public.products.read.service.ts` executes keyword (`name`, `description`, `tags`), category, price range, minimum rating, file type, and sort (`price_asc`, `price_desc`, `newest`, `best_selling`) together on MongoDB (`approved` products only for public). |
| **2. Backend Pagination** | `buildPaginationMeta()` in `src/services/helper.ts` returns `{ totalCount, currentPage, totalPages, pageSize }` across `/api/products`, `/api/buyer/orders`, `/api/seller/products`, `/api/seller/sales`, and Admin list endpoints. |
| **3. MongoDB Aggregation & Indexes** | Dedicated aggregation pipelines drive Buyer, Seller, Admin overviews, category distributions, featured creators, and product rating recalculations; explicit single & compound indexes are defined on all 6 Mongoose schemas. |
| **4. JWT Verification & RBAC Middleware** | `src/middleware/auth.middleware.ts` exposes `verifyToken`, `verifyAdmin`, `verifySeller`, and `verifyBuyer` with full architectural documentation in [docs/AUTH_VERIFICATION.md](./docs/AUTH_VERIFICATION.md). |

---

## Core Capabilities

### Authentication Verification & RBAC
- **Strict Asymmetric JWT / JWKS Verification:** Verifies Better Auth `EdDSA / Ed25519` JWTs via remote JWKS (`/api/auth/jwks`) with a **60-second cached MongoDB `jwks` collection fallback** and trailing-slash issuer normalization (no symmetric `HS256` fallback), avoiding false `401` errors during serverless cold starts while enforcing mandatory HMAC cookie signatures on session cookies.
- **Live Database Role & Block Enforcement:** Every authenticated request resolves the user's current `role` and `accountStatus` from MongoDB. Blocked accounts immediately receive `403 Forbidden` across all protected actions.
- **Admin Governance Safeguards:** Blocks self-demotion/self-blocking and prevents demoting or blocking the last remaining active Admin account.

### Database Collections & Indexes (MongoDB / Mongoose)

| Collection | Responsibility | Key Indexes |
|---|---|---|
| `users` | Profiles, `role`, `accountStatus`, Seller application/verification, Wishlist (shared with Better Auth) | `(role, accountStatus)`, `sellerApplication.status`, `sellerVerification.status`, `createdAt` |
| `categories` | Active marketplace asset categories | `slug` (unique), `isActive` |
| `products` | Digital asset metadata, pricing, private `fileStorageKey`, moderation `status`, stats | Text search index, `(status, categoryId, regularPrice)`, `(status, totalSales)`, `(status, createdAt)`, `(status, averageRating)`, `(status, fileType)`, `(sellerId, status)` |
| `orders` | Order items, pricing/discount snapshot, 90/10 commission split, `paymentStatus` | `(buyerId, createdAt)`, `buyerEmail`, `(items.sellerId, paymentStatus, createdAt)`, `(paymentStatus, orderStatus, createdAt)`, sparse `stripeSessionId` |
| `payments` | Verified Stripe and SSLCommerz payment records (no gateway secrets stored) | `orderId`, `(buyerId, createdAt)`, `(status, createdAt)` |
| `reviews` | Verified purchaser reviews (1 per buyer per product) & moderation state | Unique `(productId, buyerId)`, `(productId, isRemoved, createdAt)`, `(sellerId, isRemoved, rating)`, `(buyerId, createdAt)` |

### Server-Verified Dual-Gateway Payment Lifecycle
- **Stripe (International Cards · USD)** — Powered by `STRIPE_SECRET_KEY` plus optional server-to-server webhook (`STRIPE_WEBHOOK_SECRET`):
  1. **`POST /api/orders/checkout`** (`gateway: "stripe"`) — Recomputes totals strictly from MongoDB, blocks self-purchase/duplicate ownership/blocked sellers, creates a pending order, and starts a Stripe Hosted Checkout session (validating HTTPS thumbnail URLs).
  2. **`POST /api/payments/verify`** & **`POST /api/payments/stripe/webhook`** — Verifies Stripe sessions directly (and via `stripe.webhooks.constructEvent` for server-to-server resilience if the buyer closes the tab), validates buyer ownership, currency, amount, and session binding, and atomically marks the order `paid` / `completed`, records `Payment`, and increments `totalSales`.
  3. **`POST /api/payments/cancel`** — Checks Stripe first so an already-paid order is never accidentally cancelled, attempts to expire open sessions, and transitions pending orders to `cancelled`.
- **SSLCommerz (Bangladesh — bKash, Nagad, Rocket & BD Cards · BDT)** — Powered by `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE`, and `SSLCOMMERZ_USD_TO_BDT_RATE`:
  1. **`POST /api/orders/checkout`** (`gateway: "sslcommerz"`) — Converts authoritative USD order total to BDT, creates a pending order, and initiates a hosted SSLCommerz v4 session (`sandbox.sslcommerz.com` or `securepay.sslcommerz.com`) with HMAC-signed callback tokens.
  2. **`POST/GET /api/payments/sslcommerz/success | fail | cancel` & `POST /api/payments/sslcommerz/ipn`** — Scoped `urlencoded` callback routes exempt from browser CORS; performs strict **server-to-server validation** via SSLCommerz's `validationserverAPI.php` (`status`, `tran_id`, `value_a`, currency, amount) on success/IPN and verifies HMAC callback tokens (`cb_token`/`value_c`) before mutating order states on fail/cancel callbacks.
- **Authenticated Gateway Availability (`GET /api/payments/gateways`)** — Protected by `verifyToken`; exposes non-sensitive readiness flags (`enabled`, `mode`, `currency`, `usdToBdtRate`) for the dedicated `/payment` page.

### Private Digital Asset Vault (Google Drive API v3)
- **Upload Validation (`multer` + `validateUploadedDigitalFile`):** Stages uploads temporarily in an OS private temp directory (`0o700`), checks allowed extensions, blocks dangerous inner extensions (`.exe`, `.sh`, `.js`, `.php`, etc.), and verifies binary magic-byte / safe-SVG / full JSON signatures up to 50 MB before uploading a single byte to Google Drive.
- **Zero-Dependency Private Drive Vault (`src/config/googleDrive.ts` + `src/services/storage.service.ts`):** Authenticates via OAuth 2.0 Refresh Token (`https://www.googleapis.com/auth/drive.file` least-privilege scope), auto-creates/reuses a private **`PixelMart Private Vault`** folder in your Google Drive (or uses an optional `GOOGLE_DRIVE_FOLDER_ID`), stores files strictly private (`gdrive/<fileId>.<ext>`), and removes temporary staging files immediately.
- **Authorized Streaming & Auto-Cleanup on Rejection:** Buyer downloads (`/api/buyer/orders/:orderId/download/:productId`) require verified `paid` ownership and stream directly from Google Drive through Express with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and `Cache-Control: private, no-store` (no Google Drive links or IDs are ever exposed). When an Admin **rejects** an unsold pending product (or rejects a replacement edit), the rejected file is permanently deleted from Google Drive immediately; approved files owned by existing paid buyers remain protected.

### Gemini AI Product Discovery
- **`POST /api/ai/recommendations`** — Structured JSON product recommendations grounded strictly in approved catalog items.
- **`POST /api/ai/recommendations/stream`** — Real-time Server-Sent Events (SSE) chat & recommendation stream using `@google/genai` with abort handling and rate limiting.

### Security & Operational Reliability
- Strict Zod validation on startup environment variables, params, queries, and bodies.
- Explicit `CLIENT_URL` comma-separated CORS origin allowlist (never `*` with credentials).
- Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `CSP`, `Permissions-Policy`, `CORP`, production `HSTS`).
- Structured JSON logging via `pino`, centralized error middleware (no stack leaks), in-memory rate limiting, and graceful shutdown (`SIGINT` / `SIGTERM`).

---

## API Routes Overview

All routes are mounted under `/api`:

| Group | Method | Endpoint | Access |
|---|---|---|---|
| **Health** | `GET` | `/api/health` | Public |
| **Payment Gateways** | `GET` | `/api/payments/gateways` | Authenticated (`verifyToken`) |
| | `POST` | `/api/payments/stripe/webhook` | Stripe Webhook *(HMAC-verified)* |
| | `POST` / `GET` | `/api/payments/sslcommerz/success`, `/api/payments/sslcommerz/fail`, `/api/payments/sslcommerz/cancel` | SSLCommerz Callback *(server/HMAC-verified)* |
| | `POST` | `/api/payments/sslcommerz/ipn` | SSLCommerz IPN *(server/HMAC-verified)* |
| **Public Catalog** | `GET` | `/api/categories` | Public |
| | `GET` | `/api/products`, `/api/products/featured`, `/api/products/trending`, `/api/products/recent`, `/api/products/suggestions`, `/api/products/:id` | Public |
| | `GET` | `/api/creators/featured`, `/api/creators/:id`, `/api/reviews/featured` | Public |
| **AI Discovery** | `POST` | `/api/ai/recommendations`, `/api/ai/recommendations/stream` | Public *(rate-limited)* |
| **Authenticated User** | `GET` / `PATCH` | `/api/users/me` | Authenticated (`verifyToken`) |
| | `GET` | `/api/seller-applications/me` | Authenticated |
| | `POST` | `/api/seller-applications` | Buyer |
| **Buyer & Checkout** | `GET` | `/api/buyer/overview`, `/api/buyer/orders`, `/api/buyer/orders/by-number/:orderNumber`, `/api/buyer/orders/:orderId`, `/api/buyer/orders/:orderId/download/:productId`, `/api/buyer/reviews`, `/api/buyer/wishlist` | Buyer |
| | `POST` | `/api/buyer/wishlist/:id`, `/api/orders/checkout`, `/api/payments/verify`, `/api/payments/cancel`, `/api/reviews` | Buyer |
| | `PATCH` / `DELETE` | `/api/reviews/:id` | Buyer *(owner)* |
| **Seller** | `GET` | `/api/seller/overview`, `/api/seller/products`, `/api/seller/sales`, `/api/seller/earnings`, `/api/seller/reviews` | Seller |
| | `POST` | `/api/seller/products` *(multipart)*, `/api/seller/verification` | Seller |
| | `PATCH` / `DELETE` | `/api/seller/products/:id` | Seller *(owner)* |
| **Admin** | `GET` | `/api/admin/overview`, `/api/admin/users`, `/api/admin/users/:id`, `/api/admin/seller-applications`, `/api/admin/seller-verifications`, `/api/admin/products`, `/api/admin/orders`, `/api/admin/payments`, `/api/admin/reviews` | Admin |
| | `POST` | `/api/admin/categories` | Admin |
| | `PATCH` | `/api/admin/users/:id/role`, `/api/admin/users/:id/status`, `/api/admin/seller-applications/:userId`, `/api/admin/seller-verifications/:userId`, `/api/admin/products/:id/status`, `/api/admin/categories/:id` | Admin |
| | `DELETE` | `/api/admin/products/:id`, `/api/admin/reviews/:id` | Admin |

---

## Tech Stack & npm Packages

### Dependencies

| Package | Version | Purpose |
|---|---|---|
| `express` | `^5.3.0` | HTTP server and modular REST API routing |
| `mongoose` | `^9.13.6` | MongoDB ODM, schemas, indexes, and aggregations |
| `jose` | `^6.3.1` | Cryptographic JWT / JWKS verification |
| `better-auth` | `^1.7.30` | Shared authentication alignment and types |
| `zod` | `^4.6.7` | Request and startup environment validation |
| `cors` | `^2.8.6` | Multi-origin Cross-Origin Resource Sharing middleware |
| `multer` | `^2.5.0` | Multipart digital asset upload handling |
| `pino` | `^10.4.0` | Structured JSON application and request logging |
| `dotenv` | `^18.0.10` | Loads environment variables from `.env` |
| `stripe` | `^23.3.0` | Stripe Hosted Checkout and session verification SDK |
| `@google/genai` | `^3.10.0` | Official Google Gemini SDK for AI recommendations & streaming |

### DevDependencies

| Package | Version | Purpose |
|---|---|---|
| `typescript` | `^7.0.2` | Strict TypeScript compiler (`tsc`) |
| `tsx` | `^4.23.16` | TypeScript runtime watcher and script runner |
| `@types/node` | `^26.6.12` | Node.js TypeScript definitions |
| `@types/express` | `^5.0.6` | Express TypeScript definitions |
| `@types/cors` | `^2.8.19` | CORS TypeScript definitions |
| `@types/multer` | `^2.3.0` | Multer TypeScript definitions |

---

## Modular Directory Structure

```text
server/
├── docs/
│   └── AUTH_VERIFICATION.md        # Better Auth JWT + Express RBAC verification guide
├── package.json
└── src/
    ├── config/
    │   ├── db.ts                   # MongoDB connection & graceful disconnect
    │   ├── env.ts                  # Zod-validated environment config & flags
    │   ├── logger.ts               # Structured Pino logger
    │   ├── googleDrive.ts          # Zero-dependency Google Drive API v3 OAuth client
    │   ├── sslcommerz.ts           # SSLCommerz v4 init & validation API client
    │   └── stripe.ts               # Singleton Stripe SDK client (STRIPE_SECRET_KEY)
    ├── middleware/                 # auth, error, rateLimit, upload, validate
    ├── models/                     # user, category, product, order, payment, review
    ├── routes/
    │   ├── index.ts                # Pure barrel exports
    │   ├── router.ts               # Unified /api router aggregator
    │   ├── schemas.ts              # Zod request validation schemas
    │   ├── get/                    # public, buyer, seller, admin GET routes + barrel
    │   ├── post/                   # public, buyer, seller, admin POST routes + barrel
    │   ├── patch/                  # user, seller, admin PATCH routes + barrel
    │   └── delete/                 # buyer, seller, admin DELETE routes + barrel
    ├── services/
    │   ├── helper.ts               # Shared utilities (pagination, pricing split, slugify)
    │   ├── storage.service.ts      # Private Google Drive upload, streaming & deletion service
    │   ├── create/                 # Order (shared/Stripe/SSLCommerz), product, review, seller, AI & stream services
    │   ├── read/                   # Public catalog/creators, buyer, seller, admin read & aggregation
    │   ├── update/                 # Product, review, and user governance updates
    │   └── delete/                 # Archive-safe product & review deletion
    ├── types/                      # Self-contained backend TypeScript domain types
    ├── app.ts                      # Express app, CORS, security headers, rate limit, routes
    ├── server.ts                   # Server bootstrap & graceful shutdown
    └── seed.ts                     # Admin role promotion utility (SEED_ADMIN_EMAIL)
```

---

## Environment Variables Setup

Create `server/.env` using the minimal production-ready set below. During local development (`npm run dev`), `src/config/env.ts` automatically resolves `CLIENT_URL` (`http://localhost:3000`), `SERVER_URL` (`http://localhost:5000`), and `PORT` (`5000`). In both dev and prod, `BETTER_AUTH_URL` and all three `PAYMENT_*_URL` redirects are auto-derived from `CLIENT_URL`, and `AI_MODEL` (`gemma-4-26b-a4b-it`), `SSLCOMMERZ_IS_LIVE` (`false`), and `SSLCOMMERZ_USD_TO_BDT_RATE` (`120`) default cleanly in code (optional platform overrides still supported).

```env
# Core (Required)
CLIENT_URL=https://assignment-10-client-sigma.vercel.app
SERVER_URL=https://assignment-10-server-chi-sage.vercel.app
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/pixelmart?retryWrites=true&w=majority
BETTER_AUTH_SECRET=your_better_auth_secret_min_32_chars_matching_client

# Private Digital Asset Storage (Google Drive API v3)
GOOGLE_DRIVE_CLIENT_ID=your_google_oauth_client_id
GOOGLE_DRIVE_CLIENT_SECRET=your_google_oauth_client_secret
GOOGLE_DRIVE_REFRESH_TOKEN=your_google_drive_refresh_token

# Integrations (Optional until enabled)
STRIPE_SECRET_KEY=sk_test_your_stripe_secret_key
SSLCOMMERZ_STORE_ID=your_sslcommerz_store_id
SSLCOMMERZ_STORE_PASSWORD=your_sslcommerz_store_password
GEMINI_API_KEY=your_gemini_api_key
```

---

## Getting Started & Scripts

### Prerequisites
- **Node.js** `20+` and **npm**
- **MongoDB** cluster (Atlas or local) shared with `client/`
- **Stripe** secret key (`sk_test_...` or `sk_live_...`) for checkout flows
- **Google Gemini API key** for AI discovery endpoints

### Local Setup

```bash
# 1. Install dependencies
npm install

# 2. Configure server/.env (see Environment Variables Setup above)

# 3. Run in development mode with hot reload
npm run dev
```

### Available Scripts

| Script | Command | Description |
|---|---|---|
| `dev` | `tsx watch src/server.ts` | Start Express API server with hot reload |
| `typecheck` | `tsc --noEmit` | Run strict TypeScript type checks without emitting files |
| `build` | `tsc` | Compile TypeScript source to `dist/` |
| `start` | `node dist/server.js` | Run compiled production server |
| `seed` | `tsx src/seed.ts` | Promote an existing registered user to Admin via `SEED_ADMIN_EMAIL` |

---

## Production Deployment Checklist (Vercel Serverless / Render / Railway)

This backend supports both **Vercel Serverless** (zero-config Express via `export default app` in `src/app.ts` and `src/server.ts`) and persistent Node.js hosts (**Render / Railway**):

1. **Runtime & Build:**
   - **Vercel:** Zero-config Express automatically detects `src/app.ts` / `src/server.ts` (`export default app`) and runs `npm run build` (`tsc`). Do not add legacy `builds`/`routes` in `vercel.json`.
   - **Render / Railway:** Set **Build Command** to `npm run build` and **Start Command** to `npm run start`.
2. **Environment Variables:** Configure the minimal Production env vars (`CLIENT_URL`, `SERVER_URL`, `MONGODB_URI`, `BETTER_AUTH_SECRET`, plus optional `STRIPE_SECRET_KEY`, `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `GEMINI_API_KEY`). On Vercel, `SERVER_URL` falls back safely to `https://$VERCEL_PROJECT_PRODUCTION_URL` / `https://$VERCEL_URL` if omitted; setting it explicitly is still recommended.
3. **Origins & Secrets:** Ensure `CLIENT_URL` contains your exact deployed HTTPS frontend origin (comma-separated if multiple) — `BETTER_AUTH_URL` and all `PAYMENT_*_URL` redirects derive automatically from the first origin. `BETTER_AUTH_SECRET` and `MONGODB_URI` must match the Vercel client environment **exactly**.
4. **MongoDB Atlas Network Access:** Whitelist `0.0.0.0/0` (or platform egress IPs) in MongoDB Atlas so serverless functions and hosted containers can connect.
5. **Private Digital Asset Storage (Google Drive):** Configure `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`, and `GOOGLE_DRIVE_REFRESH_TOKEN` (scoped to `https://www.googleapis.com/auth/drive.file`). Multer stages uploads briefly in `/tmp/pixelmart-staging` (`0o700`), validates file signatures, uploads to your private **`PixelMart Private Vault`** folder in Google Drive, and removes the temp file immediately. Rejected unsold products automatically delete their files from Google Drive.
   - **Platform Upload Limit:** Vercel Serverless enforces a **4.5 MB** request-body limit; use **Render / Railway** if you need up to **50 MB** uploads through Express.
6. **Health Check:** Confirm `GET /api/health` returns `{ success: true, data: { status: "healthy", database: "connected" } }` after deploy.
