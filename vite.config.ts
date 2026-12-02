import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Keep browser requests same-origin so the server's host-only session and
    // CSRF cookies work without adding broad CORS rules to the API.
    proxy: {
      '/api': { target: 'http://127.0.0.1:4000', changeOrigin: false },
    },
  },
  test: {
    environment: 'jsdom',
    clearMocks: true,
    exclude: ['server/**', '**/node_modules/**', '**/.git/**', '**/dist/**', '**/coverage/**'],
  },
})
