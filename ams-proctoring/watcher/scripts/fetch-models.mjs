// Downloads the two MediaPipe model files once, into the server's static folder.
// They are committed afterwards, so exam PCs and Render never need this step.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', '..', 'server', 'proctoring', 'static', 'proctoring', 'mediapipe');

const MODELS = {
  'face_landmarker.task':
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  'efficientdet_lite0.tflite':
    'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite',
};

mkdirSync(outDir, { recursive: true });
for (const [name, url] of Object.entries(MODELS)) {
  const target = join(outDir, name);
  if (existsSync(target) && !process.argv.includes('--force')) {
    console.log(`${name}: already present`);
    continue;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name}: download failed (${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  writeFileSync(target, bytes);
  console.log(`${name}: ${(bytes.length / 1048576).toFixed(1)} MB saved`);
}
