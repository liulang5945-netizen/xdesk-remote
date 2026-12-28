import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeSettings, DEFAULT_SETTINGS } from '../web/settings-store.mjs';
import { createPanel } from '../server/panel.mjs';

test('cursorStyle defaults to normal arrow and validates allowed values', () => {
  assert.equal(DEFAULT_SETTINGS.cursorStyle, 'default');
  assert.equal(normalizeSettings({}).cursorStyle, 'default');
  assert.equal(normalizeSettings({ cursorStyle: 'crosshair' }).cursorStyle, 'crosshair');
  assert.equal(normalizeSettings({ cursorStyle: 'none' }).cursorStyle, 'none');
  assert.equal(normalizeSettings({ cursorStyle: 'bogus' }).cursorStyle, 'default');
});

test('normalizeSettings whitelists fields, clamps ranges and ignores bad input', () => {
  assert.deepEqual(normalizeSettings(null), { ...DEFAULT_SETTINGS });
  const s = normalizeSettings({
    qualityPreset: 'bogus-preset',
    privacyScreen: true,
    maxBitrate: 15000,
    fit: 'cover',
    zoom: 9999,
    hudEnabled: false,
    lastDeviceId: 'abc-123',
    token: 'must-be-ignored',
    unknownKey: 'x'
  });
  assert.equal(s.qualityPreset, 'balanced');
  assert.equal(s.privacyScreen, true);
  assert.equal(s.maxBitrate, 15000);
  assert.equal(s.fit, 'cover');
  assert.equal(s.zoom, 200);
  assert.equal(s.hudEnabled, false);
  assert.equal(s.lastDeviceId, 'abc-123');
  assert.equal(s.keyRepeat, false);
  assert.equal(s.autoReconnect, true);
  assert.equal(s.token, undefined);
  assert.equal(s.unknownKey, undefined);

  const s2 = normalizeSettings({ qualityPreset: 'smooth', privacyScreen: false, maxBitrate: -5, zoom: 10, fit: 'fill', keyRepeat: true, autoReconnect: false }, s);
  assert.equal(s2.qualityPreset, 'smooth');
  assert.equal(s2.privacyScreen, false, 'explicit false must override true');
  assert.equal(s2.maxBitrate, 15000, 'out-of-range bitrate keeps base');
  assert.equal(s2.zoom, 50, 'out-of-range zoom clamps to min 50');
  assert.equal(s2.fit, 'cover', 'invalid fit keeps base');
  assert.equal(s2.keyRepeat, true);
  assert.equal(s2.autoReconnect, false);
});

test('settings persist to backend config and round-trip across independent panels sharing configPath', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xdesk-settings-'));
  const cfgPath = path.join(dir, 'config.json');
  try {
    const p1 = createPanel({ configPath: cfgPath, autoConfig: false });
    const { url: u1 } = await p1.listen(0);
    const r = await (await fetch(u1 + 'api/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uiSettings: { qualityPreset: 'smooth', privacyScreen: true, maxBitrate: 4000, fit: 'cover', hudEnabled: false } })
    })).json();
    assert.equal(r.ok, true);
    assert.equal(r.settings.qualityPreset, 'smooth');
    assert.equal(r.settings.privacyScreen, true);
    p1.close();

    // Fresh panel instance with same config path (simulates restart / different browser)
    const p2 = createPanel({ configPath: cfgPath, autoConfig: false });
    const { url: u2 } = await p2.listen(0);
    const st = await (await fetch(u2 + 'api/status')).json();
    assert.equal(st.settings.qualityPreset, 'smooth');
    assert.equal(st.settings.privacyScreen, true);
    assert.equal(st.settings.maxBitrate, 4000);
    assert.equal(st.settings.fit, 'cover');
    assert.equal(st.settings.hudEnabled, false);
    assert.ok(!('token' in st), 'status response never contains a raw token property');

    // Partial update preserves unspecified fields
    await fetch(u2 + 'api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uiSettings: { privacyScreen: false, keyRepeat: true, autoReconnect: false } }) });
    const st2 = await (await fetch(u2 + 'api/status')).json();
    assert.equal(st2.settings.privacyScreen, false);
    assert.equal(st2.settings.keyRepeat, true);
    assert.equal(st2.settings.autoReconnect, false);
    assert.equal(st2.settings.qualityPreset, 'smooth', 'unspecified quality stays fixed');
    p2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
