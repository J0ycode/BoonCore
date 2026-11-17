import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { postalAddress } from "../seo/service.js";

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** "Boon Baby Nenmara" + "Nenmara" → "boon-baby-nenmara"; the town is added only when the name does not already say it. */
const clean = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export function shopSlug(name: string, town?: string | null, lead?: string | null): string {
  const base = clean(name);
  const place = town ? clean(town) : "";
  const named = place && !base.split("-").join(" ").includes(place.split("-").join(" ")) ? `${base}-${place}` : base;
  // With a second shop in the same town, the first address part keeps both slugs readable ("…-nenmara-myalil-complex").
  const slug = lead && clean(lead) ? `${named}-${clean(lead)}` : named;
  return slug.slice(0, 80).replace(/-+$/g, "") || "shop";
}

/** The town from a shop address, as the seo module splits it ("…, Nenmara, Palakkad, Kerala 678508" → "Nenmara"). */
export function townOf(address: string | null | undefined): string | null {
  if (!address?.trim()) return null;
  const parsed = postalAddress(address);
  return "addressLocality" in parsed && typeof parsed.addressLocality === "string" ? parsed.addressLocality : null;
}

/** The first part of the address ("Myalil Complex"), unless it is the town itself. */
export function addressLead(address: string | null | undefined): string | null {
  const first = address?.split(",")[0]?.trim();
  return first && first !== townOf(address) ? first.slice(0, 60) : null;
}

/** True when another shop location has an address in the same town. */
async function hasTwinInTown(address: string | null | undefined, exceptId?: number) {
  const town = townOf(address)?.toLowerCase();
  if (!town) return false;
  const others = await prisma.location.findMany({
    where: { type: "STORE", address: { not: null }, ...(exceptId && { id: { not: exceptId } }) },
    select: { address: true },
  });
  return others.some((o) => townOf(o.address)?.toLowerCase() === town);
}

/** The generated slug for a shop: name + town, plus the first address part when another shop shares the town. */
export async function generatedShopSlug(shop: { name: string; address?: string | null }, exceptId?: number) {
  const lead = (await hasTwinInTown(shop.address, exceptId)) ? addressLead(shop.address) : null;
  return uniqueShopSlug(shopSlug(shop.name, townOf(shop.address), lead), exceptId);
}

/** `base`, or base-2, base-3… when another location already uses it. */
export async function uniqueShopSlug(base: string, exceptId?: number): Promise<string> {
  const taken = await prisma.location.findMany({
    where: { slug: { startsWith: base }, ...(exceptId && { id: { not: exceptId } }) },
    select: { slug: true },
  });
  const used = new Set(taken.map((t) => t.slug));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * The slug to save for a location form: a typed slug must be free (409 otherwise); an empty one is made from name and
 * town for shops (warehouses have no public page, so they keep none unless typed).
 */
export async function resolveLocationSlug(input: { slug?: string | null; name: string; address?: string | null; type: string }, exceptId?: number) {
  if (input.slug) {
    const clash = await prisma.location.findFirst({ where: { slug: input.slug, ...(exceptId && { id: { not: exceptId } }) }, select: { id: true } });
    if (clash) throw new HttpError(409, "Another location already uses this page address (slug)");
    return input.slug;
  }
  if (input.type !== "STORE") return null;
  return generatedShopSlug(input, exceptId);
}

/** Gives every shop without a slug one. Idempotent; runs at start-up. */
export async function backfillShopSlugs() {
  const missing = await prisma.location.findMany({ where: { type: "STORE", slug: null }, select: { id: true, name: true, address: true }, orderBy: { id: "asc" } });
  for (const shop of missing) {
    const slug = await generatedShopSlug(shop, shop.id);
    await prisma.location.updateMany({ where: { id: shop.id, slug: null }, data: { slug } });
  }
  return missing.length;
}

/** Only real shops get public pages: active STORE locations with an address and a slug. Never invented towns. */
const publicShopWhere = { type: "STORE" as const, active: true, address: { not: null }, slug: { not: null } };
const shopSelect = { id: true, name: true, slug: true, address: true, phone: true } as const;

export async function listPublicShops() {
  const rows = await prisma.location.findMany({ where: publicShopWhere, orderBy: { id: "asc" }, select: shopSelect });
  return rows.filter((r) => r.address!.trim()).map((r) => ({ ...r, slug: r.slug!, address: r.address!.trim() }));
}

export type PublicShop = Awaited<ReturnType<typeof listPublicShops>>[number];

/** Google Maps search link and keyless embed for the shop's address (the page loads the embed only on request). */
export function mapLinks(name: string, address: string) {
  const q = encodeURIComponent(`${name}, ${address}`);
  return {
    mapsUrl: `https://www.google.com/maps/search/?api=1&query=${q}`,
    directionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${q}`,
    embedUrl: `https://www.google.com/maps?q=${q}&output=embed`,
  };
}
