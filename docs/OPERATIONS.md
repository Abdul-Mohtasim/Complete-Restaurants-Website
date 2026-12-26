# Staging Operations Runbook

This runbook covers the repository-side evidence and the operator actions required for staging. It intentionally does not include provider credentials, database passwords, or a specific cloud vendor command.

## Release sequence

1. Provision a managed PostgreSQL database and a reachable Redis instance in the staging region.
2. Store the values from `deploy/.env.staging.example` in the deployment platform secret manager.
3. Deploy the API and web images from `deploy/api.Dockerfile` and `deploy/web.Dockerfile`.
4. Apply Prisma migrations from the release job before switching traffic.
5. Route the public HTTPS origin to the web container and proxy `/api/` and `/socket.io/` to the API container.
6. Verify `/api/v1/health/live` and `/api/v1/health/ready` before opening staging access.
7. Run `npm run staging:acceptance` from the repository root with `STAGING_REQUIRE_FULL=true` and staging credentials.
8. Run the Safepay cases in `docs/SAFEPAY_STAGING_CHECKLIST.md`.

## PostgreSQL backup and restore drill

The deployment owner must configure automated backups and point-in-time recovery in the managed PostgreSQL service. At least once before launch:

1. Record the backup identifier and retention policy.
2. Restore the backup into an isolated database with a different connection string.
3. Run Prisma client generation and the readiness check against the restored database.
4. Verify catalog count, restaurant settings, order history, payment event records, audit records, and staff status.
5. Record the restore duration, restored backup timestamp, and any data loss window.
6. Destroy the isolated restore database only after the evidence is retained.

Never run a restore drill against the live database. Never put a production connection string in this repository.

## Redis recovery check

The API fails closed during production startup when Redis is unavailable. The staging operator should confirm this behavior by:

1. Starting staging with Redis healthy and confirming the API readiness endpoint.
2. Stopping or isolating Redis in a controlled staging window.
3. Confirming the API does not restart into a production memory rate-limit fallback.
4. Restoring Redis and confirming a clean API restart and rate-limit headers.

Development-only Redis fallback logs must not be accepted as staging evidence.

## Monitoring and alerts

Forward the API's structured JSON logs to the deployment platform and configure alerts for:

- API process exits or failed readiness checks.
- Elevated HTTP 5xx responses.
- Repeated authentication failures or staff invite abuse.
- Redis connection errors or production startup failures.
- Database connection failures and backup failures.
- Safepay signature failures, provider errors, and payment events stuck in `PENDING`.
- Duplicate webhook events above the expected baseline.
- Socket.IO connection failures after a deployment.

Each alert needs an owner, severity, notification route, runbook link, and an explicit recovery or rollback action. Confirm one alert delivery during staging before production rollout.

## Render release commands

The API Docker build generates Prisma Client before compiling the backend. Configure Render's API web service pre-deploy command as:

```text
npm run release:api
```

Configure its start command as:

```text
npm run start:api
```

The pre-deploy command applies committed migrations before the new API starts. It does not seed catalog data or create an administrator.

## One-time administrator provisioning

After the approved staging catalog and roles exist, run `npm run db:bootstrap-admin` from a protected operator shell with `ADMIN_BOOTSTRAP_CONFIRMATION`, `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD`, `ADMIN_BOOTSTRAP_FIRST_NAME`, and `ADMIN_BOOTSTRAP_LAST_NAME` supplied as private environment variables. Remove those variables immediately after success. The command is idempotent in the safe direction and refuses to overwrite an existing user or administrator.

## Render proxy and health checks

The API health check is `/api/v1/health/live`. The dependency readiness check is `/api/v1/health/ready` and reports PostgreSQL and Redis status. The web health check is `/healthz`. Set the web service's `API_UPSTREAM` to the public HTTPS API origin so Nginx can proxy API and Socket.IO traffic between separate Render services.
