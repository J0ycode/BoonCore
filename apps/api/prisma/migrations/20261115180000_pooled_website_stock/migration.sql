-- Pooled website stock: the website sells from every active physical location (minus a per-product reserve)
-- instead of a separate WEB stock, and the store sends products to a website inbox instead of transferring stock.
-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "pickFrom" JSONB;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "websiteReserve" INTEGER NOT NULL DEFAULT 2;

-- CreateTable
CREATE TABLE "WebsiteSubmission" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "status" "WebsiteDecision" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "submittedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "WebsiteSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WebsiteSubmission_status_createdAt_idx" ON "WebsiteSubmission"("status", "createdAt");

-- CreateIndex
CREATE INDEX "WebsiteSubmission_productId_idx" ON "WebsiteSubmission"("productId");

-- AddForeignKey
ALTER TABLE "WebsiteSubmission" ADD CONSTRAINT "WebsiteSubmission_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteSubmission" ADD CONSTRAINT "WebsiteSubmission_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteSubmission" ADD CONSTRAINT "WebsiteSubmission_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- BACKFILL START
-- Open transfers to the website become inbox submissions (one per product not yet live) and their stock goes back.
INSERT INTO "WebsiteSubmission" ("productId", "note", "submittedById", "createdAt")
SELECT DISTINCT ON (v."productId") v."productId", t."note", t."createdById", t."createdAt"
FROM "StockTransfer" t
JOIN "Location" l ON l."id" = t."toLocationId" AND l."type" = 'ONLINE'
JOIN "StockTransferItem" i ON i."transferId" = t."id"
JOIN "ProductVariant" v ON v."id" = i."variantId"
JOIN "Product" p ON p."id" = v."productId"
WHERE t."status" IN ('DRAFT', 'SENT') AND p."websiteStatus" <> 'LIVE'
  AND NOT EXISTS (SELECT 1 FROM "WebsiteSubmission" s WHERE s."productId" = v."productId" AND s."status" = 'PENDING')
ORDER BY v."productId", t."createdAt" DESC;

INSERT INTO "StockMovement" ("variantId", "locationId", "delta", "reason", "refType", "refId", "note")
SELECT i."variantId", t."fromLocationId", i."qty", 'TRANSFER_IN', 'transfer', t."id", 'pooled website stock migration: ' || t."number" || ' returned'
FROM "StockTransfer" t
JOIN "Location" l ON l."id" = t."toLocationId" AND l."type" = 'ONLINE'
JOIN "StockTransferItem" i ON i."transferId" = t."id"
WHERE t."status" = 'SENT';

INSERT INTO "InventoryLevel" ("variantId", "locationId", "quantity", "updatedAt")
SELECT i."variantId", t."fromLocationId", SUM(i."qty"), CURRENT_TIMESTAMP
FROM "StockTransfer" t
JOIN "Location" l ON l."id" = t."toLocationId" AND l."type" = 'ONLINE'
JOIN "StockTransferItem" i ON i."transferId" = t."id"
WHERE t."status" = 'SENT'
GROUP BY i."variantId", t."fromLocationId"
ON CONFLICT ("variantId", "locationId") DO UPDATE SET "quantity" = "InventoryLevel"."quantity" + EXCLUDED."quantity", "updatedAt" = CURRENT_TIMESTAMP;

UPDATE "StockTransfer" t SET "status" = 'CANCELLED', "cancelledAt" = CURRENT_TIMESTAMP,
  "note" = COALESCE(t."note" || ' · ', '') || 'Converted to a website submission (pooled website stock)'
FROM "Location" l
WHERE l."id" = t."toLocationId" AND l."type" = 'ONLINE' AND t."status" IN ('DRAFT', 'SENT');

-- Stock on hand at the WEB location moves to the main store room, logged on both sides.
INSERT INTO "StockMovement" ("variantId", "locationId", "delta", "reason", "note")
SELECT il."variantId", il."locationId", -il."quantity", 'TRANSFER_OUT', 'pooled website stock migration'
FROM "InventoryLevel" il JOIN "Location" l ON l."id" = il."locationId" AND l."type" = 'ONLINE'
WHERE il."quantity" > 0 AND EXISTS (SELECT 1 FROM "Location" WHERE "code" = 'MAIN');

INSERT INTO "StockMovement" ("variantId", "locationId", "delta", "reason", "note")
SELECT il."variantId", (SELECT "id" FROM "Location" WHERE "code" = 'MAIN'), il."quantity", 'TRANSFER_IN', 'pooled website stock migration'
FROM "InventoryLevel" il JOIN "Location" l ON l."id" = il."locationId" AND l."type" = 'ONLINE'
WHERE il."quantity" > 0 AND EXISTS (SELECT 1 FROM "Location" WHERE "code" = 'MAIN');

INSERT INTO "InventoryLevel" ("variantId", "locationId", "quantity", "updatedAt")
SELECT il."variantId", (SELECT "id" FROM "Location" WHERE "code" = 'MAIN'), SUM(il."quantity"), CURRENT_TIMESTAMP
FROM "InventoryLevel" il JOIN "Location" l ON l."id" = il."locationId" AND l."type" = 'ONLINE'
WHERE il."quantity" > 0 AND EXISTS (SELECT 1 FROM "Location" WHERE "code" = 'MAIN')
GROUP BY il."variantId"
ON CONFLICT ("variantId", "locationId") DO UPDATE SET "quantity" = "InventoryLevel"."quantity" + EXCLUDED."quantity", "updatedAt" = CURRENT_TIMESTAMP;

UPDATE "InventoryLevel" il SET "quantity" = 0, "updatedAt" = CURRENT_TIMESTAMP
FROM "Location" l
WHERE l."id" = il."locationId" AND l."type" = 'ONLINE' AND il."quantity" > 0 AND EXISTS (SELECT 1 FROM "Location" WHERE "code" = 'MAIN');

-- The WEB row stays (old movements and orders reference it) but no longer holds or receives stock.
UPDATE "Location" SET "active" = false WHERE "type" = 'ONLINE';

-- ProductVariant.stock becomes the pooled website quantity: active physical stock minus the product's reserve.
UPDATE "ProductVariant" v SET "stock" = GREATEST(0, COALESCE((
  SELECT SUM(il."quantity") FROM "InventoryLevel" il JOIN "Location" l ON l."id" = il."locationId"
  WHERE il."variantId" = v."id" AND l."type" <> 'ONLINE' AND l."active"
), 0) - p."websiteReserve")
FROM "Product" p
WHERE p."id" = v."productId";
-- BACKFILL END

-- DropForeignKey
ALTER TABLE "StockTransfer" DROP CONSTRAINT "StockTransfer_decidedById_fkey";

-- DropIndex
DROP INDEX "StockTransfer_websiteDecision_idx";

-- AlterTable
ALTER TABLE "StockTransfer" DROP COLUMN "decidedAt",
DROP COLUMN "decidedById",
DROP COLUMN "decisionNote",
DROP COLUMN "websiteDecision";
