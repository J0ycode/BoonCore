import { commerce, publicShopUrl } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { cached } from "../../lib/publicCache.js";
import { srcsetOf } from "../../lib/images.js";
import { setting } from "../../lib/serviceSettings.js";
import { getShopSettings } from "../admin-settings/service.js";
import { listProductsQuery } from "../catalog/schema.js";
import { getCategoryTree, getCollections, hasWebProducts, listProducts, movedCategorySlug, webCategory, webCategorySelect } from "../catalog/service.js";
import { publicHome } from "../cms/service.js";
import { socialProfiles } from "../credentials/settings.js";
import { ratingSummary } from "../reviews/routes.js";
import { shopLabels, shopPlace } from "../stores/copy.js";
import { listPublicShops, mapLinks } from "../stores/service.js";
import { breadcrumbNav, inr, link, linkItems, pageBody, paragraph, paragraphs, productItems, section } from "./body.js";
import { DEFAULT_DESCRIPTION, SITE, absoluteUrl, defaultImage, describe, escapeHtml, logoUrl, pageTitle, plainText, type PageMeta, type PreloadImage } from "./head.js";

type Query = Record<string, unknown>;
type Crumb = { name: string; path: string };

const NOINDEX_FOLLOW = "noindex, follow";

/** Shop routes that render per-visitor content; mirrors apps/shop/src/router.tsx. */
const PRIVATE_ROUTES = [
  /^\/cart$/,
  /^\/wishlist$/,
  /^\/checkout$/,
  /^\/checkout\/return$/,
  /^\/account$/,
  /^\/account\/orders\/[^/]+$/,
  /^\/track$/,
  /^\/track-order$/,
];

const PRIVATE_TITLES: Record<string, string> = {
  "/cart": "Your cart",
  "/wishlist": "Wishlist",
  "/checkout": "Checkout",
  "/checkout/return": "Payment status",
  "/account": "My account",
  "/track": "Track your order",
  "/track-order": "Track your order",
};

const pageParam = (query: Query) => {
  const n = Number(query.page);
  return Number.isInteger(n) && n > 1 ? n : 1;
};

/** Canonical URL for a path: query strings dropped except ?page=N on paginated listings. */
const canonicalFor = (path: string, page = 1) => `${publicShopUrl()}${path}${page > 1 ? `?page=${page}` : ""}`;

const breadcrumbs = (crumbs: Crumb[]) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [{ name: "Home", path: "/" }, ...crumbs].map((c, i) => ({
    "@type": "ListItem",
    position: i + 1,
    name: c.name,
    item: canonicalFor(c.path),
  })),
});

const base = (fields: Partial<PageMeta> & Pick<PageMeta, "title" | "description">): PageMeta => ({
  status: 200,
  canonical: null,
  robots: null,
  ogType: "website",
  image: defaultImage(),
  jsonLd: [],
  meta: [],
  body: "",
  ...fields,
});

export const notFoundMeta = (): PageMeta =>
  base({ status: 404, title: pageTitle("Page not found"), description: DEFAULT_DESCRIPTION, robots: "noindex" });

const redirectMeta = (path: string): PageMeta =>
  base({ status: 301, redirect: path, title: pageTitle("Moved"), description: DEFAULT_DESCRIPTION, robots: "noindex" });

const rupees = (paise: number) => (paise / 100).toFixed(2);

/** Listing products through the catalog's own cache entry, so the shop's API call and this page share one load. */
const catalogPage = (params: Record<string, unknown>) => {
  const query = listProductsQuery.parse(params);
  return cached(`products:${JSON.stringify(query)}`, () => listProducts(query));
};

const HOME_INTRO =
  "Boon Baby is a one-stop shop for baby clothing, baby care and everyday essentials for babies and mums. Soft, safe, thoughtfully made picks, delivered across India.";

/** "+919876543210" for Indian numbers stored as 10 digits or with the 91 prefix; anything else as entered. */
const telephone = (raw: string | null | undefined) => {
  const value = raw?.trim();
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  return value;
};

const INDIAN_STATES = new Set(
  [
    "andhra pradesh", "arunachal pradesh", "assam", "bihar", "chhattisgarh", "goa", "gujarat", "haryana", "himachal pradesh",
    "jharkhand", "karnataka", "kerala", "madhya pradesh", "maharashtra", "manipur", "meghalaya", "mizoram", "nagaland",
    "odisha", "punjab", "rajasthan", "sikkim", "tamil nadu", "telangana", "tripura", "uttar pradesh", "uttarakhand",
    "west bengal", "andaman and nicobar islands", "chandigarh", "dadra and nagar haveli and daman and diu", "delhi",
    "jammu and kashmir", "ladakh", "lakshadweep", "puducherry",
  ],
);

/**
 * "Street, near Landmark, Town, District, State 678508" → schema.org PostalAddress with the town, state and PIN in their
 * own fields, which is what Google matches for local searches. Anything it cannot split stays whole in streetAddress.
 */
export function postalAddress(raw: string) {
  const full = raw.trim();
  const tail = /^(.*),\s*([^,\d]+?)\s*[-–]?\s*(\d{6})$/.exec(full);
  if (!tail) return { "@type": "PostalAddress", streetAddress: full, addressCountry: "IN" };
  const [, rest, before, postalCode] = tail;
  const parts = rest.split(",").map((p) => p.trim()).filter(Boolean);
  // "…, Kochi 682016" has a town, not a state, before the PIN.
  if (!INDIAN_STATES.has(before.trim().toLowerCase())) {
    return { "@type": "PostalAddress", streetAddress: parts.join(", "), addressLocality: before.trim(), postalCode, addressCountry: "IN" };
  }
  const region = before;
  // With a district after the town ("…, Nenmara, Palakkad") the town is the second last part.
  const locality = parts.length >= 3 ? parts[parts.length - 2] : parts.length === 2 ? parts[1] : undefined;
  const street = parts.length >= 3 ? parts.slice(0, -2).join(", ") : parts[0];
  return {
    "@type": "PostalAddress",
    streetAddress: street,
    ...(locality && { addressLocality: locality }),
    addressRegion: region.trim(),
    postalCode,
    addressCountry: "IN",
  };
}

const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const DEFAULT_OPENING_HOURS = "Mo-Su 09:00-20:00";

/**
 * "Mo-Sa 09:00-20:00; Su 10:00-14:00" → schema.org OpeningHoursSpecification entries. Groups that do not parse are
 * skipped, so a typo in ops never breaks the page; an empty result leaves the hours out.
 */
export function openingHoursSpec(raw: string) {
  const out: { "@type": "OpeningHoursSpecification"; dayOfWeek: string[]; opens: string; closes: string }[] = [];
  for (const group of raw.split(/[;\n]/)) {
    const m = /^\s*(Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*-\s*(Mo|Tu|We|Th|Fr|Sa|Su))?\s+([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-4]):([0-5]\d)\s*$/i.exec(group);
    if (!m) continue;
    const norm = (d: string) => d[0].toUpperCase() + d[1].toLowerCase();
    const from = DAYS.indexOf(norm(m[1]) as (typeof DAYS)[number]);
    const to = m[2] ? DAYS.indexOf(norm(m[2]) as (typeof DAYS)[number]) : from;
    if (to < from) continue;
    out.push({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: DAY_NAMES.slice(from, to + 1),
      opens: `${m[3]}:${m[4]}`,
      closes: `${m[5]}:${m[6]}`,
    });
  }
  return out;
}

/** A shop's public name: the location name if it already says "Boon Baby", otherwise "Boon Baby <name>". */
export const storeName = (name: string) => (name.trim().toLowerCase().startsWith(SITE.toLowerCase()) ? name.trim() : `${SITE} ${name.trim()}`);

const LANGUAGE_NAMES: Record<string, string> = { en: "English", hi: "Hindi" };

/** The home state for local search. Shops and copy say "in Kerala" so Google ties the brand to the region. */
export const homeRegion = () => setting("seo.region")?.trim() || "Kerala";

export function homeDescription(freeDeliveryThresholdPaise: number, region = homeRegion()) {
  const delivery = freeDeliveryThresholdPaise > 0 ? `Free delivery over ${inr(freeDeliveryThresholdPaise)}.` : "Delivery across India.";
  return `Boon Baby is a baby shop in ${region} for baby clothing, baby care, toys and maternity essentials. Shop online or visit our stores. ${delivery}`;
}

export const homeTitle = (region = homeRegion()) => `Baby Shop in ${region} — Baby Clothes & Essentials | ${SITE}`;

type Banner = Awaited<ReturnType<typeof publicHome>>["banners"][number];

/** Preloads for the first hero slide, mirroring BannerCarousel's <picture>: a phone image below 768px when one is set. */
function heroPreloads(banner: Banner | undefined): PreloadImage[] {
  // No CMS banners: the shop shows its built-in hero, whose first photo ships in apps/shop/public/banners.
  if (!banner) {
    return [
      { href: "/banners/baby-800.webp", media: "(max-width: 767px)" },
      { href: "/banners/baby-1280.webp", srcset: "/banners/baby-1280.webp 1280w, /banners/baby-1920.webp 1920w", media: "(min-width: 768px)" },
    ];
  }
  const desktop = { href: banner.imageUrl, srcset: srcsetOf(banner.imageInfo?.variants) ?? undefined };
  if (!banner.mobileImageUrl) return [desktop];
  return [
    { href: banner.mobileImageUrl, srcset: srcsetOf(banner.mobileImageInfo?.variants) ?? undefined, media: "(max-width: 767px)" },
    { ...desktop, media: "(min-width: 768px)" },
  ];
}

async function homeMeta(): Promise<PageMeta> {
  const url = canonicalFor("/");
  const orgId = `${url}#organization`;
  const [categories, collections, latest, intro, stores, shop, cms] = await Promise.all([
    cached("categories", getCategoryTree),
    cached("collections", getCollections),
    catalogPage({ sort: "newest", limit: 12 }),
    prisma.cmsSection.findFirst({ where: { type: "RICH_TEXT", isActive: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { config: true } }),
    prisma.location.findMany({
      where: { type: "STORE", active: true, address: { not: null } },
      orderBy: { id: "asc" },
      select: { name: true, address: true, phone: true },
    }),
    getShopSettings(),
    // Same key as GET /api/cms/home, so the shell and the app's first request share one load.
    cached("cms:home", () => publicHome()),
  ]);

  const introConfig = intro?.config as { body?: unknown } | null | undefined;
  const introText = typeof introConfig?.body === "string" ? describe(introConfig.body) : "";
  const phone = telephone(shop.phone) ?? telephone(setting("whatsapp.number"));
  const email = setting("brand.email");
  const address = setting("brand.address")?.trim();
  const languages = (setting("brand.languages") ?? "")
    .split(",")
    .map((code) => LANGUAGE_NAMES[code.trim()])
    .filter(Boolean);
  const sameAs = Object.values(socialProfiles());
  const verification: [string, string][] = [];
  const google = setting("seo.googleSiteVerification");
  const bing = setting("seo.bingSiteVerification");
  if (google) verification.push(["google-site-verification", google]);
  if (bing) verification.push(["msvalidate.01", bing]);

  const region = homeRegion();
  const hours = openingHoursSpec(setting("brand.openingHours")?.trim() || DEFAULT_OPENING_HOURS);
  const shops = stores.filter((s) => s.address?.trim());
  const storeNodes = shops.map((s) => {
    const address = postalAddress(s.address!.trim());
    const where = [("addressLocality" in address && address.addressLocality) || null, region].filter(Boolean).join(", ");
    return {
      "@context": "https://schema.org",
      "@type": ["Store", "ClothingStore"],
      name: storeName(s.name),
      description: `Baby clothing, baby care and maternity essentials at ${storeName(s.name)} in ${where}.`,
      areaServed: { "@type": "State", name: region },
      url,
      image: logoUrl(),
      address,
      ...(hours.length && { openingHoursSpecification: hours }),
      ...((telephone(s.phone) ?? phone) && { telephone: telephone(s.phone) ?? phone }),
      parentOrganization: { "@id": orgId },
    };
  });

  const categoryLinks = categories.map((c) => ({ name: c.name, path: `/c/${encodeURIComponent(c.slug)}` }));
  const body = pageBody(`${SITE} — baby shop in ${region} for baby clothing, care and essentials`, [
    paragraph(introText || HOME_INTRO),
    section("Shop by category", linkItems(categoryLinks)),
    section("Collections", linkItems(collections.map((c) => ({ name: c.name, path: `/collections/${encodeURIComponent(c.slug)}` })))),
    section("New arrivals", productItems(latest.items)),
    section("Our shops", shops.map((s) => `${paragraph(storeName(s.name))}${paragraph(plainText(s.address ?? ""))}`)),
    section("More", linkItems([{ name: "Our stores", path: "/stores" }, { name: "Blog", path: "/blog" }])),
  ]);

  return base({
    title: setting("seo.homeTitle")?.trim() || homeTitle(region),
    description: setting("seo.homeDescription")?.trim() || homeDescription(commerce().freeDeliveryThresholdPaise, region),
    canonical: url,
    meta: verification,
    body,
    preloadImages: heroPreloads(cms.banners[0]),
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        "@id": orgId,
        name: SITE,
        url,
        logo: logoUrl(),
        image: logoUrl(),
        ...(sameAs.length && { sameAs }),
        ...((phone || email) && {
          contactPoint: {
            "@type": "ContactPoint",
            contactType: "customer service",
            areaServed: ["IN", region],
            ...(phone && { telephone: phone }),
            ...(email && { email }),
            ...(languages.length && { availableLanguage: languages }),
          },
        }),
        ...(address && { address: postalAddress(address) }),
        areaServed: [{ "@type": "State", name: region }, { "@type": "Country", name: "India" }],
      },
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: SITE,
        alternateName: ["Boonbaby", "Boon Baby India"],
        url,
        publisher: { "@id": orgId },
        potentialAction: {
          "@type": "SearchAction",
          target: { "@type": "EntryPoint", urlTemplate: `${publicShopUrl()}/search?q={search_term_string}` },
          "query-input": "required name=search_term_string",
        },
      },
      ...storeNodes,
    ],
  });
}

async function productMeta(slug: string): Promise<PageMeta> {
  const p = await prisma.product.findFirst({
    where: { slug, isActive: true, websiteStatus: "LIVE" },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      price: true,
      mrp: true,
      ...webCategorySelect,
      images: { orderBy: { sortOrder: "asc" }, select: { url: true } },
      variants: { where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { sku: true, price: true, stock: true } },
    },
  });
  if (!p) return notFoundMeta();
  const rating = await ratingSummary(p.id);

  const path = `/p/${encodeURIComponent(p.slug)}`;
  const url = canonicalFor(path);
  const images = p.images.map((i) => absoluteUrl(i.url));
  const offer = (price: number, inStock: boolean, sku?: string) => ({
    "@type": "Offer",
    url,
    priceCurrency: "INR",
    price: rupees(price),
    availability: inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    itemCondition: "https://schema.org/NewCondition",
    ...(sku && { sku }),
  });
  const offers = p.variants.length ? p.variants.map((v) => offer(v.price, v.stock > 0, v.sku)) : [offer(p.price, false)];

  const category = webCategory(p);
  const crumbs: Crumb[] = [];
  if (category?.parent) crumbs.push({ name: category.parent.name, path: `/c/${encodeURIComponent(category.parent.slug)}` });
  if (category) crumbs.push({ name: category.name, path: `/c/${encodeURIComponent(category.slug)}` });
  crumbs.push({ name: p.name, path });
  const inStock = p.variants.some((v) => v.stock > 0);
  const body = pageBody(
    p.name,
    [
      paragraph(`Price: ${inr(p.price)}${p.mrp > p.price ? ` (MRP ${inr(p.mrp)})` : ""}`),
      paragraph(inStock ? "In stock" : "Out of stock"),
      paragraphs(p.description),
    ],
    breadcrumbNav(crumbs.slice(0, -1)),
  );

  return base({
    body,
    title: pageTitle(p.name),
    description: describe(p.description, `Buy ${p.name} online at ${SITE} from ₹${rupees(p.price).replace(/\.00$/, "")}`, DEFAULT_DESCRIPTION),
    canonical: url,
    ogType: "product",
    image: images[0] ?? defaultImage(),
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "Product",
        name: p.name,
        description: describe(p.description) || p.name,
        url,
        ...(images.length && { image: images }),
        ...(p.variants[0] && { sku: p.variants[0].sku }),
        brand: { "@type": "Brand", name: SITE },
        ...(category && { category: category.name }),
        offers: offers.length === 1 ? offers[0] : offers,
        ...(rating.reviewCount > 0 &&
          rating.avgRating !== null && {
            aggregateRating: { "@type": "AggregateRating", ratingValue: rating.avgRating, reviewCount: rating.reviewCount, bestRating: 5, worstRating: 1 },
          }),
      },
      breadcrumbs(crumbs),
    ],
  });
}

type Listing = Awaited<ReturnType<typeof listProducts>>;

function listingMeta(name: string, path: string, crumbs: Crumb[], page: number, listing: Listing, subcategories: Crumb[] = []): PageMeta {
  const url = canonicalFor(path, page);
  const title = page > 1 ? `${name} (page ${page})` : name;
  const intro = `Shop ${name} at ${SITE}: soft, safe and thoughtfully made picks for babies and mums`;
  const pager = [
    page > 1 ? link(page === 2 ? path : `${path}?page=${page - 1}`, "Previous page", "prev") : "",
    page < listing.pageCount ? link(`${path}?page=${page + 1}`, "Next page", "next") : "",
  ].filter(Boolean);
  const body = pageBody(
    title,
    [
      paragraph(`${intro}.`),
      section("Categories", linkItems(subcategories)),
      section("Products", productItems(listing.items)),
      pager.length ? `<nav aria-label="Pagination">${pager.join(" ")}</nav>` : "",
    ],
    breadcrumbNav(crumbs.slice(0, -1)),
  );
  return base({
    title: pageTitle(title),
    description: describe(intro, DEFAULT_DESCRIPTION),
    canonical: url,
    body,
    jsonLd: [
      { "@context": "https://schema.org", "@type": "CollectionPage", name: title, url, isPartOf: { "@type": "WebSite", name: SITE, url: canonicalFor("/") } },
      breadcrumbs(crumbs),
    ],
  });
}

async function categoryMeta(slug: string, query: Query): Promise<PageMeta> {
  const c = await prisma.webCategory.findUnique({ where: { slug }, select: { name: true, slug: true, parent: { select: { name: true, slug: true } } } });
  if (!c) {
    // Old store category URLs move to the website category they are mapped to.
    const moved = await movedCategorySlug(slug);
    return moved ? redirectMeta(`/c/${encodeURIComponent(moved)}`) : notFoundMeta();
  }
  const path = `/c/${encodeURIComponent(c.slug)}`;
  const crumbs: Crumb[] = c.parent ? [{ name: c.parent.name, path: `/c/${encodeURIComponent(c.parent.slug)}` }] : [];
  const page = pageParam(query);
  const [listing, tree] = await Promise.all([catalogPage({ category: c.slug, page }), cached("categories", getCategoryTree)]);
  const children = (tree.find((t) => t.slug === c.slug)?.children ?? []).map((s) => ({ name: s.name, path: `/c/${encodeURIComponent(s.slug)}` }));
  return listingMeta(c.name, path, [...crumbs, { name: c.name, path }], page, listing, children);
}

async function collectionMeta(slug: string, query: Query): Promise<PageMeta> {
  const c = await prisma.collection.findUnique({ where: { slug }, select: { name: true, slug: true } });
  if (!c) return notFoundMeta();
  const path = `/collections/${encodeURIComponent(c.slug)}`;
  const page = pageParam(query);
  return listingMeta(c.name, path, [{ name: c.name, path }], page, await catalogPage({ collection: c.slug, page }));
}

async function cmsPageMeta(slug: string): Promise<PageMeta> {
  const page = await prisma.cmsPage.findFirst({
    where: { slug, isPublished: true },
    select: { slug: true, title: true, body: true, seoTitle: true, seoDescription: true, updatedAt: true },
  });
  if (!page) return notFoundMeta();
  const url = canonicalFor(`/pages/${encodeURIComponent(page.slug)}`);
  const title = page.seoTitle || page.title;
  const description = describe(page.seoDescription, page.body, DEFAULT_DESCRIPTION);
  return base({
    title: pageTitle(title),
    description,
    canonical: url,
    body: pageBody(page.title, [paragraphs(page.body)]),
    jsonLd: [{ "@context": "https://schema.org", "@type": "WebPage", name: title, description, url, dateModified: page.updatedAt.toISOString() }],
  });
}

function blogIndexMeta(query: Query): PageMeta {
  const page = pageParam(query);
  const url = canonicalFor("/blog", page);
  const title = page > 1 ? `Blog (page ${page})` : "Blog";
  return base({
    title: pageTitle(title),
    description: describe("Tips, guides and stories for new parents from the Boon Baby team", DEFAULT_DESCRIPTION),
    canonical: url,
    body: pageBody(`${SITE} blog`, [paragraph("Tips, guides and stories for new parents from the Boon Baby team.")]),
    jsonLd: [{ "@context": "https://schema.org", "@type": "Blog", name: `${SITE} blog`, url }],
  });
}

async function postMeta(slug: string): Promise<PageMeta> {
  const post = await prisma.cmsPost.findFirst({
    where: { slug, isPublished: true, publishedAt: { lte: new Date() } },
    select: { slug: true, title: true, coverImageUrl: true, excerpt: true, body: true, authorName: true, publishedAt: true, updatedAt: true, seoTitle: true, seoDescription: true },
  });
  if (!post) return notFoundMeta();
  const url = canonicalFor(`/blog/${encodeURIComponent(post.slug)}`);
  const title = post.seoTitle || post.title;
  const image = post.coverImageUrl ? absoluteUrl(post.coverImageUrl) : defaultImage();
  return base({
    title: pageTitle(title),
    description: describe(post.seoDescription, post.excerpt, post.body),
    canonical: url,
    ogType: "article",
    image,
    body: pageBody(
      post.title,
      [paragraph(post.excerpt ? plainText(post.excerpt) : ""), paragraphs(post.body)],
      breadcrumbNav([{ name: "Blog", path: "/blog" }]),
    ),
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: post.title,
        description: describe(post.excerpt, post.body),
        url,
        mainEntityOfPage: url,
        image,
        datePublished: post.publishedAt?.toISOString(),
        dateModified: post.updatedAt.toISOString(),
        author: post.authorName ? { "@type": "Person", name: post.authorName } : { "@type": "Organization", name: SITE },
        publisher: { "@type": "Organization", name: SITE, logo: { "@type": "ImageObject", url: absoluteUrl("/brand/logo-full.png") } },
      },
      breadcrumbs([
        { name: "Blog", path: "/blog" },
        { name: post.title, path: `/blog/${encodeURIComponent(post.slug)}` },
      ]),
    ],
  });
}

const decode = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

/** Head tags and status for a shop path (no query string), matching the routes in apps/shop/src/router.tsx. */
export async function resolvePage(rawPath: string, query: Query): Promise<PageMeta> {
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, "") : "/";
  if (path === "/") return homeMeta();
  if (path === "/search") {
    return base({ title: pageTitle("Search"), description: DEFAULT_DESCRIPTION, canonical: canonicalFor("/search"), robots: NOINDEX_FOLLOW });
  }
  if (PRIVATE_ROUTES.some((r) => r.test(path))) {
    return base({ title: pageTitle(PRIVATE_TITLES[path] ?? "Your order"), description: DEFAULT_DESCRIPTION, canonical: canonicalFor(path), robots: NOINDEX_FOLLOW });
  }
  if (path === "/blog") return blogIndexMeta(query);
  if (path === "/stores") return storesIndexMeta();


  const match = /^\/(p|c|collections|pages|blog|stores)\/([^/]+)$/.exec(path);
  const slug = match && decode(match[2]);
  if (!match || !slug) return notFoundMeta();
  switch (match[1]) {
    case "p":
      return productMeta(slug);
    case "c":
      return categoryMeta(slug, query);
    case "collections":
      return collectionMeta(slug, query);
    case "pages":
      return cmsPageMeta(slug);
    case "stores":
      return storeMeta(slug);
    default:
      return postMeta(slug);
  }
}

/** /stores: every real shop (active STORE locations with an address), never invented town pages. */
async function storesIndexMeta(): Promise<PageMeta> {
  const shops = await listPublicShops();
  const region = homeRegion();
  const url = canonicalFor("/stores");
  const crumbs = [{ name: "Our stores", path: "/stores" }];
  const places = shops.map((s) => shopPlace(s.address)).filter((p): p is string => Boolean(p));
  return base({
    title: pageTitle(`Our Baby Shops in ${region}`),
    description: shops.length
      ? describe(`Visit a Boon Baby baby shop${places.length ? ` in ${places.join("; ")}` : ""}. Addresses, opening hours, phone numbers and directions.`)
      : DEFAULT_DESCRIPTION,
    canonical: url,
    // An empty list is not worth indexing.
    robots: shops.length ? null : NOINDEX_FOLLOW,
    body: pageBody(
      `Boon Baby shops in ${region}`,
      [section("Our shops", shops.map((s) => `${link(`/stores/${encodeURIComponent(s.slug)}`, shopLabels(s, shops, region).heading)}${paragraph(plainText(s.address))}`))],
      breadcrumbNav(crumbs),
    ),
    jsonLd: [breadcrumbs(crumbs)],
  });
}

/** /stores/<slug>: one shop's Store JSON-LD (address, hours, phone, map) and a unique title from its own town. */
async function storeMeta(slug: string): Promise<PageMeta> {
  // Every public shop, not just this one: two shops in one town get the first address part in their labels.
  const shops = await listPublicShops();
  const shop = shops.find((s) => s.slug === slug);
  if (!shop) return notFoundMeta();
  const region = homeRegion();
  const path = `/stores/${encodeURIComponent(shop.slug)}`;
  const url = canonicalFor(path);
  const { heading: name, title, description } = shopLabels(shop, shops, region);
  const hoursRaw = setting("brand.openingHours")?.trim() || DEFAULT_OPENING_HOURS;
  const hours = openingHoursSpec(hoursRaw);
  const phone = telephone(shop.phone);
  const { mapsUrl } = mapLinks(name, shop.address);
  const crumbs = [
    { name: "Our stores", path: "/stores" },
    { name, path },
  ];
  return base({
    title,
    description: describe(description),
    canonical: url,
    body: pageBody(
      name,
      [
        paragraph(description),
        section("Address", [escapeHtml(plainText(shop.address)), link(mapsUrl, "Open in Google Maps")]),
        ...(hours.length ? [section("Opening hours", [escapeHtml(plainText(hoursRaw))])] : []),
        ...(phone ? [section("Phone", [escapeHtml(phone)])] : []),
        section("More", linkItems([{ name: "All our stores", path: "/stores" }])),
      ],
      breadcrumbNav(crumbs),
    ),
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": ["Store", "ClothingStore"],
        "@id": `${url}#store`,
        name,
        description,
        url,
        image: logoUrl(),
        address: postalAddress(shop.address),
        hasMap: mapsUrl,
        areaServed: { "@type": "State", name: region },
        ...(hours.length && { openingHoursSpecification: hours }),
        ...(phone && { telephone: phone }),
        parentOrganization: { "@type": "Organization", name: SITE, url: canonicalFor("/") },
      },
      breadcrumbs(crumbs),
    ],
  });
}

export function robotsTxt(): string {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /cart",
    "Disallow: /checkout",
    "Disallow: /account",
    "Disallow: /wishlist",
    "Disallow: /api/",
    "",
    `Sitemap: ${publicShopUrl()}/sitemap.xml`,
    "",
  ].join("\n");
}

/**
 * /llms.txt (llmstxt.org): a plain Markdown guide for AI assistants and answer engines, built from live data so it
 * never drifts from the shop. Only public pages are listed.
 */
export async function llmsTxt(): Promise<string> {
  const [categories, collections, pages, shops] = await Promise.all([
    cached("categories", getCategoryTree),
    cached("collections", getCollections),
    prisma.cmsPage.findMany({ where: { isPublished: true }, orderBy: { title: "asc" }, select: { slug: true, title: true } }),
    listPublicShops(),
  ]);
  const region = homeRegion();
  const url = (path: string) => canonicalFor(path);
  const list = (items: { name: string; path: string }[]) => items.map((i) => `- [${i.name}](${url(i.path)})`).join("\n");
  const enc = encodeURIComponent;
  const parts = [
    `# ${SITE}`,
    `> ${homeDescription(commerce().freeDeliveryThresholdPaise, region)}`,
    `${SITE} sells baby clothing, baby care, toys and maternity essentials from its own stores in ${region} and online with delivery across India. Online orders are packed by the Boon Baby team and can be returned within 7 days of delivery if unused and undamaged. Prices are in Indian rupees (INR).`,
    categories.length ? `## Shop by category\n${list(categories.map((c) => ({ name: c.name, path: `/c/${enc(c.slug)}` })))}` : "",
    collections.length ? `## Collections\n${list(collections.map((c) => ({ name: c.name, path: `/collections/${enc(c.slug)}` })))}` : "",
    shops.length ? `## Stores\n${list([{ name: "All stores", path: "/stores" }, ...shops.map((s) => ({ name: s.name, path: `/stores/${enc(s.slug)}` }))])}` : "",
    pages.length ? `## About and policies\n${list(pages.map((p) => ({ name: p.title, path: `/pages/${enc(p.slug)}` })))}` : "",
    `## Optional\n${list([{ name: "Blog", path: "/blog" }, { name: "Sitemap", path: "/sitemap.xml" }])}`,
  ];
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}

const xmlEscape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

export async function sitemapXml(now = new Date()): Promise<string> {
  const [categories, collections, products, pages, posts, shops] = await Promise.all([
    // Top-level categories always; subcategories only once they have something to sell (as in the shop menu).
    prisma.webCategory.findMany({
      where: { OR: [{ parentId: null }, hasWebProducts] },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { slug: true },
    }),
    prisma.collection.findMany({ orderBy: { sortOrder: "asc" }, select: { slug: true } }),
    prisma.product.findMany({ where: { isActive: true, websiteStatus: "LIVE" }, orderBy: { id: "asc" }, select: { slug: true, updatedAt: true } }),
    prisma.cmsPage.findMany({ where: { isPublished: true }, orderBy: { slug: "asc" }, select: { slug: true, updatedAt: true } }),
    prisma.cmsPost.findMany({
      where: { isPublished: true, publishedAt: { lte: now } },
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      select: { slug: true, updatedAt: true },
    }),
    listPublicShops(),
  ]);
  const enc = encodeURIComponent;
  const urls: { path: string; lastmod?: Date }[] = [
    { path: "/" },
    ...categories.map((c) => ({ path: `/c/${enc(c.slug)}` })),
    ...collections.map((c) => ({ path: `/collections/${enc(c.slug)}` })),
    ...products.map((p) => ({ path: `/p/${enc(p.slug)}`, lastmod: p.updatedAt })),
    ...pages.map((p) => ({ path: `/pages/${enc(p.slug)}`, lastmod: p.updatedAt })),
    { path: "/blog", lastmod: posts.reduce<Date | undefined>((max, p) => (!max || p.updatedAt > max ? p.updatedAt : max), undefined) },
    ...posts.map((p) => ({ path: `/blog/${enc(p.slug)}`, lastmod: p.updatedAt })),
    ...(shops.length ? [{ path: "/stores" }, ...shops.map((s) => ({ path: `/stores/${enc(s.slug)}` }))] : []),
  ];
  const body = urls
    .map((u) => `  <url><loc>${xmlEscape(canonicalFor(u.path))}</loc>${u.lastmod ? `<lastmod>${u.lastmod.toISOString()}</lastmod>` : ""}</url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
