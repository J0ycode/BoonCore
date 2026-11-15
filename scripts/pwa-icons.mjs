// Generates the PWA icons for every app from the brand mark. Run by hand (`node scripts/pwa-icons.mjs`) after the
// mark changes and commit the output; builds never run this.
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mark = join(root, 'apps/shop/public/brand/icon.png')

/** Staff apps get a coloured ring and a lettered badge so the five home-screen icons are told apart at a glance. */
const apps = [
  { app: 'shop' },
  { app: 'admin', colour: '#4b53a3', letter: 'A' },
  { app: 'store', colour: '#2f6b12', letter: 'S' },
  { app: 'pos', colour: '#f26522', letter: 'P' },
  { app: 'ops', colour: '#00aeef', letter: 'O' },
]

/**
 * Draws one icon. `safe` is the fraction of the canvas the content may use (maskable icons keep everything inside
 * the central 80% circle); `ring` adds the rounded tile border used by the plain "any" icons.
 */
async function icon({ size, safe, ring, colour, letter }) {
  const markHeight = Math.round(size * safe * (letter ? 0.66 : 0.72))
  const markBuf = await sharp(await sharp(mark).trim().toBuffer()).resize({ height: markHeight }).toBuffer()
  const { width: markWidth } = await sharp(markBuf).metadata()
  const layers = [{ input: markBuf, left: Math.round((size - markWidth) / 2 - (letter ? size * safe * 0.06 : 0)), top: Math.round((size - markHeight) / 2) }]

  const radius = Math.round(size * 0.22)
  const stroke = Math.max(4, Math.round(size * 0.045))
  const ringSvg = ring && colour
    ? `<rect x="${stroke / 2}" y="${stroke / 2}" width="${size - stroke}" height="${size - stroke}" rx="${radius}" fill="none" stroke="${colour}" stroke-width="${stroke}"/>`
    : ''
  if (letter) {
    // Badge centre sits on the diagonal so its outer edge stays inside the safe circle.
    const r = size * safe * 0.16
    const cx = size / 2 + (size * safe * 0.5 - r * 1.07) / Math.SQRT2
    const cy = cx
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
  await (await icon({ size: 512, safe: 0.8, ring: false, ...opts })).toFile(join(out, 'maskable-512.png'))
  await (await icon({ size: 180, safe: 0.86, ring: false, ...opts })).toFile(join(out, 'apple-touch-icon.png'))
}
