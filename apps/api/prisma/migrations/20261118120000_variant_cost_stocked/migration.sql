-- Store "Import stock" follow-up: a size's purchase price (owner/developer only) and the date it was first stocked.
ALTER TABLE "ProductVariant" ADD COLUMN "costPrice" INTEGER;
ALTER TABLE "ProductVariant" ADD COLUMN "stockedSince" DATE;
