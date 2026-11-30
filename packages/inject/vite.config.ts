// `vite build` -> dist/inject.js (minified), served as /immich-raw/inject.js and added to Immich's
// pages by immich-plugin-loader (or, standalone, by this container's own proxy). The userscript
// is immich-plugins' now (/immich-plugins/immich-plugins.user.js).
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    lib: {
      entry: 'src/main.ts',
      name: 'ImmichRawEditorInject',
      formats: ['iife'],
      fileName: () => 'inject.js',
    },
  },
});
