/**
 * State shared by every page after login: one camera for the whole visit and the
 * support unlock (full screen lock off / continue without camera) until logout.
 * No DOM here, so it can be tested with fakes.
 */

export type UnlockPurpose = 'fullscreen' | 'camera';

export interface UnlockState {
  fullscreen: boolean;
  camera: boolean;
}

export type UnlockResult =
  | { ok: true }
  | { ok: false; reason: 'wrong'; triesLeft: number }
  | { ok: false; reason: 'locked'; seconds: number }
  | { ok: false; reason: 'not_set' }
  | { ok: false; reason: 'error' };

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

type TrackLike = { stop(): void; readyState?: string };
export interface StreamLike {
  getTracks(): TrackLike[];
}

export interface CameraPort {
  open(): Promise<StreamLike>;
}

export interface ShellDeps {
  camera: CameraPort;
  fetch: typeof fetch;
  storage: StorageLike | null;
}

/** The watcher was shut down (logout) while the camera was opening. */
export class ShellStoppedError extends Error {
  constructor() {
    super('Proctoring was shut down.');
    this.name = 'ShellStoppedError';
  }
}

const NONE: UnlockState = { fullscreen: false, camera: false };
const storageKey = (studentId: number) => `amsProctorUnlock:${studentId}`;

function stopTracks(stream: StreamLike) {
  for (const track of stream.getTracks()) track.stop();
}

function isLive(stream: StreamLike): boolean {
  return stream.getTracks().some((track) => track.readyState === undefined || track.readyState === 'live');
}

/** Text shown to support staff after a failed unlock. */
export function unlockMessage(result: UnlockResult): string {
  if (result.ok) return 'Unlocked.';
  switch (result.reason) {
    case 'wrong':
      if (result.triesLeft <= 0) return 'Wrong code. Unlocking is locked for 5 minutes.';
      return `Wrong code. ${result.triesLeft} ${result.triesLeft === 1 ? 'try' : 'tries'} left.`;
    case 'locked': {
      const minutes = Math.max(1, Math.ceil(result.seconds / 60));
      return `Too many wrong codes. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
    }
    case 'not_set':
      return 'Support unlock is not set up.';
    default:
      return 'Could not check the code. Check the connection and try again.';
  }
}

export class CameraShell {
  private readonly deps: ShellDeps;
  private apiBase = '';
  private studentId: number | null = null;
  private state: UnlockState = { ...NONE };
  private streamValue: StreamLike | null = null;
  private opening: Promise<StreamLike> | null = null;
  private generation = 0;

  constructor(deps: ShellDeps) {
    this.deps = deps;
  }

  /** Set the API base and student; another student starts with no unlocks. */
  configure(opts: { apiBase: string; studentId: number }): void {
    this.apiBase = opts.apiBase.replace(/\/+$/, '');
    if (this.studentId === opts.studentId) return;
    this.studentId = opts.studentId;
    this.state = this.load(opts.studentId);
  }

  get stream(): StreamLike | null {
    return this.streamValue;
  }

  /** Opens the camera once and reuses it; a refused or ended camera is asked again next time. */
  ensureCamera(): Promise<StreamLike> {
    if (this.streamValue && isLive(this.streamValue)) return Promise.resolve(this.streamValue);
    if (this.streamValue) {
      stopTracks(this.streamValue);
      this.streamValue = null;
    }
    if (this.opening) return this.opening;
    const generation = this.generation;
    const opening = this.deps.camera.open().then(
      (stream) => {
        if (generation !== this.generation) {
          stopTracks(stream);
          throw new ShellStoppedError();
        }
        this.streamValue = stream;
        return stream;
      },
      (err) => {
        throw generation !== this.generation ? new ShellStoppedError() : err;
      },
    );
    this.opening = opening;
    const clear = () => {
      if (this.opening === opening) this.opening = null;
    };
    opening.then(clear, clear);
    return opening;
  }

  unlocked(): UnlockState {
    return { ...this.state };
  }

  /** False for events support staff turned off (full screen exits while the lock is off). */
  allowsEvent(code: string): boolean {
    return !(code === 'FULLSCREEN_EXIT' && this.state.fullscreen);
  }

  async unlock(code: string, purpose: UnlockPurpose, sessionId?: number | null): Promise<UnlockResult> {
    if (this.studentId === null) return { ok: false, reason: 'error' };
    const studentId = this.studentId;
    const result = await this.verify(code, purpose, studentId, sessionId ?? null);
    if (result.ok && this.studentId === studentId) {
      this.state = { ...this.state, [purpose]: true };
      this.save(studentId);
    }
    return result;
  }

  /** Logout: camera off, unlocks forgotten. */
  shutdown(): void {
    this.generation += 1;
    this.opening = null;
    if (this.streamValue) stopTracks(this.streamValue);
    this.streamValue = null;
    if (this.studentId !== null) {
      try {
        this.deps.storage?.removeItem(storageKey(this.studentId));
      } catch {
        // storage blocked: nothing was saved there either
      }
    }
    this.state = { ...NONE };
    this.studentId = null;
  }

  private async verify(
    code: string,
    purpose: UnlockPurpose,
    studentId: number,
    sessionId: number | null,
  ): Promise<UnlockResult> {
    let res: Response;
    try {
      res = await this.deps.fetch(`${this.apiBase}/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_id: studentId,
          code,
          purpose,
          ...(sessionId !== null ? { session_id: sessionId } : {}),
        }),
      });
    } catch {
      return { ok: false, reason: 'error' };
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok && body.ok !== false) return { ok: true };
    if (res.status === 403) return { ok: false, reason: 'wrong', triesLeft: Number(body.tries_left ?? 0) };
    if (res.status === 429) return { ok: false, reason: 'locked', seconds: Number(body.locked_seconds ?? 300) };
    if (res.status === 409) return { ok: false, reason: 'not_set' };
    return { ok: false, reason: 'error' };
  }

  private load(studentId: number): UnlockState {
    try {
      const raw = this.deps.storage?.getItem(storageKey(studentId));
      if (!raw) return { ...NONE };
      const parsed = JSON.parse(raw) as Partial<UnlockState>;
      return { fullscreen: parsed.fullscreen === true, camera: parsed.camera === true };
    } catch {
      return { ...NONE };
    }
  }

  private save(studentId: number) {
    try {
      this.deps.storage?.setItem(storageKey(studentId), JSON.stringify(this.state));
    } catch {
      // storage blocked: the unlock still holds until the page reloads
    }
  }
}
