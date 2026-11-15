import { createApp } from "./app.js";
import { assertConfig, assertPaymentConfig } from "./lib/config.js";
import { assertServiceSettings } from "./lib/serviceSettings.js";
import { getOtpSender } from "./modules/auth/otpSender.js";
import { startActivityJobs } from "./modules/activity/log.js";
import { startPerfJobs } from "./modules/dev/metrics.js";
import { assertShopTemplate } from "./modules/seo/head.js";
import { startExpiryJob } from "./modules/orders/service.js";

assertConfig();
getOtpSender();
// Loads ops-saved service settings first: payment and mail config read the effective values.
await assertServiceSettings();
assertPaymentConfig();
assertShopTemplate();
startExpiryJob();
startPerfJobs();
startActivityJobs();

const port = Number(process.env.API_PORT ?? 4000);

createApp().listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});
