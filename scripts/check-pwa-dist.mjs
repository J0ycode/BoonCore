// Checks each built app's PWA output: manifest, service worker, head tags, and that the worker never routes /api.
// Run after building: `node scripts/check-pwa-dist.mjs [app...]` (defaults to all five apps).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const expected = { shop: 'Boon Baby', admin: 'Boon Baby Admin', store: 'Boon Baby Store', pos: 'Boon Baby POS', ops: 'Boon Baby Ops' }
const apps = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(expected)
const failures = []

for (const app of apps) {
  const dist = join(root, 'apps', app, 'dist')
  const fail = (msg) => failures.push(`${app}: ${msg}`)
  const read = (file) => (existsSync(join(dist, file)) ? readFileSync(join(dist, file), 'utf8') : null)

  const manifestText = read('manifest.webmanifest')
  const sw = read('sw.js')
  const html = read('index.html')
  if (!manifestText || !sw || !html) {
    fail('dist is missing manifest.webmanifest, sw.js or index.html (build first)')
    continue
  }

  const manifest = JSON.parse(manifestText)
  if (manifest.name !== expected[app]) fail(`manifest name is "${manifest.name}"`)
  if (manifest.start_url !== '/' || manifest.scope !== '/') fail('start_url and scope must be "/"')
  if (manifest.lang !== 'en-IN') fail('manifest lang must be en-IN')
  for (const icon of manifest.icons ?? []) if (!existsSync(join(dist, icon.src))) fail(`icon ${icon.src} not in dist`)
  if (!manifest.icons?.some((i) => i.purpose === 'maskable')) fail('no maskable icon')

  for (const tag of ['rel="manifest"', 'name="theme-color"', 'rel="apple-touch-icon"']) if (!html.includes(tag)) fail(`index.html lacks ${tag}`)

  const precached = [...sw.matchAll(/\{url:"([^"]+)",revision:/g)].map((m) => m[1])
  if (precached.some((url) => /^\/?(api|uploads)\//.test(url))) fail('precache contains /api or /uploads URLs')
  if (new Set(precached).size !== precached.length) fail('precache has duplicate URLs')

  // The only /api mentions allowed are exclusions: the staff navigation denylist and the shop's "not /api/" check.
  const apiMentions = sw.match(/\\?\/api\\?\//g) ?? []
  const exclusions = (sw.match(/denylist:\[\/\^\\\/api\\\/\//g) ?? []).length + (sw.match(/!\w+\.pathname\.startsWith\("\/api\/"\)/g) ?? []).length
  if (apiMentions.length !== exclusions) fail(`service worker mentions /api outside an exclusion (${apiMentions.length} mentions, ${exclusions} exclusions)`)

  if (app === 'shop') {
    if (precached.includes('index.html')) fail('shop must not precache the SEO template index.html')
    if (!precached.includes('offline.html')) fail('shop offline.html is not precached')
    if (sw.includes('NavigationRoute')) fail('shop must not use a navigateFallback')
    if (!sw.includes('NetworkFirst')) fail('shop navigations must be NetworkFirst')
  } else {
    if (!/NavigationRoute\(\w+\.createHandlerBoundToURL\("\/index\.html"\),\{denylist:\[\/\^\\\/api\\\/\/,\/\^\\\/uploads\\\/\/\]/.test(sw)) {
      fail('staff navigateFallback to /index.html with /api and /uploads denylist not found')
    }
    if (!sw.includes('importScripts("/sw-push.js")') || !read('sw-push.js')) fail('staff service worker does not import /sw-push.js')
  }
  if (!/\w+&&\w+\.pathname\.startsWith\("\/uploads\/"\),new \w+\.CacheFirst/.test(sw)) fail('/uploads CacheFirst route not found')
}

if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
process.stdout.write(`PWA dist OK: ${apps.join(', ')}\n`)
