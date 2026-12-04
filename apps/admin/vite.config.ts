import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { appPwa, stagingBase } from '@boon/ui/vite-pwa'
import { vendorChunks } from '@boon/ui/vite-chunks'

export default defineConfig({
  base: stagingBase('admin'),
  plugins: [
    react(),
    tailwindcss(),
    appPwa({
      kind: 'staff',
      name: 'Boon Baby Admin',
      shortName: 'Boon Admin',
      description: 'Website admin for Boon Baby: products, orders, content and settings.',
      themeColor: '#16152b',
      backgroundColor: '#16152b',
      categories: ['business', 'productivity'],
    }),
  ],
  build: { rolldownOptions: { output: { codeSplitting: vendorChunks } } },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:4000',
      '/uploads': 'http://localhost:4000',
    },
  },
})
