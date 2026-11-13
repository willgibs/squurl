import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: { target: 'safari18', reportCompressedSize: true },
  // Cross-origin isolation lifts timer clamping (WebKit otherwise rounds performance.now() to 1 ms)
  preview: {
    port: 4317,
    strictPort: true,
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
  },
});
