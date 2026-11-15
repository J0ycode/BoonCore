-- Purchase bills: dealers (suppliers), uploaded bills with OCR drafts, bill lines and each dealer's learnt item mapping.
-- pg_trgm already exists (20261114160000_search); the Supplier name GIN index uses it for fuzzy dealer matching.
-- CreateEnum
CREATE TYPE "PurchaseBillStatus" AS ENUM ('DRAFT', 'VERIFIED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "PurchaseExtractStatus" AS ENUM ('PENDING', 'RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "Supplier" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "gstin" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "template" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseBill" (
    "id" SERIAL NOT NULL,
    "supplierId" INTEGER,
    "billNumber" TEXT,
    "billDate" DATE,
    "locationId" INTEGER,
    "subtotal" INTEGER,
    "tax" INTEGER,
    "total" INTEGER,
    "status" "PurchaseBillStatus" NOT NULL DEFAULT 'DRAFT',
    "extractStatus" "PurchaseExtractStatus" NOT NULL DEFAULT 'PENDING',
    "extractError" TEXT,
    "confidence" INTEGER,
    "rawText" TEXT,
    "extracted" JSONB,
    "files" JSONB NOT NULL,
    "discardReason" TEXT,
    "uploadedById" INTEGER NOT NULL,
    "verifiedById" INTEGER,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseBillItem" (
    "id" SERIAL NOT NULL,
    "billId" INTEGER NOT NULL,
    "line" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "hsn" TEXT,
    "qty" INTEGER NOT NULL,
    "unit" TEXT,
    "unitCost" INTEGER,
    "mrp" INTEGER,
    "sellingPrice" INTEGER,
    "discountPct" DOUBLE PRECISION,
    "taxPct" DOUBLE PRECISION,
    "amount" INTEGER,
    "variantId" INTEGER,
    "updateMrp" BOOLEAN NOT NULL DEFAULT false,
    "updatePrice" BOOLEAN NOT NULL DEFAULT false,
    "cellConfidence" JSONB,

    CONSTRAINT "PurchaseBillItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierItemMap" (
    "id" SERIAL NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "variantId" INTEGER NOT NULL,
    "timesUsed" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierItemMap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_gstin_key" ON "Supplier"("gstin");

-- CreateIndex
CREATE INDEX "Supplier_name_idx" ON "Supplier" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "PurchaseBill_status_createdAt_idx" ON "PurchaseBill"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseBill_supplierId_billNumber_key" ON "PurchaseBill"("supplierId", "billNumber");

-- CreateIndex
CREATE INDEX "PurchaseBillItem_billId_line_idx" ON "PurchaseBillItem"("billId", "line");

-- CreateIndex
CREATE INDEX "PurchaseBillItem_variantId_idx" ON "PurchaseBillItem"("variantId");

-- CreateIndex
CREATE INDEX "SupplierItemMap_variantId_idx" ON "SupplierItemMap"("variantId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierItemMap_supplierId_key_key" ON "SupplierItemMap"("supplierId", "key");

-- AddForeignKey
ALTER TABLE "PurchaseBill" ADD CONSTRAINT "PurchaseBill_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseBill" ADD CONSTRAINT "PurchaseBill_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseBill" ADD CONSTRAINT "PurchaseBill_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseBill" ADD CONSTRAINT "PurchaseBill_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseBillItem" ADD CONSTRAINT "PurchaseBillItem_billId_fkey" FOREIGN KEY ("billId") REFERENCES "PurchaseBill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseBillItem" ADD CONSTRAINT "PurchaseBillItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierItemMap" ADD CONSTRAINT "SupplierItemMap_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierItemMap" ADD CONSTRAINT "SupplierItemMap_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

