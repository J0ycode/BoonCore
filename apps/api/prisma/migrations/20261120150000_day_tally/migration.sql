-- Day tally: staff save the day's tally any number of times; the day is finalized automatically after IST midnight.
-- AlterTable
ALTER TABLE "PosDayClose" RENAME COLUMN "closedById" TO "lastSavedById";
ALTER TABLE "PosDayClose" RENAME COLUMN "closedByName" TO "lastSavedByName";
ALTER TABLE "PosDayClose" RENAME COLUMN "closedAt" TO "lastSavedAt";
ALTER TABLE "PosDayClose" ALTER COLUMN "lastSavedById" DROP NOT NULL,
ALTER COLUMN "lastSavedByName" DROP NOT NULL,
ALTER COLUMN "lastSavedAt" DROP NOT NULL,
ALTER COLUMN "lastSavedAt" DROP DEFAULT,
ADD COLUMN     "saveCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "noTally" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "finalizedAt" TIMESTAMP(3);

-- Every existing row was one close by staff. Past IST days are final; today's row stays editable.
UPDATE "PosDayClose" SET "saveCount" = 1;
UPDATE "PosDayClose" SET "finalizedAt" = "lastSavedAt"
WHERE "day" < to_char(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD');
