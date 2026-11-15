import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { appPwa } from '@boon/ui/vite-pwa'

export default defineConfig({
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
  server: {
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:4000',
      '/uploads': 'http://localhost:4000',
    },
  },
})
