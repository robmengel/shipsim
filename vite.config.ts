import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  resolve: {
    alias: {
      '@shipsim/sim-core': fileURLToPath(new URL('./packages/sim-core/src', import.meta.url)),
      '@sim': fileURLToPath(new URL('./packages/sim-core/src/sim', import.meta.url)),
      '@render': fileURLToPath(new URL('./packages/client/src/render', import.meta.url)),
      '@shared': fileURLToPath(new URL('./packages/sim-core/src/shared', import.meta.url)),
    },
  },
  worker: { format: 'es' },
  server: { host: true, port: 5173, open: true },
  preview: { host: true, port: 4173 },
});
