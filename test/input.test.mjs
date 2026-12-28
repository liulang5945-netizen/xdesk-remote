import test from 'node:test';
import assert from 'node:assert/strict';
import {
  eventToVK, keyLocationOf, mouseButtonIdOf, mapPointerToTarget,
  buildHotkeyMessages, encodeTextToKeyEvents, SYSTEM_HOTKEYS
} from '../web/input.mjs';

test('eventToVK ignores IME composition and fixes punctuation VK codes', () => {
  assert.equal(eventToVK({ isComposing: true, key: 'a', code: 'KeyA', keyCode: 65 }), null);
  assert.equal(eventToVK({ key: 'Process', code: 'KeyA', keyCode: 229 }), null);
  assert.equal(eventToVK({ key: 'a', code: '', keyCode: 229 }), null);

  assert.equal(eventToVK({ key: '-', code: 'Minus' }), 189);
  assert.equal(eventToVK({ key: '.', code: 'Period' }), 190);
  assert.equal(eventToVK({ key: '/', code: 'Slash' }), 191);
  // Key-only fallback (no code) must also map punctuation properly instead of ASCII Insert/Delete/Help
  assert.equal(eventToVK({ key: '-' }), 189);
  assert.equal(eventToVK({ key: '.' }), 190);
  assert.equal(eventToVK({ key: '/' }), 191);

  assert.equal(eventToVK({ key: 'a', code: 'KeyA' }), 65);
  assert.equal(eventToVK({ key: '9', code: 'Digit9' }), 57);
  assert.equal(eventToVK({ key: 'Enter', code: 'NumpadEnter' }), 13);
  assert.equal(eventToVK({ key: '5', code: 'Numpad5' }), 101);
  assert.equal(eventToVK({ key: 'F12', code: 'F12' }), 123);
  assert.equal(eventToVK({ key: ' ', code: 'Space' }), 32);
});

test('keyLocationOf and mouseButtonIdOf handle left/right/numpad and side buttons', () => {
  assert.equal(keyLocationOf({ location: 2, code: 'ShiftRight' }), 2);
  assert.equal(keyLocationOf({ location: 0, code: 'ControlLeft' }), 1);
  assert.equal(keyLocationOf({ location: 0, code: 'AltRight' }), 2);
  assert.equal(keyLocationOf({ location: 0, code: 'Numpad1' }), 3);
  assert.equal(keyLocationOf({ location: 0, code: 'KeyA' }), 0);

  assert.equal(mouseButtonIdOf(0), 1);
  assert.equal(mouseButtonIdOf(1), 2);
  assert.equal(mouseButtonIdOf(2), 3);
  assert.equal(mouseButtonIdOf(3), 4);
  assert.equal(mouseButtonIdOf(4), 5);
  assert.equal(mouseButtonIdOf(9), null);
});

test('mapPointerToTarget handles contain letterbox, cover, 100%, and returns null when video not ready', () => {
  assert.equal(mapPointerToTarget(100, 100, { rect: { left: 0, top: 0, width: 1000, height: 600 }, videoWidth: 0, videoHeight: 0, fit: 'contain' }), null);
  assert.equal(mapPointerToTarget(100, 100, { rect: { left: 0, top: 0, width: 0, height: 0 }, videoWidth: 1920, videoHeight: 1080, fit: 'contain' }), null);

  // 1920x1080 inside 1920x1200 -> 60px top/bottom letterbox bars
  const p = mapPointerToTarget(960, 600, { rect: { left: 0, top: 0, width: 1920, height: 1200 }, videoWidth: 1920, videoHeight: 1080, fit: 'contain' });
  assert.deepEqual(p, { x: 960, y: 540 });
  const topClamp = mapPointerToTarget(0, 10, { rect: { left: 0, top: 0, width: 1920, height: 1200 }, videoWidth: 1920, videoHeight: 1080, fit: 'contain' });
  assert.deepEqual(topClamp, { x: 0, y: 0 });

  const cover = mapPointerToTarget(500, 300, { rect: { left: 0, top: 0, width: 1000, height: 600 }, videoWidth: 1920, videoHeight: 1080, fit: 'cover' });
  assert.equal(cover.x, 960);
  assert.equal(cover.y, 540);
});

test('buildHotkeyMessages presses in order and releases in reverse order', () => {
  const msgs = buildHotkeyMessages(SYSTEM_HOTKEYS['alt-tab'].vks);
  assert.deepEqual(msgs.map((m) => [m.keyboardMsg.action, m.keyboardMsg.virtualKey]), [
    [1, 18], [1, 9], [2, 9], [2, 18]
  ]);
  assert.deepEqual(buildHotkeyMessages([]), []);
});

test('encodeTextToKeyEvents handles ASCII, shifted symbols, newlines and skips non-ASCII', () => {
  const { messages, skippedCount } = encodeTextToKeyEvents('Hi!\n中');
  assert.equal(skippedCount, 1);
  assert.deepEqual(messages.map((m) => [m.keyboardMsg.action, m.keyboardMsg.virtualKey]), [
    [1, 16], [1, 72], [2, 72], [2, 16], // H
    [1, 73], [2, 73],                   // i
    [1, 16], [1, 49], [2, 49], [2, 16], // !
    [1, 13], [2, 13]                    // \n
  ]);
});
