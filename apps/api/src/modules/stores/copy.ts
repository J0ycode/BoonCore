import { SITE } from "../seo/head.js";
import { storeName } from "../seo/service.js";
import { addressLead, townOf } from "./service.js";

/** A shop's public name, as in the home page's Store JSON-LD. A call, not an alias: seo/service imports this module too. */
export const shopDisplayName = (name: string) => storeName(name);

/** "Nenmara, Palakkad" from the address: the town and the district after it, when the address has them. */
export function shopPlace(address: string): string | null {
  const town = townOf(address);
  if (!town) return null;
  const parts = address.split(",").map((p) => p.trim());
  const i = parts.findIndex((p) => p === town);
  const district = i >= 0 && i + 1 < parts.length - 1 ? parts[i + 1] : null;
  return district && !/\d/.test(district) ? `${town}, ${district}` : town;
}

const sameTown = (a: string, b: string) => {
  const x = townOf(a);
  const y = townOf(b);
  return Boolean(x && y && x.toLowerCase() === y.toLowerCase());
};

/**
 * What tells this shop apart on its own page: the first address part, but only when another public shop is in the
 * same town (two shops in Nenmara would otherwise share a title, description and heading).
 */
export function shopDistinguisher(shop: { slug: string; address: string }, all: { slug: string; address: string }[]): string | null {
  const twin = all.some((other) => other.slug !== shop.slug && sameTown(other.address, shop.address));
  return twin ? addressLead(shop.address) : null;
}

/** Only what is true of every Boon Baby shop: what it sells, and that the website delivers too. */
export function shopDescription(name: string, address: string, region: string, distinguisher: string | null = null) {
  const place = shopPlace(address);
  const at = distinguisher ? ` at ${distinguisher}` : "";
  return `${name}${at} is a Boon Baby baby shop in ${place ? `${place}, ${region}` : region}, with baby clothing, baby care, toys and maternity essentials. Visit the shop, or order online for delivery across India.`;
}

/**
 * "Boon Baby, Nenmara, Palakkad | Baby Shop"; with a twin shop in the same town, "Boon Baby, Myalil Complex, Nenmara |
 * Baby Shop". The place comes from the shop's own address, so titles stay unique.
 */
export function shopTitle(name: string, address: string, distinguisher: string | null = null) {
  if (distinguisher) return `${SITE}, ${distinguisher}, ${townOf(address) ?? shopPlace(address) ?? name} | Baby Shop`;
  const place = shopPlace(address);
  return place ? `${SITE}, ${place} | Baby Shop` : `${name} | Baby Shop`;
}

/** Name, heading, title and description for one shop page, given every public shop (for the same-town check). */
export function shopLabels(shop: { slug: string; name: string; address: string }, all: { slug: string; address: string }[], region: string) {
  const name = storeName(shop.name);
  const distinguisher = shopDistinguisher(shop, all);
  return {
    name,
    heading: distinguisher ? `${name}, ${distinguisher}` : name,
    title: shopTitle(name, shop.address, distinguisher),
    description: shopDescription(name, shop.address, region, distinguisher),
  };
}
