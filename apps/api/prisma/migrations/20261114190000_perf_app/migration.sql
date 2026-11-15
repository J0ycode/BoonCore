-- Tag perf data with the system it came from. Existing web vitals were all from the shop; existing API rows are unknown.
ALTER TABLE "RumSample" ADD COLUMN "app" TEXT NOT NULL DEFAULT 'shop';
ALTER TABLE "ApiMetricMinute" ADD COLUMN "app" TEXT NOT NULL DEFAULT 'other';
ALTER TABLE "ApiErrorLog" ADD COLUMN "app" TEXT NOT NULL DEFAULT 'other';

DROP INDEX "ApiMetricMinute_minute_method_route_key";
CREATE UNIQUE INDEX "ApiMetricMinute_minute_app_method_route_key" ON "ApiMetricMinute"("minute", "app", "method", "route");

CREATE INDEX "RumSample_app_createdAt_idx" ON "RumSample"("app", "createdAt");
CREATE INDEX "ApiMetricMinute_app_minute_idx" ON "ApiMetricMinute"("app", "minute");
CREATE INDEX "ApiErrorLog_app_createdAt_idx" ON "ApiErrorLog"("app", "createdAt");
