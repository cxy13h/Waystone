import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'main.html'),
        dock: resolve(import.meta.dirname, 'dock.html'),
        'command-bar': resolve(import.meta.dirname, 'command-bar.html'),
      },
    },
  },
});
