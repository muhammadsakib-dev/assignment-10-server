# PixelMart — Digital Product Marketplace (Backend API Server)

**Live API URL:** `https://your-pixelmart-api.onrender.com` *(replace after production deployment)*  
**Server Repository:** [assignment-10-server](https://github.com/muhammadsakib-dev/assignment-10-server)  
**Client Repository:** [assignment-10-client](https://github.com/muhammadsakib-dev/assignment-10-client)

---

## Overview & Purpose

This repository houses the independent **Express 5 + TypeScript + MongoDB/Mongoose** backend REST API for **PixelMart**, a multi-vendor digital product marketplace.

It handles database persistence, cryptographic verification of Better Auth `EdDSA / Ed25519` JWTs, role-based access control (`buyer`, `seller`, `admin`), MongoDB aggregation analytics, server-side search/filtering/sorting/pagination, private digital product file storage and authorized delivery, Seller & Product moderation workflows, server-verified Stripe Checkout payments, and Gemini AI recommendation endpoints.

---

## Key Features

### Authentication Verification & Role-Based Access Control (RBAC)
- **Better Auth JWT / JWKS Verification:** Verifies short-lived `EdDSA` tokens issued by the Next.js Better Auth instance against remote JWKS with a cached MongoDB `jwks` collection fallback (and trailing-slash issuer normalization) using `jose`, followed by a live MongoDB user lookup to enforce real-time `role` and `accountStatus` (see [AUTH_VERIFICATION.md](./docs/AUTH_VERIFICATION.md)).
- **Reusable Security Middleware:** `verifyToken`, `verifyAdmin`, `verifySeller`, `verifyBuyer`, and service-level ownership verification ensure users cannot escalate privileges or access private resources belonging to other users.
- **Immediate Block Enforcement:** Blocking an account immediately invalidates authenticated operations across downloads, checkout, uploads, and dashboard routes.
- **Admin Safeguards:** Prevents self-demotion/self-blocking and blocks removal or demotion of the last active Admin account.

### Database Optimization & MongoDB Aggregation Pipelines
- **6-Collection Mongoose Schema Design:** `users`, `categories`, `products`, `orders`, `payments`, and `reviews` with explicit query and compound indexes across frequently filtered/sorted fields.
- **Server-Side Aggregation Pipelines:** Computes Buyer overview KPIs, Seller monthly sales/revenue metrics (with 90% creator earnings / 10% platform commission split), category distributions, and Admin platform revenue/registration charts dynamically in MongoDB.

### Server-Side Search, Filtering, Sorting & Pagination
- **Catalog Exploration (`/api/products`):** Combines keyword search (`q`), category ID/slug, price range (`minPrice` / `maxPrice`), minimum rating (`minRating`), file type (`fileType`), and sorting (`price_asc`, `price_desc`, `newest`, `best_selling`) with pagination metadata (`totalCount`, `currentPage`, `totalPages`, `pageSize`).
- **Live Search Suggestions (`/api/products/suggestions`):** Fast database-backed autocomplete ranking exact prefix and partial matches.

### Private Digital Asset Storage & Moderation Workflows
- **Private Uploads (`multer` + Content Verification + MongoDB GridFS):** Seller product files are validated against extension allowlists, disallowed inner executable extensions, and magic-byte/safe-SVG signatures (`validateUploadedDigitalFile`) before delivery, persisted durably in MongoDB GridFS (`private_assets` bucket) alongside local `UPLOAD_STORAGE_DIR` (defaults to `storage/private/`), and never exposed via public static routes.
- **Authorized File Delivery:** Buyers can download digital files (`/api/buyer/orders/:orderId/download/:productId`) only after verified `paid` order ownership. Downloads stream from GridFS first, fall back to local private disk (auto-backfilling GridFS), and serve a safe demo manifest fallback for seeded assets whose local stub files are not present on ephemeral hosts.
- **End-to-End Marketplace Workflows:** Seller application & portfolio submission (`Pending` → `Approved`/`Rejected`), Seller verification badges, Product approval/rejection reasons, archive-instead-of-delete preservation when orders exist, and Buyer wishlist & verified reviews.

### Production Security & Reliability
- **Zod Request & Environment Validation:** Validates route params, query strings, request bodies, and startup environment configuration.
- **Strict CORS Policy:** Explicit `CLIENT_URL` comma-separated origin allowlist supporting credentialed requests without wildcards.
- **Structured Logging & Error Handling:** `pino` logger, centralized `error.middleware.ts`, standardized `{ success, data, meta, message }` API contract, in-memory rate limiting on sensitive endpoints, and graceful shutdown (`SIGINT` / `SIGTERM`).
- **Payment & AI Integration Hooks:** Modular Stripe (`stripe`) and Gemini AI (`@google/genai`) services gated cleanly by environment readiness checks (`isStripeConfigured`, `isGeminiConfigured`).

---

## API Routes Overview

All API endpoints are mounted under `/api`:

| Group | Method | Endpoint | Access |
|---|---|---|---|
| **Health** | `GET` | `/api/health` | Public |
| **Public Catalog** | `GET` | `/api/categories` | Public |
| | `GET` | `/api/products`, `/api/products/featured`, `/api/products/trending`, `/api/products/recent`, `/api/products/suggestions`, `/api/products/:id` | Public |
| | `GET` | `/api/creators/featured`, `/api/creators/:id`, `/api/reviews/featured` | Public |
| **AI Discovery** | `POST` | `/api/ai/recommendations`, `/api/ai/recommendations/stream` | Public *(rate-limited)* |
| **Authenticated User** | `GET` / `PATCH` | `/api/users/me` | Authenticated (`verifyToken`) |
| | `GET` | `/api/seller-applications/me` | Authenticated |
| | `POST` | `/api/seller-applications` | Buyer |
| **Buyer & Checkout** | `GET` | `/api/buyer/overview`, `/api/buyer/orders`, `/api/buyer/orders/:orderId`, `/api/buyer/orders/:orderId/download/:productId`, `/api/buyer/reviews`, `/api/buyer/wishlist` | Buyer |
| | `POST` | `/api/buyer/wishlist/:id`, `/api/orders/checkout`, `/api/payments/verify`, `/api/payments/cancel`, `/api/reviews` | Buyer |
| | `PATCH` / `DELETE` | `/api/reviews/:id` | Buyer *(owner)* |
| **Seller** | `GET` | `/api/seller/overview`, `/api/seller/products`, `/api/seller/sales`, `/api/seller/earnings`, `/api/seller/reviews` | Seller |
| | `POST` | `/api/seller/products` *(multipart upload)*, `/api/seller/verification` | Seller |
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
| `mongoose` | `^9.13.6` | MongoDB ODM, schemas, indexes, and aggregation pipelines |
| `jose` | `^6.3.1` | Cryptographic JWT / JWKS verification for Better Auth tokens |
| `better-auth` | `^1.7.30` | Shared authentication alignment and types |
| `zod` | `^4.6.7` | Request and startup environment schema validation |
| `cors` | `^2.8.6` | Configurable multi-origin Cross-Origin Resource Sharing middleware |
| `multer` | `^2.5.0` | Multipart digital asset upload handling into private storage |
| `pino` | `^10.4.0` | Structured JSON application and request logging |
| `dotenv` | `^18.0.10` | Loads environment variables from `.env` |
| `stripe` | `^23.3.0` | Stripe Hosted Checkout and server-side session verification SDK |
| `@google/genai` | `^3.10.0` | Official Google Gemini SDK for AI product discovery recommendations |

### DevDependencies

| Package | Version | Purpose |
|---|---|---|
| `typescript` | `^7.0.2` | Strict TypeScript compiler (`tsc`) |
| `tsx` | `^4.23.16` | TypeScript runtime watcher and script runner |
| `@types/node` | `^26.6.12` | Node.js TypeScript definitions |
| `@types/express` | `^5.0.6` | Express TypeScript definitions |
| `@types/cors` | `^2.8.19` | CORS middleware TypeScript definitions |
| `@types/multer` | `^2.3.0` | Multer file-upload TypeScript definitions |

---

## Modular Directory Structure

```text
server/
├── docs/
│   └── AUTH_VERIFICATION.md    # Better Auth JWT + Express verification architecture
├── storage/
│   └── private/                # Protected digital asset files (never statically served)
├── package.json
└── src/
    ├── config/                 # env.ts (Zod env validation), db.ts (Mongoose connection)
    ├── middleware/             # auth.middleware.ts, error.middleware.ts, rateLimit.middleware.ts, upload.middleware.ts, validate.middleware.ts
    ├── models/                 # user, category, product, order, payment, review models + indexes
    ├── routes/
    │   ├── index.ts            # Pure barrel re-export
    │   ├── router.ts           # Unified router aggregator (/api)
    │   ├── schemas.ts          # Zod request validation schemas
    │   ├── get/                # public, buyer, seller, admin GET route modules + barrel
    │   ├── post/               # public, buyer, seller, admin POST route modules + barrel
    │   ├── patch/              # user, seller, admin PATCH route modules + barrel
    │   └── delete/             # buyer, seller, admin DELETE route modules + barrel
    ├── services/
    │   ├── helper.ts           # Shared service utilities and path safety helpers
    │   ├── storage.service.ts  # Durable MongoDB GridFS + private disk asset storage
    │   ├── create/             # Creation & initiation business logic
    │   ├── read/               # Split public, buyer, seller, admin read & aggregation services
    │   ├── update/             # State transitions & moderation updates
    │   └── delete/             # Archive/deletion handlers
    ├── types/                  # Self-contained backend TypeScript domain types
    ├── app.ts                  # Express app, CORS, rate limiting, routes, error handler
    ├── server.ts               # Server bootstrap & graceful shutdown
    └── seed.ts                 # Category / initial admin setup utility
```

---

## Environment Variables Setup

Create `server/.env` using safe placeholders below. Keep the **Production** section commented out during local development.

```env
# ==========================================
# Development
# ==========================================
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:3000
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/<database>?retryWrites=true&w=majority
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=your_dev_better_auth_secret_min_32_chars

# Payment Gateway (Stripe)
STRIPE_SECRET_KEY=sk_test_your_dev_stripe_secret_key
PAYMENT_SUCCESS_URL=http://localhost:3000/payment/success
PAYMENT_FAIL_URL=http://localhost:3000/payment/failed
PAYMENT_CANCEL_URL=http://localhost:3000/payment/cancelled

# AI Integration (Gemini) — Leave placeholder until Gemini key is configured
GEMINI_API_KEY=your_dev_gemini_api_key
AI_MODEL=gemma-4-26b-a4b-it

# Optional Private Upload Storage Override (defaults to ./storage/private)
# UPLOAD_STORAGE_DIR=/var/data/pixelmart/private

# Optional Admin Seed Target
# SEED_ADMIN_EMAIL=admin@example.com

# ==========================================
# Production (Uncomment and set on deployment)
# ==========================================
# PORT=5000
# NODE_ENV=production
# CLIENT_URL=https://your-pixelmart-client.vercel.app
# MONGODB_URI=mongodb+srv://<prod_user>:<prod_password>@<prod_cluster>.mongodb.net/<prod_db>?retryWrites=true&w=majority
# BETTER_AUTH_URL=https://your-pixelmart-client.vercel.app
# BETTER_AUTH_SECRET=your_prod_better_auth_secret_min_32_chars_matching_client
# STRIPE_SECRET_KEY=sk_live_or_test_your_prod_key
# PAYMENT_SUCCESS_URL=https://your-pixelmart-client.vercel.app/payment/success
# PAYMENT_FAIL_URL=https://your-pixelmart-client.vercel.app/payment/failed
# PAYMENT_CANCEL_URL=https://your-pixelmart-client.vercel.app/payment/cancelled
# GEMINI_API_KEY=your_prod_gemini_api_key
# AI_MODEL=gemma-4-26b-a4b-it
# UPLOAD_STORAGE_DIR=/var/data/pixelmart/private
```

---

## Getting Started & Scripts

### Prerequisites
- **Node.js** `20+` and **npm**
- **MongoDB** cluster or local instance
- Running **PixelMart Frontend Client** (`BETTER_AUTH_URL` for JWKS/issuer verification)

### Local Setup

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables in server/.env (see section above)

# 3. Start development server with hot reload
npm run dev
```

### Available Scripts

| Script | Command | Description |
|---|---|---|
| `dev` | `tsx watch src/server.ts` | Run Express API server with hot reload |
| `typecheck` | `tsc --noEmit` | Verify strict TypeScript compilation without emitting files |
| `build` | `tsc` | Compile TypeScript source to `dist/` |
| `start` | `node dist/server.js` | Run compiled production server |
| `seed` | `tsx src/seed.ts` | Run seed utility (`SEED_ADMIN_EMAIL` / categories setup) |

---

## Production Deployment Notes

1. Set `NODE_ENV=production` and configure `CLIENT_URL` with your exact deployed frontend HTTPS origin (comma-separated if multiple origins are required).
2. Ensure `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` match the deployed frontend values so JWT signature, issuer, and JWKS validation pass cleanly.
3. Run `npm run build` followed by `npm run start` as your production start command.
