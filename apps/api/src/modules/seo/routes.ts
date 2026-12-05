import { Router, type RequestHandler } from "express";
import helmet from "helmet";
import { cached } from "../../lib/publicCache.js";
import { SITE, renderShell } from "./head.js";
import { llmsTxt, notFoundMeta, resolvePage, robotsTxt, sitemapXml } from "./service.js";

/**
 * Storefront HTML and crawler files. Caddy on the shop domain sends /robots.txt and /sitemap.xml here unchanged,
 * and rewrites every other non-file navigation /x?y to /__shop/x?y. Static files never reach the API.
 */
export const seoRouter = Router();

// The shop loads third-party scripts (payments, fonts), so the API's strict CSP and COOP stay off for its HTML.
const shopHeaders = helmet({ contentSecurityPolicy: false, crossOriginOpenerPolicy: false });

seoRouter.get("/robots.txt", shopHeaders, (_req, res) => {
  res.type("text/plain").set("Cache-Control", "public, max-age=3600").send(robotsTxt());
});

seoRouter.get("/sitemap.xml", shopHeaders, async (_req, res) => {
  res.type("application/xml").set("Cache-Control", "public, max-age=3600").send(await cached("seo:sitemap", () => sitemapXml()));
});

seoRouter.get("/llms.txt", shopHeaders, async (_req, res) => {
  res.type("text/markdown").set("Cache-Control", "public, max-age=3600").send(await cached("seo:llms", () => llmsTxt()));
});

const renderPage: RequestHandler = async (req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  let meta;
  try {
    // Keyed on the full URL: listing pages vary their head tags with the query (page, filters).
    meta = await cached(`seo:${req.originalUrl}`, () => resolvePage(req.path, req.query));
  } catch (err) {
    // The shell still boots the app; the status tells crawlers to come back later.
    console.error(err);
    meta = { ...notFoundMeta(), status: 503, title: SITE };
  }
  if (meta.redirect) {
    const qs = req.originalUrl.indexOf("?");
    return res.set("Cache-Control", "public, max-age=3600").redirect(301, meta.redirect + (qs >= 0 ? req.originalUrl.slice(qs) : ""));
  }
  res
    .status(meta.status)
    .type("html")
    .set("Cache-Control", meta.status === 200 ? "public, max-age=60" : "no-cache")
    .set("Vary", "Accept-Encoding")
    .send(renderShell(meta));
};

seoRouter.use("/__shop", shopHeaders, renderPage);
