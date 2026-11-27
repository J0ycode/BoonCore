import { createApp } from "./app.js";
import { assertConfig, assertPaymentConfig } from "./lib/config.js";
import { assertServiceSettings } from "./lib/serviceSettings.js";
import { getConfig as loadWhatsAppConfig } from "./modules/whatsapp/config.js";
import { getOtpSender } from "./modules/auth/otpSender.js";
import { startActivityJobs } from "./modules/activity/log.js";
import { startBackInStockJob } from "./modules/back-in-stock/service.js";
import { startScheduledJobs } from "./modules/jobs/scheduler.js";
import { backfillShopSlugs } from "./modules/stores/service.js";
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
// Warm the WhatsApp config so the first public settings response already knows whether WhatsApp login is on.
await loadWhatsAppConfig();
assertPaymentConfig();
assertShopTemplate();
startExpiryJob();
startPerfJobs();
startActivityJobs();
// Back-in-stock emails every 5 minutes when SMTP is set; otherwise notices stay pending in admin.
startBackInStockJob();
warnIfPushDisabled();
// Bills whose reading was cut off by a restart go back on the one-at-a-time OCR queue.
resumeExtractions().catch((err) => console.error("purchase bill resume failed", err));
// Archive thumbnails for bills uploaded before thumbnails existed (a batch per start-up).
backfillThumbnails().catch((err) => console.error("purchase bill thumbnail backfill failed", err));

const port = Number(process.env.API_PORT ?? 4000);

// 21:30 IST daily email, 02:30 IST R2 backup, and an uptime check every 5 minutes.
startScheduledJobs(port);
// Shops saved before slugs existed get one (name + town) for their /stores page.
backfillShopSlugs().catch((err) => console.error("shop slug backfill failed", err));

createApp().listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});
