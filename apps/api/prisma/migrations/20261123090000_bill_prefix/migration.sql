-- Bill numbers: each shop gets a bill prefix (POSB1-00001). POS sales at a shop without one are refused.
-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "billPrefix" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Location_billPrefix_key" ON "Location"("billPrefix");

-- Set the prefixes for the two shops.
UPDATE "Location" SET "billPrefix" = 'POSB1' WHERE "code" = 'BOON';
UPDATE "Location" SET "billPrefix" = 'POSB2' WHERE "code" = 'BB';
