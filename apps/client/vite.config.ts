import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173 },
  optimizeDeps: { exclude: ['@is/sim', '@is/protocol'] },
  build: { sourcemap: false },
});
