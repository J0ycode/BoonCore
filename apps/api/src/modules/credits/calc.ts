/**
 * Boon Credits rules, as pure functions. Amounts are paise.
 * - Earn 1 credit for every full Rs 500 paid (on the total after any credits were taken off).
 * - 1 credit = Rs 5 off, usable only on bills of Rs 2000 or more (bill before credits).
 * - Each earned lot expires 6 calendar months after it was earned; the soonest expiring lots are spent first.
 */
export const CREDIT_EARN_STEP = 50_000;
export const CREDIT_VALUE = 500;
export const CREDIT_MIN_BILL = 200_000;
export const CREDIT_EXPIRY_MONTHS = 6;

export const creditsEarnedFor = (paid: number) => (paid > 0 ? Math.floor(paid / CREDIT_EARN_STEP) : 0);

/** Same time of day, 6 months on; a day that month does not have (31 Aug) falls back to its last day (28/29 Feb). */
export function creditExpiry(earnedAt: Date, months = CREDIT_EXPIRY_MONTHS) {
  const d = new Date(earnedAt);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** Most credits usable on a bill: none below Rs 2000, otherwise up to the balance and never more than the bill. */
export function maxRedeemable(balance: number, bill: number) {
  if (bill < CREDIT_MIN_BILL) return 0;
  return Math.max(0, Math.min(balance, Math.floor(bill / CREDIT_VALUE)));
}

export type SpendableLot = { id: number; remaining: number; expiresAt: Date };

/** Takes `credits` from the lots soonest to expire first (ties: lower lot id). Null when they do not cover it. */
export function planRedeem(lots: SpendableLot[], credits: number) {
  const ordered = [...lots].sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.id - b.id);
  const takes: { lotId: number; take: number }[] = [];
  let left = credits;
  for (const lot of ordered) {
    if (left <= 0) break;
    const take = Math.min(lot.remaining, left);
    if (take > 0) takes.push({ lotId: lot.id, take });
    left -= take;
  }
  return left > 0 ? null : takes;
}
