import { expect, test } from 'vitest';
import { describeMeasurement } from '../src/readout';

test('shows faces, head angles with direction, and objects', () => {
  const text = describeMeasurement({
    cameraOk: true,
    faces: 1,
    yawDeg: -12.34,
    pitchDeg: 25.6,
    objects: [{ label: 'cell phone', score: 0.714 }],
  });
  expect(text).toBe('faces 1 | turn -12° | tilt 26° down | cell phone 0.71');
});

test('looking up is labeled up', () => {
  expect(describeMeasurement({ cameraOk: true, faces: 1, yawDeg: 0, pitchDeg: -22, objects: [] })).toBe(
    'faces 1 | turn 0° | tilt 22° up',
  );
});

test('no face and camera off are explicit', () => {
  expect(describeMeasurement({ cameraOk: true, faces: 0, yawDeg: null, pitchDeg: null, objects: [] })).toBe('faces 0');
  expect(describeMeasurement({ cameraOk: false, faces: 0, yawDeg: null, pitchDeg: null, objects: [] })).toBe('camera off');
});

test('shows the eye reading when there is one', () => {
  expect(describeMeasurement({ cameraOk: true, faces: 1, yawDeg: 3, pitchDeg: 12, eyeSide: -0.634, objects: [] })).toBe(
    'faces 1 | turn 3° | tilt 12° down | eyes -0.63',
  );
});
