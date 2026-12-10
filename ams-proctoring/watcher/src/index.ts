import { ExamFinishedError, ProctorApi, ProctorStoppedError } from './api';
import { CONFIG } from './config';
import { cameraErrorReason, cameraSupported, installGuard, isSafeExamBrowser } from './guard';
import { flashNotice, MESSAGES, Overlay, REPORTED_TEXT, type SupportOption } from './overlay';
import { describeMeasurement } from './readout';
import { isReported, RuleEngine } from './rules';
import { CameraShell, ShellStoppedError, unlockMessage, type UnlockPurpose, type UnlockState } from './shell';
import type { FlagHit } from './types';
import { createVision, type Vision } from './vision';

/**
 * Modes:
 * - preview(): after login, on every page. Camera preview, full-screen lock with
 *   support unlock. No session, no flags.
 * - start(): the exam page. Today's proctoring (session, flags, warnings).
 * - stop(): leaves the exam; back to preview when preview() was used.
 * - shutdown(): logout. Camera off, lock off, unlocks forgotten.
 * Without preview() (standalone demo), start/stop behave exactly as before.
 */

export interface PreviewOptions {
  /** Proctoring API base, e.g. https://api.example.com/api/proctoring */
  apiBase: string;
  /** Where watcher.js and mediapipe/ are served, e.g. /proctoring */
  assetBase: string;
  studentId: number;
}

export interface StartOptions {
  /** Proctoring API base, e.g. https://api.example.com/api/proctoring */
  apiBase?: string;
  /** Where mediapipe/ is served, e.g. /proctoring */
  assetBase?: string;
  /** Standalone proctoring server address (older option; gives `${serverUrl}/api` and `${serverUrl}/static/proctoring`). */
  serverUrl?: string;
  studentId: number;
  examId: number;
  username: string;
  fullName: string;
  /** When the examinee agreed to proctoring (ISO time). */
  consentAt?: string;
  /** Show a live readout of what the camera sees (demo page only). */
  debug?: boolean;
}

export interface StopOptions {
  end: boolean;
  reason?: 'LEFT_EXAM';
}

type Running = {
  key: string;
  api: ProctorApi;
  overlay: Overlay;
  engine: RuleEngine;
  vision: Vision | null;
  loop: ReturnType<typeof setTimeout> | null;
  uninstallGuard: (() => void) | null;
  seb: boolean;
  debug: boolean;
  stopped: boolean;
  /** Counted flags shown to the examinee (server count when known). */
  count: number;
  reported: boolean;
  /** The camera was covered or disconnected in this exam (stricter reporting from then on). */
  cameraCovered: boolean;
  warning: Promise<unknown> | null;
};

/** What is on the page: created by preview() (stays until logout) or by start() (removed on stop). */
type Screen = {
  overlay: Overlay;
  persistent: boolean;
  seb: boolean;
  removeLockWatch: (() => void) | null;
  previewing: Promise<void> | null;
};

type CameraOutcome = 'on' | 'failed' | 'skipped' | 'unsupported' | 'stopped';

const UNSUPPORTED_TEXT = 'Camera checks unavailable. Your exam continues.';

const trimSlash = (value: string) => value.replace(/\/+$/, '');

function safeSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const shell = new CameraShell({
  camera: { open: () => navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false }) },
  fetch: (input, init) => fetch(input, init),
  storage: safeSessionStorage(),
});

let screen: Screen | null = null;
let previewConfig: { apiBase: string; assetBase: string; studentId: number } | null = null;
let current: Running | null = null;

function getScreen(persistent: boolean): Screen {
  if (!screen) {
    screen = {
      overlay: new Overlay(),
      persistent,
      seb: isSafeExamBrowser(navigator.userAgent),
      removeLockWatch: null,
      previewing: null,
    };
  } else if (persistent) {
    screen.persistent = true;
  }
  return screen;
}

function teardownScreen() {
  const s = screen;
  if (!s) return;
  screen = null;
  s.removeLockWatch?.();
  s.overlay.destroy();
}

function supportFor(purpose: UnlockPurpose): SupportOption {
  return {
    action: purpose === 'fullscreen' ? 'Turn off full screen lock' : 'Continue without camera',
    submit: (code) => shell.unlock(code, purpose, current?.api.sessionId ?? null),
  };
}

function fullscreenAvailable(): boolean {
  return document.fullscreenEnabled !== false && typeof document.documentElement.requestFullscreen === 'function';
}

function enterFullscreen() {
  if (document.fullscreenElement || shell.unlocked().fullscreen || !fullscreenAvailable()) return;
  document.documentElement.requestFullscreen().catch(() => {
    /* the browser refused (no user gesture); the lock's button asks again */
  });
}

/** Show or hide the "Return to full screen" lock (only after login, never under Safe Exam Browser). */
function updateLock(s: Screen) {
  const needed =
    s.persistent && !s.seb && fullscreenAvailable() && !shell.unlocked().fullscreen && !document.fullscreenElement;
  if (!needed) {
    s.overlay.hideLock();
    return;
  }
  s.overlay.showLock(supportFor('fullscreen'), enterFullscreen, () => updateLock(s));
}

function watchLock(s: Screen) {
  if (!s.removeLockWatch) {
    const onChange = () => updateLock(s);
    document.addEventListener('fullscreenchange', onChange);
    s.removeLockWatch = () => document.removeEventListener('fullscreenchange', onChange);
  }
  updateLock(s);
}

/** Why the camera is not on (for the report), kept until the camera starts. */
let cameraProblem: string | null = null;

/** Ms between the two tries to open the camera (a busy camera often frees up quickly). */
const CAMERA_RETRY_MS = 1000;

/**
 * Put the camera in the badge. Never blocks and never tells the examinee how to go on
 * without it: when the camera cannot start the exam simply continues, and the reason is
 * recorded (see start()). Resolves when the camera is on, failed, skipped by an older
 * support unlock, unavailable on this page, or the watcher stopped.
 */
async function showCamera(s: Screen, run: Running | null): Promise<CameraOutcome> {
  const gone = () => screen !== s || (run !== null && run.stopped);
  // Without https (or localhost) the browser offers no camera: never block the exam for that.
  if (!cameraSupported(window)) {
    cameraProblem = 'Camera not available on this page (needs https)';
    s.overlay.hideBadge();
    return 'unsupported';
  }
  if (shell.unlocked().camera) {
    s.overlay.hideBadge();
    return 'skipped';
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const stream = (await shell.ensureCamera()) as MediaStream;
      if (gone()) return 'stopped';
      cameraProblem = null;
      if (s.overlay.preview.srcObject !== stream) s.overlay.preview.srcObject = stream;
      s.overlay.showBadge();
      void s.overlay.preview.play().catch(() => {});
      return 'on';
    } catch (err) {
      if (err instanceof ShellStoppedError || gone()) return 'stopped';
      cameraProblem = cameraErrorReason(err);
      if (attempt >= 1) {
        s.overlay.hideBadge();
        return 'failed';
      }
      await new Promise((resolve) => setTimeout(resolve, CAMERA_RETRY_MS));
      if (gone()) return 'stopped';
    }
  }
}

function requestFullscreen(run: Running) {
  if (run.seb) return;
  enterFullscreen();
}

function snapshot(video: HTMLVideoElement): Promise<Blob | null> {
  if (!video.videoWidth) return Promise.resolve(null);
  const scale = CONFIG.SNAPSHOT_WIDTH / video.videoWidth;
  const canvas = document.createElement('canvas');
  canvas.width = CONFIG.SNAPSHOT_WIDTH;
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.7));
}

async function raise(run: Running, hit: FlagHit) {
  if (run.stopped) return;
  const photo = await snapshot(run.overlay.preview);
  run.api.flag(hit.code, hit.detail, photo);
  run.count += 1;
  if (hit.code === 'CAMERA_OFF') run.cameraCovered = true;
  if (isReported(run.count, run.cameraCovered)) run.reported = true;
  run.overlay.setCount(run.count, run.reported);
  const message = MESSAGES[hit.code] ?? 'a rule was broken.';
  // One dialog at a time; later flags while it is open just update the counter.
  if (run.warning) return;
  run.warning = (
    run.reported
      ? run.overlay.dialog('report', 'Exam reported', `${REPORTED_TEXT} (Last: ${message})`, 'I understand')
      : run.cameraCovered
        ? run.overlay.dialog('warn', 'Warning', `Warning: ${message} Your camera was off, so one more flag reports your exam.`, 'I understand')
        : run.overlay.dialog('warn', `Warning ${run.count} of ${CONFIG.REPORT_AFTER_FLAGS}`, `Warning ${run.count} of ${CONFIG.REPORT_AFTER_FLAGS}: ${message}`, 'I understand')
  ).then(() => {
    run.warning = null;
    if (!run.stopped) requestFullscreen(run);
  });
}

function tick(run: Running) {
  if (run.stopped || !run.vision) return;
  const now = performance.now();
  try {
    const m = run.vision.measure(run.overlay.preview, now);
    if (run.debug) run.overlay.setReadout(describeMeasurement(m));
    for (const hit of run.engine.onFrame(m, now)) void raise(run, hit);
  } catch (err) {
    console.warn('Proctoring frame check failed', err);
  }
  run.loop = setTimeout(() => tick(run), CONFIG.DETECT_INTERVAL_MS);
}

/** After login, on every page: camera preview and the full-screen lock. Safe to call again. */
async function preview(opts: PreviewOptions): Promise<void> {
  if (previewConfig && previewConfig.studentId !== opts.studentId) await shutdown();
  previewConfig = { apiBase: trimSlash(opts.apiBase), assetBase: trimSlash(opts.assetBase), studentId: opts.studentId };
  shell.configure({ apiBase: previewConfig.apiBase, studentId: opts.studentId });
  // Called from a click (consent), this enters full screen; otherwise the lock's button does.
  enterFullscreen();
  const s = getScreen(true);
  watchLock(s);
  if (!current) s.overlay.setMode('preview');
  if (!s.previewing) {
    const previewing = showCamera(s, null).then(() => undefined);
    s.previewing = previewing;
    const clear = () => {
      if (s.previewing === previewing) s.previewing = null;
    };
    previewing.then(clear, clear);
  }
  return s.previewing;
}

async function start(opts: StartOptions): Promise<void> {
  const key = `${opts.studentId}:${opts.examId}`;
  if (current && !current.stopped && current.key === key) return;
  if (current) await stop({ end: false });

  const server = trimSlash(opts.serverUrl ?? '');
  const apiBase = trimSlash(opts.apiBase ?? `${server}/api`);
  const assetBase = trimSlash(opts.assetBase ?? `${server}/static/proctoring`);
  if (previewConfig?.studentId !== opts.studentId) shell.configure({ apiBase, studentId: opts.studentId });

  const s = getScreen(false);
  const run: Running = {
    key,
    api: new ProctorApi(apiBase),
    overlay: s.overlay,
    engine: new RuleEngine(),
    vision: null,
    loop: null,
    uninstallGuard: null,
    seb: s.seb,
    debug: Boolean(opts.debug),
    stopped: false,
    count: 0,
    reported: false,
    cameraCovered: false,
    warning: null,
  };
  current = run;
  s.overlay.setMode('exam');

  run.api.onChange((status) => {
    if (run.stopped) return;
    run.overlay.banner('offline', status.online ? null : 'Proctoring offline, reconnecting');
    // Trust the server count once it answers (keeps the count across reloads).
    if (status.online && status.flagCount >= run.count) {
      run.count = status.flagCount;
      run.reported = status.reported || run.count > CONFIG.REPORT_AFTER_FLAGS;
      run.overlay.setCount(run.count, run.reported);
    }
  });

  if (!s.persistent) {
    // Standalone use (no consent screen before): ask here, as before.
    await run.overlay.dialog(
      'start',
      'Exam proctoring',
      'Your webcam is checked during the exam. A photo is saved only when a rule is broken.',
      'Start proctoring',
    );
    if (run.stopped) return;
    requestFullscreen(run);
  }

  const startBrowserChecks = (cameraOff: boolean) => {
    run.uninstallGuard = installGuard((code) => {
      if (!shell.allowsEvent(code)) return; // full-screen lock turned off by support staff
      for (const hit of run.engine.onEvent(code, performance.now())) void raise(run, hit);
    }, { seb: run.seb });
    // The exam is usable from here; the server session starts in the background.
    run.api
      .start({
        studentId: opts.studentId,
        examId: opts.examId,
        username: opts.username,
        fullName: opts.fullName,
        consentAt: opts.consentAt,
        cameraOff,
      })
      .catch((err) => {
        if (err instanceof ProctorStoppedError) return;
        if (err instanceof ExamFinishedError) {
          void stop({ end: false }).then(() =>
            flashNotice('Proctoring for this exam was already finished, so it is not running now.'),
          );
          return;
        }
        console.warn('Proctoring start failed', err);
      });
  };

  const camera = await showCamera(s, run);
  if (run.stopped || camera === 'stopped') return;
  // Without the camera the exam is "not monitored" on the Proctoring page and result boards.
  startBrowserChecks(camera !== 'on');
  if (camera === 'unsupported' || camera === 'failed') {
    // Nothing is shown to the examinee; the report gets the reason.
    run.api.flag(
      'PROCTORING_OFFLINE',
      { reason: 'continued without camera', camera: cameraProblem ?? 'Camera could not start' },
      null,
    );
    return;
  }
  if (camera === 'skipped') {
    run.api.flag('PROCTORING_OFFLINE', { reason: 'continued without camera (support unlock)' }, null);
    return;
  }

  try {
    run.vision = await createVision(assetBase);
  } catch (err) {
    console.warn('Proctoring camera checks unavailable', err);
    run.overlay.banner('vision', UNSUPPORTED_TEXT);
    run.api.flag('PROCTORING_OFFLINE', { reason: 'vision' }, null);
    return;
  }
  if (run.stopped) {
    run.vision.close();
    return;
  }
  tick(run);
}

async function stop(opts: StopOptions): Promise<void> {
  const run = current;
  if (!run || run.stopped) return;
  if (opts.reason) run.api.flag(opts.reason, {}, null);
  run.stopped = true;
  current = null;
  if (run.loop) clearTimeout(run.loop);
  run.uninstallGuard?.();
  run.vision?.close();
  const s = screen;
  if (s?.persistent) {
    // Back to preview: camera and full-screen lock stay until logout.
    s.overlay.closeDialog();
    s.overlay.banner('offline', null);
    s.overlay.banner('vision', null);
    s.overlay.setMode('preview');
  } else {
    teardownScreen();
    shell.shutdown();
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
  if (opts.end) {
    await run.api.end();
  } else {
    // Leave the server session open (it resumes on return) but stop all retries here.
    await run.api.flush();
    run.api.abort();
  }
}

/** Logout: stop everything, camera off, leave full screen, forget support unlocks. */
async function shutdown(): Promise<void> {
  previewConfig = null;
  const stopping = stop({ end: false });
  teardownScreen();
  shell.shutdown();
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  await stopping;
}

function unlocked(): UnlockState {
  return shell.unlocked();
}

/**
 * Consent screen: support staff let this student take the exam without camera.
 * The camera is never opened afterwards (until logout); the exam counts as "not monitored".
 */
async function unlockCamera(opts: {
  apiBase: string;
  studentId: number;
  code: string;
}): Promise<{ ok: boolean; message: string }> {
  if (previewConfig && previewConfig.studentId !== opts.studentId) await shutdown();
  shell.configure({ apiBase: trimSlash(opts.apiBase), studentId: opts.studentId });
  const result = await shell.unlock(opts.code, 'camera', current?.api.sessionId ?? null);
  return { ok: result.ok, message: result.ok ? '' : unlockMessage(result) };
}

declare global {
  interface Window {
    AMSProctor: {
      preview: typeof preview;
      start: typeof start;
      stop: typeof stop;
      shutdown: typeof shutdown;
      unlocked: typeof unlocked;
      unlockCamera: typeof unlockCamera;
    };
  }
}

window.AMSProctor = { preview, start, stop, shutdown, unlocked, unlockCamera };
