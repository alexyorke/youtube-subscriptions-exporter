import { defineConfig } from 'vite';

// Second build: the exporter core as a classic IIFE script
// (build/exporter.js) that the popup injects into a youtube.com page
// (MAIN world) via chrome.scripting.executeScript({ files: [...] }).
// It assigns window.YouTubeSubscriptionsExporter, exactly as the old
// hand-written exporter.js did. Build order matters: the popup build
// above empties build/ first, this one writes alongside it.
export default defineConfig({
  build: {
    outDir: 'build',
    emptyOutDir: false,
    lib: {
      entry: 'src/exporter.ts',
      formats: ['iife'],
      name: 'YouTubeSubscriptionsExporter',
      fileName: () => 'exporter.js',
    },
  },
});
