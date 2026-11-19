-- Lines whose stock is already on the shelf. Stock is now added line by line from an open bill ("Add products"),
-- so closing the bill must skip these. Every line of an already-verified bill was posted when it was verified.
ALTER TABLE "PurchaseBillItem" ADD COLUMN "received" BOOLEAN NOT NULL DEFAULT false;

UPDATE "PurchaseBillItem" i
SET "received" = true
FROM "PurchaseBill" b
WHERE b."id" = i."billId" AND b."status" = 'VERIFIED' AND i."variantId" IS NOT NULL;
