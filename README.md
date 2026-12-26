# Ember & Grain restaurant platform

A modular-monolith foundation for a restaurant ordering, kitchen, delivery, and management platform.

## Current phase

This phase establishes:

- A responsive customer web experience built with React, TypeScript, Vite, and Tailwind-compatible design tokens.
- A typed Express API that reads the customer catalog from PostgreSQL through Prisma.
- A repeatable database seed for the restaurant, opening hours, delivery zone, categories, products, and product images.
- Secure customer authentication with HTTP-only refresh sessions and short-lived access tokens.
- Persistent guest and customer carts with server-calculated prices and transactional guest-cart merging.
- Authenticated checkout for delivery or pickup, with server-side fees, tax, order snapshots, and transactional cart clearing.
- A Prisma schema foundation for identity, catalog, cart, orders, payments, delivery, reviews, notifications, and audit logs.
- A repository structure that keeps web, mobile, API, database, and documentation boundaries clear.

The catalog is now persistent. The seed command is safe to run repeatedly for local development and updates the known Ember & Grain catalog without creating duplicate records.

## Run locally

Run these commands in **Git Bash**, from the repository root:

```bash
cp .env.example .env
npm install
npm run db:generate
npm run db:push
npm run db:seed
npm run dev
```

The customer web app runs at `http://localhost:5173` and the API runs at `http://localhost:4000`. PostgreSQL must be running and the `DATABASE_URL` in `.env` must be reachable before the seed and API commands. Replace the JWT access-token and refresh-token placeholders with private values of at least 32 characters before testing authentication. Add a private `PAYMENT_WEBHOOK_SECRET` before testing the development sandbox card flow.

### Safepay hosted checkout

The default local provider is the signed `sandbox` flow. To use Safepay's hosted checkout in its sandbox environment, install the official SDK from **PowerShell at the repository root**:

```powershell
npm install @sfpy/node-core
```

Then configure these private values in `.env` without committing the file:

```env
PAYMENT_PROVIDER=safepay
SAFEPAY_ENVIRONMENT=sandbox
SAFEPAY_API_BASE_URL=https://sandbox.api.getsafepay.com
SAFEPAY_MERCHANT_API_KEY=your-private-value
SAFEPAY_MERCHANT_SECRET=your-private-value
SAFEPAY_WEBHOOK_SECRET=your-private-value
SAFEPAY_SUCCESS_URL=http://localhost:5173/payment/success?payment_id={paymentId}
SAFEPAY_CANCEL_URL=http://localhost:5173/payment/cancel?payment_id={paymentId}
```

Register the deployed URL `https://your-domain/api/v1/payments/webhooks/safepay` in the Safepay merchant dashboard. The application confirms a card order only after a verified Safepay webhook, not from the browser redirect. Do not enable Safepay until the merchant account, credentials, webhook contract, and deployment HTTPS endpoint are ready.

## Verification

```powershell
npm run typecheck
npm run build
```

## Environment

Copy `.env.example` to `.env` and provide local infrastructure values before enabling PostgreSQL-backed features. Never commit `.env`.

## Planned milestones

1. Configure and verify Safepay merchant credentials, webhooks, and deployment controls.
2. Add authenticated catalog management for restaurant staff.
3. Add admin, kitchen, delivery, notifications, reports, and mobile clients.
