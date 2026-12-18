import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Actions sets VITE_BASE_PATH to /<repository-name>/ for project pages.
  // Local development and custom-domain deployments use '/'.
  base: process.env.VITE_BASE_PATH || '/',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  server: {
    host: '0.0.0.0',
  },
});
