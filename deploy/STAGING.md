# Test site (staging)

Every update goes to the test site first. A tester checks it there; then the same commit is released to everyone.

| App   | Live host            | Test host                  |
| ----- | -------------------- | -------------------------- |
| Shop  | www.boonbaby.in      | test.boonbaby.in           |
| Admin | ADMIN_DOMAIN         | test-admin.boonbaby.in     |
| Store | STORE_DOMAIN         | test-store.boonbaby.in     |
| POS   | POS_DOMAIN           | test-pos.boonbaby.in       |
| Ops   | OPS_DOMAIN           | test-ops.boonbaby.in       |

The test hosts are built from `SHOP_DOMAIN` in `deploy/Caddyfile`. Every test page shows a red "TEST SITE" strip.
Search engines are told not to index them.

## How it runs

- `docker-compose.staging.yml` (project `boonbaby-staging`, folder `/opt/boonbaby-staging`) has its own Postgres
  (`staging-db`), its own api (`staging-api`, `STAGING=1`) and its own uploads. Memory limits: 256 MB and 384 MB.
- There is no second Caddy. The live Caddy serves the test hosts. It reads the built apps from
  `/opt/boonbaby-staging/www` (read-only) and sends `/api` to `staging-api` over the live Docker network.
- When the test stack is stopped, the test hosts answer 502. The live site is not affected.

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

1. Cloudflare DNS: add proxied `A` records `test`, `test-admin`, `test-store`, `test-pos`, `test-ops` pointing to the
   server IP (same as the live records).
2. On the server, as the deploy user:
   ```bash
   mkdir -p /opt/boonbaby-staging/www
   cp /opt/boonbaby/.env /opt/boonbaby-staging/.env
   ```
   Then edit `/opt/boonbaby-staging/.env`:
   - new `POSTGRES_PASSWORD` (and keep `POSTGRES_USER`, `POSTGRES_DB`, `SHOP_DOMAIN`);
   - new `JWT_SECRET` and `STAFF_JWT_SECRET` (`openssl rand -base64 48` each), so live sessions never work here;
   - new `SETTINGS_ENCRYPTION_KEY` (`openssl rand -base64 32`);
   - `PUBLIC_SHOP_URL=https://test.boonbaby.in`, `SHOP_ORIGIN=https://test.boonbaby.in`, `API_PUBLIC_URL=`;
   - remove live payment, mail, WhatsApp, web push, backup (R2) and Google keys so the test site never charges,
     mails or messages anyone. Use Cashfree sandbox keys (`CASHFREE_ENV=sandbox`) if payments need testing.
3. Release the live site once with `deploy/push.sh` (the live Caddy learns the test hosts and mounts `www`).
4. `bash deploy/push-staging.sh deploy@129.121.170.189 --refresh-db`
