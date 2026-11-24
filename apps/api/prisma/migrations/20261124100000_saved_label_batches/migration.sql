-- CreateTable
CREATE TABLE "SavedLabelBatch" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "settings" JSONB NOT NULL,
    "createdById" INTEGER,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedLabelBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SavedLabelBatch_expiresAt_idx" ON "SavedLabelBatch"("expiresAt");

-- AddForeignKey
ALTER TABLE "SavedLabelBatch" ADD CONSTRAINT "SavedLabelBatch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

