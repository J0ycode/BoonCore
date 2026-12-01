-- AlterTable
ALTER TABLE "PurchaseReturn" ALTER COLUMN "billId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "PurchaseReturnItem" ADD COLUMN     "taxPct" DOUBLE PRECISION,
ADD COLUMN     "unitCost" INTEGER,
ALTER COLUMN "billItemId" DROP NOT NULL;
