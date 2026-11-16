-- Shop access requests: STAFF/STORE_STAFF ask to use the POS at a shop they are not assigned to; OWNER/DEVELOPER
-- approve for a time window. Adds the APPROVAL notification category, on by default for every device.
CREATE TYPE "ShopAccessRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'DENIED', 'EXPIRED', 'CANCELLED');

CREATE TABLE "ShopAccessRequest" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "locationId" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "requestedHours" INTEGER,
    "status" "ShopAccessRequestStatus" NOT NULL DEFAULT 'PENDING',
    "pendingKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "revokedById" INTEGER,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "ShopAccessRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ShopAccessRequest_hours_range" CHECK ("requestedHours" IS NULL OR ("requestedHours" BETWEEN 1 AND 12))
);
CREATE UNIQUE INDEX "ShopAccessRequest_pendingKey_key" ON "ShopAccessRequest"("pendingKey");
CREATE INDEX "ShopAccessRequest_userId_status_idx" ON "ShopAccessRequest"("userId", "status");
CREATE INDEX "ShopAccessRequest_status_createdAt_idx" ON "ShopAccessRequest"("status", "createdAt");
CREATE INDEX "ShopAccessRequest_locationId_idx" ON "ShopAccessRequest"("locationId");
ALTER TABLE "ShopAccessRequest" ADD CONSTRAINT "ShopAccessRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShopAccessRequest" ADD CONSTRAINT "ShopAccessRequest_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShopAccessRequest" ADD CONSTRAINT "ShopAccessRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ShopAccessRequest" ADD CONSTRAINT "ShopAccessRequest_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PushSubscription" ALTER COLUMN "categories" SET DEFAULT ARRAY['SALE', 'LOGIN', 'SECURITY', 'APPROVAL']::TEXT[];
UPDATE "PushSubscription" SET "categories" = array_append("categories", 'APPROVAL') WHERE NOT ('APPROVAL' = ANY("categories"));
