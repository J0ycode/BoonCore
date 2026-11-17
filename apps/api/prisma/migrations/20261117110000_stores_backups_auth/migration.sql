-- Stores pages, scheduled jobs (daily summary email, R2 backups), uptime checks, and customer Google / email-code login.
-- Location slugs are filled in by the API (name + town) on start-up and on save; existing rows stay NULL here.

-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "slug" TEXT;

-- AlterTable: customers made by Google or email-code login may have no phone yet.
ALTER TABLE "Customer" ALTER COLUMN "phone" DROP NOT NULL,
ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "googleSub" TEXT;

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
CREATE UNIQUE INDEX "Location_slug_key" ON "Location"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_googleSub_key" ON "Customer"("googleSub");

-- CreateIndex
CREATE UNIQUE INDEX "JobRun_job_runKey_key" ON "JobRun"("job", "runKey");

-- CreateIndex
CREATE INDEX "JobRun_job_startedAt_idx" ON "JobRun"("job", "startedAt");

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
