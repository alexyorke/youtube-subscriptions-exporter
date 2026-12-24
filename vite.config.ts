import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// The extension manifest lives at the repo root; copy it into the build
// output (public/ assets — _locales/, icon.png, rules.json — are copied by
// Vite automatically). With VITE_DEBUG_RIG=1 (see .env.debug /
// `npm run build:debug`) the built manifest additionally registers the
// loopback debug service worker (debug/debug-sw.js) so the extension can be
// driven remotely by tools/debug-server.mjs. Normal and release builds
// never include it.
function copyManifest(debugRig: boolean): Plugin {
  return {
    name: 'copy-extension-manifest',
    closeBundle() {
      if (!debugRig) {
        copyFileSync('manifest.json', 'build/manifest.json');
        return;
      }
      const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
      manifest.background = { service_worker: 'debug-sw.js' };
      for (const perm of ['alarms']) {
        if (!manifest.permissions.includes(perm)) manifest.permissions.push(perm);
      }
      const debugHost = 'http://127.0.0.1:17379/*';
      if (!manifest.host_permissions.includes(debugHost)) manifest.host_permissions.push(debugHost);
      writeFileSync('build/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
      copyFileSync('debug/debug-sw.js', 'build/debug-sw.js');
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const debugRig = env.VITE_DEBUG_RIG === '1';
  return {
    plugins: [react(), copyManifest(debugRig)],
    build: {
      outDir: 'build',
    },
  };
});
