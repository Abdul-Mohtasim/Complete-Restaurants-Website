# Deployment outline

## Development

1. Copy `.env.example` to `.env`.
2. Run PostgreSQL and Redis locally.
3. Install workspace dependencies with `npm install`.
4. Start the API and web client with `npm run dev`.
5. Add Prisma migrations only after restaurant country, currency, tax, and order rules are confirmed.

## Production shape

- Serve the web app from a static host or CDN over HTTPS.
- Run the API behind an HTTPS reverse proxy with a non-public database.
- Use managed PostgreSQL with automated backups and point-in-time recovery.
- Use Redis for queues, rate limits, and cache where required.
- Store images in private object storage and serve signed or controlled public URLs.
- Keep secrets in the deployment platform's secret manager.
- Configure payment webhooks against the public HTTPS API and verify signatures.
- Run migrations in a controlled release step before application rollout.
- Add health checks, structured logs, error monitoring, and alerts before launch. Use `/api/v1/health/live` for liveness and `/api/v1/health/ready` for database readiness.
- Set `NODE_ENV=production`, `TRUST_PROXY=true` only behind a trusted reverse proxy, and a public HTTPS `CORS_ORIGIN`. The API refuses to start with placeholder secrets, local origins, sandbox payments, or incomplete live Safepay configuration.
- The API connects to `REDIS_URL` and uses Redis-backed rate limits in staging and production. If Redis is unavailable, production startup fails. Development only falls back to process-local memory.
- Forward JSON logs to the platform log collector and alert on elevated 5xx responses, database readiness failures, authentication failures, webhook signature failures, and payment-provider errors.

## Release gate

Before production rollout, verify all of the following:

- `npm run typecheck`, `npm test`, and `npm run build` pass from the repository root.
- A staging deployment passes authenticated staff lifecycle, order, payment, webhook, and realtime acceptance tests.
- PostgreSQL backups and a restore drill are documented.
- Safepay merchant credentials, HTTPS return URLs, webhook registration, signature behavior, duplicate events, failure states, amount and currency mismatches, and refund behavior are verified against the official provider contract.
- Monitoring, alert routing, secret rotation, rollback, and incident ownership are documented.

No production provider, region, domain, or payment setup is assumed until the restaurant's operational answers are confirmed.

## Repository deployment artifacts

The `deploy/` directory contains a production-shaped API image, a static web image, an Nginx configuration that proxies API and Socket.IO traffic, a disposable Docker Compose staging stack, and a non-secret environment template. The Compose stack is useful for validating container wiring; use managed PostgreSQL and Redis for a real staging deployment.

From the repository root, copy `deploy/.env.staging.example` to `.env.staging` outside version control, replace every placeholder through the secret manager, and run:

```powershell
docker compose --env-file .env.staging -f deploy/docker-compose.staging.yml up --build
```

The stack exposes the web image on port 8080. Do not use the local HTTP origin as a production `CORS_ORIGIN`; production validation requires the public HTTPS origin and `TRUST_PROXY=true` behind a trusted proxy.

## Acceptance command

From the repository root, run the non-mutating staging checks with `npm run staging:acceptance`. Set `STAGING_BASE_URL` for a deployed origin. Set `STAGING_ACCESS_TOKEN`, or `STAGING_TEST_EMAIL` and `STAGING_TEST_PASSWORD`, for authenticated checks. Set `STAGING_RUN_MUTATIONS=true` only with a disposable staging customer account because the mutation mode creates test cart, order, and sandbox payment records.

Set `STAGING_REQUIRE_FULL=true` in the release gate so missing authenticated credentials or skipped mutation checks fail the command instead of remaining informational. Run the Safepay provider cases separately using `docs/SAFEPAY_STAGING_CHECKLIST.md` because live webhook signatures and provider state must come from the official merchant environment.
