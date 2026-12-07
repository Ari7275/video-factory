import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const API = `http://127.0.0.1:${process.env.VF_API_PORT ?? 4317}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@vf/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts'),
      '@vf/motion-library': path.resolve(__dirname, '../../packages/motion-library/src/index.ts'),
    },
    dedupe: ['react', 'react-dom', 'remotion'],
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.VF_WEB_PORT ?? 5317),
    strictPort: true,
    proxy: {
      '/api': { target: API, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 2000,
  },
});
