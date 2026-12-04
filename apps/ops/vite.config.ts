import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { appPwa, stagingBase } from '@boon/ui/vite-pwa'
import { vendorChunks } from '@boon/ui/vite-chunks'

export default defineConfig({
  base: stagingBase('ops'),
  plugins: [
    react(),
    tailwindcss(),
    appPwa({
      kind: 'staff',
      name: 'Boon Baby Ops',
      shortName: 'Boon Ops',
      description: 'Operations for Boon Baby: customers, reports, staff and roles.',
      themeColor: '#16152b',
      backgroundColor: '#16152b',
      categories: ['business', 'utilities'],
    }),
  ],
  build: { rolldownOptions: { output: { codeSplitting: vendorChunks } } },
  server: {
    port: 5177,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:4000',
      '/uploads': 'http://localhost:4000',
    },
  },
})
