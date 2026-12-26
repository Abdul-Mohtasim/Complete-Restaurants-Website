# Deployment outline

## Development

1. Copy `.env.example` to `.env`.
2. Run PostgreSQL and Redis locally.
3. Install workspace dependencies with `npm install`.
4. Start the API and web client with `npm run dev`.
5. Use `npm run db:migrate` only for local migration development. Never use `npm run db:push` for staging or production.

## Production shape

- Serve the web app from a static host or a Docker web service over HTTPS.
- Run the API behind an HTTPS reverse proxy with a non-public database.
- Use managed PostgreSQL with automated backups and point-in-time recovery.
- Use authenticated Redis with encrypted transport where the provider supports it. This application requires Redis in staging and production for shared rate limiting.
- Store images in private object storage and serve controlled public URLs.
- Keep secrets in the deployment platform's secret manager.
- Configure payment webhooks against the public HTTPS API and verify signatures.
- Run migrations in a controlled release step before application rollout.
- Add health checks, structured logs, error monitoring, and alerts before launch.
- Set `NODE_ENV=staging` for Render staging and `NODE_ENV=production` for production.
- Set `TRUST_PROXY=true` only behind the trusted Render or reverse-proxy hop.
- The API refuses to start with placeholder secrets, local origins, missing Redis, or incomplete payment configuration.

## Render staging deployment

Render can run this repository as separate Docker web services. The repository does not include provider credentials or a provider-specific database name.

### API web service

Configure the API service with these values:

- Runtime: `Docker`.
- Docker context: repository root.
- Dockerfile: `deploy/api.Dockerfile`.
- Pre-deploy command: `npm run release:api`.
- Start command: `npm run start:api` or the Dockerfile default command.
- Health check path: `/api/v1/health/live`.
- Graceful shutdown delay: at least `30` seconds.

Render's `preDeployCommand` runs after the image builds and before `startCommand`. Render documents this feature for paid web services, private services, and background workers. If the selected Render plan does not support it, run `npm run release:api` from a protected release job before starting the API.

The API image runs `npm run db:generate` during its build. The release command then applies only committed migrations through `prisma migrate deploy`.

### Web service

Configure the web service with these values:

- Runtime: `Docker`.
- Docker context: repository root.
- Dockerfile: `deploy/web.Dockerfile`.
- Health check path: `/healthz`.
- `API_UPSTREAM`: the public HTTPS origin of the API service, such as `https://ember-grain-api.onrender.com`.

The web image renders `API_UPSTREAM` into Nginx at startup. This is required because the Compose hostname `api` does not exist between separate Render services. The Nginx proxy forwards `/api/` and `/socket.io/`, so the browser can continue using same-origin requests.

### Render environment variables

Set these privately in the API service:

- `NODE_ENV=staging`.
- `PORT=4000`.
- `DATABASE_URL` from the managed PostgreSQL service.
- `REDIS_URL` from a managed Redis-compatible service.
- `CORS_ORIGIN` as the public HTTPS web-service origin.
- `TRUST_PROXY=true`.
- `RESTAURANT_SLUG=ember-grain`.
- `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` as separate random secrets.
- `PAYMENT_PROVIDER=safepay` for provider staging or `sandbox` for the local payment simulator.
- `SAFEPAY_ENVIRONMENT=sandbox` for Safepay sandbox or `production` for live Safepay.
- Safepay merchant, webhook, return URL, and API base URL values after the official contract is confirmed.
- `PAYMENT_WEBHOOK_SECRET` when `PAYMENT_PROVIDER=sandbox`.

Never place `DATABASE_URL`, Redis credentials, JWT secrets, Safepay credentials, or bootstrap passwords in Git.

### Render release sequence

1. Render builds the API image and generates Prisma Client.
2. Render runs `npm run release:api` as the pre-deploy command.
3. Prisma applies committed migrations and exits.
4. Render starts the API with `npm run start:api`.
5. Render checks `/api/v1/health/live`.
6. The web service starts Nginx with `API_UPSTREAM`.
7. Verify `/api/v1/health/ready` before opening staging access.
8. Run authenticated staging acceptance with `STAGING_REQUIRE_FULL=true`.

Do not attach the seed script to the Render pre-deploy command. The current seed deletes and recreates business hours and delivery zones, so run it only once against a disposable staging database after reviewing its target connection.

## Initial administrator bootstrap

The migration creates no users. Run the role and catalog setup first on disposable staging, then run the administrator bootstrap exactly once with private environment variables:

```powershell
$env:ADMIN_BOOTSTRAP_CONFIRMATION = 'CREATE_INITIAL_ADMIN'
$env:ADMIN_BOOTSTRAP_EMAIL = 'admin@example.test'
$env:ADMIN_BOOTSTRAP_PASSWORD = '<private password with at least 14 characters>'
$env:ADMIN_BOOTSTRAP_FIRST_NAME = 'Restaurant'
$env:ADMIN_BOOTSTRAP_LAST_NAME = 'Administrator'
npm run db:bootstrap-admin
```

Do not put these values in a committed file or pass the password as a command argument. Remove the variables immediately after the command succeeds. The command refuses to overwrite an existing user or an existing restaurant administrator.

## Release gate

Before production rollout, verify all of the following:

- `npm run typecheck`, `npm test`, and `npm run build` pass from the repository root.
- A clean API and web Docker build completes.
- A fresh staging database accepts `npm run release:api`.
- Staging uses Redis-backed rate limits and readiness reports Redis as connected.
- A staging deployment passes authenticated staff lifecycle, order, payment, webhook, and realtime acceptance tests.
- PostgreSQL backups and a restore drill are documented.
- Safepay merchant credentials, HTTPS return URLs, webhook registration, signature behavior, duplicate events, failure states, amount and currency mismatches, and refund behavior are verified against the official provider contract.
- Monitoring, alert routing, secret rotation, rollback, and incident ownership are documented.

## Repository deployment artifacts

The `deploy/` directory contains a production-shaped API image, a configurable static web image, an Nginx configuration that proxies API and Socket.IO traffic, a disposable Docker Compose staging stack, and non-secret environment templates.

From the repository root, copy `deploy/.env.staging.example` to `.env.staging` outside version control, replace every placeholder through the secret manager, and run:

```powershell
docker compose --env-file .env.staging -f deploy/docker-compose.staging.yml up --build
```

The Compose stack runs the migration service before the API service. It is useful for validating container wiring; use managed PostgreSQL and Redis for real hosted staging.

## Acceptance command

From the repository root, run non-mutating staging checks with `npm run staging:acceptance`. Set `STAGING_BASE_URL` for a deployed origin. Set `STAGING_ACCESS_TOKEN`, or `STAGING_TEST_EMAIL` and `STAGING_TEST_PASSWORD`, for authenticated checks. Set `STAGING_RUN_MUTATIONS=true` only with a disposable staging customer account because mutation mode creates test cart, order, and sandbox payment records.

Set `STAGING_REQUIRE_FULL=true` in the release gate so missing authenticated credentials or skipped mutation checks fail the command instead of remaining informational. Run Safepay provider cases separately using `docs/SAFEPAY_STAGING_CHECKLIST.md` because live webhook signatures and provider state must come from the official merchant environment.
