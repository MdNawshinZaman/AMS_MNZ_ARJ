import { CONFIG, type Config } from './config';
import type { FlagCode, FlagHit, FrameMeasurement } from './types';

type FrameRule = {
  code: FlagCode;
  thresholdMs: number;
  /** Returns measured values when the condition holds, otherwise null. */
  check: (m: FrameMeasurement) => Record<string, unknown> | null;
};

type RuleState = { since: number | null; firedThisEpisode: boolean; lastFiredAt: number };

const NEVER = Number.NEGATIVE_INFINITY;

function bestScore(m: FrameMeasurement, label: string): number {
  return m.objects.reduce((best, o) => (o.label === label && o.score > best ? o.score : best), 0);
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Same rule as the server: more than 3 counted flags, or more than 1 once the camera was covered. */
export function isReported(count: number, cameraCovered: boolean, cfg: Config = CONFIG): boolean {
  return count > (cameraCovered ? cfg.REPORT_AFTER_FLAGS_CAMERA_COVERED : cfg.REPORT_AFTER_FLAGS);
}

/**
 * Turns per-frame measurements and browser events into flags.
 * A condition must hold for its threshold to fire, fires once per episode,
 * and never fires again within the cooldown.
 */
export class RuleEngine {
  private readonly cfg: Config;
  private readonly frameRules: FrameRule[];
  private readonly cameraRule: FrameRule;
  private readonly state = new Map<FlagCode, RuleState>();
  /** Whether the last frame that showed a face showed it looking down. */
  private lastFaceWasDown = false;
  private lastLeaveAt = NEVER;

  constructor(cfg: Config = CONFIG) {
    this.cfg = cfg;
    this.cameraRule = {
      code: 'CAMERA_OFF',
      thresholdMs: cfg.CAMERA_OFF_MS,
      check: (m) => (m.cameraOk ? null : {}),
    };
    this.frameRules = [
      {
        code: 'LOOK_AWAY',
        thresholdMs: cfg.LOOK_AWAY_MS,
        check: (m) => {
          if (m.faces === 0) {
            // Bowing over the paper hides the face; if it was last seen looking straight down, allow it.
            return this.lastFaceWasDown ? null : { reason: 'no face' };
          }
          const yaw = m.yawDeg ?? 0;
          const pitch = m.pitchDeg ?? 0;
          // Turned or glancing sideways counts even while looking down (down at an angle = elsewhere).
          if (Math.abs(yaw) > cfg.YAW_LIMIT_DEG) {
            return { reason: 'turned sideways', yawDeg: round(yaw), pitchDeg: round(pitch) };
          }
          if (cfg.GAZE_CHECK_ENABLED && m.eyeSide != null && Math.abs(m.eyeSide) > cfg.EYE_SIDE_LIMIT) {
            return { reason: 'eyes sideways', eyeSide: Math.round(m.eyeSide * 100) / 100, pitchDeg: round(pitch) };
          }
          if (cfg.PITCH_UP_SIGN * pitch > cfg.PITCH_UP_LIMIT_DEG) return { reason: 'looking up', pitchDeg: round(pitch) };
          return null;
        },
      },
      {
        code: 'MULTIPLE_PEOPLE',
        thresholdMs: cfg.MULTIPLE_PEOPLE_MS,
        check: (m) => (m.faces >= 2 ? { faces: m.faces } : null),
      },
      ...(cfg.PHONE_CHECK_ENABLED ? [this.objectRule('PHONE', 'cell phone', cfg.PHONE_MS, cfg.PHONE_SCORE)] : []),
      this.objectRule('OTHER_DEVICE', 'laptop', cfg.OTHER_DEVICE_MS, cfg.OTHER_DEVICE_SCORE),
      this.objectRule('BOOK', 'book', cfg.BOOK_MS, cfg.BOOK_SCORE),
    ];
  }

  private objectRule(code: FlagCode, label: string, thresholdMs: number, minScore: number): FrameRule {
    return {
      code,
      thresholdMs,
      check: (m) => {
        const score = bestScore(m, label);
        return score >= minScore ? { object: label, score: round(score * 100) / 100 } : null;
      },
    };
  }

  private stateFor(code: FlagCode): RuleState {
    let s = this.state.get(code);
    if (!s) {
      s = { since: null, firedThisEpisode: false, lastFiredAt: NEVER };
      this.state.set(code, s);
    }
    return s;
  }

  private step(rule: FrameRule, m: FrameMeasurement, now: number): FlagHit | null {
    const s = this.stateFor(rule.code);
    const detail = rule.check(m);
    if (!detail) {
      s.since = null;
      s.firedThisEpisode = false;
      return null;
    }
    s.since ??= now;
    const held = now - s.since;
    if (!s.firedThisEpisode && held >= rule.thresholdMs && now - s.lastFiredAt >= this.cfg.COOLDOWN_MS) {
      s.firedThisEpisode = true;
      s.lastFiredAt = now;
      return { code: rule.code, detail: { ...detail, seconds: round(held / 1000) } };
    }
    return null;
  }

  private resetFrameRules() {
    for (const rule of this.frameRules) {
      const s = this.stateFor(rule.code);
      s.since = null;
      s.firedThisEpisode = false;
    }
  }

  onFrame(m: FrameMeasurement, nowMs: number): FlagHit[] {
    const cameraHit = this.step(this.cameraRule, m, nowMs);
    if (!m.cameraOk) {
      // With no usable picture the other checks would only produce noise.
      this.resetFrameRules();
      return cameraHit ? [cameraHit] : [];
    }
    if (m.faces > 0) {
      // Only a straight look down (own paper) excuses the face disappearing afterwards.
      this.lastFaceWasDown =
        m.pitchDeg !== null &&
        this.cfg.PITCH_UP_SIGN * m.pitchDeg < -this.cfg.LOOK_DOWN_DEG &&
        Math.abs(m.yawDeg ?? 0) <= this.cfg.YAW_LIMIT_DEG;
    }
    const hits: FlagHit[] = [];
    for (const rule of this.frameRules) {
      const hit = this.step(rule, m, nowMs);
      if (hit) hits.push(hit);
    }
    return hits;
  }

  onEvent(code: 'TAB_SWITCH' | 'FULLSCREEN_EXIT', nowMs: number, detail: Record<string, unknown> = {}): FlagHit[] {
    // Leaving the tab usually also drops full screen: one act, one flag.
    if (nowMs - this.lastLeaveAt < this.cfg.LEAVE_MERGE_MS) return [];
    const s = this.stateFor(code);
    if (nowMs - s.lastFiredAt < this.cfg.COOLDOWN_MS) return [];
    s.lastFiredAt = nowMs;
    this.lastLeaveAt = nowMs;
    return [{ code, detail }];
  }
}
