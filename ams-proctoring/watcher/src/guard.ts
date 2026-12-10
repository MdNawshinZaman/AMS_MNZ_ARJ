/** Page lock: detects leaving the exam window and blocks common shortcuts. */

export function isSafeExamBrowser(userAgent: string): boolean {
  return /\bSEB\b/.test(userAgent);
}

/** Browsers only offer the webcam on https:// pages (or localhost). */
export function cameraSupported(w: {
  isSecureContext: boolean;
  navigator: { mediaDevices?: { getUserMedia?: unknown } };
}): boolean {
  return w.isSecureContext && typeof w.navigator.mediaDevices?.getUserMedia === 'function';
}

/** Plain-words reason for the report when the camera cannot start (from the browser's error name). */
export function cameraErrorReason(err: unknown): string {
  const name = err instanceof Error || (typeof err === 'object' && err !== null) ? String((err as { name?: unknown }).name ?? '') : '';
  if (['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError'].includes(name)) return 'No camera found';
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name)) return 'Camera permission blocked';
  if (['NotReadableError', 'TrackStartError', 'AbortError'].includes(name)) return 'Camera busy or not working';
  return 'Camera could not start';
}

const BLOCKED_WITH_MODIFIER = new Set(['c', 'v', 'x', 'p', 's', 'u']);

export function isBlockedShortcut(e: { key: string; ctrlKey: boolean; metaKey: boolean }): boolean {
  if (e.key === 'F12') return true;
  return (e.ctrlKey || e.metaKey) && BLOCKED_WITH_MODIFIER.has(e.key.toLowerCase());
}

/**
 * Installs the listeners and returns a function that removes them all.
 * Under Safe Exam Browser fullscreen is SEB's job, so FULLSCREEN_EXIT is not watched.
 */
export function installGuard(
  onEvent: (code: 'TAB_SWITCH' | 'FULLSCREEN_EXIT') => void,
  opts: { seb: boolean },
): () => void {
  const removers: (() => void)[] = [];
  const on = <K extends keyof DocumentEventMap>(target: Document | Window, type: K | string, fn: (e: Event) => void, capture = true) => {
    target.addEventListener(type, fn, capture);
    removers.push(() => target.removeEventListener(type, fn, capture));
  };

  on(document, 'visibilitychange', () => {
    if (document.visibilityState === 'hidden') onEvent('TAB_SWITCH');
  });
  on(window, 'blur', () => onEvent('TAB_SWITCH'), false);

  if (!opts.seb) {
    on(document, 'fullscreenchange', () => {
      if (!document.fullscreenElement) onEvent('FULLSCREEN_EXIT');
    });
  }

  const block = (e: Event) => e.preventDefault();
  for (const type of ['contextmenu', 'copy', 'cut', 'paste', 'dragstart', 'drop']) on(document, type, block);
  on(document, 'keydown', (e) => {
    if (isBlockedShortcut(e as KeyboardEvent)) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
  on(window, 'beforeunload', (e) => {
    e.preventDefault();
    (e as BeforeUnloadEvent).returnValue = '';
  }, false);

  return () => removers.splice(0).forEach((remove) => remove());
}
