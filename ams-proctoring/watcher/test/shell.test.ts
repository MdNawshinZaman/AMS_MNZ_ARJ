import { expect, test, vi } from 'vitest';
import { CameraShell, unlockMessage, type StorageLike } from '../src/shell';

const API = 'http://h/api/proctoring';

type FakeTrack = { stop: ReturnType<typeof vi.fn<() => void>>; readyState: 'live' | 'ended' };

function fakeCamera(fail = 0) {
  const tracks: FakeTrack[] = [];
  let failures = fail;
  const open = vi.fn(async () => {
    if (failures > 0) {
      failures -= 1;
      throw new DOMException('Permission denied', 'NotAllowedError');
    }
    const track: FakeTrack = { stop: vi.fn<() => void>(() => { track.readyState = 'ended'; }), readyState: 'live' };
    tracks.push(track);
    return { getTracks: () => [track] };
  });
  return { open, tracks };
}

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function fakeFetch(reply: Response | Error = json({ ok: true })) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    if (reply instanceof Error) throw reply;
    return reply.clone();
  }) as unknown as typeof fetch;
  return { fn, calls };
}

function makeShell(opts: { fail?: number; reply?: Response | Error; storage?: StorageLike } = {}) {
  const camera = fakeCamera(opts.fail);
  const net = fakeFetch(opts.reply);
  const storage = opts.storage ?? memoryStorage();
  const shell = new CameraShell({ camera, fetch: net.fn, storage });
  shell.configure({ apiBase: `${API}/`, studentId: 7 });
  return { shell, camera, net, storage };
}

test('preview twice reuses one camera', async () => {
  const { shell, camera } = makeShell();
  const [a, b] = await Promise.all([shell.ensureCamera(), shell.ensureCamera()]);
  const c = await shell.ensureCamera();
  expect(a).toBe(b);
  expect(c).toBe(a);
  expect(camera.open).toHaveBeenCalledTimes(1);
});

test('a refused camera is asked again on the next try', async () => {
  const { shell, camera } = makeShell({ fail: 1 });
  await expect(shell.ensureCamera()).rejects.toThrow();
  await expect(shell.ensureCamera()).resolves.toBeTruthy();
  expect(camera.open).toHaveBeenCalledTimes(2);
});

test('an ended camera track is opened again', async () => {
  const { shell, camera } = makeShell();
  await shell.ensureCamera();
  camera.tracks[0].readyState = 'ended';
  await shell.ensureCamera();
  expect(camera.open).toHaveBeenCalledTimes(2);
});

test('shutdown stops tracks', async () => {
  const { shell, camera } = makeShell();
  await shell.ensureCamera();
  shell.shutdown();
  expect(camera.tracks[0].stop).toHaveBeenCalledTimes(1);
  expect(shell.stream).toBeNull();
});

test('a camera that opens after shutdown is stopped at once', async () => {
  const { shell, camera } = makeShell();
  const pending = shell.ensureCamera();
  shell.shutdown();
  await expect(pending).rejects.toThrow();
  expect(camera.tracks[0].stop).toHaveBeenCalledTimes(1);
  expect(shell.stream).toBeNull();
});

test('preview makes no session API calls', async () => {
  const { shell, net } = makeShell();
  await shell.ensureCamera();
  shell.unlocked();
  shell.allowsEvent('TAB_SWITCH');
  expect(net.calls).toHaveLength(0);
});

test('unlock posts student, code, purpose and session to the unlock endpoint', async () => {
  const { shell, net } = makeShell();
  const result = await shell.unlock('123456', 'camera', 55);
  expect(result).toEqual({ ok: true });
  expect(net.calls).toHaveLength(1);
  expect(net.calls[0].url).toBe(`${API}/unlock`);
  expect(net.calls[0].init.method).toBe('POST');
  expect(JSON.parse(net.calls[0].init.body as string)).toEqual({
    student_id: 7,
    code: '123456',
    purpose: 'camera',
    session_id: 55,
  });
  expect(shell.unlocked()).toEqual({ fullscreen: false, camera: true });
});

test('unlock fullscreen suppresses FULLSCREEN_EXIT', async () => {
  const { shell } = makeShell();
  expect(shell.allowsEvent('FULLSCREEN_EXIT')).toBe(true);
  await shell.unlock('123456', 'fullscreen');
  expect(shell.allowsEvent('FULLSCREEN_EXIT')).toBe(false);
  expect(shell.allowsEvent('TAB_SWITCH')).toBe(true);
});

test('unlock lasts until logout, also across reloads', async () => {
  const storage = memoryStorage();
  const first = makeShell({ storage });
  await first.shell.unlock('123456', 'fullscreen');

  const reloaded = makeShell({ storage });
  expect(reloaded.shell.unlocked()).toEqual({ fullscreen: true, camera: false });

  reloaded.shell.shutdown();
  expect(makeShell({ storage }).shell.unlocked()).toEqual({ fullscreen: false, camera: false });
});

test('unlock state belongs to one student', async () => {
  const { shell } = makeShell();
  await shell.unlock('123456', 'fullscreen');
  shell.configure({ apiBase: API, studentId: 8 });
  expect(shell.unlocked()).toEqual({ fullscreen: false, camera: false });
});

test('wrong unlock code shows tries left', async () => {
  const { shell } = makeShell({ reply: json({ ok: false, tries_left: 3 }, 403) });
  const result = await shell.unlock('000000', 'fullscreen');
  expect(result).toEqual({ ok: false, reason: 'wrong', triesLeft: 3 });
  expect(unlockMessage(result)).toBe('Wrong code. 3 tries left.');
  expect(shell.unlocked().fullscreen).toBe(false);
});

test('unlock messages for one try left, lock, missing code and errors', async () => {
  expect(unlockMessage({ ok: false, reason: 'wrong', triesLeft: 1 })).toBe('Wrong code. 1 try left.');
  expect(unlockMessage({ ok: false, reason: 'wrong', triesLeft: 0 })).toBe(
    'Wrong code. Unlocking is locked for 5 minutes.',
  );

  const locked = await makeShell({ reply: json({ ok: false, locked_seconds: 241 }, 429) }).shell.unlock('1', 'camera');
  expect(locked).toEqual({ ok: false, reason: 'locked', seconds: 241 });
  expect(unlockMessage(locked)).toBe('Too many wrong codes. Try again in 5 minutes.');

  const notSet = await makeShell({ reply: json({ ok: false, not_set: true }, 409) }).shell.unlock('1', 'camera');
  expect(notSet).toEqual({ ok: false, reason: 'not_set' });
  expect(unlockMessage(notSet)).toBe('Support unlock is not set up.');

  const offline = await makeShell({ reply: new TypeError('Failed to fetch') }).shell.unlock('1', 'camera');
  expect(offline).toEqual({ ok: false, reason: 'error' });
  expect(unlockMessage(offline)).toBe('Could not check the code. Check the connection and try again.');
});
