import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';
import { ensureIcons } from './gen-icons.mjs';

const root = path.resolve(import.meta.dirname, '..');
const webDir = path.join(root, 'web');
const distDir = path.join(webDir, 'dist');
const wasmSrc = path.join(root, 'target', 'wasm32-unknown-unknown', 'release', 'engine_wasm.wasm');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

ensureIcons(root);

await esbuild.build({
  entryPoints: {
    main: path.join(webDir, 'src', 'main.ts'),
    'mtproto.worker': path.join(webDir, 'src', 'worker', 'mtproto.worker.ts'),
  },
  outdir: distDir,
  bundle: true,
  minify: true,
  sourcemap: false,
  format: 'esm',
  target: ['es2022'],
  treeShaking: true,
  legalComments: 'none',
});

for (const file of ['index.html', 'manifest.webmanifest', 'sw.js', 'icon.svg', 'og-cover.svg']) {
  fs.copyFileSync(path.join(webDir, file), path.join(distDir, file));
}

if (fs.existsSync(wasmSrc)) {
  fs.copyFileSync(wasmSrc, path.join(distDir, 'engine_wasm.wasm'));
} else {
  console.warn(`WARN: ${wasmSrc} not found — run \`npm run build:wasm\` first.`);
}

// Stamp main.js & Service Worker cache name with short content hash for instant deploys
const mainHash = crypto
  .createHash('sha256')
  .update(fs.readFileSync(path.join(distDir, 'main.js')))
  .digest('hex')
  .slice(0, 8);
const htmlPath = path.join(distDir, 'index.html');
fs.writeFileSync(
  htmlPath,
  fs.readFileSync(htmlPath, 'utf8').replaceAll('./main.js', `./main.js?v=${mainHash}`)
);
const swPath = path.join(distDir, 'sw.js');
fs.writeFileSync(
  swPath,
  fs.readFileSync(swPath, 'utf8').replace('ribbon-shell-v3', `ribbon-shell-${mainHash}`)
);

const files = fs.readdirSync(distDir).sort();
console.log('\nRibbon Web build complete (web/dist):');
for (const f of files) {
  const buf = fs.readFileSync(path.join(distDir, f));
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  console.log(`  ${f.padEnd(22)} ${(buf.length / 1024).toFixed(1).padStart(6)} KB  (gzip ${(gz / 1024).toFixed(1).padStart(5)} KB)`);
}
