import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { chatApiPlugin } from './server/chatApiPlugin';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

// The dev entry lives in src/index.html. `npm run build` compiles to dist/ and
// then copies it to the project root (index.html + assets/) so static previews work.
export default defineConfig({
  root: fileURLToPath(new URL('./src', import.meta.url)),
  envDir: projectRoot,
  publicDir: false,
  base: './',
  plugins: [react(), tailwindcss(), chatApiPlugin()],
  build: {
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    emptyOutDir: true,
    // The 3D world (three.js) is lazy-loaded in its own chunk, so it's expected to be large.
    chunkSizeWarningLimit: 1200,
  },
});
