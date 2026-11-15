-- All stock is received at the MAIN warehouse and transferred out from there. The website sells only the stock
-- transferred to the WEB location, and ProductVariant.stock now mirrors WEB instead of MAIN.
INSERT INTO "Location" ("name", "code", "type") VALUES ('Website', 'WEB', 'ONLINE')
ON CONFLICT ("code") DO NOTHING;

-- The current online stock moves from MAIN to WEB. The ledger records it as a transfer so it still sums to the levels.
INSERT INTO "StockMovement" ("variantId", "locationId", "delta", "reason", "note")
SELECT il."variantId", il."locationId", -LEAST(il."quantity", v."stock"), 'TRANSFER_OUT', 'Website stock split'
FROM "InventoryLevel" il
JOIN "ProductVariant" v ON v."id" = il."variantId"
JOIN "Location" l ON l."id" = il."locationId"
WHERE l."code" = 'MAIN' AND LEAST(il."quantity", v."stock") > 0;

UPDATE "InventoryLevel" il
SET "quantity" = GREATEST(il."quantity" - GREATEST(v."stock", 0), 0), "updatedAt" = CURRENT_TIMESTAMP
FROM "ProductVariant" v, "Location" l
WHERE v."id" = il."variantId" AND l."id" = il."locationId" AND l."code" = 'MAIN' AND v."stock" > 0;

INSERT INTO "InventoryLevel" ("variantId", "locationId", "quantity", "updatedAt")
SELECT v."id", l."id", GREATEST(v."stock", 0), CURRENT_TIMESTAMP
FROM "ProductVariant" v CROSS JOIN "Location" l
WHERE l."code" = 'WEB'
ON CONFLICT ("variantId", "locationId") DO NOTHING;

INSERT INTO "StockMovement" ("variantId", "locationId", "delta", "reason", "note")
SELECT v."id", l."id", v."stock", 'TRANSFER_IN', 'Website stock split'
FROM "ProductVariant" v CROSS JOIN "Location" l
WHERE l."code" = 'WEB' AND v."stock" > 0;
