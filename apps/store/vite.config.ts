import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { appPwa, stagingBase } from '@boon/ui/vite-pwa'
import { vendorChunks } from '@boon/ui/vite-chunks'

export default defineConfig({
  base: stagingBase('store'),
  plugins: [
    react(),
    tailwindcss(),
    appPwa({
      kind: 'staff',
      name: 'Boon Baby Store',
      shortName: 'Boon Store',
      description: 'Store system for Boon Baby: stock, low-stock alerts, transfers and locations.',
      themeColor: '#16152b',
      backgroundColor: '#16152b',
      categories: ['business', 'productivity'],
    }),
  ],
  build: { rolldownOptions: { output: { codeSplitting: vendorChunks } } },
  server: {
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:4000',
      '/uploads': 'http://localhost:4000',
    },
  },
})
