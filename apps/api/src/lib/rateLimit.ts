import type { RequestHandler } from "express";
import { HttpError } from "../middleware/error.js";

/** In-memory fixed-window limiter. Per process only: use a shared store if the API is ever scaled horizontally. */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private max: number,
    private windowMs: number,
  ) {}

  /** Records a hit and throws 429 when the key is over its limit. */
  consume(key: string) {
    const now = Date.now();
    if (this.hits.size > 10_000) {
      for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    }
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > this.max) {
      throw new HttpError(429, "Too many requests, please try again later", {
        retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000),
      });
    }
  }

  reset() {
    this.hits.clear();
  }
}

export const limitByIp =
  (limiter: RateLimiter): RequestHandler =>
  (req, _res, next) => {
    limiter.consume(req.ip ?? "unknown");
    next();
  };
