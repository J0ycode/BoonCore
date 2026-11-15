-- Shop search: trigram GIN indexes back ILIKE '%term%' and similarity (%, <%) lookups.
-- pg_trgm trigrams are case-folded, so plain-column indexes serve case-insensitive search without lower().
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "Product_name_idx" ON "Product" USING GIN ("name" gin_trgm_ops);
-- Listing search keeps matching descriptions (as before); without this the OR would force a sequential scan.
CREATE INDEX "Product_description_idx" ON "Product" USING GIN ("description" gin_trgm_ops);
CREATE INDEX "Category_name_idx" ON "Category" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "ProductVariant_sku_idx" ON "ProductVariant" USING GIN ("sku" gin_trgm_ops);
