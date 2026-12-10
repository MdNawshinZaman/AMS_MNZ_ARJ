import { CONFIG } from './config';
import type { FlagCode } from './types';

export interface StartInfo {
  studentId: number;
  examId: number;
  username: string;
  fullName: string;
  /** When the examinee agreed to proctoring (ISO time), stored with the session. */
  consentAt?: string;
  /** The exam runs without the camera (support staff code given), so it is "not monitored". */
  cameraOff?: boolean;
}

export interface SessionState {
  sessionId: number;
  flagCount: number;
  reported: boolean;
}

export interface ApiStatus {
  online: boolean;
  flagCount: number;
  reported: boolean;
  queued: number;
}

/** The server says this exam is already finished for this applicant. */
export class ExamFinishedError extends Error {
  constructor(message = 'This exam is already finished.') {
    super(message);
    this.name = 'ExamFinishedError';
  }
}

/** The watcher was stopped before the server session could start. */
export class ProctorStoppedError extends Error {
  constructor() {
    super('Proctoring was stopped.');
    this.name = 'ProctorStoppedError';
  }
}

type QueuedFlag = {
  code: FlagCode;
  detail: Record<string, unknown>;
  snapshot: Blob | null;
  occurredAt: string;
  /** Local clock time of the event; sent as an age so the server's clock sets the time. */
  occurredAtMs: number;
};

/** Status codes after which a request is dropped instead of retried. */
const DROP_STATUSES = new Set([400, 403, 404, 409]);
const END_ATTEMPTS = 3;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Talks to the proctoring server. Never throws on network trouble: it goes
 * "offline", keeps flags in memory, retries, and records the offline gap.
 * `baseUrl` is the full proctoring API base, e.g. `https://host/api/proctoring`.
 */
export class ProctorApi {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  private startPromise: Promise<SessionState> | null = null;
  private session: { id: number; token: string } | null = null;
  private queue: QueuedFlag[] = [];
  private flushing: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private offlineSince: number | null = null;
  private ended = false;
  private aborted = false;
  private endPromise: Promise<void> | null = null;
  private flagCount = 0;
  private reported = false;
  private listeners: ((s: ApiStatus) => void)[] = [];

  constructor(baseUrl: string, fetchImpl?: typeof fetch, now: () => number = () => Date.now()) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = now;
  }

  get online(): boolean {
    return this.offlineSince === null;
  }

  /** Server session id once the session has started (used to log support unlocks in it). */
  get sessionId(): number | null {
    return this.session?.id ?? null;
  }

  onChange(cb: (s: ApiStatus) => void): void {
    this.listeners.push(cb);
  }

  private emit() {
    const status: ApiStatus = {
      online: this.online,
      flagCount: this.flagCount,
      reported: this.reported,
      queued: this.queue.length,
    };
    for (const cb of this.listeners) cb(status);
  }

  private markOffline() {
    if (this.offlineSince === null) {
      this.offlineSince = this.now();
      this.emit();
    }
  }

  start(info: StartInfo): Promise<SessionState> {
    this.startPromise ??= this.startLoop(info);
    return this.startPromise;
  }


  /** Stop all retries and ignore further flags (the watcher was stopped). */
  abort(): void {
    this.aborted = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private async retryWait(): Promise<void> {
    this.markOffline();
    await sleep(CONFIG.RETRY_MS);
    if (this.aborted) throw new ProctorStoppedError();
  }

  private async startLoop(info: StartInfo): Promise<SessionState> {
    const body = JSON.stringify({
      student_id: info.studentId,
      exam_id: info.examId,
      username: info.username,
      full_name: info.fullName,
      ...(info.consentAt ? { consent_at: info.consentAt } : {}),
      ...(info.cameraOff ? { camera_off: true } : {}),
    });
    for (;;) {
      if (this.aborted) throw new ProctorStoppedError();
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.baseUrl}/sessions/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
      } catch {
        await this.retryWait();
        continue;
      }
      if (res.status === 409) throw new ExamFinishedError();
      if (res.status >= 500) {
        await this.retryWait();
        continue;
      }
      if (!res.ok) throw new Error(`Proctoring start failed (${res.status})`);
      const data = await res.json();
      this.session = { id: data.session_id, token: data.token };
      this.flagCount = data.flag_count;
      this.reported = Boolean(data.reported);
      if (this.aborted) {
        // Stopped while the start request was in flight: finish what was just created.
        if (this.endPromise) await this.postEnd();
        throw new ProctorStoppedError();
      }
      this.offlineSince = null;
      this.emit();
      void this.flush();
      return { sessionId: data.session_id, flagCount: this.flagCount, reported: this.reported };
    }
  }

  flag(code: FlagCode, detail: Record<string, unknown>, snapshot: Blob | null): void {
    if (this.ended || this.aborted) return;
    const nowMs = this.now();
    this.queue.push({ code, detail, snapshot, occurredAt: new Date(nowMs).toISOString(), occurredAtMs: nowMs });
    this.emit();
    void this.flush();
  }

  flush(): Promise<void> {
    if (!this.session || this.ended || this.aborted) return Promise.resolve();
    this.flushing ??= this.flushLoop().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private offlineEntry(): QueuedFlag {
    return {
      code: 'PROCTORING_OFFLINE',
      detail: { from: new Date(this.offlineSince!).toISOString(), to: new Date(this.now()).toISOString() },
      snapshot: null,
      occurredAt: new Date(this.offlineSince!).toISOString(),
      occurredAtMs: this.offlineSince!,
    };
  }

  private async flushLoop(): Promise<void> {
    const session = this.session!;
    while (!this.ended && !this.aborted && (this.offlineSince !== null || this.queue.length > 0)) {
      const recovering = this.offlineSince !== null;
      const item = recovering ? this.offlineEntry() : this.queue[0];
      const form = new FormData();
      form.append('code', item.code);
      form.append('detail', JSON.stringify(item.detail));
      form.append('occurred_at', item.occurredAt);
      form.append('age_ms', String(Math.max(0, Math.round(this.now() - item.occurredAtMs))));
      if (item.snapshot) form.append('snapshot', item.snapshot, 'snapshot.jpg');

      let res: Response;
      try {
        res = await this.fetchImpl(`${this.baseUrl}/sessions/${session.id}/flags`, {
          method: 'POST',
          headers: { 'X-Proctor-Token': session.token },
          body: form,
        });
      } catch {
        this.markOffline();
        this.scheduleRetry();
        return;
      }
      if (res.status >= 500) {
        this.markOffline();
        this.scheduleRetry();
        return;
      }
      if (res.ok) {
        const data = await res.json();
        this.flagCount = data.flag_count;
        this.reported = Boolean(data.reported);
      }
      // Success or a status we drop: either way this item is done.
      if (recovering) this.offlineSince = null;
      else this.queue.shift();
      if (!res.ok && !DROP_STATUSES.has(res.status)) {
        console.warn('Proctoring flag dropped, status', res.status);
      }
      this.emit();
    }
  }

  private scheduleRetry() {
    if (this.retryTimer || this.aborted) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, CONFIG.RETRY_MS);
  }

  private async postEnd(): Promise<void> {
    const session = this.session!;
    for (let attempt = 1; attempt <= END_ATTEMPTS; attempt++) {
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/sessions/${session.id}/end`, {
          method: 'POST',
          headers: { 'X-Proctor-Token': session.token },
          keepalive: true,
        });
        if (res.ok || DROP_STATUSES.has(res.status)) return;
      } catch {
        // retry below
      }
      if (attempt < END_ATTEMPTS) await sleep(1000 * attempt);
    }
  }

  /**
   * Finish the session: send pending flags once, then end it (with retries).
   * If the server session does not exist yet, stop trying to create one; if a
   * start request is already in flight, end that session as soon as it exists.
   */
  end(): Promise<void> {
    this.endPromise ??= (async () => {
      if (!this.session) {
        this.abort();
        return;
      }
      await this.flush();
      this.ended = true;
      this.abort();
      await this.postEnd();
    })();
    return this.endPromise;
  }
}
