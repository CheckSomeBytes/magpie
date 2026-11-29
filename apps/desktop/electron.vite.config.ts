import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

// @magpie/format is a workspace package shipped as TypeScript source, so bundle it
// instead of externalizing it like ordinary node_modules dependencies.
const bundleWorkspace = { exclude: ['@magpie/format', '@magpie/stitcher'] };

export default defineConfig({
  main: {
    build: {
      externalizeDeps: bundleWorkspace,
      rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } },
    },
  },
  preload: {
    build: {
      externalizeDeps: bundleWorkspace,
      rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') } },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          overlay: resolve(__dirname, 'src/renderer/overlay/index.html'),
          app: resolve(__dirname, 'src/renderer/app/index.html'),
          tray: resolve(__dirname, 'src/renderer/tray/index.html'),
          settings: resolve(__dirname, 'src/renderer/settings/index.html'),
          scroll: resolve(__dirname, 'src/renderer/scroll/index.html'),
          ocr: resolve(__dirname, 'src/renderer/ocr/index.html'),
          record: resolve(__dirname, 'src/renderer/record/index.html'),
          video: resolve(__dirname, 'src/renderer/video/index.html'),
        },
      },
    },
  },
});
