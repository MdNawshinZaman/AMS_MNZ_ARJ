import { CONFIG } from './config';
import type { FrameMeasurement } from './types';

/** One-line live readout of what the camera checks see (demo/debug mode). */
export function describeMeasurement(m: FrameMeasurement): string {
  if (!m.cameraOk) return 'camera off';
  const parts = [`faces ${m.faces}`];
  if (m.faces > 0 && m.yawDeg !== null) parts.push(`turn ${Math.round(m.yawDeg)}°`);
  if (m.faces > 0 && m.pitchDeg !== null) {
    const upward = CONFIG.PITCH_UP_SIGN * m.pitchDeg;
    parts.push(`tilt ${Math.abs(Math.round(m.pitchDeg))}° ${upward > 0 ? 'up' : 'down'}`);
  }
  if (m.faces > 0 && m.eyeSide != null) parts.push(`eyes ${m.eyeSide.toFixed(2)}`);
  for (const o of m.objects) parts.push(`${o.label} ${o.score.toFixed(2)}`);
  return parts.join(' | ');
}
