# Ember & Grain architecture

## Current boundary

This repository starts as a modular monolith. The web client and API are separate deployable applications, while business modules stay in one backend process until real scale or team boundaries justify extraction.

- `apps/web` owns customer presentation, local interaction state, and API queries.
- `backend` owns validation, authorization, pricing, order state, payment verification, and integrations.
- `database/prisma` owns the relational source of truth and migration history.
- `apps/mobile` will consume the same API and contracts as the web client.

The API must never accept prices, tax totals, discounts, or payment success claims from a client as authoritative values.

## Request flow

1. A client sends a versioned REST request under `/api/v1`.
2. Express middleware applies request size, CORS, security headers, authentication, and request validation.
3. A feature module applies authorization and domain rules.
4. Prisma performs a transaction for critical writes.
5. An outbox or job record schedules email, push, SMS, analytics, or webhook work.
6. Socket.IO publishes only the minimum event to an authorized room.

## Payment boundary

Payment providers are adapters behind a common interface. The initial codebase uses no live provider and makes no payment-success claim. A provider can be enabled only after the restaurant's country, merchant eligibility, credentials, webhook URL, and refund policy are confirmed.

Required payment behavior:

- Hosted checkout or tokenized collection.
- Server-side status lookup.
- Signed webhook verification.
- Provider-event idempotency.
- Order/payment consistency transactions.
- Refund records linked to the original payment.

## Data rules

- Money uses PostgreSQL `Decimal` columns.
- Order items snapshot product data so historical orders remain correct after menu edits.
- Orders and payments have explicit state-transition rules.
- Refresh tokens are stored as hashes and can be revoked per session.
- Addresses and contact fields are returned only to the customer, assigned delivery staff, or authorized operations staff.
- Audit logs capture role changes, refunds, status overrides, and restaurant configuration edits.

## Operational defaults

The first deployment target is a Docker-compatible service with managed PostgreSQL, Redis, object storage, and HTTPS. The catalog now uses Prisma-backed queries. The local seed remains development data and must be replaced with the restaurant's approved menu, pricing, tax rules, and imagery before production use.
