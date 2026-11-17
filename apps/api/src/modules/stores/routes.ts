import { Router } from "express";
import { z } from "zod";
import { cached, publicCacheHeaders } from "../../lib/publicCache.js";
import { setting } from "../../lib/serviceSettings.js";
import { HttpError } from "../../middleware/error.js";
import { DEFAULT_OPENING_HOURS, homeRegion, openingHoursSpec } from "../seo/service.js";
import { listPublicShops, mapLinks, SLUG_PATTERN, townOf, type PublicShop } from "./service.js";
import { shopLabels } from "./copy.js";

/** GET /api/stores and /api/stores/:slug: the shop's "Our stores" pages. Public, no staff data. */
export const storesRouter = Router();

/** `name` is the page heading: with another shop in the same town it adds the first address part. */
function present(shop: PublicShop, all: PublicShop[]) {
  const { heading: name, description } = shopLabels(shop, all, homeRegion());
  return {
    slug: shop.slug,
    name,
    address: shop.address,
    town: townOf(shop.address),
    phone: shop.phone?.trim() || null,
    description,
    ...mapLinks(name, shop.address),
  };
}

const hours = () => openingHoursSpec(setting("brand.openingHours")?.trim() || DEFAULT_OPENING_HOURS).map(({ dayOfWeek, opens, closes }) => ({ dayOfWeek, opens, closes }));

storesRouter.get("/", publicCacheHeaders(60, 300), async (_req, res) => {
  const shops = await cached("stores:list", listPublicShops);
  res.json({ stores: shops.map((s) => present(s, shops)), hours: hours() });
});

const slugParam = z.object({ slug: z.string().max(80).regex(SLUG_PATTERN) });

storesRouter.get("/:slug", publicCacheHeaders(60, 300), async (req, res) => {
  const parsed = slugParam.safeParse(req.params);
  if (!parsed.success) throw new HttpError(404, "Store not found");
  const shops = await cached("stores:list", listPublicShops);
  const shop = shops.find((s) => s.slug === parsed.data.slug);
  if (!shop) throw new HttpError(404, "Store not found");
  res.json({ store: present(shop, shops), hours: hours() });
});
