import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { chatApiPlugin } from './server/chatApiPlugin';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), chatApiPlugin()],
});
