import { copyFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// The extension manifest lives at the repo root; copy it verbatim into the
// build output (public/ assets — _locales/, icon.png, rules.json — are
// copied by Vite automatically).
function copyManifest(): Plugin {
  return {
    name: 'copy-extension-manifest',
    closeBundle() {
      copyFileSync('manifest.json', 'build/manifest.json');
    },
  };
}

export default defineConfig({
  plugins: [react(), copyManifest()],
  build: {
    outDir: 'build',
  },
});
