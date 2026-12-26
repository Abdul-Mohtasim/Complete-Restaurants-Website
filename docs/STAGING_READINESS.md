# Staging Readiness

**Assessment date:** 2026-12-26

The local staging-style acceptance run passed. Repository deployment artifacts, a reusable acceptance command, and operational runbooks are now present. This result does not certify the platform for production because local Redis was unavailable, live Safepay infrastructure was not configured, and no public staging deployment exists yet.

## Environment used

- Express API running on port 4000 in development mode.
- React web development server already running on port 5173.
- PostgreSQL connected through the configured local database.
- Redis unavailable locally, so the API used its documented development-only in-memory rate-limit fallback.
- No production credentials or secrets were written to this report.

## Verified acceptance paths

### Service boundaries

- Liveness returned HTTP 200.
- Database readiness returned HTTP 200 with `database: connected`.
- Catalog returned six products with PKR currency metadata.
- Catalog responses included `x-request-id`, Helmet headers, CORS headers, `RateLimit`, and `RateLimit-Policy`.
- Unauthenticated staff access returned HTTP 401.
- An invalid staff invite returned HTTP 400.

### Staff lifecycle

- Administrator login passed.
- Staff invitation creation and acceptance passed.
- Invite replay was rejected.
- Role replacement synchronized the delivery record.
- Refresh sessions were revoked after the role change.
- An old access token lost the former delivery permission.
- Suspension rejected access and reactivation restored login access.
- Temporary staff records were removed after the test.

### Customer ordering and payments

- Customer login passed.
- Cart insertion used the public catalog slug and passed.
- Checkout preview returned PKR totals.
- Pickup order creation, order detail, and order history passed.
- Card payment intent creation passed.
- Repeating the same idempotency key returned the same payment intent.
- Sandbox payment completion confirmed the payment.
- Repeating sandbox completion was handled as a duplicate.
- Temporary customer orders, payments, cart, and refresh session were removed after the test.

### Realtime

- An authenticated Socket.IO client connected over WebSocket with the access token.
- The connection was closed after the acceptance check.

### Automated checks

- Backend tests passed: 15 tests.
- Backend typecheck passed.
- Backend build passed.
- Frontend build passed without the previous Tailwind content or PostCSS module warnings.
- Docker Compose configuration passed with the non-secret example values.
- `npm run staging:acceptance` passed its public checks and intentionally skipped authenticated checks without staging credentials.
- `git diff --check` passed.

## Remaining launch blockers

1. **Reachable Redis is required for staging and production.** The local run proved the development fallback works, but it did not prove shared Redis-backed rate limits. Configure a managed or dedicated staging Redis and rerun the readiness checks with `REDIS_URL` connected.

2. **Safepay live configuration is still required.** The acceptance run used the local sandbox provider. Before launch, configure merchant credentials privately, register the public HTTPS webhook, confirm the official request and webhook contract, and run provider-side success, failure, duplicate, amount mismatch, currency mismatch, and timeout cases.

3. **Prisma audit advisories remain unresolved.** `npm audit --omit=dev --audit-level=high` reports four high findings through Prisma development tooling, involving `deepmerge-ts` and `effect`. Do not use a forced fix. Review the Prisma seven upgrade separately and record the decision.

4. **Production infrastructure is not deployed.** Staging still needs managed PostgreSQL, Redis, HTTPS termination, trusted proxy configuration, backups, a restore drill, monitoring, and alerting.

5. **Final real-staging acceptance remains outstanding.** Run the reusable acceptance command with `STAGING_REQUIRE_FULL=true` and staging credentials, then repeat customer ordering, staff operations, authentication revocation, realtime updates, Safepay webhooks, failure states, backups, alerts, and Redis recovery against the deployed HTTPS staging environment.

## Release decision

The application passed the local staging-style acceptance run and the frontend warning cleanup. It is not production-ready until the Redis, Safepay, infrastructure, dependency review, and real-staging acceptance blockers above are closed.
