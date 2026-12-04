#!/usr/bin/env bash
# Runs ON THE SERVER from /opt/boonbaby-staging (deploy/push-staging.sh --refresh-db calls it).
# Replaces the test database with a copy of the live one, then anonymises customers and removes secrets.
# The live database is only read (pg_dump). Staff accounts (User) are kept so testers can sign in with their own login.
set -euo pipefail
cd /opt/boonbaby-staging
live=(docker compose --project-directory /opt/boonbaby -f /opt/boonbaby/docker-compose.prod.yml)
test=(docker compose -f docker-compose.staging.yml)

"${test[@]}" stop staging-api >/dev/null 2>&1 || true
"${test[@]}" up -d --wait staging-db

echo "Copying the live database into the test database..."
"${test[@]}" exec -T staging-db sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"'
"${live[@]}" exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges' \
  | "${test[@]}" exec -T staging-db sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null

echo "Anonymising customers and removing secrets..."
"${test[@]}" exec -T staging-db sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
BEGIN;
-- Customers: unique, obviously fake phone (+919 then the id in 9 digits) and email; Google links removed.
UPDATE "Customer" SET
  "name" = 'Customer ' || "id",
  "phone" = CASE WHEN "phone" IS NULL THEN NULL ELSE '+919' || lpad("id"::text, 9, '0') END,
  "email" = CASE WHEN "email" IS NULL THEN NULL ELSE 'customer' || "id" || '@example.invalid' END,
  "googleSub" = NULL;
UPDATE "Address" SET "name" = 'Customer ' || "customerId", "phone" = '+919' || lpad("customerId"::text, 9, '0'),
  "line1" = 'Test address ' || "id", "line2" = NULL, "landmark" = NULL;
UPDATE "Order" SET "shipName" = 'Customer ' || coalesce("customerId"::text, 'guest'),
  "shipPhone" = '+919' || lpad(coalesce("customerId", 0)::text, 9, '0'),
  "shipLine1" = 'Test address', "shipLine2" = NULL, "shipLandmark" = NULL, "giftNote" = NULL, "internalNote" = NULL, "cancelledReason" = NULL;
UPDATE "Payment" SET "rawWebhook" = NULL;
UPDATE "AuditLog" SET "ip" = NULL;
UPDATE "ActivityLog" SET "ip" = NULL, "userAgent" = NULL;
UPDATE "SecurityAlert" SET "ip" = NULL;
UPDATE "NewsletterSubscriber" SET "email" = 'subscriber' || "id" || '@example.invalid';
UPDATE "BackInStockRequest" SET
  "email" = CASE WHEN "email" IS NULL THEN NULL ELSE 'waitlist' || "id" || '@example.invalid' END,
  "phone" = CASE WHEN "phone" IS NULL THEN NULL ELSE '+918' || lpad("id"::text, 9, '0') END;
UPDATE "CustomerNote" SET "text" = '(note removed on the test site)';
-- One-time codes, sign-in handshakes and message history about real people.
DELETE FROM "OtpRequest";
DELETE FROM "EmailOtp";
DELETE FROM "OAuthLogin";
DELETE FROM "WhatsAppLoginChallenge";
DELETE FROM "WhatsAppMessage";
-- Secrets and live connections: service keys, hosting vault, WhatsApp link, widget keys and staff phone notifications.
DELETE FROM "ServiceSetting";
DELETE FROM "VaultEntry";
DELETE FROM "VaultMeta";
DELETE FROM "WhatsAppConfig";
DELETE FROM "WidgetToken";
DELETE FROM "PushSubscription";
-- Rollback requests belong to the live release log.
DELETE FROM "ReleaseRollback";
COMMIT;
SQL
echo "Test database refreshed."
