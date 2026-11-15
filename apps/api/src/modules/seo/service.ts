import { publicShopUrl } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { ratingSummary } from "../reviews/routes.js";
import { DEFAULT_DESCRIPTION, SITE, absoluteUrl, defaultImage, describe, pageTitle, type PageMeta } from "./head.js";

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
  ...fields,
});

export const notFoundMeta = (): PageMeta =>
  base({ status: 404, title: pageTitle("Page not found"), description: DEFAULT_DESCRIPTION, robots: "noindex" });

const rupees = (paise: number) => (paise / 100).toFixed(2);

function homeMeta(): PageMeta {
  const url = canonicalFor("/");
  return base({
    title: `${SITE} | Baby clothing, care and essentials`,
    description: DEFAULT_DESCRIPTION,
    canonical: url,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        name: SITE,
        url,
        logo: absoluteUrl("/brand/logo-full.png"),
      },
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: SITE,
        url,
        potentialAction: {
          "@type": "SearchAction",
          target: { "@type": "EntryPoint", urlTemplate: `${publicShopUrl()}/search?q={search_term_string}` },
          "query-input": "required name=search_term_string",
        },
      },
    ],
  });
}

async function productMeta(slug: string): Promise<PageMeta> {
  const p = await prisma.product.findFirst({
    where: { slug, isActive: true },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      price: true,
      category: { select: { name: true, slug: true, parent: { select: { name: true, slug: true } } } },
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

  const crumbs: Crumb[] = [];
  if (p.category.parent) crumbs.push({ name: p.category.parent.name, path: `/c/${encodeURIComponent(p.category.parent.slug)}` });
  crumbs.push({ name: p.category.name, path: `/c/${encodeURIComponent(p.category.slug)}` });
  crumbs.push({ name: p.name, path });

  return base({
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
        category: p.category.name,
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

function listingMeta(name: string, path: string, crumbs: Crumb[], page: number): PageMeta {
  const url = canonicalFor(path, page);
  const title = page > 1 ? `${name} (page ${page})` : name;
  return base({
    title: pageTitle(title),
    description: describe(`Shop ${name} at ${SITE}: soft, safe and thoughtfully made picks for babies and mums`, DEFAULT_DESCRIPTION),
    canonical: url,
    jsonLd: [
      { "@context": "https://schema.org", "@type": "CollectionPage", name: title, url, isPartOf: { "@type": "WebSite", name: SITE, url: canonicalFor("/") } },
      breadcrumbs(crumbs),
    ],
  });
}

async function categoryMeta(slug: string, query: Query): Promise<PageMeta> {
  const c = await prisma.category.findUnique({ where: { slug }, select: { name: true, slug: true, parent: { select: { name: true, slug: true } } } });
  if (!c) return notFoundMeta();
  const path = `/c/${encodeURIComponent(c.slug)}`;
  const crumbs: Crumb[] = c.parent ? [{ name: c.parent.name, path: `/c/${encodeURIComponent(c.parent.slug)}` }] : [];
  return listingMeta(c.name, path, [...crumbs, { name: c.name, path }], pageParam(query));
}

async function collectionMeta(slug: string, query: Query): Promise<PageMeta> {
  const c = await prisma.collection.findUnique({ where: { slug }, select: { name: true, slug: true } });
  if (!c) return notFoundMeta();
  const path = `/collections/${encodeURIComponent(c.slug)}`;
  return listingMeta(c.name, path, [{ name: c.name, path }], pageParam(query));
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

  const match = /^\/(p|c|collections|pages|blog)\/([^/]+)$/.exec(path);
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
    default:
      return postMeta(slug);
  }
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

const xmlEscape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

export async function sitemapXml(now = new Date()): Promise<string> {
  const [categories, collections, products, pages, posts] = await Promise.all([
    // Top-level categories always; subcategories only once they have something to sell (as in the shop menu).
    prisma.category.findMany({
      where: { OR: [{ parentId: null }, { products: { some: { isActive: true } } }] },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { slug: true },
    }),
    prisma.collection.findMany({ orderBy: { sortOrder: "asc" }, select: { slug: true } }),
    prisma.product.findMany({ where: { isActive: true }, orderBy: { id: "asc" }, select: { slug: true, updatedAt: true } }),
    prisma.cmsPage.findMany({ where: { isPublished: true }, orderBy: { slug: "asc" }, select: { slug: true, updatedAt: true } }),
    prisma.cmsPost.findMany({
      where: { isPublished: true, publishedAt: { lte: now } },
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      select: { slug: true, updatedAt: true },
    }),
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
  ];
  const body = urls
    .map((u) => `  <url><loc>${xmlEscape(canonicalFor(u.path))}</loc>${u.lastmod ? `<lastmod>${u.lastmod.toISOString()}</lastmod>` : ""}</url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
