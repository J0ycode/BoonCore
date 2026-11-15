-- POS payments are recorded with their own provider. Postgres cannot use a new enum value in the transaction that
-- adds it, so the POS tables are in the next migration.
ALTER TYPE "PaymentProvider" ADD VALUE IF NOT EXISTS 'POS';
