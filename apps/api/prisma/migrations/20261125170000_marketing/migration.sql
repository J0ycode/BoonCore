-- Marketing workspace: campaigns, their items (plans, scripts, captions) and the image library.
-- CreateEnum
CREATE TYPE "MarketingCampaignStatus" AS ENUM ('PLANNING', 'ACTIVE', 'DONE');

-- CreateEnum
CREATE TYPE "MarketingItemType" AS ENUM ('PLAN', 'VIDEO_SCRIPT', 'POST', 'WHATSAPP', 'GOOGLE_POST', 'IDEA');

-- CreateEnum
CREATE TYPE "MarketingChannel" AS ENUM ('INSTAGRAM', 'FACEBOOK', 'WHATSAPP', 'GOOGLE', 'WEBSITE', 'IN_STORE', 'ALL');

-- CreateEnum
CREATE TYPE "MarketingItemStatus" AS ENUM ('DRAFT', 'READY', 'POSTED');

-- CreateTable
CREATE TABLE "MarketingCampaign" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "goal" TEXT,
    "notes" TEXT,
    "status" "MarketingCampaignStatus" NOT NULL DEFAULT 'PLANNING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingItem" (
    "id" SERIAL NOT NULL,
    "campaignId" INTEGER,
    "type" "MarketingItemType" NOT NULL,
    "title" TEXT NOT NULL,
    "channels" "MarketingChannel"[],
    "scheduledFor" DATE,
    "body" TEXT NOT NULL DEFAULT '',
    "bodyMl" TEXT,
    "hashtags" TEXT,
    "status" "MarketingItemStatus" NOT NULL DEFAULT 'DRAFT',
    "postedAt" TIMESTAMP(3),
    "assetIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingAsset" (
    "id" SERIAL NOT NULL,
    "url" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketingCampaign_startDate_idx" ON "MarketingCampaign"("startDate");

-- CreateIndex
CREATE INDEX "MarketingItem_campaignId_scheduledFor_idx" ON "MarketingItem"("campaignId", "scheduledFor");

-- CreateIndex
CREATE INDEX "MarketingItem_scheduledFor_idx" ON "MarketingItem"("scheduledFor");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingAsset_url_key" ON "MarketingAsset"("url");

-- AddForeignKey
ALTER TABLE "MarketingItem" ADD CONSTRAINT "MarketingItem_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

