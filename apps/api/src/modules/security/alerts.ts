import { HttpError } from "../../middleware/error.js";
import { createNotification, istTime } from "./notify.js";

const MINUTE = 60_000;
const ALERT_WINDOW_MS = 15 * MINUTE;
export const ALERT_THRESHOLDS = { loginId: 5, ip: 20 } as const;
export const UNKNOWN_LOGIN_ID = "unknown login ID";

/**
 * In-memory fixed-window failure counters. Per process only: a restart forgets them and a horizontally scaled API
 * would count per instance. `alertedAt` is the count at the last alert, so an alert needs `threshold` new failures.
 */
class FailureCounter {
  private entries = new Map<string, { count: number; resetAt: number; alertedAt: number }>();

  constructor(private windowMs: number) {}

  /** Adds one failure and returns the window's count plus whether `threshold` new failures arrived since the last alert. */
  add(key: string, threshold: number, now = Date.now()) {
    if (this.entries.size > 10_000) {
      for (const [k, v] of this.entries) if (v.resetAt <= now) this.entries.delete(k);
    }
    let entry = this.entries.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs, alertedAt: 0 };
      this.entries.set(key, entry);
    }
    entry.count += 1;
    const alert = entry.count - entry.alertedAt >= threshold;
    if (alert) entry.alertedAt = entry.count;
    return { count: entry.count, alert };
  }

  reset() {
    this.entries.clear();
  }
}

const byLoginId = new FailureCounter(ALERT_WINDOW_MS);
const byIp = new FailureCounter(ALERT_WINDOW_MS);

/**
 * Anti-bot brake on staff sign-in. Staff are never locked out by login ID, and normal typos never hit this. It exists
 * because passwords may be as short as 6 characters: argon2 slows each guess, but unlimited online guessing from one
 * IP would still be feasible. More than 30 failures in a minute from one IP blocks that IP for a minute.
 */
class LoginIpBrake {
  private failures = new FailureCounter(MINUTE);
  private blockedUntil = new Map<string, number>();

  constructor(
    private max = 30,
    private blockMs = MINUTE,
  ) {}

  /** Throws a generic 429 while the IP is blocked. No countdown: real users just try again. */
  check(ip: string, now = Date.now()) {
    const until = this.blockedUntil.get(ip);
    if (until && until > now) throw new HttpError(429, "Please wait a moment and try again");
    if (until) this.blockedUntil.delete(ip);
  }

  fail(ip: string, now = Date.now()) {
    if (this.failures.add(ip, Number.MAX_SAFE_INTEGER, now).count > this.max) {
      if (this.blockedUntil.size > 10_000) {
        for (const [k, v] of this.blockedUntil) if (v <= now) this.blockedUntil.delete(k);
      }
      this.blockedUntil.set(ip, now + this.blockMs);
    }
  }

  reset() {
    this.failures.reset();
    this.blockedUntil.clear();
  }
}

export const loginIpBrake = new LoginIpBrake();

export function resetLoginAlerts() {
  byLoginId.reset();
  byIp.reset();
}

type FailedLogin = {
  /** The login ID as typed (lowercased). Only stored or shown when `accountExists`. */
  username: string;
  accountExists: boolean;
  ip: string;
  app: string;
  now?: Date;
};

/**
 * Counts a failed staff sign-in and raises at most one alert per trigger: 5 failures for one login ID or 20 from one
 * IP within 15 minutes. Typed login IDs that match no account are never stored (they may be a mistyped password).
 */
export async function recordFailedStaffLogin({ username, accountExists, ip, app, now = new Date() }: FailedLogin) {
  const when = istTime(now);
  const triggers: { kind: "login-id" | "ip"; key: string; failures: number; summary: string }[] = [];
  const id = byLoginId.add(`id:${username}`, ALERT_THRESHOLDS.loginId, now.getTime());
  if (id.alert) {
    triggers.push({
      kind: "login-id",
      key: accountExists ? `login-${username}` : "login-unknown",
      failures: id.count,
      summary: `${id.count} failed sign-ins for ${accountExists ? `login ID "${username}"` : UNKNOWN_LOGIN_ID} in 15 min, last from ${ip} (${app}) at ${when}`,
    });
  }
  const byAddress = byIp.add(ip, ALERT_THRESHOLDS.ip, now.getTime());
  if (byAddress.alert) {
    triggers.push({
      kind: "ip",
      key: `ip-${ip}`,
      failures: byAddress.count,
      summary: `${byAddress.count} failed sign-ins from IP ${ip} (${app}) in 15 min, last for ${accountExists ? `login ID "${username}"` : UNKNOWN_LOGIN_ID} at ${when}`,
    });
  }
  for (const t of triggers) {
    await createNotification({ category: "SECURITY", ...t, loginId: accountExists ? username : null, ip, app, createdAt: now });
  }
  return triggers.length;
}
