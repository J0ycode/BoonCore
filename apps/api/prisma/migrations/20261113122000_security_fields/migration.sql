-- AlterTable
ALTER TABLE "Coupon" ADD COLUMN     "perCustomerLimit" INTEGER;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "tokenVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "canSendOtp" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tokenVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "OtpAccessLog" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "otpRequestId" INTEGER,
    "action" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtpAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OtpAccessLog_userId_at_idx" ON "OtpAccessLog"("userId", "at");

-- AddForeignKey
ALTER TABLE "OtpAccessLog" ADD CONSTRAINT "OtpAccessLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_perCustomerLimit_positive" CHECK ("perCustomerLimit" IS NULL OR "perCustomerLimit" > 0);
