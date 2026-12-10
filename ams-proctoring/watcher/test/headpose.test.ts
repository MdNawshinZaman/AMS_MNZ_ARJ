import { expect, test } from 'vitest';
import { yawPitchFromMatrix } from '../src/headpose';

// Build a column-major 4x4 from a row-major 3x3 rotation.
function colMajor(r: number[][]): number[] {
  const m = new Array(16).fill(0);
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) m[col * 4 + row] = r[row][col];
  m[15] = 1;
  return m;
}
const rad = (d: number) => (d * Math.PI) / 180;
const ry = (d: number) => [
  [Math.cos(rad(d)), 0, Math.sin(rad(d))],
  [0, 1, 0],
  [-Math.sin(rad(d)), 0, Math.cos(rad(d))],
];
const rx = (d: number) => [
  [1, 0, 0],
  [0, Math.cos(rad(d)), -Math.sin(rad(d))],
  [0, Math.sin(rad(d)), Math.cos(rad(d))],
];

test('identity is straight ahead', () => {
  const { yawDeg, pitchDeg } = yawPitchFromMatrix(colMajor([[1, 0, 0], [0, 1, 0], [0, 0, 1]]));
  expect(yawDeg).toBeCloseTo(0, 2);
  expect(pitchDeg).toBeCloseTo(0, 2);
});

test('rotation about Y gives yaw', () => {
  const { yawDeg, pitchDeg } = yawPitchFromMatrix(colMajor(ry(30)));
  expect(yawDeg).toBeCloseTo(30, 2);
  expect(pitchDeg).toBeCloseTo(0, 2);
});

test('rotation about X gives pitch', () => {
  const { yawDeg, pitchDeg } = yawPitchFromMatrix(colMajor(rx(20)));
  expect(pitchDeg).toBeCloseTo(20, 2);
  expect(yawDeg).toBeCloseTo(0, 2);
});
