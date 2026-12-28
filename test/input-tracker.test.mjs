import test from 'node:test';
import assert from 'node:assert/strict';
import { InputTracker } from '../web/input-tracker.mjs';

test('InputTracker suppresses OS key-repeat KEY_DOWN floods', () => {
  const t = new InputTracker();
  const first = t.keyDown('KeyA', 65, 0, false);
  assert.deepEqual(first, { keyboardMsg: { action: 1, virtualKey: 65, location: 0 } });
  for (let i = 0; i < 30; i++) {
    assert.equal(t.keyDown('KeyA', 65, 0, true), null, 'repeat keydown must not send duplicate KEY_DOWN');
  }
  const up = t.keyUp('KeyA');
  assert.deepEqual(up, { keyboardMsg: { action: 2, virtualKey: 65, location: 0 } });
  assert.equal(t.keyUp('KeyA'), null);
});

test('releaseAll releases every held key and mouse button once and is idempotent', () => {
  const t = new InputTracker();
  t.keyDown('ShiftLeft', 16, 1);
  t.keyDown('ControlLeft', 17, 1);
  t.keyDown('KeyB', 66, 0);
  t.mouseDown(1, 100, 200);
  t.mouseDown(3, 100, 200);

  const releases = t.releaseAll();
  const keyUps = releases.filter((m) => m.keyboardMsg).map((m) => m.keyboardMsg.virtualKey).sort((a, b) => a - b);
  const btnUps = releases.filter((m) => m.mouseMsg).map((m) => m.mouseMsg.buttonData.buttonId).sort((a, b) => a - b);
  assert.deepEqual(keyUps, [16, 17, 66]);
  assert.deepEqual(btnUps, [1, 3]);
  assert.ok(releases.every((m) => (m.keyboardMsg ? m.keyboardMsg.action === 2 : m.mouseMsg.action === 2)));
  assert.deepEqual(t.releaseAll(), [], 'second releaseAll must emit nothing');
});

test('mouseUp releases even when pointer left video bounds', () => {
  const t = new InputTracker();
  t.mouseDown(1, 500, 500);
  // pointer moved far outside video before release
  const up = t.mouseUp(1, 5000, -300);
  assert.ok(up && up.mouseMsg.action === 2 && up.mouseMsg.buttonData.buttonId === 1);
  assert.deepEqual(t.releaseAll(), []);
});

test('InputTracker allows non-modifier repeats when allowKeyRepeat=true while keeping modifiers suppressed and single KEY_UP', () => {
  const t = new InputTracker({ allowKeyRepeat: true });
  const first = t.keyDown('Backspace', 8, 0, false);
  assert.deepEqual(first, { keyboardMsg: { action: 1, virtualKey: 8, location: 0 } });
  const rep = t.keyDown('Backspace', 8, 0, true);
  assert.deepEqual(rep, { keyboardMsg: { action: 1, virtualKey: 8, location: 0, repeat: 1 } });

  // Modifier keys stay suppressed even when allowKeyRepeat is true
  assert.deepEqual(t.keyDown('ShiftLeft', 16, 1, false), { keyboardMsg: { action: 1, virtualKey: 16, location: 1 } });
  assert.equal(t.keyDown('ShiftLeft', 16, 1, true), null);

  // Release emits exactly one KEY_UP per held key
  const ups = t.releaseAll().map((m) => m.keyboardMsg.virtualKey).sort((a, b) => a - b);
  assert.deepEqual(ups, [8, 16]);
  assert.deepEqual(t.releaseAll(), []);
});
