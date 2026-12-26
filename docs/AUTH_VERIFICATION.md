# Better Auth Verification Architecture (Express Backend — Challenge 4)

This document explains how the standalone **Express.js** backend (`server/`) cryptographically verifies authentication issued by **Better Auth** (running on the Next.js frontend with the MongoDB Adapter) and enforces Role-Based Access Control (RBAC).

---

## 1. Shared Database Contract

Both the Next.js Better Auth instance and the Express Mongoose models connect to the same MongoDB database (`MONGODB_URI`).

To align Better Auth with PixelMart's 6-collection domain design (`users`, `categories`, `products`, `orders`, `payments`, `reviews`), configure Better Auth on the client app with:

- `user.modelName: "users"`
- `user.additionalFields`:
  - `role`: `{ type: "string", defaultValue: "buyer", input: false }`
  - `accountStatus`: `{ type: "string", defaultValue: "active", input: false }`
- Enable the Better Auth `jwt()` plugin so the client can obtain short-lived signed JWTs from `/api/auth/token` and publish public verification keys at `/api/auth/jwks`.

---

## 2. Token Extraction & Cryptographic Verification (`verifyToken`)

Implemented in [auth.middleware.ts](../src/middleware/auth.middleware.ts):

1. **Token Extraction:**
   - First checks the `Authorization: Bearer <token>` header.
   - Falls back to Better Auth's session cookie (`__Secure-better-auth.session_token` or `better-auth.session_token`) when requests arrive with `credentials: "include"`.
   - If neither is present, immediately returns **`401 Unauthorized`**.

2. **Verification Strategy:**
   - **End-to-End JWT Architecture (Next.js → Express):**
     - Next.js runs Better Auth (`client/src/lib/auth.ts`) with the MongoDB Adapter (`user.modelName: "users"`), `jwt()` plugin (`EdDSA` / `Ed25519`, `issuer: BETTER_AUTH_URL`, `audience: "pixelmart-api"`, `15m` TTL), and `nextCookies()`.
     - Browser API requests call the same-origin Next.js proxy (`client/src/app/api/v1/[...path]/route.ts`), which mints a fresh signed JWT on the server via `auth.api.getToken({ headers })` and sends `Authorization: Bearer <jwt>` to `API_URL` (keeping `API_URL` private on the server without `NEXT_PUBLIC_`).
     - Server Components call Express directly via `client/src/lib/server-api.ts` with `Authorization: Bearer <jwt>`.
     - Next.js 16 `client/src/proxy.ts` guards `/dashboard/*`, `/checkout`, `/profile`, and `/become-a-seller` optimistically via `HttpOnly` session cookies so reloads never redirect logged-in users to `/login`.
   - **CSRF Protection for Cookie-Based Mutations:** When authentication arrives via session cookie on state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`), `verifyToken` enforces that the request `Origin` (or `Referer` origin) matches `ALLOWED_ORIGINS`, blocking cross-site forged requests with **`403 Forbidden`**.
   - **JWT Path (3 dot-separated segments):**
     - `BETTER_AUTH_URL` is normalized by stripping trailing slashes before constructing both the remote JWKS URL and the expected `issuer` claim.
     - First verifies the JWT signature, `issuer: normalizedAuthUrl`, `audience: "pixelmart-api"`, and explicitly pinned asymmetric algorithms (`EdDSA`, `ES256`, `RS256`) against Better Auth's remote JWKS endpoint (`/api/auth/jwks`) using `jose`'s `createRemoteJWKSet` + `jwtVerify`.
     - If remote JWKS retrieval fails (for example, during a serverless/container cold start) and the token is not expired, falls back to Better Auth's shared MongoDB `jwks` collection (60-second in-memory cache) via `createLocalJWKSet`.
     - If asymmetric JWKS keys are unavailable, falls back to symmetric verification strictly pinned to `HS256`, `issuer: normalizedAuthUrl`, and `audience: "pixelmart-api"` using `BETTER_AUTH_SECRET`.
     - Expired tokens (`JWTExpired`) and tampered signatures return **`401 Unauthorized`**.
   - **Session Token Path (Better Auth opaque/signed cookie):**
     - When formatted as `<token>.<signature>`, verifies the HMAC-SHA256 signature against `BETTER_AUTH_SECRET` using constant-time `crypto.timingSafeEqual` before hitting MongoDB.
     - Validates the session token directly against MongoDB's `session` collection, verifying `expiresAt > now`.
     - Missing, tampered, or expired sessions return **`401 Unauthorized`**.

3. **Live Database Role & Block Enforcement:**
   - After cryptographic verification extracts the user identity (`sub` / `userId` or `email`), `verifyToken` queries `UserModel` in MongoDB for the user's **current** `role` and `accountStatus`.
   - **Why live lookup matters:**
     - Client-provided user IDs or roles are **never** trusted.
     - When an Admin promotes a Buyer to Seller (or changes roles), the new role takes effect immediately without waiting for JWT expiry.
     - When an Admin **blocks** a user (`accountStatus === "blocked"`), EVERY authenticated API call immediately returns **`403 Forbidden`**, revoking purchasing, selling, uploading, and dashboard access in real time.

---

## 3. Reusable Role & Ownership Middleware

- `verifyToken` — Authenticates token/session, verifies user exists, blocks suspended accounts (`401` / `403`).
- `verifyAdmin` — Allows only `req.user.role === "admin"` (`403` otherwise).
- `verifySeller` — Allows only `req.user.role === "seller"` (`403` otherwise).
- `verifyBuyer` — Allows only `req.user.role === "buyer"` (`403` otherwise).
- **Resource Ownership:** Service methods always scope queries by `req.user.id` (e.g., Seller edits/deletes require `{ _id, sellerId: req.user.id }`; Buyer order details/downloads/reviews require `{ buyerId: req.user.id }`).

---

## 4. HTTP Status Code Matrix

| Scenario | HTTP Status | Response Message |
|---|---|---|
| Missing Bearer token & session cookie | `401 Unauthorized` | Authentication token is required |
| Expired JWT or expired Better Auth session | `401 Unauthorized` | Authentication token / Session has expired |
| Invalid signature / malformed token | `401 Unauthorized` | Invalid authentication token |
| Account blocked by Admin | `403 Forbidden` | Your account has been blocked by an administrator |
| Valid user with wrong role | `403 Forbidden` | Access denied. Required role: ... |
| Accessing another user's private resource | `403` / `404` | Ownership check rejected |
