import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { access } from "./lib/access.js";
import { hideCostPrice } from "./lib/costPrice.js";
import { requireRole, requireStaff } from "./lib/auth.js";
import { uploadDir } from "./lib/config.js";
import { prisma } from "./lib/prisma.js";
import { invalidateOnWrite } from "./lib/publicCache.js";
import { errorHandler, notFound } from "./middleware/error.js";
import { accountRouter } from "./modules/account/routes.js";
import { activityMiddleware } from "./modules/activity/capture.js";
import { activityRouter } from "./modules/activity/routes.js";
import { adminRouter } from "./modules/admin/routes.js";
import { passkeyAdminRouter, passkeyRouter } from "./modules/passkeys/routes.js";
import { adminDashboardRouter } from "./modules/admin-dashboard/routes.js";
import { adminInventoryRouter } from "./modules/admin-inventory/routes.js";
import { adminOrdersRouter } from "./modules/admin-orders/routes.js";
import { adminProductsRouter } from "./modules/admin-products/routes.js";
import { webCategoriesRouter } from "./modules/web-categories/routes.js";
import { adminSettingsRouter } from "./modules/admin-settings/routes.js";
import { attendanceRouter } from "./modules/attendance/routes.js";
import { badgesRouter } from "./modules/badges/routes.js";
import { adminCustomersRouter } from "./modules/customers/routes.js";
import { adminBackInStockRouter, backInStockRouter } from "./modules/back-in-stock/routes.js";
import { fulfilmentRouter } from "./modules/fulfilment/routes.js";
import { refundsRouter } from "./modules/refunds/routes.js";
import { authRouter } from "./modules/auth/routes.js";
import { catalogRouter } from "./modules/catalog/routes.js";
import { publicSettingsRouter } from "./modules/credentials/routes.js";
import { adminLaunchRouter, publicLaunchRouter, visitRouter } from "./modules/launch/routes.js";
import { adminCmsRouter, cmsRouter } from "./modules/cms/routes.js";
import { adminCouponsRouter } from "./modules/coupons/routes.js";
import { adminMarketingRouter } from "./modules/marketing/routes.js";
import { metricsMiddleware } from "./modules/dev/metrics.js";
import { rumRouter } from "./modules/dev/rum.js";
import { adminDevRouter } from "./modules/dev/routes.js";
import { damagedRouter } from "./modules/damaged/routes.js";
import { deletesRouter } from "./modules/deletes/routes.js";
import { ordersRouter } from "./modules/orders/routes.js";
import { opsRouter } from "./modules/ops/routes.js";
import { paymentsRouter } from "./modules/payments/routes.js";
import { posRouter } from "./modules/pos/routes.js";
import { purchaseBillsRouter } from "./modules/purchase-bills/routes.js";
import { purchaseReturnsRouter } from "./modules/purchase-bills/returns.js";
import { releasesRouter } from "./modules/releases/routes.js";
import { currentSha, currentVersion } from "./modules/releases/service.js";
import { reviewsRouter } from "./modules/reviews/routes.js";
import { notificationsRouter, publicPushRouter, securityRouter } from "./modules/security/routes.js";
import { seoRouter } from "./modules/seo/routes.js";
import { shopAccessRouter } from "./modules/shop-access/routes.js";
import { posStockRouter, storeStockRouter } from "./modules/stock-requests/routes.js";
import { labelsRouter } from "./modules/labels/routes.js";
import { systemRouter } from "./modules/jobs/routes.js";
import { storesRouter } from "./modules/stores/routes.js";
import { stockImportsRouter } from "./modules/stock-imports/routes.js";
import { storeProductsRouter } from "./modules/store-products/routes.js";
import { widgetRouter } from "./modules/widget/routes.js";
import { adminWhatsAppRouter, whatsappAuthRouter, whatsappWebhookRouter } from "./modules/whatsapp/routes.js";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(metricsMiddleware);
  // After metrics: reads the route pattern metrics captures. Records state changes once each response finishes.
  app.use(activityMiddleware);
  // Purchase prices leave the API only for owners and developers, whichever route sends them.
  app.use(hideCostPrice);
  // Set TRUST_PROXY (e.g. "1") behind a reverse proxy so rate limits see the client IP.
  if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
  // Shop HTML, robots.txt and sitemap.xml set their own headers: the API-wide CSP would block the storefront's scripts.
  app.use(seoRouter);
  app.use(helmet());
  app.use(cors({ origin: process.env.SHOP_ORIGIN?.split(","), credentials: true }));
  // Mounted before the JSON parser: the webhook signature is verified over the raw body.
  app.use("/api/payments", paymentsRouter);
  app.use("/api/whatsapp", whatsappWebhookRouter);
  // Web-vitals beacons may arrive as text/plain; the router parses its own 2 KB body.
  app.use("/api/rum", rumRouter);
  // Store "Import stock": up to 5,000 parsed sheet rows, more than the API-wide 1 MB. Mounted here so the larger
  // body limit applies only after sign-in and the role check.
  app.use(
    "/api/admin/stock-imports",
    cookieParser(),
    requireStaff,
    requireRole(...access.catalog),
    invalidateOnWrite,
    express.json({ limit: "8mb" }),
    stockImportsRouter,
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  // Purchase bills and the OCR model cache live in dot-directories of the uploads volume and are never public
  // (the static handler below also denies dotfiles); bills are served by /api/admin/purchase-bills only.
  app.use(["/uploads/.bills", "/uploads/.ocr-cache"], notFound);
  // Uploaded product images. Cross-origin so the shop and admin origins can embed them; nosniff stays on via helmet.
  app.use(
    "/uploads",
    helmet.crossOriginResourcePolicy({ policy: "cross-origin" }),
    express.static(uploadDir(), { index: false, dotfiles: "deny", maxAge: "30d", immutable: true }),
  );

  // Uptime monitors hit this: 200 only when the database answers too, 503 otherwise. Never cached.
  app.get("/api/health", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await Promise.race([
        prisma.$queryRaw`SELECT 1`,
        new Promise((_, reject) => setTimeout(() => reject(new Error("database timeout")), 3000).unref()),
      ]);
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "degraded", database: "unreachable" });
    }
  });

  // The running release version and short git sha only (null outside push.sh deploys). Release details are DEVELOPER only.
  app.get("/api/version", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ version: currentVersion(), commit: currentSha()?.slice(0, 7) ?? null });
  });

  // Home-screen widgets: their own key (header or ?key=), never a staff session.
  app.use("/api/widget", widgetRouter);
  app.use("/api/settings", publicSettingsRouter);
  app.use("/api/launch", publicLaunchRouter);
  app.use("/api/visit", visitRouter);
  app.use("/api/stores", storesRouter);
  app.use("/api", catalogRouter);
  app.use("/api/auth/whatsapp", whatsappAuthRouter);
  app.use("/api/auth", authRouter);
  // Any successful admin write (products, stock, CMS, settings, POS) clears the public read cache.
  app.use("/api/admin", invalidateOnWrite);
  // Owner/developer deletes; each route guards itself, so it can sit in front of the module routers.
  app.use("/api/admin", deletesRouter);
  app.use("/api/admin/products", requireStaff, requireRole(...access.catalog), adminProductsRouter);
  app.use("/api/admin/web-categories", requireStaff, requireRole(...access.catalog), webCategoriesRouter);
  app.use("/api/admin/store-products", requireStaff, requireRole(...access.catalog), storeProductsRouter);
  app.use("/api/admin/labels", requireStaff, requireRole(...access.catalog), labelsRouter);
  app.use("/api/admin/inventory", requireStaff, requireRole(...access.stockView), adminInventoryRouter);
  app.use("/api/admin/orders", requireStaff, requireRole(...access.full), adminOrdersRouter);
  // Website customers (ONLINE orders only) for the website admin; shop customers are in the POS router.
  app.use("/api/admin/customers", requireStaff, requireRole(...access.full), adminCustomersRouter);
  // Manual refund tasks (no gateway refunds) and back-in-stock requests: owner and developer.
  app.use("/api/admin/refunds", requireStaff, requireRole(...access.full), refundsRouter);
  app.use("/api/admin/back-in-stock", requireStaff, requireRole(...access.full), adminBackInStockRouter);
  // Store "Online orders": pack and ship website orders. Store staff yes, shop STAFF no.
  app.use("/api/admin/fulfilment", requireStaff, requireRole(...access.catalog), fulfilmentRouter);
  app.use("/api/admin/whatsapp", requireStaff, requireRole(...access.full), adminWhatsAppRouter);
  app.use("/api/admin/settings", requireStaff, requireRole(...access.full), adminSettingsRouter);
  app.use("/api/admin/cms", requireStaff, requireRole(...access.full), adminCmsRouter);
  app.use("/api/admin/coupons", requireStaff, requireRole(...access.full), adminCouponsRouter);
  app.use("/api/admin/marketing", requireStaff, requireRole(...access.full), adminMarketingRouter);
  app.use("/api/cms", cmsRouter);
  app.use("/api/admin/dashboard", requireStaff, requireRole(...access.full), adminDashboardRouter);
  app.use("/api/admin/launch", requireStaff, requireRole(...access.full), adminLaunchRouter);
  app.use("/api/admin/ops", requireStaff, requireRole(...access.full), opsRouter);
  app.use("/api/admin/activity", requireStaff, requireRole(...access.full), activityRouter);
  // Daily email, backups and uptime: owner and developer.
  app.use("/api/admin/system", requireStaff, requireRole(...access.full), systemRouter);
  app.use("/api/admin/dev", requireStaff, requireRole(...access.dev), adminDevRouter);
  // Release history and rollback requests (carried out by the host-side watcher, never by the API).
  app.use("/api/admin/releases", requireStaff, requireRole(...access.dev), releasesRouter);
  app.use("/api/admin/pos/stock", requireStaff, requireRole(...access.pos), posStockRouter);
  app.use("/api/admin/pos", requireStaff, requireRole(...access.pos), posRouter);
  app.use("/api/admin/stock-requests", requireStaff, requireRole(...access.catalog), storeStockRouter);
  // Dealer bills, OCR drafts and stock-in from bills: owner and developer only (store staff never see bills).
  app.use("/api/admin/purchase-bills", requireStaff, requireRole(...access.full), purchaseBillsRouter);
  app.use("/api/admin/purchase-returns", requireStaff, requireRole(...access.full), purchaseReturnsRouter);
  // Damaged products: every staff role, only at the shops it may use (checked per route).
  app.use("/api/admin/damaged", requireStaff, requireRole(...access.pos), damagedRouter);
  app.use("/api/admin/attendance", requireStaff, attendanceRouter);
  app.use("/api/admin/shop-access", requireStaff, requireRole(...access.full), shopAccessRouter);
  app.use("/api/admin/badges", requireStaff, badgesRouter);
  app.use("/api/admin/security", requireStaff, requireRole(...access.admin), securityRouter);
  // Signed out on purpose: a login page turns off this device's notifications by its endpoint (the capability).
  app.use("/api/admin/notifications/push/subscribe-by-endpoint", publicPushRouter);
  app.use("/api/admin/notifications", requireStaff, requireRole(...access.full), notificationsRouter);
  app.use("/api/admin/auth/passkey", passkeyRouter);
  app.use("/api/admin/passkeys", passkeyAdminRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api", accountRouter);
  app.use("/api", backInStockRouter);
  app.use("/api", reviewsRouter);
  app.use("/api", ordersRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
