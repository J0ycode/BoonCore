-- POS v2: round-off, discount approval, exchanges, damaged returns, opening float, cash count, quick items.
CREATE TYPE "PosReturnCondition" AS ENUM ('RESTOCK', 'DAMAGED');

ALTER TABLE "PosSale" ADD COLUMN "roundOff" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "exchangeCredit" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "approverId" INTEGER,
ADD COLUMN "approverName" TEXT;

ALTER TABLE "PosReturn" ADD COLUMN "exchangeOrderId" INTEGER,
ADD COLUMN "exchangeAmount" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "PosReturnItem" ADD COLUMN "condition" "PosReturnCondition" NOT NULL DEFAULT 'RESTOCK';

ALTER TABLE "PosDayClose" ADD COLUMN "openingFloat" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "expectedCash" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "countedCash" INTEGER,
ADD COLUMN "variance" INTEGER,
ADD COLUMN "denominations" JSONB;

CREATE TABLE "PosDayOpen" (
    "id" SERIAL NOT NULL,
    "locationId" INTEGER NOT NULL,
    "day" TEXT NOT NULL,
    "openingFloat" INTEGER NOT NULL,
    "openedById" INTEGER NOT NULL,
    "openedByName" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosDayOpen_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PosFavourite" (
    "id" SERIAL NOT NULL,
    "locationId" INTEGER NOT NULL,
    "variantId" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PosFavourite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PosDayOpen_locationId_day_key" ON "PosDayOpen"("locationId", "day");
CREATE UNIQUE INDEX "PosFavourite_locationId_variantId_key" ON "PosFavourite"("locationId", "variantId");
CREATE INDEX "PosFavourite_variantId_idx" ON "PosFavourite"("variantId");

ALTER TABLE "PosDayOpen" ADD CONSTRAINT "PosDayOpen_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PosFavourite" ADD CONSTRAINT "PosFavourite_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PosFavourite" ADD CONSTRAINT "PosFavourite_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
