import { expect, test } from 'vitest';
import { CONFIG } from '../src/config';
import { isReported, RuleEngine } from '../src/rules';
import type { FlagHit, FrameMeasurement } from '../src/types';

const STEP = 250;
/** The look-away limit from config.ts, so tests follow whatever it is set to. */
const LOOK = CONFIG.LOOK_AWAY_MS;
const straight: FrameMeasurement = { cameraOk: true, faces: 1, yawDeg: 0, pitchDeg: 0, objects: [] };
const f = (over: Partial<FrameMeasurement>): FrameMeasurement => ({ ...straight, ...over });

/** Feed each frame every 250 ms for its duration; return hits with their times. */
function run(frames: [FrameMeasurement, number][], engine = new RuleEngine()) {
  const hits: (FlagHit & { at: number })[] = [];
  let now = 0;
  for (const [frame, duration] of frames) {
    const end = now + duration;
    for (; now < end; now += STEP) {
      for (const hit of engine.onFrame(frame, now)) hits.push({ ...hit, at: now });
    }
  }
  return hits;
}
const codes = (hits: FlagHit[]) => hits.map((h) => h.code);

test('turned past the time limit gives one LOOK_AWAY', () => {
  const hits = run([[f({ yawDeg: 40 }), LOOK + 1000]]);
  expect(codes(hits)).toEqual(['LOOK_AWAY']);
  expect(hits[0].at).toBeGreaterThanOrEqual(LOOK);
  expect(hits[0].detail.seconds).toBeGreaterThanOrEqual(LOOK / 1000);
});

test('turned for less than the time limit gives nothing', () => {
  expect(run([[f({ yawDeg: 40 }), LOOK - 500], [straight, 4000]])).toEqual([]);
});

test('look-away limit is 1 second', () => {
  expect(LOOK).toBe(1000);
});

test('head-turn limit is 10 degrees', () => {
  expect(CONFIG.YAW_LIMIT_DEG).toBe(10);
});

test('a small head turn toward a neighbor flags', () => {
  expect(codes(run([[f({ yawDeg: 12 }), LOOK + 1000]]))).toEqual(['LOOK_AWAY']);
  expect(codes(run([[f({ yawDeg: -12 }), LOOK + 1000]]))).toEqual(['LOOK_AWAY']);
});

test('reading across the own screen does not flag', () => {
  expect(run([[f({ yawDeg: 8 }), 60000]])).toEqual([]);
});

test('looking down at an angle flags', () => {
  // Down and turned means looking somewhere else, not at own paper (live test 2: yaw 31, -23).
  expect(codes(run([[f({ pitchDeg: 30, yawDeg: 31 }), LOOK + 1000]]))).toEqual(['LOOK_AWAY']);
  expect(codes(run([[f({ pitchDeg: 25, yawDeg: -23 }), LOOK + 1000]]))).toEqual(['LOOK_AWAY']);
  expect(codes(run([[f({ pitchDeg: 25, yawDeg: 0, eyeSide: 0.9 }), LOOK + 1000]]))).toEqual(['LOOK_AWAY']);
});

test('looking straight down at own paper does not flag', () => {
  expect(run([[f({ pitchDeg: 30, yawDeg: 8 }), 60000]])).toEqual([]);
});

test('face lost after looking down at an angle flags', () => {
  expect(codes(run([[f({ pitchDeg: 25, yawDeg: 25 }), 1000], [noFace, LOOK + 1000]]))).toEqual(['LOOK_AWAY']);
});

test('a level head turned sideways still flags', () => {
  // Looking down does not pause the side-turn check.
  const hits = run([[f({ pitchDeg: 8, yawDeg: 20 }), LOOK + 1000]]);
  expect(codes(hits)).toEqual(['LOOK_AWAY']);
  expect(hits[0].detail.pitchDeg).toBe(8);
});

// MediaPipe's face frame has Y up and Z toward the camera, so a positive rotation
// about X tips the top of the head toward the camera: positive pitch = looking down.
const down = (deg: number) => f({ pitchDeg: deg });
const up = (deg: number) => f({ pitchDeg: -deg });
const noFace = f({ faces: 0, yawDeg: null, pitchDeg: null });

test('looking down 60 s gives nothing', () => {
  expect(run([[down(30), 60000]])).toEqual([]);
});

test('looking up 6 s gives LOOK_AWAY', () => {
  const hits = run([[up(30), 6000]]);
  expect(codes(hits)).toEqual(['LOOK_AWAY']);
  expect(hits[0].detail.reason).toBe('looking up');
});

test('face lost after looking down is still looking down', () => {
  // Bowing over the paper hides the face from the camera; that is allowed.
  expect(run([[down(25), 2000], [noFace, 60000]])).toEqual([]);
});

test('face lost while facing the screen still flags', () => {
  expect(codes(run([[straight, 2000], [noFace, LOOK + 1000]]))).toEqual(['LOOK_AWAY']);
});

test('face lost after turning sideways flags', () => {
  expect(codes(run([[f({ yawDeg: 45 }), 1000], [noFace, 6000]]))).toEqual(['LOOK_AWAY']);
});

test('seeing the face again ends the looking-down allowance', () => {
  expect(codes(run([[down(25), 2000], [noFace, 2000], [straight, 1000], [noFace, 6000]]))).toEqual(['LOOK_AWAY']);
});

test('no face 6 s gives LOOK_AWAY', () => {
  expect(codes(run([[f({ faces: 0, yawDeg: null, pitchDeg: null }), 6000]]))).toEqual(['LOOK_AWAY']);
});

test('two long look-aways give two flags', () => {
  const away = f({ yawDeg: -45 });
  expect(codes(run([[away, LOOK + 1000], [straight, 12000], [away, LOOK + 1000]]))).toEqual(['LOOK_AWAY', 'LOOK_AWAY']);
});

test('second look-away inside cooldown', () => {
  const away = f({ yawDeg: -45 });
  expect(codes(run([[away, LOOK + 1000], [straight, 2000], [away, LOOK + 1000]]))).toEqual(['LOOK_AWAY']);
});

test('two faces 2.5 s', () => {
  expect(codes(run([[f({ faces: 2 }), 2500]]))).toEqual(['MULTIPLE_PEOPLE']);
});

test('phone check is switched off', () => {
  expect(CONFIG.PHONE_CHECK_ENABLED).toBe(false);
  expect(run([[f({ objects: [{ label: 'cell phone', score: 0.9 }] }), 10000]])).toEqual([]);
});

test('phone above and below score when switched on', () => {
  const on = () => new RuleEngine({ ...CONFIG, PHONE_CHECK_ENABLED: true });
  expect(codes(run([[f({ objects: [{ label: 'cell phone', score: 0.7 }] }), 2500]], on()))).toEqual(['PHONE']);
  expect(run([[f({ objects: [{ label: 'cell phone', score: 0.4 }] }), 5000]], on())).toEqual([]);
});

test('laptop counts as other device', () => {
  expect(codes(run([[f({ objects: [{ label: 'laptop', score: 0.6 }] }), 2500]]))).toEqual(['OTHER_DEVICE']);
});

test('book needs higher score', () => {
  expect(run([[f({ objects: [{ label: 'book', score: 0.55 }] }), 5000]])).toEqual([]);
  expect(codes(run([[f({ objects: [{ label: 'book', score: 0.65 }] }), 3500]]))).toEqual(['BOOK']);
});

test('book must be seen for 2 seconds', () => {
  expect(CONFIG.BOOK_MS).toBe(2000);
  const book = f({ objects: [{ label: 'book', score: 0.65 }] });
  expect(codes(run([[book, 2500]]))).toEqual(['BOOK']);
  expect(run([[book, 1500], [straight, 4000]])).toEqual([]);
});

test('camera off suppresses look-away', () => {
  const hits = run([[f({ cameraOk: false, faces: 0, yawDeg: null, pitchDeg: null }), 6000]]);
  expect(codes(hits)).toEqual(['CAMERA_OFF']);
});

test('camera covered must last 2 seconds', () => {
  expect(CONFIG.CAMERA_OFF_MS).toBe(2000);
  const covered = f({ cameraOk: false, faces: 0, yawDeg: null, pitchDeg: null });
  expect(codes(run([[covered, 2500]]))).toEqual(['CAMERA_OFF']);
  expect(run([[covered, 1500], [straight, 4000]])).toEqual([]);
});

test('one tab switch counts once', () => {
  const engine = new RuleEngine();
  const hits = [
    ...engine.onEvent('TAB_SWITCH', 0),
    ...engine.onEvent('TAB_SWITCH', 50),
  ];
  expect(codes(hits)).toEqual(['TAB_SWITCH']);
  expect(codes(engine.onEvent('TAB_SWITCH', 11000))).toEqual(['TAB_SWITCH']);
});

test('leaving the tab and full screen together counts once', () => {
  const engine = new RuleEngine();
  expect(codes(engine.onEvent('TAB_SWITCH', 0))).toEqual(['TAB_SWITCH']);
  expect(engine.onEvent('FULLSCREEN_EXIT', 300)).toEqual([]);
  expect(codes(engine.onEvent('FULLSCREEN_EXIT', 20000))).toEqual(['FULLSCREEN_EXIT']);
  expect(engine.onEvent('TAB_SWITCH', 20500)).toEqual([]);
});

test('eyes turned sideways past the time limit flag', () => {
  const hits = run([[f({ eyeSide: 0.9 }), LOOK + 1000]]);
  expect(codes(hits)).toEqual(['LOOK_AWAY']);
  expect(hits[0].detail.reason).toBe('eyes sideways');
  expect(codes(run([[f({ eyeSide: -0.9 }), LOOK + 1000]]))).toEqual(['LOOK_AWAY']);
});

test('eyes moving across the own screen do not flag', () => {
  expect(CONFIG.EYE_SIDE_LIMIT).toBe(0.8);
  expect(run([[f({ eyeSide: 0.7 }), 60000]])).toEqual([]);
  expect(run([[f({ eyeSide: -0.7 }), 60000]])).toEqual([]);
});

test('a quick sideways glance does not flag', () => {
  expect(run([[f({ eyeSide: 0.9 }), LOOK - 500], [straight, 5000]])).toEqual([]);
});

test('eye check can be switched off', () => {
  const off = new RuleEngine({ ...CONFIG, GAZE_CHECK_ENABLED: false });
  expect(run([[f({ eyeSide: 0.9 }), 10000]], off)).toEqual([]);
});

test('reported after more than 3 counted flags', () => {
  expect(isReported(3, false)).toBe(false);
  expect(isReported(4, false)).toBe(true);
});

test('once the camera was covered, any other counted flag reports', () => {
  expect(isReported(1, true)).toBe(false);
  expect(isReported(2, true)).toBe(true);
});
