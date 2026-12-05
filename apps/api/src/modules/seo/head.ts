import { readFileSync } from "node:fs";
import { isProduction, publicShopUrl, shopIndexHtmlPath } from "../../lib/config.js";

export const SITE = "Boon Baby";
export const DEFAULT_DESCRIPTION =
  "Your one-stop essential for your baby. Shop premium baby clothing, accessories, maternity wear and daily essentials at Boon Baby. Free delivery over ₹1,999.";

export type PageMeta = {
  status: number;
  /** Set on a permanent move: the shop path to send a 301 to instead of rendering. */
  redirect?: string;
  /** Full document title, already suffixed with the site name where wanted. */
  title: string;
  description: string;
  /** Absolute canonical URL; omitted on 404s. */
  canonical: string | null;
  robots: string | null;
  ogType: "website" | "product" | "article";
  /** Absolute image URL. */
  image: string;
  jsonLd: Record<string, unknown>[];
  /** Extra <meta name content> tags (site verification). Skipped when the template already has one with that name. */
  meta: [name: string, content: string][];
  /** Escaped HTML placed inside #root for crawlers; React replaces it on mount. */
  body: string;
  /** Images the page shows first (the LCP candidate), fetched at high priority before the app's script runs. */
  preloadImages?: PreloadImage[];
};

/** A <link rel="preload" as="image">; srcset/sizes must match the <img> so the browser picks the same file. */
export type PreloadImage = { href: string; srcset?: string; sizes?: string; media?: string };

const FALLBACK_TEMPLATE =
  '<!doctype html>\n<html lang="en-IN">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>Boon Baby</title>\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n';

let cached: { path: string; html: string } | null = null;

/** The shop's built index.html, read once. Outside production a missing build falls back to a bare shell. */
export function shopTemplate(): string {
  const file = shopIndexHtmlPath();
  if (cached?.path === file) return cached.html;
  let html: string;
  try {
    html = readFileSync(file, "utf8");
  } catch (err) {
    if (isProduction) throw new Error(`Shop index.html not readable at ${file} (set SHOP_INDEX_HTML)`, { cause: err });
    html = FALLBACK_TEMPLATE;
  }
  // The renderer owns these tags; drop the template's copies so each appears once.
  html = html.replace(/<title>[\s\S]*?<\/title>\s*/i, "").replace(/<meta\s+name=["']description["'][^>]*>\s*/gi, "");
  cached = { path: file, html };
  return html;
}

/** Fails startup in production when the shop build is missing. */
export function assertShopTemplate() {
  if (isProduction) shopTemplate();
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** JSON for a <script> element: nothing inside can close the tag or open a comment. */
const safeJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

/** Absolute URL on the shop origin for a site path or an already absolute URL. */
export const absoluteUrl = (pathOrUrl: string) => (/^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${publicShopUrl()}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`);

/** 1200x630 share card (logo on the brand night colour) used for link previews when a page has no image of its own. */
export const defaultImage = () => absoluteUrl("/brand/og-default.jpg");
const DEFAULT_IMAGE_SIZE = { width: "1200", height: "630", type: "image/jpeg" } as const;
/** Square brand logo (512x512) for Organization and Store structured data. */
export const logoUrl = () => absoluteUrl("/brand/logo-square.png");

/** Markdown or plain text flattened to one line of prose. */
export const plainText = (s: string) =>
  s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Joins text parts until the result reaches 120 characters, then trims it to at most 160 on a word boundary.
 * Short content stays short rather than being padded with filler.
 */
export function describe(...parts: (string | null | undefined)[]): string {
  let out = "";
  for (const part of parts) {
    const text = part ? plainText(part) : "";
    if (!text) continue;
    out = out ? `${out}${/[.!?]$/.test(out) ? "" : "."} ${text}` : text;
    if (out.length >= 120) break;
  }
  if (out.length <= 160) return out;
  const cut = out.slice(0, 159);
  const space = cut.lastIndexOf(" ");
  return `${(space > 100 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

export const pageTitle = (title: string) => (title === SITE ? SITE : `${title} | ${SITE}`);

const hasMetaNamed = (html: string, name: string) =>
  new RegExp(`<meta\\s[^>]*name=["']${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`, "i").test(html);

function headTags(meta: PageMeta, template: string): string {
  const tags = [
    `<title>${escapeHtml(meta.title)}</title>`,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
  ];
  for (const p of meta.preloadImages ?? []) {
    const attrs = [`rel="preload"`, `as="image"`, `href="${escapeHtml(p.href)}"`];
    if (p.srcset) attrs.push(`imagesrcset="${escapeHtml(p.srcset)}"`, `imagesizes="${escapeHtml(p.sizes ?? "100vw")}"`);
    if (p.media) attrs.push(`media="${escapeHtml(p.media)}"`);
    tags.push(`<link ${attrs.join(" ")} fetchpriority="high" />`);
  }
  if (meta.robots) tags.push(`<meta name="robots" content="${escapeHtml(meta.robots)}" />`);
  if (meta.canonical) tags.push(`<link rel="canonical" href="${escapeHtml(meta.canonical)}" />`);
  const og: [string, string][] = [
    ["og:type", meta.ogType],
    ["og:site_name", SITE],
    ["og:locale", "en_IN"],
    ["og:title", meta.title],
    ["og:description", meta.description],
    ["og:image", meta.image],
  ];
  // Known dimensions let WhatsApp and Facebook render the large preview on the first share.
  if (meta.image === defaultImage()) {
    og.push(["og:image:type", DEFAULT_IMAGE_SIZE.type], ["og:image:width", DEFAULT_IMAGE_SIZE.width], ["og:image:height", DEFAULT_IMAGE_SIZE.height]);
  }
  og.push(["og:image:alt", meta.title]);
  if (meta.canonical) og.push(["og:url", meta.canonical]);
  for (const [property, content] of og) tags.push(`<meta property="${property}" content="${escapeHtml(content)}" />`);
  for (const [name, content] of [
    ["twitter:card", "summary_large_image"],
    ["twitter:title", meta.title],
    ["twitter:description", meta.description],
    ["twitter:image", meta.image],
    ["twitter:image:alt", meta.title],
  ]) {
    tags.push(`<meta name="${name}" content="${escapeHtml(content)}" />`);
  }
  for (const [name, content] of meta.meta) {
    if (!hasMetaNamed(template, name)) tags.push(`<meta name="${escapeHtml(name)}" content="${escapeHtml(content)}" />`);
  }
  for (const data of meta.jsonLd) tags.push(`<script type="application/ld+json">${safeJson(data)}</script>`);
  return tags.map((t) => `    ${t}\n`).join("");
}

/** The shop shell with this page's head tags inserted before </head> and its crawlable content inside #root. */
export function renderShell(meta: PageMeta): string {
  const template = shopTemplate();
  // A function replacement, so "$" in page text is never read as a substitution pattern.
  const html = meta.body ? template.replace(/<div id="root"><\/div>/, () => `<div id="root">${meta.body}</div>`) : template;
  const at = html.search(/<\/head>/i);
  const tags = headTags(meta, template);
  return at === -1 ? `${tags}${html}` : `${html.slice(0, at)}${tags}${html.slice(at)}`;
}
