import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// GitHub Pages sert le site sous /montage-studio/
const base = process.env.VITE_BASE ?? '/montage-studio/';

export default defineConfig({
  base,
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util', '@huggingface/transformers'] },
  build: {
    target: 'es2022',
    // Le worker Whisper embarque transformers.js + onnxruntime (lourd mais chargé à la demande).
    chunkSizeWarningLimit: 4000,
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
