import { CONFIG } from './config';
import { unlockMessage, type UnlockResult } from './shell';
import type { FlagCode } from './types';

/** On-screen parts of the watcher, built in plain DOM so it works on any page. */

export const MESSAGES: Partial<Record<FlagCode, string>> = {
  LOOK_AWAY: `you looked away from the screen for more than ${CONFIG.LOOK_AWAY_MS / 1000} seconds.`,
  MULTIPLE_PEOPLE: 'more than one person was seen in the camera.',
  PHONE: 'a mobile phone was detected.',
  OTHER_DEVICE: 'another device was detected.',
  BOOK: 'a book was detected. Only pen and paper are allowed.',
  TAB_SWITCH: 'you left the exam window.',
  FULLSCREEN_EXIT: 'you left full screen.',
  CAMERA_OFF: 'your camera stopped working or was covered.',
  LEFT_EXAM: 'you left the exam page.',
};

export const REPORTED_TEXT = 'Your exam has been reported. You may continue.';

const Z = '2147483647';
/** The full-screen lock sits just under dialogs, so warnings stay readable on top of it. */
const Z_LOCK = '2147483646';
const STYLE = `
.amsp-cover,.amsp-lock{position:fixed;inset:0;z-index:${Z};background:rgba(17,24,39,.92);display:flex;align-items:center;justify-content:center;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1f2933}
.amsp-box{background:#fff;border-radius:10px;max-width:460px;width:calc(100% - 32px);padding:24px;box-shadow:0 10px 40px rgba(0,0,0,.35)}
.amsp-box h2{margin:0 0 8px;font-size:20px}
.amsp-box p{margin:0 0 16px}
.amsp-box.warn h2{color:#b45309}
.amsp-box.report h2{color:#b91c1c}
.amsp-lock{z-index:${Z_LOCK}}
.amsp-btn{border:0;border-radius:6px;padding:10px 18px;font:inherit;font-weight:600;background:#1d4ed8;color:#fff;cursor:pointer}
.amsp-btn.amsp-alt{background:#e5e7eb;color:#1f2933;margin-left:8px}
.amsp-btn:disabled{opacity:.6;cursor:default}
.amsp-link{display:block;margin-top:14px;border:0;background:none;padding:0;font:13px system-ui,sans-serif;color:#4b5563;text-decoration:underline;cursor:pointer}
.amsp-input{display:block;width:100%;box-sizing:border-box;margin:0 0 12px;padding:9px 10px;border:1px solid #9ca3af;border-radius:6px;font:inherit}
.amsp-msg{min-height:20px;margin:0 0 10px;color:#b91c1c;font-size:14px}
.amsp-badge{position:fixed;right:12px;bottom:12px;z-index:${Z};width:160px;background:#111827;color:#fff;border-radius:8px;overflow:hidden;font:12px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3)}
.amsp-badge video{display:block;width:160px;height:120px;object-fit:cover;transform:scaleX(-1);background:#000}
.amsp-badge div{padding:4px 8px;display:flex;justify-content:space-between}
.amsp-badge .amsp-reported{color:#fca5a5;font-weight:700}
.amsp-readout{position:fixed;right:12px;bottom:170px;z-index:${Z};max-width:360px;background:rgba(17,24,39,.9);color:#d1fae5;padding:6px 10px;border-radius:6px;font:12px/1.4 ui-monospace,Consolas,monospace}
.amsp-banner{position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:${Z};background:#b45309;color:#fff;padding:8px 16px;border-radius:6px;font:14px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3)}
`;

/** A short message that stays visible after the watcher itself has been removed. */
export function flashNotice(text: string, ms = 10000) {
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.style.cssText = `position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:${Z};background:#1f2933;color:#fff;padding:10px 16px;border-radius:6px;font:14px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:calc(100% - 32px)`;
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

export type DialogAnswer = 'button' | 'unlocked' | 'closed';

/** The "Support" link: support staff type the unlock code to take one action. */
export interface SupportOption {
  /** Button text for the action, e.g. "Turn off full screen lock". */
  action: string;
  submit: (code: string) => Promise<UnlockResult>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** One dialog box: title, text, a main button and, when given, a Support link with a code form. */
function buildBox(
  kind: string,
  title: string,
  text: string,
  button: string,
  onButton: () => void,
  support: SupportOption | undefined,
  onUnlocked: () => void,
): HTMLDivElement {
  const box = el('div', `amsp-box ${kind}`);
  box.setAttribute('role', 'alertdialog');

  const showMain = () => {
    box.replaceChildren();
    const btn = el('button', 'amsp-btn', button);
    btn.type = 'button';
    btn.addEventListener('click', onButton);
    box.append(el('h2', undefined, title), el('p', undefined, text), btn);
    if (support) {
      const link = el('button', 'amsp-link', 'Support');
      link.type = 'button';
      link.addEventListener('click', showSupport);
      box.appendChild(link);
    }
    btn.focus();
  };

  const showSupport = () => {
    if (!support) return;
    box.replaceChildren();
    const input = el('input', 'amsp-input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Support unlock code');
    const msg = el('p', 'amsp-msg');
    msg.setAttribute('role', 'alert');
    const go = el('button', 'amsp-btn', support.action);
    go.type = 'button';
    const back = el('button', 'amsp-btn amsp-alt', 'Back');
    back.type = 'button';
    const submit = async () => {
      const code = input.value.trim();
      if (!code) {
        msg.textContent = 'Enter the code.';
        return;
      }
      go.disabled = true;
      back.disabled = true;
      msg.textContent = '';
      const result = await support.submit(code);
      go.disabled = false;
      back.disabled = false;
      if (result.ok) {
        onUnlocked();
        return;
      }
      input.value = '';
      msg.textContent = unlockMessage(result);
      input.focus();
    };
    go.addEventListener('click', () => void submit());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void submit();
    });
    back.addEventListener('click', showMain);
    const row = el('div');
    row.append(go, back);
    box.append(el('h2', undefined, 'Support staff'), el('p', undefined, 'Enter the support unlock code.'), input, msg, row);
    input.focus();
  };

  showMain();
  return box;
}

export class Overlay {
  private root: HTMLDivElement;
  private cover: HTMLDivElement | null = null;
  private resolveDialog: ((answer: DialogAnswer) => void) | null = null;
  private lock: HTMLDivElement | null = null;
  private badgeCount: HTMLSpanElement;
  private badgeState: HTMLSpanElement;
  private banners = new Map<string, HTMLDivElement>();
  private readout: HTMLDivElement | null = null;
  readonly preview: HTMLVideoElement;

  constructor() {
    this.root = document.createElement('div');
    this.root.setAttribute('data-ams-proctor', '');
    const style = document.createElement('style');
    style.textContent = STYLE;
    this.root.appendChild(style);

    const badge = document.createElement('div');
    badge.className = 'amsp-badge';
    badge.style.display = 'none';
    this.preview = document.createElement('video');
    this.preview.muted = true;
    this.preview.playsInline = true;
    this.preview.autoplay = true;
    const row = document.createElement('div');
    this.badgeCount = document.createElement('span');
    this.badgeState = document.createElement('span');
    row.append(this.badgeCount, this.badgeState);
    badge.append(this.preview, row);
    this.root.appendChild(badge);
    document.body.appendChild(this.root);
    this.setCount(0, false);
  }

  showBadge() {
    (this.preview.parentElement as HTMLElement).style.display = 'block';
  }

  hideBadge() {
    (this.preview.parentElement as HTMLElement).style.display = 'none';
  }

  /** Before the exam the badge only says the camera is on; during the exam it shows the flag count. */
  setMode(mode: 'preview' | 'exam') {
    if (mode === 'preview') {
      this.badgeCount.textContent = 'Camera on';
      this.badgeState.textContent = '';
      this.badgeState.className = '';
    } else {
      this.setCount(0, false);
    }
  }

  setCount(n: number, reported: boolean) {
    this.badgeCount.textContent = `Flags: ${n}`;
    this.badgeState.textContent = reported ? 'Reported' : '';
    this.badgeState.className = reported ? 'amsp-reported' : '';
  }

  /** Live measurement line shown on the demo page. */
  setReadout(text: string) {
    if (!this.readout) {
      this.readout = document.createElement('div');
      this.readout.className = 'amsp-readout';
      this.root.appendChild(this.readout);
    }
    this.readout.textContent = text;
  }

  /**
   * A blocking dialog with one button. Resolves "button" when it is pressed,
   * "unlocked" after a correct support code, "closed" if another dialog or
   * stop() replaced it.
   */
  dialog(
    kind: 'start' | 'warn' | 'report' | 'error',
    title: string,
    text: string,
    button: string,
    support?: SupportOption,
  ): Promise<DialogAnswer> {
    this.closeDialog();
    const cover = document.createElement('div');
    cover.className = 'amsp-cover';
    this.root.appendChild(cover);
    this.cover = cover;
    return new Promise((resolve) => {
      this.resolveDialog = resolve;
      const finish = (answer: DialogAnswer) => {
        if (this.cover !== cover) return;
        this.resolveDialog = null;
        this.closeDialog();
        resolve(answer);
      };
      cover.appendChild(
        buildBox(kind, title, text, button, () => finish('button'), support, () => finish('unlocked')),
      );
    });
  }

  closeDialog() {
    const resolve = this.resolveDialog;
    this.resolveDialog = null;
    this.cover?.remove();
    this.cover = null;
    resolve?.('closed');
  }

  /** "Return to full screen" cover shown on every page after login while full screen is off. */
  showLock(support: SupportOption, onReturn: () => void, onUnlocked: () => void) {
    if (this.lock) return;
    const lock = document.createElement('div');
    lock.className = 'amsp-lock';
    lock.appendChild(
      buildBox(
        'warn',
        'Full screen required',
        'Return to full screen to continue.',
        'Return to full screen',
        onReturn,
        support,
        () => {
          this.hideLock();
          onUnlocked();
        },
      ),
    );
    this.root.appendChild(lock);
    this.lock = lock;
  }

  hideLock() {
    this.lock?.remove();
    this.lock = null;
  }

  banner(id: string, text: string | null) {
    const existing = this.banners.get(id);
    if (!text) {
      existing?.remove();
      this.banners.delete(id);
      return;
    }
    if (existing) {
      existing.textContent = text;
      return;
    }
    const el = document.createElement('div');
    el.className = 'amsp-banner';
    el.style.top = `${12 + this.banners.size * 44}px`;
    el.textContent = text;
    this.root.appendChild(el);
    this.banners.set(id, el);
  }

  destroy() {
    this.closeDialog();
    this.hideLock();
    this.root.remove();
  }
}
