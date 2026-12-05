import { HttpError } from "../middleware/error.js";
import { mainPrisma } from "./prisma.js";

/** Website launch: 00:00 IST on 15 December 2026. Used until the owner saves another time in the admin. */
export const DEFAULT_LAUNCH_AT = new Date("2026-12-15T00:00:00+05:30");
export const LAUNCH_AT_KEY = "launch.at";
export const LAUNCH_OPEN_NOW_KEY = "launch.openNow";
const TTL_MS = 30_000;

export type LaunchSetting = { launchAt: Date; openNow: boolean };
let cache: { value: LaunchSetting; until: number } | null = null;

export const resetLaunchCache = () => {
  cache = null;
};

/** The saved launch time and "open now" switch (short cache, so a change applies within 30 s without a deploy). */
export async function launchSetting(): Promise<LaunchSetting> {
  if (cache && cache.until > Date.now()) return cache.value;
  const rows = await mainPrisma.setting.findMany({ where: { key: { in: [LAUNCH_AT_KEY, LAUNCH_OPEN_NOW_KEY] } } });
  const raw = new Map(rows.map((r) => [r.key, r.value]));
  const at = new Date(raw.get(LAUNCH_AT_KEY) ?? "");
  const value = { launchAt: Number.isNaN(at.getTime()) ? DEFAULT_LAUNCH_AT : at, openNow: raw.get(LAUNCH_OPEN_NOW_KEY) === "true" };
  cache = { value, until: Date.now() + TTL_MS };
  return value;
}

export async function saveLaunchSetting(value: LaunchSetting) {
  const rows: [string, string][] = [
    [LAUNCH_AT_KEY, value.launchAt.toISOString()],
    [LAUNCH_OPEN_NOW_KEY, String(value.openNow)],
  ];
  await mainPrisma.$transaction(rows.map(([key, v]) => mainPrisma.setting.upsert({ where: { key }, create: { key, value: v }, update: { value: v } })));
  resetLaunchCache();
  return launchSetting();
}

/** Whether cart and checkout are open. LAUNCH_FORCE_OPEN=true (tests, local dev) opens them regardless. */
export function isOpen(s: LaunchSetting, now = Date.now()) {
  return process.env.LAUNCH_FORCE_OPEN === "true" || s.openNow || now >= s.launchAt.getTime();
}

export async function launchState(now = Date.now()) {
  const s = await launchSetting();
  return { launchAt: s.launchAt.toISOString(), openNow: s.openNow, open: isOpen(s, now) };
}

const launchDay = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });

/** Refuses orders before launch. Server-side, so the shop's disabled buttons are not the only guard. */
export async function assertLaunched() {
  const s = await launchSetting();
  if (!isOpen(s)) throw new HttpError(403, `We open for orders on ${launchDay(s.launchAt)}. Please come back then!`, { launchAt: s.launchAt.toISOString() });
}
