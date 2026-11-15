-- Stock put back when staff delete an online order or a POS sale. Kept in its own migration because Postgres
-- cannot use a new enum value in the transaction that adds it.
ALTER TYPE "StockMovementReason" ADD VALUE IF NOT EXISTS 'ORDER_DELETED';
ALTER TYPE "StockMovementReason" ADD VALUE IF NOT EXISTS 'POS_SALE_DELETED';
