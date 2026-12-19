import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';
import { ensureIcons } from './gen-icons.mjs';

const root = path.resolve(import.meta.dirname, '..');
const webDir = path.join(root, 'web');
const distDir = path.join(webDir, 'dist');
const wasmTarget = path.join(root, 'target', 'wasm32-unknown-unknown', 'release');
const physSrc = path.join(wasmTarget, 'physics_wasm.wasm');
const mtSrc = path.join(wasmTarget, 'engine_wasm.wasm');

function emptyDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      emptyDir(full);
      fs.rmdirSync(full);
    } else {
      fs.unlinkSync(full);
    }
  }
}
emptyDir(distDir);

ensureIcons(root);

function shortHash(filePath) {
  if (!fs.existsSync(filePath)) return 'dev';
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').slice(0, 8);
}

for (const [src, name] of [
  [physSrc, 'physics_wasm.wasm'],
  [mtSrc, 'engine_wasm.wasm'],
]) {
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(distDir, name));
  } else {
    console.warn(`WARN: ${src} not found — run \`npm run build:wasm\` first.`);
  }
}

const physHash = shortHash(path.join(distDir, 'physics_wasm.wasm'));
const mtHash = shortHash(path.join(distDir, 'engine_wasm.wasm'));

const rawCreatorHash = (process.env.RIBBON_CREATOR_KEY_HASH ?? '').trim().toLowerCase();
const creatorEnabled = /^[0-9a-f]{64}$/.test(rawCreatorHash);

const stripCreatorPlugin = {
  name: 'ribbon-strip-creator-inspector',
  setup(build) {
    if (creatorEnabled) return;
    build.onResolve({ filter: /^\.\/inspector$/ }, () => ({
      path: 'inspector-stripped',
      namespace: 'ribbon-stripped',
    }));
    build.onLoad({ filter: /.*/, namespace: 'ribbon-stripped' }, () => ({
      contents: 'export default 0;',
      loader: 'js',
    }));
  },
};

// 1. Build standalone self-contained Worker bundle (no extra chunk waterfall)
await esbuild.build({
  entryPoints: { 'mtproto.worker': path.join(webDir, 'src', 'worker', 'mtproto.worker.ts') },
  outdir: distDir,
  bundle: true,
  minify: true,
  sourcemap: false,
  format: 'esm',
  target: ['es2022'],
  treeShaking: true,
  legalComments: 'none',
});
const workerHash = shortHash(path.join(distDir, 'mtproto.worker.js'));

// 2. Build main-thread bundle with code-splitting so shareCard & privacy modals stay off first paint
const mainResult = await esbuild.build({
  entryPoints: { main: path.join(webDir, 'src', 'main.ts') },
  outdir: distDir,
  bundle: true,
  splitting: true,
  metafile: true,
  chunkNames: 'chunk-[hash]',
  minify: true,
  sourcemap: false,
  format: 'esm',
  target: ['es2022'],
  treeShaking: true,
  charset: 'utf8',
  legalComments: 'none',
  plugins: [stripCreatorPlugin],
  define: {
    __RB_PHYS_V__: JSON.stringify(physHash),
    __RB_MT_V__: JSON.stringify(mtHash),
    __RB_WORKER_V__: JSON.stringify(workerHash),
    __RB_CREATOR_ENABLED__: JSON.stringify(creatorEnabled),
    __RB_CREATOR_KEY_HASH__: JSON.stringify(creatorEnabled ? rawCreatorHash : ''),
  },
});
const mainHash = shortHash(path.join(distDir, 'main.js'));
const mainMeta = Object.entries(mainResult.metafile.outputs).find(([k]) => k.endsWith('/main.js') || k === 'main.js')?.[1];
const eagerChunks = (mainMeta?.imports ?? [])
  .filter((imp) => imp.kind === 'import-statement')
  .map((imp) => path.basename(imp.path));
const eagerSet = new Set(eagerChunks);

for (const file of ['index.html', 'manifest.webmanifest', 'sw.js', 'icon.svg', 'og-cover.svg']) {
  fs.copyFileSync(path.join(webDir, file), path.join(distDir, file));
}

// 3. Stamp content hashes & inject modulepreload for shared eager chunks (eliminates waterfall)
const preloadTags = eagerChunks
  .map((c) => `  <link rel="modulepreload" href="./${c}">`)
  .join('\n');
const htmlPath = path.join(distDir, 'index.html');
let html = fs
  .readFileSync(htmlPath, 'utf8')
  .replaceAll('./main.js', `./main.js?v=${mainHash}`)
  .replaceAll('./physics_wasm.wasm', `./physics_wasm.wasm?v=${physHash}`);
if (preloadTags) {
  html = html.replace(
    `<link rel="modulepreload" href="./main.js?v=${mainHash}">`,
    `<link rel="modulepreload" href="./main.js?v=${mainHash}">\n${preloadTags}`
  );
}
fs.writeFileSync(htmlPath, html);

const swCritical = ['./', './index.html', `./main.js?v=${mainHash}`, `./physics_wasm.wasm?v=${physHash}`, ...eagerChunks.map((c) => `./${c}`)];
const swPath = path.join(distDir, 'sw.js');
fs.writeFileSync(
  swPath,
  fs
    .readFileSync(swPath, 'utf8')
    .replace('__RB_CACHE__', `ribbon-shell-${mainHash}`)
    .replace("['./', './index.html', '__RB_MAIN_URL__', '__RB_PHYS_URL__']", JSON.stringify(swCritical))
);

// 4. Emit pre-compressed `.gz` sidecars for self-hosted `ribbon-server` (zero extra Rust crates)
const COMPRESS_EXT = new Set(['.html', '.js', '.wasm', '.svg', '.webmanifest']);
const files = fs.readdirSync(distDir).filter((f) => !f.endsWith('.gz')).sort();
console.log('\nRibbon Web build complete (web/dist):');
let criticalGz = 0;
for (const f of files) {
  const full = path.join(distDir, f);
  const buf = fs.readFileSync(full);
  const gz = zlib.gzipSync(buf, { level: 9 });
  if (COMPRESS_EXT.has(path.extname(f)) && buf.length > 1024 && gz.length < buf.length) {
    fs.writeFileSync(`${full}.gz`, gz);
  }
  const isCritical = f === 'index.html' || f === 'main.js' || f === 'physics_wasm.wasm' || eagerSet.has(f);
  if (isCritical) criticalGz += gz.length;
  const tag = isCritical ? ' [critical]' : f.startsWith('chunk-') ? ' [lazy]' : f === 'engine_wasm.wasm' ? ' [worker]' : '';
  console.log(`  ${f.padEnd(24)} ${(buf.length / 1024).toFixed(1).padStart(6)} KB  (gzip ${(gz.length / 1024).toFixed(1).padStart(5)} KB)${tag}`);
}
console.log(`  ${'CRITICAL FIRST PAINT'.padEnd(24)}          (gzip ${(criticalGz / 1024).toFixed(1).padStart(5)} KB)`);
console.log(`  Creator inspector: ${creatorEnabled ? 'ENABLED (SHA-256 hash-gated)' : 'STRIPPED (public build, 0 bytes)'}`);
