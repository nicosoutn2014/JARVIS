import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Port 5173 is referenced by src-tauri/tauri.conf.json (build.devUrl).
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
  },
  build: {
    target: 'es2022',
  },
});
