-- Shared-device attendance kiosk: who marked each record, how, and from which app; optional per-staff PIN.

-- AlterTable
ALTER TABLE "Attendance" ADD COLUMN "markedById" INTEGER,
ADD COLUMN "markedVia" TEXT NOT NULL DEFAULT 'self',
ADD COLUMN "markedFromApp" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "attendancePinHash" TEXT;

-- Existing records were all marked by the staff member themselves.
UPDATE "Attendance" SET "markedById" = "userId" WHERE "markedById" IS NULL;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_markedById_fkey" FOREIGN KEY ("markedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
