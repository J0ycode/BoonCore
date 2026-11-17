/**
 * Offline PIN code to state lookup from India Post's postal circles (first digits of the PIN). No network, no paid API.
 * It is a suggestion: a few border areas share prefixes, so the customer can always change the state. No city lookup:
 * there is no free offline PIN-to-city table small enough to ship to the browser.
 */
const BY_THREE: Record<string, string> = {
  '160': 'Chandigarh',
  '194': 'Ladakh',
  '246': 'Uttarakhand',
  '248': 'Uttarakhand',
  '249': 'Uttarakhand',
  '262': 'Uttarakhand',
  '263': 'Uttarakhand',
  '403': 'Goa',
  '605': 'Puducherry',
  '737': 'Sikkim',
  '744': 'Andaman and Nicobar Islands',
  '790': 'Arunachal Pradesh',
  '791': 'Arunachal Pradesh',
  '792': 'Arunachal Pradesh',
  '793': 'Meghalaya',
  '794': 'Meghalaya',
  '795': 'Manipur',
  '796': 'Mizoram',
  '797': 'Nagaland',
  '798': 'Nagaland',
  '799': 'Tripura',
  '814': 'Jharkhand',
  '815': 'Jharkhand',
  '816': 'Jharkhand',
  '822': 'Jharkhand',
  '825': 'Jharkhand',
  '826': 'Jharkhand',
  '827': 'Jharkhand',
  '828': 'Jharkhand',
  '829': 'Jharkhand',
  '831': 'Jharkhand',
  '832': 'Jharkhand',
  '833': 'Jharkhand',
  '834': 'Jharkhand',
  '835': 'Jharkhand',
}

const BY_TWO: [from: number, to: number, state: string][] = [
  [11, 11, 'Delhi'],
  [12, 13, 'Haryana'],
  [14, 16, 'Punjab'],
  [17, 17, 'Himachal Pradesh'],
  [18, 19, 'Jammu and Kashmir'],
  [20, 28, 'Uttar Pradesh'],
  [30, 34, 'Rajasthan'],
  [36, 39, 'Gujarat'],
  [40, 44, 'Maharashtra'],
  [45, 48, 'Madhya Pradesh'],
  [49, 49, 'Chhattisgarh'],
  [50, 50, 'Telangana'],
  [51, 53, 'Andhra Pradesh'],
  [56, 59, 'Karnataka'],
  [60, 64, 'Tamil Nadu'],
  [67, 69, 'Kerala'],
  [70, 74, 'West Bengal'],
  [75, 77, 'Odisha'],
  [78, 78, 'Assam'],
  [80, 85, 'Bihar'],
]

/** The state a 6-digit PIN belongs to, or null when unknown or incomplete. */
export function stateForPincode(pin: string): string | null {
  if (!/^[1-9]\d{5}$/.test(pin)) return null
  const three = BY_THREE[pin.slice(0, 3)]
  if (three) return three
  const two = Number(pin.slice(0, 2))
  return BY_TWO.find(([from, to]) => two >= from && two <= to)?.[2] ?? null
}

/** "Arrives by 21 Nov – 25 Nov" style estimate from today, in IST calendar days. */
export function deliveryEstimate(days: { min: number; max: number }, now = new Date()) {
  const fmt = (offset: number) =>
    new Date(now.getTime() + offset * 86_400_000).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })
  return days.min === days.max ? fmt(days.max) : `${fmt(days.min)} – ${fmt(days.max)}`
}
