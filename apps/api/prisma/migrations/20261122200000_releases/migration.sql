-- CreateTable
CREATE TABLE "ReleaseRollback" (
    "id" SERIAL NOT NULL,
    "targetSha" TEXT NOT NULL,
    "fromSha" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedById" INTEGER,
    "requestedByName" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ReleaseRollback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReleaseRollback_status_createdAt_idx" ON "ReleaseRollback"("status", "createdAt");
