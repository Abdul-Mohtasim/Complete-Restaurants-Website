FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY backend/package.json backend/package.json
RUN npm ci

COPY . .
RUN npm run build --workspace apps/web

FROM nginx:1.27-alpine AS runtime
COPY deploy/web.nginx.conf /etc/nginx/templates/default.conf.template
COPY deploy/web-entrypoint.sh /usr/local/bin/web-entrypoint.sh
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
RUN chmod 0555 /usr/local/bin/web-entrypoint.sh
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
ENTRYPOINT ["/usr/local/bin/web-entrypoint.sh"]
