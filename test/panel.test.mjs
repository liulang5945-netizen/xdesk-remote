import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPanel } from '../server/panel.mjs';
import { encodeInputMessage, KeyAction } from '../server/protocol.mjs';
import { VERSION } from '../server/version.mjs';

test('panel serves UI, split assets, protocol module and accepts encoded input', async () => {
  const panel = createPanel({ configPath: 'Z:/nonexistent/config.json' });
  const { url } = await panel.listen(0);
  try {
    const html = await (await fetch(url)).text();
    assert.match(html, /XDesk 远程控制台/);
    assert.match(html, /进入桌面/);
    for (const asset of ['styles.css', 'app.mjs', 'protocol.mjs', 'input-tracker.mjs', 'settings-store.mjs', 'input.mjs', 'webrtc.mjs', 'demo.mjs']) {
      const r = await fetch(url + asset);
      assert.equal(r.status, 200, asset + ' should be served');
    }
    const st = await (await fetch(url + 'api/status')).json();
    assert.equal(st.version, VERSION);
    assert.equal(st.hasToken, false);
    const b64 = Buffer.from(encodeInputMessage({ keyboardMsg: { action: KeyAction.KEY_DOWN, virtualKey: 65 } })).toString('base64');
    const r = await (await fetch(url + 'api/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ base64: b64 }) })).json();
    assert.equal(r.ok, true);
    assert.equal(r.accepted.bytes, 6);
    assert.equal(r.accepted.hexHead, '120408011041');
    const alloc = await (await fetch(url + 'api/alloc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'd1' }) })).json();
    assert.match(alloc.error, /令牌/);
    const self = await (await fetch(url + 'api/self')).json();
    assert.match(self.deviceId ?? '', /^([0-9a-fA-F-]{36})?$/);
    const prepare = await (await fetch(url + 'api/remote/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'd1', peerDeviceId: 'p1' }) })).json();
    assert.match(prepare.error, /令牌/);
    const pull = await (await fetch(url + 'api/remote/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ offerSdp: 'v=0' }) })).json();
    assert.match(pull.error, /令牌/);
  } finally { panel.close(); }
});

test('panel enforces Host, Origin, Sec-Fetch-Site, Content-Type CSRF guards and malformed JSON handling', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xdesk-sec-'));
  const cfgPath = path.join(dir, 'config.json');
  const panel = createPanel({ configPath: cfgPath, autoConfig: false });
  const { port, url } = await panel.listen(0);
  const rawReq = (opts) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, ...opts }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
  try {
    const badHost = await rawReq({ path: '/api/status', method: 'GET', headers: { Host: 'evil.com' } });
    assert.equal(badHost.status, 403);

    const badOrigin = await rawReq({ path: '/api/config', method: 'POST', headers: { Host: `127.0.0.1:${port}`, Origin: 'https://evil.com', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(badOrigin.status, 403);

    const badFetchSite = await rawReq({ path: '/api/config', method: 'POST', headers: { Host: `127.0.0.1:${port}`, 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(badFetchSite.status, 403);

    const badFetchGet = await rawReq({ path: '/api/status', method: 'GET', headers: { Host: `127.0.0.1:${port}`, 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(badFetchGet.status, 403);

    const optRes = await rawReq({ path: '/api/config', method: 'OPTIONS', headers: { Host: `127.0.0.1:${port}` } });
    assert.equal(optRes.status, 403);

    const badCt = await fetch(url + 'api/config', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"apiBase":"https://evil.com"}' });
    assert.equal(badCt.status, 415);

    const badJson = await fetch(url + 'api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not-json' });
    assert.equal(badJson.status, 400);

    const badApiBase = await (await fetch(url + 'api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiBase: 'https://evil.example.com' }) })).json();
    assert.equal(badApiBase.ok, false);

    const okApiBase = await (await fetch(url + 'api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiBase: 'https://www.codebuddy.cn' }) })).json();
    assert.equal(okApiBase.ok, true);
  } finally {
    panel.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('panel /api/remote/prepare never leaks signedStreamUrl or pushToken to browser', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xdesk-prep-'));
  const cfgPath = path.join(dir, 'config.json');
  const mockCloud = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url.endsWith('/pushtoken')) return res.end(JSON.stringify({ code: 0, data: { token: 'SECRET-PUSH-TOKEN' } }));
    if (req.url.endsWith('/alloc')) return res.end(JSON.stringify({ code: 0, data: { connId: 'conn-safe-1', instance: { instanceId: 'i1' } } }));
    if (req.url.endsWith('/urlsign')) return res.end(JSON.stringify({ code: 0, data: { signedStreamUrl: 'webrtc://secret-signed-url?sig=XYZ' } }));
    res.end(JSON.stringify({ code: 0, data: {} }));
  });
  await new Promise((r) => mockCloud.listen(0, '127.0.0.1', r));
  const cloudBase = `http://127.0.0.1:${mockCloud.address().port}`;
  const fakeJwt = 'x.' + Buffer.from(JSON.stringify({ sub: 'u1', nickname: 'tester', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url') + '.y';
  fs.writeFileSync(cfgPath, JSON.stringify({ apiBase: cloudBase, token: fakeJwt }));
  const panel = createPanel({ configPath: cfgPath, autoConfig: false });
  const { url } = await panel.listen(0);
  try {
    const raw = await (await fetch(url + 'api/remote/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'target-1', peerDeviceId: 'peer-1' })
    })).text();
    assert.ok(!raw.includes('SECRET-PUSH-TOKEN'), 'pushToken must never be exposed');
    assert.ok(!raw.includes('secret-signed-url'), 'signedStreamUrl must never be exposed');
    const data = JSON.parse(raw);
    assert.equal(data.ok, true);
    assert.equal(data.session.connId, 'conn-safe-1');
    assert.equal(data.session.signed, true);
    assert.equal(data.session.signedStreamUrl, undefined);
    assert.equal(data.session.pushToken, undefined);
    assert.deepEqual(data.gatewayIps, []);
  } finally {
    panel.close();
    mockCloud.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
