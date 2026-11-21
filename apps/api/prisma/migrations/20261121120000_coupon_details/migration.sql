-- Coupons: free shipping type, minimum item quantity, first-order-only and a staff note. Existing rows keep their behaviour.
-- AlterEnum
ALTER TYPE "CouponType" ADD VALUE 'FREE_SHIPPING';

-- AlterTable
ALTER TABLE "Coupon" ADD COLUMN     "firstOrderOnly" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "minQuantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "note" TEXT;

-- CreateIndex
CREATE INDEX "Order_couponId_idx" ON "Order"("couponId");
