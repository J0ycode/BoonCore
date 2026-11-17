-- Manual refund tasks, back-in-stock requests and gift wrap on orders.
-- Refunds are never sent through the gateway: staff pay them by hand and mark the task done.

-- CreateEnum
CREATE TYPE "RefundTaskStatus" AS ENUM ('TODO', 'DONE');

-- CreateEnum
CREATE TYPE "RefundMethod" AS ENUM ('CASHFREE', 'UPI', 'BANK', 'CASH');

-- CreateEnum
CREATE TYPE "BackInStockStatus" AS ENUM ('WAITING', 'PENDING', 'SENT');

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "googleSub" TEXT,
ALTER COLUMN "phone" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "slug" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "giftNote" TEXT,
ADD COLUMN     "giftWrap" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "giftWrapFee" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "RefundTask" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "dedupeKey" TEXT,
    "status" "RefundTaskStatus" NOT NULL DEFAULT 'TODO',
    "createdById" INTEGER,
    "method" "RefundMethod",
    "reference" TEXT,
    "note" TEXT,
    "doneById" INTEGER,
    "doneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RefundTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BackInStockRequest" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "variantId" INTEGER NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "status" "BackInStockStatus" NOT NULL DEFAULT 'WAITING',
    "triggeredAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BackInStockRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobRun" (
    "id" SERIAL NOT NULL,
    "job" TEXT NOT NULL,
    "runKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "detail" TEXT,
    "sizeBytes" BIGINT,

    CONSTRAINT "JobRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UptimeCheck" (
    "id" SERIAL NOT NULL,
    "slot" TIMESTAMP(3) NOT NULL,
    "apiOk" BOOLEAN NOT NULL,
    "dbOk" BOOLEAN NOT NULL,
    "diskOk" BOOLEAN NOT NULL,
    "diskFreeBytes" BIGINT,
    "backupOk" BOOLEAN,
    "backupAgeHours" INTEGER,
    "ok" BOOLEAN NOT NULL,
    "detail" TEXT,

    CONSTRAINT "UptimeCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailOtp" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "ip" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailOtp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OAuthLogin" (
    "id" SERIAL NOT NULL,
    "stateHash" TEXT NOT NULL,
    "codeVerifier" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "returnTo" TEXT NOT NULL,
    "linkCustomerId" INTEGER,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthLogin_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RefundTask_dedupeKey_key" ON "RefundTask"("dedupeKey");

-- CreateIndex
CREATE INDEX "RefundTask_status_createdAt_idx" ON "RefundTask"("status", "createdAt");

-- CreateIndex
CREATE INDEX "RefundTask_orderId_idx" ON "RefundTask"("orderId");

-- CreateIndex
CREATE INDEX "BackInStockRequest_variantId_status_idx" ON "BackInStockRequest"("variantId", "status");

-- CreateIndex
CREATE INDEX "BackInStockRequest_productId_status_idx" ON "BackInStockRequest"("productId", "status");

-- CreateIndex
CREATE INDEX "BackInStockRequest_status_triggeredAt_idx" ON "BackInStockRequest"("status", "triggeredAt");

-- CreateIndex
CREATE INDEX "JobRun_job_startedAt_idx" ON "JobRun"("job", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "JobRun_job_runKey_key" ON "JobRun"("job", "runKey");

-- CreateIndex
CREATE UNIQUE INDEX "UptimeCheck_slot_key" ON "UptimeCheck"("slot");

-- CreateIndex
CREATE INDEX "UptimeCheck_slot_ok_idx" ON "UptimeCheck"("slot", "ok");

-- CreateIndex
CREATE INDEX "EmailOtp_email_idx" ON "EmailOtp"("email");

-- CreateIndex
CREATE INDEX "EmailOtp_expiresAt_idx" ON "EmailOtp"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthLogin_stateHash_key" ON "OAuthLogin"("stateHash");

-- CreateIndex
CREATE INDEX "OAuthLogin_expiresAt_idx" ON "OAuthLogin"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_googleSub_key" ON "Customer"("googleSub");

-- CreateIndex
CREATE UNIQUE INDEX "Location_slug_key" ON "Location"("slug");

-- AddForeignKey
ALTER TABLE "RefundTask" ADD CONSTRAINT "RefundTask_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundTask" ADD CONSTRAINT "RefundTask_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundTask" ADD CONSTRAINT "RefundTask_doneById_fkey" FOREIGN KEY ("doneById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BackInStockRequest" ADD CONSTRAINT "BackInStockRequest_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BackInStockRequest" ADD CONSTRAINT "BackInStockRequest_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A request needs a way to reach the customer.
ALTER TABLE "BackInStockRequest" ADD CONSTRAINT "BackInStockRequest_contact_present" CHECK ("email" IS NOT NULL OR "phone" IS NOT NULL);

-- Gift wrap fee and amounts are paise and never negative.
ALTER TABLE "Order" ADD CONSTRAINT "Order_giftWrapFee_nonnegative" CHECK ("giftWrapFee" >= 0);
ALTER TABLE "RefundTask" ADD CONSTRAINT "RefundTask_amount_positive" CHECK ("amount" > 0);
