// Bundles the watcher into one script served by the proctoring server and
// copies MediaPipe's WebAssembly files next to it. When the AMS student portal
// sits next to this repo, the same files (plus the two models) also go to its
// public/proctoring/ folder, which the portal serves itself.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const staticDir = join(here, '..', 'server', 'proctoring', 'static', 'proctoring');
const portalPublic = join(here, '..', '..', 'ams-student-portal', 'public');

await build({
  entryPoints: [join(here, 'src', 'index.ts')],
  outfile: join(staticDir, 'watcher.js'),
  bundle: true,
  format: 'iife',
  minify: true,
  target: 'es2020',
  legalComments: 'eof',
  logLevel: 'info',
});

const WASM = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm'];
const MODELS = ['face_landmarker.task', 'efficientdet_lite0.tflite'];

const wasmOut = join(staticDir, 'mediapipe', 'wasm');
mkdirSync(wasmOut, { recursive: true });
for (const file of WASM) {
  cpSync(join(here, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm', file), join(wasmOut, file));
}
console.log('Copied MediaPipe wasm to', wasmOut);

if (existsSync(portalPublic)) {
  const portalDir = join(portalPublic, 'proctoring');
  mkdirSync(join(portalDir, 'mediapipe', 'wasm'), { recursive: true });
  cpSync(join(staticDir, 'watcher.js'), join(portalDir, 'watcher.js'));
  for (const file of WASM) {
    cpSync(join(wasmOut, file), join(portalDir, 'mediapipe', 'wasm', file));
  }
  for (const file of MODELS) {
    cpSync(join(staticDir, 'mediapipe', file), join(portalDir, 'mediapipe', file));
  }
  console.log('Copied watcher, wasm and models to', portalDir);
}
