import { build } from 'esbuild';
import { mkdirSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'dist');

mkdirSync(out, { recursive: true });

//将src/renderer/index.js及其依赖都打包进dist/renderer.js
await build({
  entryPoints: [resolve(root, 'src/renderer/index.js')],
  bundle: true,
  outfile: resolve(out, 'renderer.js'),
  format: 'iife',
  platform: 'browser',
  target: 'chrome120',
  sourcemap: false,
  logLevel: 'info',
});

copyFileSync(resolve(root, 'src/renderer/index.html'), resolve(out, 'index.html'));
console.log('renderer built -> dist/');
