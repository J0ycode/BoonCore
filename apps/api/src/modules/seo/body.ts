import { escapeHtml, plainText } from "./head.js";

/**
 * Server-rendered page content placed inside #root, so crawlers that do not run scripts see the page's text and links.
 * It is the same content for every visitor; React replaces it with the full page on mount.
 */
export type Link = { name: string; path: string };
export type ProductLink = { name: string; slug: string; price: number };

// Inline so it applies before the app's CSS and needs no generated utility classes.
const WRAP = 'style="max-width:72rem;margin:0 auto;padding:24px 16px;font-family:Poppins,system-ui,sans-serif;line-height:1.6;color:#16152b"';
const H1 = 'style="font-size:1.5rem;font-weight:600;margin:12px 0"';
const H2 = 'style="font-size:1.125rem;font-weight:600;margin:20px 0 8px"';

export const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export const link = (path: string, text: string, rel?: "next" | "prev") =>
  `<a href="${escapeHtml(path)}"${rel ? ` rel="${rel}"` : ""}>${escapeHtml(text)}</a>`;

/** A titled list; nothing when there are no items. Items are already-escaped HTML. */
export const section = (heading: string, items: string[]) =>
  items.length ? `<section><h2 ${H2}>${escapeHtml(heading)}</h2><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul></section>` : "";

export const linkItems = (links: Link[]) => links.map((l) => link(l.path, l.name));

export const productItems = (products: ProductLink[]) =>
  products.map((p) => `${link(`/p/${encodeURIComponent(p.slug)}`, p.name)} – ${escapeHtml(inr(p.price))}`);

export const paragraph = (text: string) => (text ? `<p>${escapeHtml(text)}</p>` : "");

/** Markdown or plain text as escaped paragraphs, one per blank-line-separated block. */
export const paragraphs = (markdown: string) =>
  markdown
    .split(/\n\s*\n/)
    .map(plainText)
    .filter(Boolean)
    .map(paragraph)
    .join("");

export const breadcrumbNav = (crumbs: Link[]) =>
  `<nav aria-label="Breadcrumb">${[{ name: "Home", path: "/" }, ...crumbs].map((c) => link(c.path, c.name)).join(" › ")}</nav>`;

/** The page: optional breadcrumb, one H1, then the parts in order. */
export const pageBody = (h1: string, parts: string[], before = "") =>
  `<main ${WRAP}>${before}<h1 ${H1}>${escapeHtml(h1)}</h1>${parts.join("")}</main>`;
