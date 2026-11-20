-- Returns take back the discount given on the returned units. Existing rows default to 0.
-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "lineDiscount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PosReturn" ADD COLUMN     "discountTakenBack" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "roundOff" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PosReturnItem" ADD COLUMN     "discountShare" INTEGER NOT NULL DEFAULT 0;
