-- Generalises security alerts into staff notifications (SECURITY, SALE, LOGIN) with per-user read state and
-- per-device category choices.
ALTER TABLE "SecurityAlert" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'SECURITY',
ADD COLUMN "dedupeKey" TEXT,
ADD COLUMN "actorUserId" INTEGER,
ALTER COLUMN "failures" SET DEFAULT 0;

CREATE UNIQUE INDEX "SecurityAlert_dedupeKey_key" ON "SecurityAlert"("dedupeKey");
CREATE INDEX "SecurityAlert_category_createdAt_idx" ON "SecurityAlert"("category", "createdAt");

CREATE TABLE "NotificationRead" (
    "alertId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NotificationRead_pkey" PRIMARY KEY ("alertId","userId")
);

CREATE INDEX "NotificationRead_userId_idx" ON "NotificationRead"("userId");

ALTER TABLE "NotificationRead" ADD CONSTRAINT "NotificationRead_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "SecurityAlert"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationRead" ADD CONSTRAINT "NotificationRead_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Shared read state becomes the reader's own read state; then the shared columns go.
INSERT INTO "NotificationRead" ("alertId", "userId", "readAt")
SELECT a."id", a."readById", a."readAt" FROM "SecurityAlert" a
JOIN "User" u ON u."id" = a."readById"
WHERE a."readAt" IS NOT NULL;

DROP INDEX "SecurityAlert_readAt_idx";
ALTER TABLE "SecurityAlert" DROP COLUMN "readAt",
DROP COLUMN "readById";

ALTER TABLE "PushSubscription" ADD COLUMN "categories" TEXT[] DEFAULT ARRAY['SALE', 'LOGIN', 'SECURITY']::TEXT[];
