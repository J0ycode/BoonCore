/** The shop runs on India Standard Time (UTC+05:30, no daylight saving). */
export const IST_OFFSET_MS = 330 * 60_000;

/** Start of the IST calendar day that contains `at`, as a UTC instant. */
export function istDayStart(at = new Date()): Date {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - IST_OFFSET_MS);
}

/** Start of an IST calendar day given as YYYY-MM-DD. */
export const istDateStart = (ymd: string) => new Date(`${ymd}T00:00:00+05:30`);

export const istYear = (at = new Date()) => new Date(at.getTime() + IST_OFFSET_MS).getUTCFullYear();
