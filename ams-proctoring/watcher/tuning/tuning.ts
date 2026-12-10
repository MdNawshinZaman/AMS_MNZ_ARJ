// Threshold tester: runs the real camera checks (same models, same rule engine
// as the exam) with limits you can move, and lists the flags that would fire.
// Local tool only: it is never copied into the student portal.
import { CONFIG, type Config } from '../src/config';
import { RuleEngine } from '../src/rules';
import type { FlagCode, FlagHit, FrameMeasurement } from '../src/types';
import { createVision, type Vision } from '../src/vision';

type Key = keyof Config;
type Unit = 'sec' | 'deg' | 'eyes' | 'pct' | 'onoff';
interface Setting { key: Key; label: string; unit: Unit; min?: number; max?: number; step?: number; needs?: Key }
interface Group { title: string; items: Setting[] }

// Object certainty cannot go below 0.4: the detector itself ignores anything weaker.
const GROUPS: Group[] = [
  {
    title: 'Looking away',
    items: [
      { key: 'LOOK_AWAY_MS', label: 'Must last', unit: 'sec', min: 0.5, max: 15, step: 0.5 },
      { key: 'YAW_LIMIT_DEG', label: 'Head turned sideways more than', unit: 'deg', min: 5, max: 60, step: 1 },
      { key: 'PITCH_UP_LIMIT_DEG', label: 'Head tilted up more than', unit: 'deg', min: 5, max: 60, step: 1 },
      { key: 'GAZE_CHECK_ENABLED', label: 'Check eyes turned sideways', unit: 'onoff' },
      { key: 'EYE_SIDE_LIMIT', label: 'Eyes sideways more than', unit: 'eyes', min: 0.1, max: 1, step: 0.05, needs: 'GAZE_CHECK_ENABLED' },
      { key: 'LOOK_DOWN_DEG', label: 'Head down more than this = at the paper', unit: 'deg', min: 0, max: 45, step: 1 },
    ],
  },
  { title: 'More than one person', items: [{ key: 'MULTIPLE_PEOPLE_MS', label: 'Must last', unit: 'sec', min: 0.5, max: 10, step: 0.5 }] },
  {
    title: 'Another laptop',
    items: [
      { key: 'OTHER_DEVICE_MS', label: 'Must last', unit: 'sec', min: 0.5, max: 10, step: 0.5 },
      { key: 'OTHER_DEVICE_SCORE', label: 'Certainty at least', unit: 'pct', min: 0.4, max: 0.95, step: 0.05 },
    ],
  },
  {
    title: 'Book',
    items: [
      { key: 'BOOK_MS', label: 'Must last', unit: 'sec', min: 0.5, max: 10, step: 0.5 },
      { key: 'BOOK_SCORE', label: 'Certainty at least', unit: 'pct', min: 0.4, max: 0.95, step: 0.05 },
    ],
  },
  {
    title: 'Phone',
    items: [
      { key: 'PHONE_CHECK_ENABLED', label: 'Check for a phone', unit: 'onoff' },
      { key: 'PHONE_MS', label: 'Must last', unit: 'sec', min: 0.5, max: 10, step: 0.5, needs: 'PHONE_CHECK_ENABLED' },
      { key: 'PHONE_SCORE', label: 'Certainty at least', unit: 'pct', min: 0.4, max: 0.95, step: 0.05, needs: 'PHONE_CHECK_ENABLED' },
    ],
  },
  { title: 'Camera covered or off', items: [{ key: 'CAMERA_OFF_MS', label: 'Must last', unit: 'sec', min: 0.5, max: 15, step: 0.5 }] },
  { title: 'Repeat flags', items: [{ key: 'COOLDOWN_MS', label: 'Same check waits before flagging again', unit: 'sec', min: 0, max: 60, step: 1 }] },
];
const ALL: Setting[] = GROUPS.flatMap((g) => g.items.map((s) => ({ ...s, label: `${g.title}: ${s.label.charAt(0).toLowerCase()}${s.label.slice(1)}` })));

const NAMES: Partial<Record<FlagCode, string>> = {
  LOOK_AWAY: 'Looked away',
  MULTIPLE_PEOPLE: 'More than one person',
  PHONE: 'Phone',
  OTHER_DEVICE: 'Another laptop',
  BOOK: 'Book',
  CAMERA_OFF: 'Camera covered or off',
};

const STORE = 'ams-threshold-tester';
const LIVE: Config = { ...CONFIG };

function loadSaved(): Config {
  const cfg: Config = { ...LIVE };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, unknown>;
    for (const s of ALL) {
      const v = saved[s.key];
      if (typeof v === typeof LIVE[s.key]) (cfg as Record<Key, unknown>)[s.key] = v;
    }
  } catch {
    /* no saved settings */
  }
  return cfg;
}

function save(cfg: Config) {
  try {
    localStorage.setItem(STORE, JSON.stringify(cfg));
  } catch {
    /* storage blocked: settings just won't be remembered */
  }
}

/** Value as the person sees it (seconds, degrees, percent). */
function shown(s: Setting, v: number | boolean): string {
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  switch (s.unit) {
    case 'sec': return `${Math.round((v / 1000) * 10) / 10} sec`;
    case 'deg': return `${v}°`;
    case 'pct': return `${Math.round(v * 100)}%`;
    default: return v.toFixed(2);
  }
}
const toSlider = (s: Setting, v: number) => (s.unit === 'sec' ? v / 1000 : v);
const fromSlider = (s: Setting, n: number) => (s.unit === 'sec' ? Math.round(n * 1000) : Math.round(n * 100) / 100);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let cfg = loadSaved();
let engine = new RuleEngine(cfg);
let vision: Vision | null = null;
let flagCount = 0;

function renderSettings() {
  const form = $<HTMLFormElement>('settings');
  form.innerHTML = '';
  for (const group of GROUPS) {
    const fs = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = group.title;
    fs.append(legend);
    for (const s of group.items) {
      const row = document.createElement('div');
      row.className = 'row';
      row.dataset.key = s.key;
      const id = `set-${s.key}`;
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = s.label;
      const out = document.createElement('output');
      const value = cfg[s.key];
      let input: HTMLInputElement;
      if (s.unit === 'onoff') {
        input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = Boolean(value);
        input.addEventListener('change', () => update(s, input.checked));
      } else {
        input = document.createElement('input');
        input.type = 'range';
        input.min = String(s.min);
        input.max = String(s.max);
        input.step = String(s.step);
        input.value = String(toSlider(s, value as number));
        input.addEventListener('input', () => update(s, fromSlider(s, Number(input.value))));
      }
      input.id = id;
      row.append(label, input, out);
      fs.append(row);
    }
    form.append(fs);
  }
  refreshSettings();
}

function refreshSettings() {
  for (const s of ALL) {
    const row = document.querySelector<HTMLElement>(`.row[data-key="${s.key}"]`);
    if (!row) continue;
    row.querySelector('output')!.textContent = shown(s, cfg[s.key] as number | boolean);
    row.classList.toggle('changed', cfg[s.key] !== LIVE[s.key]);
    row.classList.toggle('off', s.needs ? !cfg[s.needs] : false);
  }
  const lines = ALL.filter((s) => cfg[s.key] !== LIVE[s.key]).map(
    (s) => `${s.label}: ${shown(s, LIVE[s.key] as number | boolean)} -> ${shown(s, cfg[s.key] as number | boolean)}`,
  );
  $('changes').textContent = lines.length ? lines.join('\n') : 'No changes: these are the settings on the live system.';
}

function update(s: Setting, value: number | boolean) {
  cfg = { ...cfg, [s.key]: value };
  engine = new RuleEngine(cfg);
  save(cfg);
  refreshSettings();
}

function reading(name: string, value: string, cls: string, limit: string) {
  return `<span class="name">${name}</span><span class="value ${cls}">${value}</span><span class="limit">${limit}</span>`;
}

function best(m: FrameMeasurement, label: string): number {
  return m.objects.reduce((b, o) => (o.label === label && o.score > b ? o.score : b), 0);
}

function renderReadings(m: FrameMeasurement | null) {
  const box = $('readings');
  if (!m) {
    box.innerHTML = reading('Camera', 'not started', '', '');
    return;
  }
  if (!m.cameraOk) {
    box.innerHTML = reading('Camera', 'covered or off', 'bad', `flags after ${Math.round(cfg.CAMERA_OFF_MS / 100) / 10} sec`);
    return;
  }
  const rows: string[] = [reading('Camera', 'OK', 'ok', '')];
  rows.push(reading('Faces', String(m.faces), m.faces === 1 ? 'ok' : 'bad', m.faces === 0 ? 'no face' : m.faces > 1 ? 'more than one person' : ''));
  if (m.faces > 0 && m.yawDeg !== null) {
    const turn = Math.abs(Math.round(m.yawDeg));
    rows.push(reading('Head turned', `${turn}°`, turn > cfg.YAW_LIMIT_DEG ? 'bad' : 'ok', `limit ${cfg.YAW_LIMIT_DEG}°`));
  }
  if (m.faces > 0 && m.pitchDeg !== null) {
    const up = cfg.PITCH_UP_SIGN * m.pitchDeg;
    const deg = Math.abs(Math.round(m.pitchDeg));
    if (up > 0) {
      rows.push(reading('Head tilted', `${deg}° up`, up > cfg.PITCH_UP_LIMIT_DEG ? 'bad' : 'ok', `up limit ${cfg.PITCH_UP_LIMIT_DEG}°`));
    } else {
      const atPaper = -up > cfg.LOOK_DOWN_DEG;
      rows.push(reading('Head tilted', `${deg}° down`, atPaper ? 'note' : 'ok', atPaper ? 'at the paper (allowed)' : `paper from ${cfg.LOOK_DOWN_DEG}°`));
    }
  }
  if (m.faces > 0 && m.eyeSide != null) {
    const eyes = Math.abs(m.eyeSide);
    const on = cfg.GAZE_CHECK_ENABLED;
    rows.push(reading('Eyes sideways', eyes.toFixed(2), on && eyes > cfg.EYE_SIDE_LIMIT ? 'bad' : 'ok', on ? `limit ${cfg.EYE_SIDE_LIMIT.toFixed(2)}` : 'check is off'));
  }
  const objects: [string, string, number, boolean][] = [
    ['Laptop', 'laptop', cfg.OTHER_DEVICE_SCORE, true],
    ['Book', 'book', cfg.BOOK_SCORE, true],
    ['Phone', 'cell phone', cfg.PHONE_SCORE, cfg.PHONE_CHECK_ENABLED],
  ];
  for (const [name, label, limit, on] of objects) {
    const score = best(m, label);
    const value = score > 0 ? `${Math.round(score * 100)}%` : 'not seen';
    rows.push(reading(name, value, on && score >= limit ? 'bad' : score > 0 ? 'note' : 'ok', on ? `flags from ${Math.round(limit * 100)}%` : 'check is off'));
  }
  box.innerHTML = rows.join('');
}

function describe(hit: FlagHit): string {
  const d = hit.detail as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof d.reason === 'string') parts.push(d.reason);
  if (typeof d.yawDeg === 'number' && d.reason === 'turned sideways') parts.push(`turned ${Math.abs(d.yawDeg)}°`);
  if (typeof d.pitchDeg === 'number' && d.reason === 'looking up') parts.push(`up ${Math.abs(d.pitchDeg)}°`);
  if (typeof d.eyeSide === 'number') parts.push(`eyes ${Math.abs(d.eyeSide).toFixed(2)}`);
  if (typeof d.faces === 'number') parts.push(`${d.faces} faces`);
  if (typeof d.score === 'number') parts.push(`${Math.round(d.score * 100)}% sure`);
  if (typeof d.seconds === 'number') parts.push(`after ${d.seconds} sec`);
  return parts.join(', ');
}

function addFlag(hit: FlagHit) {
  flagCount += 1;
  $('flagCount').textContent = String(flagCount);
  const li = document.createElement('li');
  li.className = 'fresh';
  const time = new Date().toLocaleTimeString();
  li.innerHTML = `<span class="time"></span><span class="what"></span> <span class="why"></span>`;
  li.querySelector('.time')!.textContent = time;
  li.querySelector('.what')!.textContent = NAMES[hit.code] ?? hit.code;
  li.querySelector('.why')!.textContent = describe(hit);
  $('flags').prepend(li);
}

function setStatus(text: string, error = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('error', error);
}

function tick(video: HTMLVideoElement) {
  if (vision) {
    const now = performance.now();
    try {
      const m = vision.measure(video, now);
      renderReadings(m);
      for (const hit of engine.onFrame(m, now)) addFlag(hit);
    } catch (err) {
      console.warn('Frame check failed', err);
    }
  }
  setTimeout(() => tick(video), CONFIG.DETECT_INTERVAL_MS);
}

async function start() {
  const button = $<HTMLButtonElement>('start');
  const video = $<HTMLVideoElement>('video');
  button.disabled = true;
  try {
    setStatus('Asking for the camera...');
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
    await video.play();
    setStatus('Loading the detection models. The first time can take a few seconds...');
    vision = await createVision('');
    setStatus('Running. Look away, look down at a paper, hold up a book, cover the camera, and watch the flags.');
    button.textContent = 'Camera on';
    tick(video);
  } catch (err) {
    button.disabled = false;
    setStatus(`Could not start: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}

$('start').addEventListener('click', () => void start());
$('clearFlags').addEventListener('click', () => {
  flagCount = 0;
  $('flagCount').textContent = '0';
  $('flags').innerHTML = '';
});
$('reset').addEventListener('click', () => {
  cfg = { ...LIVE };
  engine = new RuleEngine(cfg);
  save(cfg);
  renderSettings();
});
$('copy').addEventListener('click', async () => {
  const text = $('changes').textContent ?? '';
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = 'Copied';
    setTimeout(() => ($('copy').textContent = 'Copy changes'), 1500);
  } catch {
    setStatus('Could not copy. Select the text in the box and copy it yourself.', true);
  }
});

renderSettings();
renderReadings(null);
