-- CreateEnum
CREATE TYPE "PosEditKind" AS ENUM ('SALE', 'CASH');

-- AlterEnum
ALTER TYPE "StockMovementReason" ADD VALUE 'POS_SALE_EDIT';

-- AlterTable
ALTER TABLE "PosCashEntry" ADD COLUMN     "editedAt" TIMESTAMP(3),
ADD COLUMN     "editedByName" TEXT;

-- AlterTable
ALTER TABLE "PosSale" ADD COLUMN     "editedAt" TIMESTAMP(3),
ADD COLUMN     "editedByName" TEXT;

-- CreateTable
CREATE TABLE "PosEdit" (
    "id" SERIAL NOT NULL,
    "kind" "PosEditKind" NOT NULL,
    "locationId" INTEGER NOT NULL,
    "orderId" INTEGER,
    "orderNo" TEXT,
    "cashEntryId" INTEGER,
    "editedById" INTEGER NOT NULL,
    "editedByName" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosEdit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PosEdit_orderId_idx" ON "PosEdit"("orderId");

-- CreateIndex
CREATE INDEX "PosEdit_cashEntryId_idx" ON "PosEdit"("cashEntryId");

-- CreateIndex
CREATE INDEX "PosEdit_locationId_createdAt_idx" ON "PosEdit"("locationId", "createdAt");

-- AddForeignKey
ALTER TABLE "PosEdit" ADD CONSTRAINT "PosEdit_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosEdit" ADD CONSTRAINT "PosEdit_cashEntryId_fkey" FOREIGN KEY ("cashEntryId") REFERENCES "PosCashEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- AlterTable
ALTER TABLE "PosSale" ADD COLUMN     "assistedByCode" TEXT,
ADD COLUMN     "cashierCode" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "staffCode" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_staffCode_key" ON "User"("staffCode");

-- Back-fill: every existing account (deleted ones too, so their codes are never reused) gets "01", "02", ... in the
-- order the accounts were created. Accounts past the 99th stay without a code.
UPDATE "User" AS u
SET "staffCode" = LPAD(r.n::text, 2, '0')
FROM (SELECT "id", ROW_NUMBER() OVER (ORDER BY "createdAt", "id") AS n FROM "User") AS r
WHERE u."id" = r."id" AND r.n <= 99;
