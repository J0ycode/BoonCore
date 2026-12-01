-- CreateEnum
CREATE TYPE "DamageType" AS ENUM ('TORN', 'BROKEN', 'STAINED', 'EXPIRED', 'SUPPLIER_DEFECT', 'OTHER');

-- AlterEnum
ALTER TYPE "StockMovementReason" ADD VALUE 'DAMAGED';

-- CreateTable
CREATE TABLE "DamagedEntry" (
    "id" SERIAL NOT NULL,
    "variantId" INTEGER NOT NULL,
    "locationId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,
    "type" "DamageType" NOT NULL,
    "note" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DamagedEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DamagedEntry_locationId_createdAt_idx" ON "DamagedEntry"("locationId", "createdAt");

-- CreateIndex
CREATE INDEX "DamagedEntry_createdAt_idx" ON "DamagedEntry"("createdAt");

-- AddForeignKey
ALTER TABLE "DamagedEntry" ADD CONSTRAINT "DamagedEntry_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DamagedEntry" ADD CONSTRAINT "DamagedEntry_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DamagedEntry" ADD CONSTRAINT "DamagedEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

