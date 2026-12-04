# Test site (staging)

Every update goes to the test site first. A tester checks it there; then the same commit is released to everyone.

The test site has **one address: https://test.boonbaby.in**. Its front page ("Boon Baby — Test site") has a button
for each dashboard; each app runs under its own path on that host:

| App   | Live host            | Test address                     |
| ----- | -------------------- | -------------------------------- |
| Shop  | www.boonbaby.in      | https://test.boonbaby.in/shop/   |
| Admin | ADMIN_DOMAIN         | https://test.boonbaby.in/admin/  |
| Store | STORE_DOMAIN         | https://test.boonbaby.in/store/  |
| POS   | POS_DOMAIN           | https://test.boonbaby.in/pos/    |
| Ops   | OPS_DOMAIN           | https://test.boonbaby.in/ops/    |

The test host is built from `SHOP_DOMAIN` in `deploy/Caddyfile`. Every test page shows a red "TEST SITE" strip with a
**Switch dashboard** link back to the front page. Search engines are told not to index it.

- Test builds (`VITE_STAGING=1`) set each app's Vite `base` to its path and the router basename to match. Live builds
  are unchanged: base `/`, each app on its own host.
- The apps have no service worker (and cannot be installed) on the test site: five workers on one origin would clash.
- The shop is served as a plain single-page app under `/shop/`, without the SEO head renderer (`/__shop`).
- One origin means one staff session: signing in on one dashboard signs you in on all of them, and the test role picked
  with **Switch** applies to every dashboard. Signing out signs out everywhere.

## How it runs

- `docker-compose.staging.yml` (project `boonbaby-staging`, folder `/opt/boonbaby-staging`) has its own Postgres
  (`staging-db`), its own api (`staging-api`, `STAGING=1`) and its own uploads. Memory limits: 256 MB and 384 MB.
- There is no second Caddy. The live Caddy serves the test host. It reads the built apps from
  `/opt/boonbaby-staging/www` (read-only) and sends `/api` to `staging-api` over the live Docker network.
- When the test stack is stopped, `/api` on the test host answers 502. The live site is not affected.

## Who can sign in

- On the test site only accounts ticked as **Tester** can sign in (ops → Settings & security → Testers; owner or
  developer). Everyone else gets "Test site: tester accounts only". Customer sign-in is off on the test site.
- After signing in, a tester uses **Pick test role / Acting as … · Switch** in the header to act as Owner, Developer,
  Store staff or Shop staff (with the shops to use). Every permission check then uses that role.
- On the live site the Tester tick does nothing: the account signs in with its real role, and there is no role switch.
- The owner creates the tester account (ops → Roles) and ticks Tester on the **live** ops. The next
  `--refresh-db` copies it to the test site. Never put passwords in this repo.

## Deploy to the test site

```bash
bash deploy/push-staging.sh deploy@129.121.170.189               # current working tree, test site only
bash deploy/push-staging.sh deploy@129.121.170.189 --refresh-db  # also copy the live data into the test site first
```

No version bump, tag or release notes. It builds the test images, runs `prisma migrate deploy` on the test database,
copies the apps into `www` and restarts `staging-api`. It never touches the live containers or database.

`--refresh-db` (deploy/staging-refresh-db.sh) replaces the test database with a `pg_dump` of the live one (the live
database is only read), then:
- anonymises customers, addresses, order delivery details, newsletter and back-in-stock contacts, and customer notes;
- deletes OTPs, sign-in handshakes and WhatsApp message history;
- deletes service keys, the hosting vault, the WhatsApp link, widget keys and staff phone notifications.
Staff accounts are kept, so testers sign in with their own login ID and password.

## Release

When the test site looks right, release **the same commit** with the normal deploy:

```bash
bash deploy/push.sh deploy@129.121.170.189
```

## First-time setup (once)

1. Cloudflare DNS: one proxied `A` record `test` pointing to the server IP (same as the live records). The old
   `test-admin`, `test-store`, `test-pos` and `test-ops` records are no longer used and can be deleted.
2. On the server, as the deploy user:
   ```bash
   mkdir -p /opt/boonbaby-staging/www
   cp /opt/boonbaby/.env /opt/boonbaby-staging/.env
   ```
   Then edit `/opt/boonbaby-staging/.env`:
   - new `POSTGRES_PASSWORD` (and keep `POSTGRES_USER`, `POSTGRES_DB`, `SHOP_DOMAIN`);
   - new `JWT_SECRET` and `STAFF_JWT_SECRET` (`openssl rand -base64 48` each), so live sessions never work here;
   - new `SETTINGS_ENCRYPTION_KEY` (`openssl rand -base64 32`);
   - `PUBLIC_SHOP_URL=https://test.boonbaby.in/shop`, `SHOP_ORIGIN=https://test.boonbaby.in`, `API_PUBLIC_URL=`;
   - remove live payment, mail, WhatsApp, web push, backup (R2) and Google keys so the test site never charges,
     mails or messages anyone. Use Cashfree sandbox keys (`CASHFREE_ENV=sandbox`) if payments need testing.
3. Release the live site once with `deploy/push.sh` (the live Caddy learns the test host and mounts `www`).
4. `bash deploy/push-staging.sh deploy@129.121.170.189 --refresh-db`
