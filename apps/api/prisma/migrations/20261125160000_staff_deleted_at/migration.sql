-- Deleted staff: login is closed for good and the account is hidden from active staff lists; old records keep the name.
-- AlterTable
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);
