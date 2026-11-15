-- The website is a stock location of its own. Postgres cannot use a new enum value in the transaction that adds it,
-- so the Website location and the stock split are in the next migration.
ALTER TYPE "LocationType" ADD VALUE IF NOT EXISTS 'ONLINE';
