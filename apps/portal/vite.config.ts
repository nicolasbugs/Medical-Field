import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    proxy: {
      '/api/identity': {
        target: 'http://127.0.0.1:8083',
        rewrite: (path) => path.replace(/^\/api\/identity/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
  },
})
