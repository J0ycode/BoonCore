-- Bill payment: paid / partly paid (amount) / not paid, with a due date for the rest.
-- CreateEnum
CREATE TYPE "PurchasePaymentStatus" AS ENUM ('PAID', 'PARTIAL', 'UNPAID');

-- AlterTable
ALTER TABLE "PurchaseBill" ADD COLUMN     "amountPaid" INTEGER,
ADD COLUMN     "dueDate" DATE,
ADD COLUMN     "paymentStatus" "PurchasePaymentStatus";

-- CreateIndex
CREATE INDEX "PurchaseBill_paymentStatus_dueDate_idx" ON "PurchaseBill"("paymentStatus", "dueDate");
