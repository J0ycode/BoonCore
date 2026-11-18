-- Store app "Import stock": one row per import run (idempotent by the client's key) and a product's usual supplier.
CREATE TABLE "StockImport" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "locationId" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "userId" INTEGER,
    "rowCount" INTEGER NOT NULL,
    "newProducts" INTEGER NOT NULL DEFAULT 0,
    "newSizes" INTEGER NOT NULL DEFAULT 0,
    "matched" INTEGER NOT NULL DEFAULT 0,
    "pieces" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "batchesDone" INTEGER NOT NULL DEFAULT 0,
    "results" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "StockImport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StockImport_key_key" ON "StockImport"("key");
CREATE INDEX "StockImport_createdAt_idx" ON "StockImport"("createdAt");
ALTER TABLE "StockImport" ADD CONSTRAINT "StockImport_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockImport" ADD CONSTRAINT "StockImport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Product" ADD COLUMN "supplierId" INTEGER;
CREATE INDEX "Product_supplierId_idx" ON "Product"("supplierId");
ALTER TABLE "Product" ADD CONSTRAINT "Product_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
