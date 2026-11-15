import type { RequestHandler } from "express";

/**
 * Bounded in-memory TTL cache for public, non-personalised reads (catalog, CMS, SEO head data).
 * Every visitor hits the same few queries, so a short TTL removes most DB work. Admin writes clear it
 * (see invalidateOnWrite); anything else that changes stock or prices shows within one TTL.
 */
const TTL_MS = Number(process.env.PUBLIC_CACHE_TTL_MS ?? 30_000);
const MAX_ENTRIES = 500;

type Entry = { expires: number; value: Promise<unknown> };

const entries = new Map<string, Entry>();
let generation = 0;

/** Returns the cached value for key, or runs load and caches its result. Rejections are never cached. */
export function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (TTL_MS <= 0) return load();
  const now = Date.now();
  const hit = entries.get(key);
  if (hit && hit.expires > now) {
    // Re-insert so Map order tracks recency (oldest first) for LRU eviction.
    entries.delete(key);
    entries.set(key, hit);
    return hit.value as Promise<T>;
  }
  const gen = generation;
  const value = load();
  const entry = { expires: now + TTL_MS, value };
  entries.delete(key);
  entries.set(key, entry);
  value.catch(() => {
    if (entries.get(key) === entry) entries.delete(key);
  });
  // A write that landed while this load was running may have been read before or after it; drop it to be safe.
  value.then(() => {
    if (gen !== generation && entries.get(key) === entry) entries.delete(key);
  }, () => undefined);
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  return value;
}

export function clearPublicCache() {
  generation++;
  entries.clear();
}

/** Clears the public cache after any successful non-GET request through this router (admin writes). */
export const invalidateOnWrite: RequestHandler = (req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.on("finish", () => {
      if (res.statusCode < 400) clearPublicCache();
    });
  }
  next();
};

/** Cache-Control for public GET responses that browsers and Cloudflare may reuse. Error responses stay uncached. */
export const publicCacheHeaders =
  (maxAge = 60, swr = 300): RequestHandler =>
  (_req, res, next) => {
    res.set("Cache-Control", `public, max-age=${maxAge}, stale-while-revalidate=${swr}`);
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 400) res.set("Cache-Control", "no-store");
      return json(body);
    };
    next();
  };
