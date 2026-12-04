import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { appPwa, stagingBase } from '@boon/ui/vite-pwa'
import { vendorChunks } from '@boon/ui/vite-chunks'

export default defineConfig({
  base: stagingBase('pos'),
  plugins: [
    react(),
    tailwindcss(),
    appPwa({
      kind: 'staff',
      name: 'Boon Baby POS',
      shortName: 'Boon POS',
      description: 'Shop till for Boon Baby stores: take sales and print receipts.',
      themeColor: '#16152b',
      backgroundColor: '#16152b',
      // Standalone keeps the system bar (clock, battery, Wi-Fi) visible and the OS print dialog reachable;
      // fullscreen hides both and is not supported on iPadOS anyway.
      display: 'standalone',
      // Counter tablets sit in a landscape stand, and the till's touch tab bar needs the landscape width.
      orientation: 'landscape',
      categories: ['business', 'productivity'],
    }),
  ],
  build: { rolldownOptions: { output: { codeSplitting: vendorChunks } } },
  server: {
    port: 5176,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:4000',
      '/uploads': 'http://localhost:4000',
    },
  },
})
