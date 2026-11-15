/**
 * Avatar colour and initial helpers. Colours come from the logo palette; each background is paired
 * with the text colour that passes WCAG AA (4.5:1) against it.
 */
export type AvatarColour = { name: string; bg: string; fg: string }

const WHITE = '#ffffff'
const NIGHT = '#16152b'

/** Verified pairs (contrast ratio): berry-700/white 5.85, tangerine/night 5.66, leaf/night 8.73,
 * sky/night 7.06, indigo/white 6.85, indigo-50/night 15.6. */
export const avatarPalette: readonly AvatarColour[] = [
  { name: 'berry', bg: '#c2126a', fg: WHITE },
  { name: 'tangerine', bg: '#f26522', fg: NIGHT },
  { name: 'leaf', bg: '#8cc63f', fg: NIGHT },
  { name: 'sky', bg: '#00aeef', fg: NIGHT },
  { name: 'indigo', bg: '#4b53a3', fg: WHITE },
  { name: 'mist', bg: '#eeeff8', fg: NIGHT },
]

/** FNV-1a: small, fast and stable across sessions and browsers. */
function hash(input: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Picks the same palette colour for the same customer key (id, or phone as a fallback). */
export function avatarColour(key: string | number): AvatarColour {
  return avatarPalette[hash(String(key)) % avatarPalette.length]
}

const graphemes = (text: string): string[] =>
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment)
    : Array.from(text)

/** First letter of the first name, uppercased; null when the name has no letter to show. */
export function avatarInitial(name: string | null | undefined): string | null {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? ''
  const letter = graphemes(first).find((g) => /\p{L}/u.test(g))
  return letter ? letter.toLocaleUpperCase() : null
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 2 contrast ratio between two #rrggbb colours. */
export function contrastRatio(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
