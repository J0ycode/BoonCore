-- Boon Credits loyalty: one lot per paid order (expires 6 months after earning) and a signed ledger of every movement.
-- Orders record the credits they used and earned. Existing orders default to 0.
-- CreateEnum
CREATE TYPE "CreditEntryType" AS ENUM ('EARN', 'REDEEM', 'EXPIRE', 'REVERSE');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "creditDiscount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "creditsEarned" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "creditsRedeemed" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CreditLot" (
    "id" SERIAL NOT NULL,
    "customerId" INTEGER NOT NULL,
    "orderId" INTEGER NOT NULL,
    "earned" INTEGER NOT NULL,
    "reversed" INTEGER NOT NULL DEFAULT 0,
    "remaining" INTEGER NOT NULL,
    "earnedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreditLot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditEntry" (
    "id" SERIAL NOT NULL,
    "customerId" INTEGER NOT NULL,
    "type" "CreditEntryType" NOT NULL,
    "credits" INTEGER NOT NULL,
    "orderId" INTEGER,
    "lotId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CreditLot_orderId_key" ON "CreditLot"("orderId");

-- CreateIndex
CREATE INDEX "CreditLot_customerId_expiresAt_idx" ON "CreditLot"("customerId", "expiresAt");

-- CreateIndex
CREATE INDEX "CreditEntry_customerId_createdAt_idx" ON "CreditEntry"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "CreditEntry_orderId_idx" ON "CreditEntry"("orderId");

-- CreateIndex
CREATE INDEX "CreditEntry_lotId_idx" ON "CreditEntry"("lotId");

-- AddForeignKey
ALTER TABLE "CreditLot" ADD CONSTRAINT "CreditLot_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditLot" ADD CONSTRAINT "CreditLot_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "CreditLot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

