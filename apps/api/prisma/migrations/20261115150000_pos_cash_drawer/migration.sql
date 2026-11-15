-- POS cash drawer: expenses, withdrawals and pay-ins per shop and IST day, plus opening float carry-over.
CREATE TYPE "PosFloatSource" AS ENUM ('CARRIED', 'MANUAL');
CREATE TYPE "PosCashType" AS ENUM ('EXPENSE', 'WITHDRAWAL', 'PAY_IN');

ALTER TABLE "PosDayOpen" ADD COLUMN "floatSource" "PosFloatSource" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN "carriedFromDay" TEXT,
ADD COLUMN "overrideReason" TEXT;

ALTER TABLE "PosDayClose" ADD COLUMN "expensesTotal" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "withdrawalsTotal" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "payInsTotal" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "PosCashEntry" (
    "id" SERIAL NOT NULL,
    "locationId" INTEGER NOT NULL,
    "day" DATE NOT NULL,
    "type" "PosCashType" NOT NULL,
    "category" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "note" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdByName" TEXT NOT NULL,
    "approverId" INTEGER,
    "approverName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" INTEGER,
    "voidedByName" TEXT,
    "voidReason" TEXT,
    CONSTRAINT "PosCashEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PosCashEntry_amount_check" CHECK ("amount" > 0)
);

CREATE INDEX "PosCashEntry_locationId_day_idx" ON "PosCashEntry"("locationId", "day");
CREATE INDEX "PosCashEntry_day_idx" ON "PosCashEntry"("day");

ALTER TABLE "PosCashEntry" ADD CONSTRAINT "PosCashEntry_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
