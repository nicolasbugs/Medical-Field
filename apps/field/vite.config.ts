import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  server: {
    proxy: {
      '/api/identity': {
        target: 'http://127.0.0.1:8083',
        rewrite: (path) => path.replace(/^\/api\/identity/, ''),
      },
    },
  },
  plugins: [VitePWA({
    injectRegister: null,
    manifest: {
      id: '/',
      name: 'Medical-Field',
      short_name: 'Medical-Field',
      lang: 'pt-BR',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      theme_color: '#075985',
      background_color: '#f4f7fa',
      icons: [
        { src: '/icons/medical-field-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/medical-field-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    },
    workbox: {
      clientsClaim: true,
      globPatterns: ['**/*.{js,css,html,png,webmanifest}'],
    },
  })],
})
