import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { studioApiPlugin } from './server/studioApiPlugin';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

// Dev entry lives in src/index.html; `npm run build` outputs to dist/ and
// scripts/publish-preview.mjs copies it to root (index.html + assets/) for static previews.
export default defineConfig({
  root: fileURLToPath(new URL('./src', import.meta.url)),
  envDir: projectRoot,
  publicDir: false,
  base: './',
  plugins: [react(), tailwindcss(), studioApiPlugin()],
  build: {
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
});
