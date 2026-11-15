-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD', 'UPI');

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "method" "PaymentMethod",
ADD COLUMN "reference" TEXT;

-- CreateTable
CREATE TABLE "PosSale" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "locationId" INTEGER NOT NULL,
    "cashierId" INTEGER NOT NULL,
    "cashierName" TEXT NOT NULL,
    "cashTendered" INTEGER NOT NULL DEFAULT 0,
    "changeGiven" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosSale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosReturn" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "orderId" INTEGER NOT NULL,
    "locationId" INTEGER NOT NULL,
    "refundMethod" "PaymentMethod" NOT NULL,
    "refundAmount" INTEGER NOT NULL,
    "refundReference" TEXT,
    "reason" TEXT,
    "cashierId" INTEGER NOT NULL,
    "cashierName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosReturnItem" (
    "id" SERIAL NOT NULL,
    "returnId" INTEGER NOT NULL,
    "orderItemId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,

    CONSTRAINT "PosReturnItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosDayClose" (
    "id" SERIAL NOT NULL,
    "locationId" INTEGER NOT NULL,
    "day" TEXT NOT NULL,
    "saleCount" INTEGER NOT NULL,
    "grossSales" INTEGER NOT NULL,
    "discounts" INTEGER NOT NULL,
    "netSales" INTEGER NOT NULL,
    "cashSales" INTEGER NOT NULL,
    "cardSales" INTEGER NOT NULL,
    "upiSales" INTEGER NOT NULL,
    "returnCount" INTEGER NOT NULL,
    "refunds" INTEGER NOT NULL,
    "cashRefunds" INTEGER NOT NULL,
    "cardRefunds" INTEGER NOT NULL,
    "upiRefunds" INTEGER NOT NULL,
    "cashInDrawer" INTEGER NOT NULL,
    "note" TEXT,
    "closedById" INTEGER NOT NULL,
    "closedByName" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosDayClose_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PosSale_orderId_key" ON "PosSale"("orderId");

-- CreateIndex
CREATE INDEX "PosSale_locationId_createdAt_idx" ON "PosSale"("locationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PosReturn_number_key" ON "PosReturn"("number");

-- CreateIndex
CREATE INDEX "PosReturn_orderId_idx" ON "PosReturn"("orderId");

-- CreateIndex
CREATE INDEX "PosReturn_locationId_createdAt_idx" ON "PosReturn"("locationId", "createdAt");

-- CreateIndex
CREATE INDEX "PosReturnItem_returnId_idx" ON "PosReturnItem"("returnId");

-- CreateIndex
CREATE INDEX "PosReturnItem_orderItemId_idx" ON "PosReturnItem"("orderItemId");

-- CreateIndex
CREATE UNIQUE INDEX "PosDayClose_locationId_day_key" ON "PosDayClose"("locationId", "day");

-- AddForeignKey
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturnItem" ADD CONSTRAINT "PosReturnItem_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "PosReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturnItem" ADD CONSTRAINT "PosReturnItem_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosDayClose" ADD CONSTRAINT "PosDayClose_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
