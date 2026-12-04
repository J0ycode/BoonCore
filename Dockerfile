# One build for the whole monorepo. Targets: `api` (Node server) and `web` (Caddy serving shop, admin, store, pos and ops).
FROM node:24-slim AS build
# openssl here too: Prisma picks its engine binaries during `npm ci` by detecting libssl, and must pick the
# same OpenSSL 3 build the api stage runs with (otherwise `migrate deploy` tries to download one at runtime).
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/shop/package.json apps/shop/
COPY apps/admin/package.json apps/admin/
COPY apps/store/package.json apps/store/
COPY apps/pos/package.json apps/pos/
COPY apps/ops/package.json apps/ops/
COPY packages/ui/package.json packages/ui/
COPY packages/dev-dashboard/package.json packages/dev-dashboard/
RUN npm ci
COPY tsconfig.base.json VERSION RELEASE_NOTES.md ./
COPY apps ./apps
COPY packages ./packages
# Test-site builds only (docker-compose.staging.yml): VITE_STAGING=1 shows the "TEST SITE" strip and the tester role
# switch, builds each app under its own path ("/admin/") and turns its service worker off; VITE_STORE_URL points admin
# links at the test store path. Both empty for the live build.
ARG VITE_STAGING=
ARG VITE_STORE_URL=
# prisma generate reads DATABASE_URL from prisma.config.ts but never connects during the build.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npm run build -w @boon/api \
 && npm run build -w @boon/shop \
 && npm run build -w @boon/admin \
 && npm run build -w @boon/store \
 && npm run build -w @boon/pos \
 && npm run build -w @boon/ops

FROM node:24-slim AS api
ENV NODE_ENV=production
# The Prisma CLI (migrate deploy) needs libssl to pick its engine; slim images ship without it.
# Purchase bills are read on this server, free and offline: tesseract-ocr (+ English model) for photos, poppler-utils
# (pdftoppm) to rasterise scanned PDFs, libheif-examples (heif-dec / heif-convert) for iPhone HEIC photos.
RUN apt-get update && apt-get install -y --no-install-recommends openssl tesseract-ocr tesseract-ocr-eng poppler-utils libheif-examples \
 && rm -rf /var/lib/apt/lists/*
# Nightly R2 backups run pg_dump from this image. It must match the Postgres 17 server, and Debian bookworm only ships
# 15, so the client comes from the PostgreSQL apt repository (postgresql-common's pgdg script adds it with its bundled key).
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates postgresql-common \
 && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
 && apt-get install -y --no-install-recommends postgresql-client-17 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Full node_modules on purpose: the prisma CLI and tsx run migrations, the seed and create-admin from this image.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/apps/api ./apps/api
# The SEO renderer serves this shell with per-page head tags for every shop navigation.
COPY --from=build /app/apps/shop/dist/index.html /app/shop-index.html
ENV SHOP_INDEX_HTML=/app/shop-index.html
WORKDIR /app/apps/api
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
ENV UPLOAD_DIR=/data/uploads
# The git sha and release version ("V1.4") deploy/push.sh builds; the ops Releases page and /api/version read them.
# Last, so they never bust the cache above.
ARG RELEASE_SHA=dev
ENV RELEASE_SHA=$RELEASE_SHA
ARG RELEASE_VERSION=dev
ENV RELEASE_VERSION=$RELEASE_VERSION
EXPOSE 4000
CMD ["node", "dist/server.js"]

FROM caddy:2.10-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/shop/dist /srv/shop
COPY --from=build /app/apps/admin/dist /srv/admin
COPY --from=build /app/apps/store/dist /srv/store
COPY --from=build /app/apps/pos/dist /srv/pos
COPY --from=build /app/apps/ops/dist /srv/ops

# Test site (docker-compose.staging.yml) static files: copied into /opt/boonbaby-staging/www, which the live Caddy serves
# read-only for the test hosts. Built only with VITE_STAGING=1; the live `web` image above never uses this stage.
FROM alpine:3.22 AS staging-web
COPY --from=build /app/apps/shop/dist /srv/shop
COPY --from=build /app/apps/admin/dist /srv/admin
COPY --from=build /app/apps/store/dist /srv/store
COPY --from=build /app/apps/pos/dist /srv/pos
COPY --from=build /app/apps/ops/dist /srv/ops
# One host for every app (test.<shop>/<app>/): the root holds the page that picks a dashboard.
COPY deploy/staging/index.html deploy/staging/sw.js /srv/
CMD ["sh", "-c", "rm -rf /out/shop /out/admin /out/store /out/pos /out/ops && cp -a /srv/. /out/"]
