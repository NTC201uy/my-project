import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { animateServerPlugin } from './server/animateServerPlugin';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL('./src', import.meta.url)),
  envDir: projectRoot,
  publicDir: false,
  base: './',
  plugins: [react(), tailwindcss(), animateServerPlugin()],
  build: {
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@google/genai')) return 'vendor-genai';
          if (id.includes('@pixiv/three-vrm')) return 'vendor-vrm';
          if (id.includes('postprocessing') || id.includes('@react-three/postprocessing')) {
            return 'vendor-postfx';
          }
          if (id.includes('@react-three/drei') || id.includes('@react-three/fiber')) {
            return 'vendor-r3f';
          }
          if (id.includes('/three/')) return 'vendor-three';
          return undefined;
        },
      },
    },
  },
});
