import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:3000';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    // The client imports the shared banner model from ../shared.
    fs: { allow: ['..'] },
    // The API server also serves the font files, so both prefixes go to it.
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      '/fonts': { target: apiTarget, changeOrigin: false },
    },
  },
  test: {
    root: '.',
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
  },
});
