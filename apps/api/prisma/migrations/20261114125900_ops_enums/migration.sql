-- New staff roles. Kept in its own migration: Postgres cannot use a new enum value in the transaction that adds it.
ALTER TYPE "StaffRole" ADD VALUE IF NOT EXISTS 'MANAGER';
ALTER TYPE "StaffRole" ADD VALUE IF NOT EXISTS 'CASHIER';
