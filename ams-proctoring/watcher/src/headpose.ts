const DEG = 180 / Math.PI;

/**
 * Head yaw (left/right) and pitch (up/down) in degrees from MediaPipe's
 * facial transformation matrix (4x4, column-major: R[row][col] = m[col*4+row]).
 */
export function yawPitchFromMatrix(m: ArrayLike<number>): { yawDeg: number; pitchDeg: number } {
  const r = (row: number, col: number) => m[col * 4 + row];
  const sinYaw = Math.max(-1, Math.min(1, -r(2, 0)));
  return {
    yawDeg: Math.asin(sinYaw) * DEG,
    pitchDeg: Math.atan2(r(2, 1), r(2, 2)) * DEG,
  };
}
