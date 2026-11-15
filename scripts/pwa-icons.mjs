// Generates the PWA icons for every app from the full brand logo (flame mark above the "boon baby" lettering). Run by
// hand (`node scripts/pwa-icons.mjs`) after the logo changes and commit the output; builds never run this.
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mark = join(root, 'apps/shop/public/brand/icon.png')
// Dark-lettering horizontal logo; the lettering is everything right of the mark (the left 20%).
const darkLogo = join(root, 'apps/admin/public/brand/logo-dark.png')

/** The stacked logo (mark centred above the lettering) on a transparent canvas, built once at high resolution. */
async function buildLockup() {
  const markBuf = await sharp(await sharp(mark).trim().toBuffer()).resize({ height: 600 }).toBuffer()
  const { width: lw, height: lh } = await sharp(darkLogo).metadata()
  const left = Math.floor(lw * 0.2)
  const cut = await sharp(darkLogo).extract({ left, top: 0, width: lw - left, height: lh }).png().toBuffer()
  const wordBuf = await sharp(await sharp(cut).trim().toBuffer()).resize({ width: 1000 }).toBuffer()
  const m = await sharp(markBuf).metadata()
  const w = await sharp(wordBuf).metadata()
  const gap = 60
  const width = Math.max(m.width, w.width)
  const height = m.height + gap + w.height
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([
      { input: markBuf, left: Math.round((width - m.width) / 2), top: 0 },
      { input: wordBuf, left: Math.round((width - w.width) / 2), top: m.height + gap },
    ])
    .png()
    .toBuffer()
}
const lockup = await buildLockup()
const lockupMeta = await sharp(lockup).metadata()

/** Staff apps get a coloured ring and a lettered badge so the five home-screen icons are told apart at a glance. */
const apps = [
  { app: 'shop' },
  { app: 'admin', colour: '#4b53a3', letter: 'A' },
  { app: 'store', colour: '#2f6b12', letter: 'S' },
  { app: 'pos', colour: '#f26522', letter: 'P' },
  { app: 'ops', colour: '#00aeef', letter: 'O' },
]

/**
 * Draws one icon. `safe` is the fraction of the canvas the content may use; maskable icons (`circle`) fit the whole
 * logo inside the central safe circle so no launcher mask crops the lettering. `ring` adds the rounded tile border
 * used by the plain "any" icons.
 */
async function icon({ size, safe, ring, colour, letter, circle }) {
  const { width: lw, height: lhgt } = lockupMeta
  // Square tiles: fit the logo box in the safe square. Maskable: fit its diagonal in the safe circle.
  const scale = circle ? (size * safe * 0.96) / Math.hypot(lw, lhgt) : (size * safe * 0.8) / Math.max(lw, lhgt)
  const logoBuf = await sharp(lockup).resize({ width: Math.round(lw * scale) }).toBuffer()
  const { width: logoWidth, height: logoHeight } = await sharp(logoBuf).metadata()
  const layers = [{ input: logoBuf, left: Math.round((size - logoWidth) / 2), top: Math.round((size - logoHeight) / 2) }]

  const radius = Math.round(size * 0.22)
  const stroke = Math.max(4, Math.round(size * 0.045))
  const ringSvg = ring && colour
    ? `<rect x="${stroke / 2}" y="${stroke / 2}" width="${size - stroke}" height="${size - stroke}" rx="${radius}" fill="none" stroke="${colour}" stroke-width="${stroke}"/>`
    : ''
  if (letter) {
    // Badge sits top-right (the lettering fills the bottom), on the diagonal so its outer edge stays inside the
    // safe circle.
    const r = size * safe * (circle ? 0.1 : 0.115)
    const cx = size / 2 + (size * safe * 0.5 - r * 1.07) / Math.SQRT2
    const cy = size - cx
    layers.push({
      input: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${ringSvg}` +
          `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${colour}" stroke="#ffffff" stroke-width="${r * 0.14}"/>` +
          `<text x="${cx}" y="${cy}" dy="0.36em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${r * 1.15}" fill="#ffffff">${letter}</text></svg>`,
      ),
      left: 0,
      top: 0,
    })
  }

  // Plain icons are a rounded white tile; maskable and Apple icons are full-bleed because the OS applies its own mask.
  const background = ring
    ? Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" fill="#ffffff"/></svg>`)
    : { create: { width: size, height: size, channels: 4, background: '#ffffff' } }
  return sharp(background).composite(layers).png({ compressionLevel: 9 })
}

for (const { app, colour, letter } of apps) {
  const out = join(root, 'apps', app, 'public/pwa')
  await mkdir(out, { recursive: true })
  const opts = { colour, letter }
  await (await icon({ size: 192, safe: 0.9, ring: true, ...opts })).toFile(join(out, 'icon-192.png'))
  await (await icon({ size: 512, safe: 0.9, ring: true, ...opts })).toFile(join(out, 'icon-512.png'))
  await (await icon({ size: 512, safe: 0.8, ring: false, circle: true, ...opts })).toFile(join(out, 'maskable-512.png'))
  await (await icon({ size: 180, safe: 0.86, ring: false, ...opts })).toFile(join(out, 'apple-touch-icon.png'))
}
