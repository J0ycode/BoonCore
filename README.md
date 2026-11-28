# Boon Baby

The software behind Boon Baby, a baby and maternity store in Kerala. One repo holds the online shop
([boonbaby.in](https://www.boonbaby.in)), the in-store billing app, and the staff tools that run the business.
Prices are in INR.

## Screenshots

| Shop home (desktop) | Shop home (phone) |
| --- | --- |
| ![Shop home page on desktop](docs/screenshots/shop-home.png) | ![Shop home page on a phone](docs/screenshots/shop-home-phone.png) |

![Store locator page](docs/screenshots/shop-stores.png)

Staff apps (admin, POS, ops) are not shown here because they hold customer and sales data.

## Apps

| App | What it does |
| --- | --- |
| `apps/api` | Express + Prisma API for every app, backed by Postgres. |
| `apps/shop` | The public storefront at boonbaby.in. |
| `apps/admin` | Website admin: products, orders, content and settings. |
| `apps/store` | Store system: stock, low-stock alerts, transfers and locations. |
| `apps/pos` | Shop till: take sales and print receipts. |
| `apps/ops` | Operations at ops.boonbaby.in: customers, reports, staff and roles, settings. |
| `packages/ui` | Shared React components and Vite/PWA config. |
| `packages/dev-dashboard` | Developer dashboard pieces. |
| `widgets/` | Home-screen widgets (Android Kotlin app, KWGT, Scriptable). |

## Tech stack

- Node 24+, TypeScript, npm workspaces
- API: Express, Prisma, PostgreSQL 17, Vitest
- Frontends: React, Vite, Tailwind CSS, installable PWAs
- Payments: Cashfree. Messages: WhatsApp Cloud API, SMTP email, Web Push
- Hosting: Docker Compose on a VPS behind Caddy

## Repo layout

```
apps/        api, shop, admin, store, pos, ops
packages/    ui, dev-dashboard
widgets/     android, kwgt, scriptable
deploy/      push.sh, backup.sh, Caddyfile, server setup, rollback watcher
docs/        contracts, screenshots
scripts/     build checks
```

## Local setup

1. Copy the env file and fill in the values. Comments in `.env.example` explain each one and how to make secrets.
   ```sh
   cp .env.example .env
   ```
   For local work, `OTP_SENDER=console` prints login codes to the API log.
2. Install and start Postgres (Docker):
   ```sh
   npm install
   npm run db:up
   ```
3. Set up the database and add demo data:
   ```sh
   npm run db:migrate -w @boon/api
   npm run db:seed -w @boon/api
   npm run admin:create -w @boon/api -- --email you@example.com --name "Your Name"
   ```
   `admin:create` reads the password from `ADMIN_PASSWORD` in `.env`.
4. Start everything:
   ```sh
   npm run dev
   ```
   The API runs on `API_PORT` (4000 by default in the example). Each Vite app prints its own local URL.

Stop the database with `npm run db:down`.

## Testing

```sh
cd apps/api
npx vitest run --no-file-parallelism
```

`npm test` at the root runs every workspace's tests. `npm run build` builds all apps.

## Deploy

1. Take a backup first (see `deploy/backup.sh`).
2. Deploy from your machine:
   ```sh
   bash deploy/push.sh deploy@<server>
   ```

Each deploy is recorded as a release, and older releases can be rolled back from the ops app.
The database is never rolled back. See [deploy/README.md](deploy/README.md) for details.

## Releases

Releases are numbered V1.x. The current version is in [VERSION](VERSION), and the changes are in
[RELEASE_NOTES.md](RELEASE_NOTES.md).
