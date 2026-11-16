-- Phones keep notifications after sign-out; computers only while signed in. Existing devices count as DESKTOP.
CREATE TYPE "PushDeviceClass" AS ENUM ('MOBILE', 'DESKTOP');

ALTER TABLE "PushSubscription" ADD COLUMN "deviceClass" "PushDeviceClass" NOT NULL DEFAULT 'DESKTOP',
ADD COLUMN "uaFamily" TEXT,
ADD COLUMN "sessionExpiresAt" TIMESTAMP(3);
