-- Who assisted the customer on a POS bill (picked on the till), kept as id + name like the cashier.
ALTER TABLE "PosSale" ADD COLUMN "assistedById" INTEGER;
ALTER TABLE "PosSale" ADD COLUMN "assistedByName" TEXT;
CREATE INDEX "PosSale_cashierId_createdAt_idx" ON "PosSale"("cashierId", "createdAt");
CREATE INDEX "PosSale_assistedById_createdAt_idx" ON "PosSale"("assistedById", "createdAt");
