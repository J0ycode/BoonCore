-- Bill archive: owner folders (many-to-many), archive filter columns and indexes. pg_trgm exists since 20261114160000_search.
-- AlterTable
ALTER TABLE "PurchaseBill" ADD COLUMN     "duplicateOfId" INTEGER,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "pageCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "thumb" TEXT;

-- CreateTable
CREATE TABLE "BillFolder" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillFolder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseBillFolder" (
    "billId" INTEGER NOT NULL,
    "folderId" INTEGER NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseBillFolder_pkey" PRIMARY KEY ("billId","folderId")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillFolder_nameKey_key" ON "BillFolder"("nameKey");

-- CreateIndex
CREATE INDEX "PurchaseBillFolder_folderId_idx" ON "PurchaseBillFolder"("folderId");

-- CreateIndex
CREATE INDEX "PurchaseBill_billDate_idx" ON "PurchaseBill"("billDate");

-- CreateIndex
CREATE INDEX "PurchaseBill_createdAt_idx" ON "PurchaseBill"("createdAt");

-- CreateIndex
CREATE INDEX "PurchaseBill_total_idx" ON "PurchaseBill"("total");

-- CreateIndex
CREATE INDEX "PurchaseBill_locationId_idx" ON "PurchaseBill"("locationId");

-- CreateIndex
CREATE INDEX "PurchaseBill_uploadedById_idx" ON "PurchaseBill"("uploadedById");

-- CreateIndex
CREATE INDEX "PurchaseBill_verifiedById_idx" ON "PurchaseBill"("verifiedById");

-- CreateIndex
CREATE INDEX "PurchaseBill_extractStatus_idx" ON "PurchaseBill"("extractStatus");

-- CreateIndex
CREATE INDEX "PurchaseBill_duplicateOfId_idx" ON "PurchaseBill"("duplicateOfId");

-- CreateIndex
CREATE INDEX "PurchaseBill_billNumber_trgm_idx" ON "PurchaseBill" USING GIN ("billNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "PurchaseBill_notes_trgm_idx" ON "PurchaseBill" USING GIN ("notes" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "PurchaseBillItem_description_trgm_idx" ON "PurchaseBillItem" USING GIN ("description" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Supplier_gstin_trgm_idx" ON "Supplier" USING GIN ("gstin" gin_trgm_ops);

-- AddForeignKey
ALTER TABLE "PurchaseBillFolder" ADD CONSTRAINT "PurchaseBillFolder_billId_fkey" FOREIGN KEY ("billId") REFERENCES "PurchaseBill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseBillFolder" ADD CONSTRAINT "PurchaseBillFolder_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "BillFolder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill: page count from the stored file list, and the duplicate flag extraction already recorded in "extracted".
UPDATE "PurchaseBill" SET "pageCount" = jsonb_array_length("files") WHERE jsonb_typeof("files") = 'array';
UPDATE "PurchaseBill" SET "duplicateOfId" = ("extracted"->'duplicateOf'->>'id')::int
WHERE jsonb_typeof("extracted"->'duplicateOf') = 'object' AND ("extracted"->'duplicateOf'->>'id') ~ '^[0-9]+$';
