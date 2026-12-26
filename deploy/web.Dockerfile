FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY backend/package.json backend/package.json
RUN npm ci

COPY . .
RUN npm run build --workspace apps/web

FROM nginx:1.27-alpine AS runtime
COPY deploy/web.nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
