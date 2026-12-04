import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { appPwa, stagingBase } from '@boon/ui/vite-pwa'

/** Preloads the body (400) and heading (600) Poppins files so text does not swap fonts after first paint. */
function preloadFonts(): Plugin {
  const critical = /poppins-latin-(400|600)-normal-[\w-]+\.woff2$/
  return {
    name: 'preload-fonts',
    apply: 'build',
    transformIndexHtml(_html, ctx) {
      return Object.keys(ctx.bundle ?? {})
        .filter((file) => critical.test(file))
        .map((file) => ({
          tag: 'link',
          attrs: { rel: 'preload', href: `${stagingBase('shop')}${file}`, as: 'font', type: 'font/woff2', crossorigin: '' },
          injectTo: 'head' as const,
        }))
    },
  }
}

export default defineConfig({
  base: stagingBase('shop'),
  plugins: [
    react(),
    tailwindcss(),
    preloadFonts(),
    appPwa({
      kind: 'shop',
      name: 'Boon Baby',
      shortName: 'Boon Baby',
      description: 'Baby clothing, care and essentials from Boon Baby, delivered across India.',
      // Matches the night header so the status bar blends into it.
      themeColor: '#16152b',
      backgroundColor: '#ffffff',
      categories: ['shopping', 'kids', 'lifestyle'],
    }),
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:4000',
    },
  },
})
