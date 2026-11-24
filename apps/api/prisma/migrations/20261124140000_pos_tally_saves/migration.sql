-- Tally history: every tally save is kept; PosDayClose keeps holding the latest one.
-- CreateTable
CREATE TABLE "PosTallySave" (
    "id" SERIAL NOT NULL,
    "dayCloseId" INTEGER NOT NULL,
    "expectedCash" INTEGER NOT NULL,
    "countedCash" INTEGER,
    "variance" INTEGER,
    "denominations" JSONB,
    "note" TEXT,
    "savedById" INTEGER NOT NULL,
    "savedByName" TEXT NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosTallySave_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PosTallySave_dayCloseId_savedAt_idx" ON "PosTallySave"("dayCloseId", "savedAt");

-- AddForeignKey
ALTER TABLE "PosTallySave" ADD CONSTRAINT "PosTallySave_dayCloseId_fkey" FOREIGN KEY ("dayCloseId") REFERENCES "PosDayClose"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Saves made before history existed: the latest one of each day becomes its first history entry.
INSERT INTO "PosTallySave" ("dayCloseId", "expectedCash", "countedCash", "variance", "denominations", "note", "savedById", "savedByName", "savedAt")
SELECT "id", "expectedCash", "countedCash", "variance", "denominations", "note", "lastSavedById", "lastSavedByName", "lastSavedAt"
FROM "PosDayClose"
WHERE "saveCount" > 0 AND "lastSavedById" IS NOT NULL AND "lastSavedByName" IS NOT NULL AND "lastSavedAt" IS NOT NULL;
