import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  const outDir = process.env.LLAMERO_OUT_DIR
    ? path.resolve(process.env.LLAMERO_OUT_DIR)
    : path.resolve(ROOT_DIR, 'dist');

  return {
    plugins: [react(), tailwindcss()],
    build: {
      outDir,
      emptyOutDir: true,
    },
    resolve: {
      alias: {
        '@': ROOT_DIR,
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
