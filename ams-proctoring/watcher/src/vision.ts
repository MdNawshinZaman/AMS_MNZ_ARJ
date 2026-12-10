import { FaceLandmarker, FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import { eyeSideFromBlendshapes } from './gaze';
import { yawPitchFromMatrix } from './headpose';
import type { FrameMeasurement } from './types';

export interface Vision {
  measure(video: HTMLVideoElement, nowMs: number): FrameMeasurement;
  close(): void;
}

/** Below this average brightness (0-255) the camera is treated as covered. */
const DARK_LIMIT = 10;

function createBrightnessProbe() {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return (video: HTMLVideoElement): number => {
    if (!ctx) return 255;
    ctx.drawImage(video, 0, 0, 32, 32);
    const { data } = ctx.getImageData(0, 0, 32, 32);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
    return sum / (data.length / 4);
  };
}

/** Loads the face and object models from `${assetBase}/mediapipe` (wasm, face and object models). */
export async function createVision(assetBase: string): Promise<Vision> {
  const base = `${assetBase.replace(/\/+$/, '')}/mediapipe`;
  const fileset = await FilesetResolver.forVisionTasks(`${base}/wasm`);

  const makeFace = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${base}/face_landmarker.task`, delegate },
      runningMode: 'VIDEO',
      numFaces: 2,
      outputFacialTransformationMatrixes: true,
      outputFaceBlendshapes: true,
    });
  const makeObjects = (delegate: 'GPU' | 'CPU') =>
    ObjectDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${base}/efficientdet_lite0.tflite`, delegate },
      runningMode: 'VIDEO',
      scoreThreshold: 0.4,
      maxResults: 5,
      categoryAllowlist: ['cell phone', 'book', 'laptop'],
    });

  // Lab PCs may have no usable GPU; fall back to CPU.
  const face = await makeFace('GPU').catch(() => makeFace('CPU'));
  const objects = await makeObjects('GPU').catch(() => makeObjects('CPU'));
  const brightness = createBrightnessProbe();
  let lastTimestamp = 0;

  return {
    measure(video, nowMs) {
      const stream = video.srcObject as MediaStream | null;
      const track = stream?.getVideoTracks()[0];
      const live = !!track && track.readyState === 'live' && video.readyState >= 2;
      if (!live || brightness(video) < DARK_LIMIT) {
        return { cameraOk: false, faces: 0, yawDeg: null, pitchDeg: null, eyeSide: null, objects: [] };
      }
      // MediaPipe needs strictly increasing timestamps.
      const ts = Math.max(Math.round(nowMs), lastTimestamp + 1);
      lastTimestamp = ts;

      const faceResult = face.detectForVideo(video, ts);
      const faces = faceResult.faceLandmarks.length;
      const matrix = faceResult.facialTransformationMatrixes?.[0]?.data;
      const pose = matrix ? yawPitchFromMatrix(matrix) : null;
      const eyeSide = eyeSideFromBlendshapes(faceResult.faceBlendshapes?.[0]?.categories);

      const objectResult = objects.detectForVideo(video, ts);
      const found = objectResult.detections.flatMap((d) =>
        d.categories.map((c) => ({ label: c.categoryName, score: c.score })),
      );

      return {
        cameraOk: true,
        faces,
        yawDeg: pose ? pose.yawDeg : null,
        pitchDeg: pose ? pose.pitchDeg : null,
        eyeSide,
        objects: found,
      };
    },
    close() {
      face.close();
      objects.close();
    },
  };
}
