import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: '../specloop_cli/dist',
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: 'assets/spec.js', assetFileNames: 'assets/spec[extname]' } },
  },
  server: { proxy: { '/api': `http://127.0.0.1:${process.env.SPEC_PORT || 4700}` } },
});
