-- Website pipeline: products are created in the store system and reach the shop only after the website
-- manager accepts a stock transfer into the WEB location as Draft or Live.
CREATE TYPE "WebsiteStatus" AS ENUM ('NOT_LISTED', 'DRAFT', 'LIVE');
CREATE TYPE "WebsiteDecision" AS ENUM ('PENDING', 'DRAFT', 'LIVE', 'REJECTED');

ALTER TABLE "Product" ADD COLUMN "websiteStatus" "WebsiteStatus" NOT NULL DEFAULT 'NOT_LISTED';

ALTER TABLE "StockTransfer" ADD COLUMN "websiteDecision" "WebsiteDecision",
ADD COLUMN "decidedById" INTEGER,
ADD COLUMN "decidedAt" TIMESTAMP(3),
ADD COLUMN "decisionNote" TEXT;

CREATE INDEX "Product_websiteStatus_isActive_idx" ON "Product"("websiteStatus", "isActive");
CREATE INDEX "StockTransfer_websiteDecision_idx" ON "StockTransfer"("websiteDecision");

ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill. Active products that already had a website presence (a WEB stock row or a photo) stay on the
-- shop as LIVE. Archived products become DRAFT so un-archiving does not silently publish them. Everything
-- else is NOT_LISTED until a transfer to the website is accepted.
UPDATE "Product" p SET "websiteStatus" = 'LIVE'
WHERE p."isActive" = true AND (
  EXISTS (
    SELECT 1 FROM "InventoryLevel" il
    JOIN "ProductVariant" v ON v."id" = il."variantId"
    JOIN "Location" l ON l."id" = il."locationId"
    WHERE v."productId" = p."id" AND l."type" = 'ONLINE'
  )
  OR EXISTS (SELECT 1 FROM "ProductImage" i WHERE i."productId" = p."id")
);
UPDATE "Product" SET "websiteStatus" = 'DRAFT' WHERE "isActive" = false;

-- Transfers already sent to the website before this change are waiting for a decision.
UPDATE "StockTransfer" t SET "websiteDecision" = 'PENDING'
FROM "Location" l
WHERE l."id" = t."toLocationId" AND l."type" = 'ONLINE' AND t."status" IN ('DRAFT', 'SENT');
