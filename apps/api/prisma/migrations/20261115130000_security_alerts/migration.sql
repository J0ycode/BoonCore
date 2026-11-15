-- Failed-login security alerts for DEVELOPER accounts, and the Web Push subscriptions they are delivered to.
CREATE TABLE "SecurityAlert" (
    "id" SERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "loginId" TEXT,
    "failures" INTEGER NOT NULL,
    "ip" TEXT,
    "app" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "readById" INTEGER,
    CONSTRAINT "SecurityAlert_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SecurityAlert_createdAt_idx" ON "SecurityAlert"("createdAt");
CREATE INDEX "SecurityAlert_readAt_idx" ON "SecurityAlert"("readAt");

CREATE TABLE "PushSubscription" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");

ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
