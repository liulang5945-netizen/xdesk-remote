import test from 'node:test';
import assert from 'node:assert/strict';
import { createPanel } from '../server/panel.mjs';
import { encodeInputMessage, KeyAction } from '../server/protocol.mjs';

test('panel serves UI, protocol module and accepts encoded input', async () => {
  const panel = createPanel({ configPath: 'Z:/nonexistent/config.json' });
  const { url } = await panel.listen(0);
  try {
    const html = await (await fetch(url)).text();
    assert.match(html, /XDesk 远程控制台/);
    assert.match(html, /连接并显示画面/);
    const proto = await fetch(url + 'protocol.mjs');
    assert.equal(proto.status, 200);
    const st = await (await fetch(url + 'api/status')).json();
    assert.equal(st.version, '1.2.0');
    assert.equal(st.hasToken, false);
    const b64 = Buffer.from(encodeInputMessage({ keyboardMsg: { action: KeyAction.KEY_DOWN, virtualKey: 65 } })).toString('base64');
    const r = await (await fetch(url + 'api/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ base64: b64 }) })).json();
    assert.equal(r.ok, true);
    assert.equal(r.accepted.bytes, 6);
    assert.equal(r.accepted.hexHead, '120408011041');
    const alloc = await (await fetch(url + 'api/alloc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'd1' }) })).json();
    assert.match(alloc.error, /令牌/);
    const self = await (await fetch(url + 'api/self')).json();
    // With no token/config, identity falls back to the local device-report when the
    // WorkBuddy desktop is installed on this machine; otherwise null.
    assert.match(self.deviceId ?? '', /^([0-9a-fA-F-]{36})?$/);
    const prepare = await (await fetch(url + 'api/remote/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'd1', peerDeviceId: 'p1' }) })).json();
    assert.match(prepare.error, /令牌/);
    const pull = await (await fetch(url + 'api/remote/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ offerSdp: 'v=0' }) })).json();
    assert.match(pull.error, /令牌/);
  } finally { panel.close(); }
});
