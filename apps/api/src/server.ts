import { createApp } from "./app.js";
import { assertConfig, assertPaymentConfig } from "./lib/config.js";
import { assertServiceSettings } from "./lib/serviceSettings.js";
import { getOtpSender } from "./modules/auth/otpSender.js";
import { startActivityJobs } from "./modules/activity/log.js";
import { startPerfJobs } from "./modules/dev/metrics.js";
import { assertShopTemplate } from "./modules/seo/head.js";
import { startExpiryJob } from "./modules/orders/service.js";
import { warnIfPushDisabled } from "./modules/security/push.js";
import { resumeExtractions } from "./modules/purchase-bills/extract.js";
import { backfillThumbnails } from "./modules/purchase-bills/archive.js";

assertConfig();
getOtpSender();
// Loads ops-saved service settings first: payment and mail config read the effective values.
await assertServiceSettings();
assertPaymentConfig();
assertShopTemplate();
startExpiryJob();
startPerfJobs();
startActivityJobs();
warnIfPushDisabled();
// Bills whose reading was cut off by a restart go back on the one-at-a-time OCR queue.
resumeExtractions().catch((err) => console.error("purchase bill resume failed", err));
// Archive thumbnails for bills uploaded before thumbnails existed (a batch per start-up).
backfillThumbnails().catch((err) => console.error("purchase bill thumbnail backfill failed", err));

const port = Number(process.env.API_PORT ?? 4000);

createApp().listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});
