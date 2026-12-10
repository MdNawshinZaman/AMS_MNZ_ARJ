import { expect, test } from 'vitest';
import { cameraErrorReason, isSafeExamBrowser, isBlockedShortcut } from '../src/guard';

test('detects Safe Exam Browser from the user agent', () => {
  expect(isSafeExamBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 SEB/3.8')).toBe(true);
});

test('plain Chrome is not Safe Exam Browser', () => {
  expect(isSafeExamBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe(false);
});

test('blocks copy, paste, print, save, view-source and dev tools shortcuts', () => {
  for (const key of ['c', 'v', 'x', 'p', 's', 'u']) {
    expect(isBlockedShortcut({ key, ctrlKey: true, metaKey: false })).toBe(true);
    expect(isBlockedShortcut({ key: key.toUpperCase(), ctrlKey: false, metaKey: true })).toBe(true);
  }
  expect(isBlockedShortcut({ key: 'F12', ctrlKey: false, metaKey: false })).toBe(true);
});

test('normal typing is allowed', () => {
  expect(isBlockedShortcut({ key: 'c', ctrlKey: false, metaKey: false })).toBe(false);
  expect(isBlockedShortcut({ key: 'a', ctrlKey: true, metaKey: false })).toBe(false);
  expect(isBlockedShortcut({ key: 'Enter', ctrlKey: false, metaKey: false })).toBe(false);
});

test('camera needs a secure page with mediaDevices', async () => {
  const { cameraSupported } = await import('../src/guard');
  const md = { getUserMedia: () => Promise.resolve() };
  expect(cameraSupported({ isSecureContext: true, navigator: { mediaDevices: md } })).toBe(true);
  expect(cameraSupported({ isSecureContext: false, navigator: { mediaDevices: md } })).toBe(false);
  expect(cameraSupported({ isSecureContext: true, navigator: {} })).toBe(false);
});

test('names the camera problem from the browser error', () => {
  const err = (name: string) => Object.assign(new Error('x'), { name });
  expect(cameraErrorReason(err('NotFoundError'))).toBe('No camera found');
  expect(cameraErrorReason(err('OverconstrainedError'))).toBe('No camera found');
  expect(cameraErrorReason(err('NotAllowedError'))).toBe('Camera permission blocked');
  expect(cameraErrorReason(err('SecurityError'))).toBe('Camera permission blocked');
  expect(cameraErrorReason(err('NotReadableError'))).toBe('Camera busy or not working');
  expect(cameraErrorReason(err('AbortError'))).toBe('Camera busy or not working');
  expect(cameraErrorReason(err('SomethingElse'))).toBe('Camera could not start');
  expect(cameraErrorReason('not an error')).toBe('Camera could not start');
});
