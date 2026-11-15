-- Developer dashboard: real-user web vitals, per-minute API metrics, recent 5xx errors.
CREATE TABLE "RumSample" (
    "id" SERIAL NOT NULL,
    "metric" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "rating" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "connection" TEXT,
    "navType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RumSample_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RumSample_createdAt_idx" ON "RumSample"("createdAt");
CREATE INDEX "RumSample_route_createdAt_idx" ON "RumSample"("route", "createdAt");

CREATE TABLE "ApiMetricMinute" (
    "id" SERIAL NOT NULL,
    "minute" TIMESTAMP(3) NOT NULL,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "errors4xx" INTEGER NOT NULL,
    "errors5xx" INTEGER NOT NULL,
    "sumMs" DOUBLE PRECISION NOT NULL,
    "maxMs" DOUBLE PRECISION NOT NULL,
    "p50Ms" DOUBLE PRECISION NOT NULL,
    "p95Ms" DOUBLE PRECISION NOT NULL,
    "p99Ms" DOUBLE PRECISION NOT NULL,
    CONSTRAINT "ApiMetricMinute_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ApiMetricMinute_minute_method_route_key" ON "ApiMetricMinute"("minute", "method", "route");
CREATE INDEX "ApiMetricMinute_minute_idx" ON "ApiMetricMinute"("minute");

CREATE TABLE "ApiErrorLog" (
    "id" SERIAL NOT NULL,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApiErrorLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApiErrorLog_createdAt_idx" ON "ApiErrorLog"("createdAt");
