-- Shop stock workflow: shop requests and store return requests, partial transfer receipt, website order pick status,
-- and shop-scoped stock notifications.
CREATE TYPE "StockRequestType" AS ENUM ('SHOP_REQUEST', 'RETURN_REQUEST');
CREATE TYPE "StockRequestStatus" AS ENUM ('OPEN', 'APPROVED', 'PARTIAL', 'DECLINED', 'CANCELLED', 'FULFILLED');

CREATE TABLE "StockRequest" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "type" "StockRequestType" NOT NULL,
    "status" "StockRequestStatus" NOT NULL DEFAULT 'OPEN',
    "fromLocationId" INTEGER NOT NULL,
    "toLocationId" INTEGER NOT NULL,
    "note" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "fulfilledAt" TIMESTAMP(3),
    CONSTRAINT "StockRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StockRequest_number_key" ON "StockRequest"("number");
CREATE INDEX "StockRequest_type_status_createdAt_idx" ON "StockRequest"("type", "status", "createdAt");
CREATE INDEX "StockRequest_fromLocationId_status_idx" ON "StockRequest"("fromLocationId", "status");
CREATE INDEX "StockRequest_toLocationId_status_idx" ON "StockRequest"("toLocationId", "status");
ALTER TABLE "StockRequest" ADD CONSTRAINT "StockRequest_fromLocationId_fkey" FOREIGN KEY ("fromLocationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StockRequest" ADD CONSTRAINT "StockRequest_toLocationId_fkey" FOREIGN KEY ("toLocationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StockRequest" ADD CONSTRAINT "StockRequest_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockRequest" ADD CONSTRAINT "StockRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "StockRequestLine" (
    "id" SERIAL NOT NULL,
    "requestId" INTEGER NOT NULL,
    "variantId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,
    "sentQty" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "StockRequestLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockRequestLine_qty_positive" CHECK ("qty" > 0 AND "sentQty" >= 0)
);
CREATE UNIQUE INDEX "StockRequestLine_requestId_variantId_key" ON "StockRequestLine"("requestId", "variantId");
ALTER TABLE "StockRequestLine" ADD CONSTRAINT "StockRequestLine_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "StockRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StockRequestLine" ADD CONSTRAINT "StockRequestLine_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StockTransfer" ADD COLUMN "receivedById" INTEGER,
ADD COLUMN "receiveNote" TEXT,
ADD COLUMN "requestId" INTEGER;
CREATE INDEX "StockTransfer_toLocationId_status_idx" ON "StockTransfer"("toLocationId", "status");
CREATE INDEX "StockTransfer_requestId_idx" ON "StockTransfer"("requestId");
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "StockRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "StockTransferItem" ADD COLUMN "receivedQty" INTEGER;
-- Transfers received before this change arrived in full.
UPDATE "StockTransferItem" i SET "receivedQty" = i."qty" FROM "StockTransfer" t WHERE t."id" = i."transferId" AND t."status" = 'RECEIVED';

CREATE TABLE "OrderPick" (
    "id" SERIAL NOT NULL,
    "orderItemId" INTEGER NOT NULL,
    "locationId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,
    "pickedAt" TIMESTAMP(3),
    "pickedById" INTEGER,
    "handedOverAt" TIMESTAMP(3),
    "handedOverById" INTEGER,
    CONSTRAINT "OrderPick_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OrderPick_orderItemId_locationId_key" ON "OrderPick"("orderItemId", "locationId");
CREATE INDEX "OrderPick_locationId_idx" ON "OrderPick"("locationId");
ALTER TABLE "OrderPick" ADD CONSTRAINT "OrderPick_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrderPick" ADD CONSTRAINT "OrderPick_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrderPick" ADD CONSTRAINT "OrderPick_pickedById_fkey" FOREIGN KEY ("pickedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OrderPick" ADD CONSTRAINT "OrderPick_handedOverById_fkey" FOREIGN KEY ("handedOverById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SecurityAlert" ADD COLUMN "locationId" INTEGER,
ADD COLUMN "link" TEXT;
CREATE INDEX "SecurityAlert_category_locationId_createdAt_idx" ON "SecurityAlert"("category", "locationId", "createdAt");
