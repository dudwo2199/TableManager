import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { precachePlugin } from './tools/vite-precache.mjs';

export default defineConfig({
  // 상대 경로: GitHub Pages(/TableManager/ 아래)와 로컬 서버 모두 같은 빌드로 동작한다
  base: './',
  plugins: [react(), precachePlugin()],
  server: { port: 1420, strictPort: true },
  build: { outDir: 'dist', target: 'es2022' },
  test: { environment: 'jsdom', include: ['src/**/*.test.ts?(x)', 'tools/**/*.test.ts'] },
});
