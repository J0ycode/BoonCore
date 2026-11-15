-- Ops dashboard activity feed (180-day retention). Field names only, never request bodies or secret values.
CREATE TYPE "ActivityActor" AS ENUM ('STAFF', 'CUSTOMER', 'SYSTEM', 'ANONYMOUS');

CREATE TYPE "ActivitySeverity" AS ENUM ('INFO', 'WARNING', 'SECURITY');

CREATE TABLE "ActivityLog" (
    "id" SERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorType" "ActivityActor" NOT NULL,
    "actorId" INTEGER,
    "actorName" TEXT,
    "actorRole" TEXT,
    "customerId" INTEGER,
    "app" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "status" INTEGER NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "severity" "ActivitySeverity" NOT NULL DEFAULT 'INFO',
    "summary" TEXT NOT NULL,
    "fields" TEXT[],
    "ip" TEXT,
    "userAgent" TEXT,
    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ActivityLog_createdAt_idx" ON "ActivityLog"("createdAt");
CREATE INDEX "ActivityLog_actorType_actorId_createdAt_idx" ON "ActivityLog"("actorType", "actorId", "createdAt");
CREATE INDEX "ActivityLog_customerId_createdAt_idx" ON "ActivityLog"("customerId", "createdAt");
CREATE INDEX "ActivityLog_app_createdAt_idx" ON "ActivityLog"("app", "createdAt");
CREATE INDEX "ActivityLog_category_createdAt_idx" ON "ActivityLog"("category", "createdAt");
CREATE INDEX "ActivityLog_severity_createdAt_idx" ON "ActivityLog"("severity", "createdAt");
CREATE INDEX "ActivityLog_targetType_targetId_idx" ON "ActivityLog"("targetType", "targetId");
