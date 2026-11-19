-- Stock is now added from Products into a location picked on the form; a linked bill line records where it went
-- and the movement that put it there (for Undo).
ALTER TABLE "PurchaseBillItem" ADD COLUMN "locationId" INTEGER;
ALTER TABLE "PurchaseBillItem" ADD COLUMN "movementId" INTEGER;

CREATE UNIQUE INDEX "PurchaseBillItem_movementId_key" ON "PurchaseBillItem"("movementId");
CREATE INDEX "PurchaseBillItem_locationId_idx" ON "PurchaseBillItem"("locationId");

ALTER TABLE "PurchaseBillItem" ADD CONSTRAINT "PurchaseBillItem_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Lines already in stock went into their bill's location.
UPDATE "PurchaseBillItem" i
SET "locationId" = b."locationId"
FROM "PurchaseBill" b
WHERE b."id" = i."billId" AND i."received" = true;
