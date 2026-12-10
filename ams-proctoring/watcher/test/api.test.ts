import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ExamFinishedError, ProctorApi, ProctorStoppedError } from '../src/api';

const INFO = { studentId: 7, examId: 3, username: 'applicant-a', fullName: 'Applicant A' };
const START_BODY = { session_id: 11, token: 't'.repeat(40), flag_count: 0, status: 'active', reported: false, report_after: 3 };

type Call = { url: string; init: RequestInit };
type Reply = Response | Error | ((call: Call) => Response | Error);

/** A fake fetch that answers from a script and records every call. */
function fakeFetch(script: Reply[], fallback: Reply = () => json({ flag_count: 1, reported: false, counted: true }, 201)) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit = {}) => {
    const call = { url: String(url), init };
    calls.push(call);
    let reply = script.length ? script.shift()! : fallback;
    if (typeof reply === 'function') reply = reply(call);
    if (reply instanceof Error) throw reply;
    return reply;
  }) as unknown as typeof fetch;
  return { fn, calls };
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
const netErr = () => new TypeError('Failed to fetch');
const flagCalls = (calls: Call[]) => calls.filter((c) => c.url.includes('/flags'));
const codeOf = (c: Call) => (c.init.body as FormData).get('code');

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('start is idempotent', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201)]);
  const api = new ProctorApi('http://p/api', fn);
  const [a, b] = await Promise.all([api.start(INFO), api.start(INFO)]);
  expect(a).toEqual({ sessionId: 11, flagCount: 0, reported: false });
  expect(b).toEqual(a);
  expect(calls.filter((c) => c.url.endsWith('/api/sessions/start'))).toHaveLength(1);
  expect(JSON.parse(calls[0].init.body as string)).toEqual({ student_id: 7, exam_id: 3, username: 'applicant-a', full_name: 'Applicant A' });
});

test('start retries until server answers', async () => {
  const { fn, calls } = fakeFetch([netErr(), netErr(), json(START_BODY, 201)]);
  const api = new ProctorApi('http://p/api', fn);
  let done = false;
  const p = api.start(INFO).then((s) => { done = true; return s; });
  await vi.advanceTimersByTimeAsync(0);
  expect(api.online).toBe(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(5000);
  await p;
  expect(done).toBe(true);
  expect(calls.filter((c) => c.url.endsWith('/start'))).toHaveLength(3);
});

test('start 409 rejects ExamFinishedError', async () => {
  const { fn } = fakeFetch([json({ detail: 'finished' }, 409)]);
  const api = new ProctorApi('http://p/api', fn);
  await expect(api.start(INFO)).rejects.toBeInstanceOf(ExamFinishedError);
});

test('flag before start is sent after start', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201)]);
  const api = new ProctorApi('http://p/api', fn);
  api.flag('TAB_SWITCH', {}, null);
  await api.start(INFO);
  await vi.advanceTimersByTimeAsync(0);
  const sent = flagCalls(calls);
  expect(sent).toHaveLength(1);
  expect(sent[0].url).toBe('http://p/api/sessions/11/flags');
  expect(codeOf(sent[0])).toBe('TAB_SWITCH');
  expect((sent[0].init.headers as Record<string, string>)['X-Proctor-Token']).toBe(START_BODY.token);
});

test('offline flag is queued then flushed', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201), netErr()]);
  const api = new ProctorApi('http://p/api', fn);
  const states: { online: boolean; queued: number }[] = [];
  api.onChange((s) => states.push({ online: s.online, queued: s.queued }));
  await api.start(INFO);
  api.flag('PHONE', { score: 0.8 }, new Blob([new Uint8Array([0xff, 0xd8])], { type: 'image/jpeg' }));
  await vi.advanceTimersByTimeAsync(0);
  expect(api.online).toBe(false);
  expect(states.at(-1)).toEqual({ online: false, queued: 1 });
  const firstStamp = (flagCalls(calls)[0].init.body as FormData).get('occurred_at');
  await vi.advanceTimersByTimeAsync(5000);
  await api.flush();
  expect(api.online).toBe(true);
  expect(states.at(-1)).toEqual({ online: true, queued: 0 });
  const phone = flagCalls(calls).filter((c) => codeOf(c) === 'PHONE');
  expect(phone).toHaveLength(2); // the failed try and the successful retry
  expect((phone[1].init.body as FormData).get('occurred_at')).toBe(firstStamp);
  expect((phone[1].init.body as FormData).get('snapshot')).toBeInstanceOf(Blob);
});

test('reconnect records PROCTORING_OFFLINE', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201), netErr()]);
  const api = new ProctorApi('http://p/api', fn);
  await api.start(INFO);
  api.flag('LOOK_AWAY', {}, null);
  await vi.advanceTimersByTimeAsync(5000);
  const afterRecovery = flagCalls(calls).slice(1); // skip the failed attempt
  expect(afterRecovery.map(codeOf)).toEqual(['PROCTORING_OFFLINE', 'LOOK_AWAY']);
  const detail = JSON.parse((afterRecovery[0].init.body as FormData).get('detail') as string);
  expect(typeof detail.from).toBe('string');
  expect(typeof detail.to).toBe('string');
});

test('drops flag on 409', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201), json({ detail: 'finished' }, 409)]);
  const api = new ProctorApi('http://p/api', fn);
  await api.start(INFO);
  api.flag('LOOK_AWAY', {}, null);
  await vi.advanceTimersByTimeAsync(30000);
  expect(flagCalls(calls)).toHaveLength(1);
  expect(api.online).toBe(true);
});

test('response updates count and reported', async () => {
  const { fn } = fakeFetch([json(START_BODY, 201), json({ flag_count: 4, reported: true, counted: true }, 201)]);
  const api = new ProctorApi('http://p/api', fn);
  const seen: { flagCount: number; reported: boolean }[] = [];
  api.onChange((s) => seen.push({ flagCount: s.flagCount, reported: s.reported }));
  await api.start(INFO);
  api.flag('BOOK', {}, null);
  await vi.advanceTimersByTimeAsync(0);
  expect(seen.at(-1)).toEqual({ flagCount: 4, reported: true });
});

test('end posts once with the token and ignores later flags', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201), json({ status: 'finished' })]);
  const api = new ProctorApi('http://p/api', fn);
  await api.start(INFO);
  await api.end();
  api.flag('LOOK_AWAY', {}, null);
  await vi.advanceTimersByTimeAsync(10000);
  const ends = calls.filter((c) => c.url.endsWith('/api/sessions/11/end'));
  expect(ends).toHaveLength(1);
  expect(flagCalls(calls)).toHaveLength(0);
});

test('abort stops the start retry loop', async () => {
  const { fn, calls } = fakeFetch([], () => netErr());
  const api = new ProctorApi('http://p/api', fn);
  const p = api.start(INFO);
  const settled = p.catch((e) => e);
  await vi.advanceTimersByTimeAsync(0);
  api.abort();
  await vi.advanceTimersByTimeAsync(30000);
  expect(calls.filter((c) => c.url.endsWith('/start'))).toHaveLength(1);
  expect(await settled).toBeInstanceOf(ProctorStoppedError);
});

test('flag after abort is ignored', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201)]);
  const api = new ProctorApi('http://p/api', fn);
  await api.start(INFO);
  api.abort();
  api.flag('LOOK_AWAY', {}, null);
  await vi.advanceTimersByTimeAsync(10000);
  expect(flagCalls(calls)).toHaveLength(0);
});

test('end while start is still in flight ends the session once it exists', async () => {
  let release!: (r: Response) => void;
  const pending = new Promise<Response>((r) => { release = r; });
  const calls: string[] = [];
  const fn = (async (url: string) => {
    calls.push(String(url));
    if (String(url).endsWith('/start')) return pending;
    return json({ status: 'finished' });
  }) as unknown as typeof fetch;
  const api = new ProctorApi('http://p/api', fn);
  const started = api.start(INFO).catch((e) => e);
  await vi.advanceTimersByTimeAsync(0);
  const ended = api.end();
  release(json(START_BODY, 201));
  await started;
  await ended;
  await vi.advanceTimersByTimeAsync(0);
  expect(calls.filter((u) => u.endsWith('/api/sessions/11/end'))).toHaveLength(1);
});

test('end retries when the server is down', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201), netErr(), netErr(), json({ status: 'finished' })]);
  const api = new ProctorApi('http://p/api', fn);
  await api.start(INFO);
  const ended = api.end();
  await vi.advanceTimersByTimeAsync(10000);
  await ended;
  expect(calls.filter((c) => c.url.endsWith('/end'))).toHaveLength(3);
});

test('queued flag reports its age so the server clock decides the time', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201), netErr()]);
  let clock = 1_000_000;
  const api = new ProctorApi('http://p/api', fn, () => clock);
  await api.start(INFO);
  api.flag('PHONE', {}, null);
  await vi.advanceTimersByTimeAsync(0);
  clock += 5000;
  await vi.advanceTimersByTimeAsync(5000);
  await api.flush();
  const phone = flagCalls(calls).filter((c) => codeOf(c) === 'PHONE');
  expect(Number((phone[0].init.body as FormData).get('age_ms'))).toBe(0);
  expect(Number((phone[1].init.body as FormData).get('age_ms'))).toBe(5000);
});

test('api base paths', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201)], () => json({ flag_count: 1, reported: false }, 201));
  const api = new ProctorApi('http://h/api/proctoring/', fn);
  await api.start(INFO);
  api.flag('PHONE', {}, null);
  await api.flush();
  await api.end();
  expect(calls.map((c) => c.url)).toEqual([
    'http://h/api/proctoring/sessions/start',
    'http://h/api/proctoring/sessions/11/flags',
    'http://h/api/proctoring/sessions/11/end',
  ]);
});

test('start sends the consent time when given', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201)]);
  const api = new ProctorApi('http://p/api', fn);
  await api.start({ ...INFO, consentAt: '2026-11-25T09:00:00.000Z' });
  expect(JSON.parse(calls[0].init.body as string)).toMatchObject({
    student_id: 7,
    exam_id: 3,
    consent_at: '2026-11-25T09:00:00.000Z',
  });
});

test('start tells the server when the exam runs without camera', async () => {
  const { fn, calls } = fakeFetch([json(START_BODY, 201), json(START_BODY, 200)]);
  await new ProctorApi('http://p/api', fn).start({ ...INFO, cameraOff: true });
  expect(JSON.parse(calls[0].init.body as string)).toMatchObject({ camera_off: true });
  await new ProctorApi('http://p/api', fn).start(INFO);
  expect(JSON.parse(calls[1].init.body as string)).not.toHaveProperty('camera_off');
});

test('session id is known once the session has started', async () => {
  const { fn } = fakeFetch([json(START_BODY, 201)]);
  const api = new ProctorApi('http://p/api', fn);
  expect(api.sessionId).toBeNull();
  await api.start(INFO);
  expect(api.sessionId).toBe(11);
});
