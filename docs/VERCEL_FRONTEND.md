# Vercel frontend deployment

This guide deploys only the React and Vite frontend to Vercel. The Express API, PostgreSQL, Redis, Socket.IO, Prisma migrations, Dockerfiles, and Safepay webhook remain on the separate backend host.

## Vercel project settings

Create a separate Vercel project for this repository and set:

- **Root Directory:** `apps/web`
- **Framework Preset:** `Vite`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Install Command:** leave the Vercel default unless the project build log requires a repository-root install command

The `apps/web/vercel.json` file provides the single-page application rewrite. It keeps React Router deep links such as `/staff` from returning a 404.

## Environment variables

Add these variables in Vercel under **Project Settings → Environment Variables**. Add them to every environment that will call the backend, such as Preview and Production.

```text
VITE_API_URL=https://<api-host>/api/v1
VITE_REALTIME_URL=https://<api-host>
```

Replace `<api-host>` with the public HTTPS origin of the existing Express API. Do not include `/api/v1` in `VITE_REALTIME_URL`; the Socket.IO client adds its own path.

These are public frontend configuration values, not secrets. Never add database URLs, Redis URLs, JWT secrets, Safepay credentials, or webhook secrets to Vercel frontend variables.

The backend host must allow the deployed Vercel origin in its existing `CORS_ORIGIN` setting. That backend environment change is separate from this frontend phase.

## Deployment

1. Commit and push the frontend preparation files.
2. Import the repository into Vercel.
3. Select the repository's frontend project.
4. Set the project settings listed above.
5. Add the real API URL variables after the backend host has a public HTTPS URL.
6. Deploy manually from the Vercel dashboard.
7. Open the deployed home page.
8. Open a client-side route directly, such as `/staff`, to verify the SPA rewrite.
9. Confirm that catalog requests reach the API.
10. Log in with a staging account and confirm Socket.IO realtime behavior.

Do not deploy until the backend public URL and its CORS origin are configured.

## Local development

The existing Vite development proxy remains unchanged. Local development continues to use the root `.env` values and `vite.config.ts` proxy rules.
