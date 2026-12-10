// Starts the threshold tester on this PC: http://127.0.0.1:5180/
// Builds tuning.ts with the watcher's own code and serves it with the MediaPipe
// files from the last watcher build. Nothing here goes to the student portal.
import { context } from 'esbuild';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, 'dist');
const mediapipe = join(here, '..', '..', 'server', 'proctoring', 'static', 'proctoring', 'mediapipe');

if (!existsSync(join(mediapipe, 'face_landmarker.task'))) {
  console.error('MediaPipe files not found. Run "npm run build" in the watcher folder first.');
  process.exit(1);
}
mkdirSync(dist, { recursive: true });
cpSync(join(here, 'index.html'), join(dist, 'index.html'));
cpSync(mediapipe, join(dist, 'mediapipe'), { recursive: true });

const ctx = await context({
  entryPoints: [join(here, 'tuning.ts')],
  outfile: join(dist, 'tuning.js'),
  bundle: true,
  format: 'iife',
  target: 'es2020',
  logLevel: 'warning',
});
const port = Number(process.env.PORT ?? 5180);
await ctx.serve({ servedir: dist, host: '127.0.0.1', port });
console.log(`Threshold tester running: http://127.0.0.1:${port}/  (press Ctrl+C to stop)`);
