import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createPanel } from '../server/panel.mjs';
import { isTokenExpired, maskAccount } from '../server/autoconfig.mjs';
import { RemoteDeskSession, ROUTES } from '../server/session.mjs';

function makeJwt(expOffsetSec = 3600) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ sub: 'u-test', nickname: 'tester', exp: Math.floor(Date.now() / 1000) + expOffsetSec }) + '.sig';
}

test('token expiry detection and account masking', () => {
  assert.equal(isTokenExpired(makeJwt(-100)), true);
  assert.equal(isTokenExpired(makeJwt(3600)), false);
  assert.equal(isTokenExpired(''), true);
  assert.equal(maskAccount('13800001234'), '138****1234');
  assert.equal(maskAccount('tester'), 'te***er');
});

test('panel autoConfig writes config locally and never exposes raw token to HTTP responses', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xdesk-test-'));
  const cfgFile = path.join(dir, 'cfg', 'config.json');
  const fakeJwt = makeJwt(3600);
  let extractCalls = 0;
  const extractor = () => { extractCalls++; return { token: fakeJwt, deviceId: 'dev-peer-1', account: '13800001234', apiBase: 'https://www.codebuddy.cn' }; };
  const panel = createPanel({ configPath: cfgFile, autoConfig: true, extractor });
  const { url } = await panel.listen(0);
  try {
    const stRaw = await (await fetch(url + 'api/status')).text();
    assert.ok(!stRaw.includes(fakeJwt), 'raw JWT must never be exposed in /api/status');
    const st = JSON.parse(stRaw);
    assert.equal(st.hasToken, true);
    assert.equal(st.accountMasked, 'te***er');
    assert.equal(st.configPath, cfgFile);

    const acRes = await (await fetch(url + 'api/auto-config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }) })).json();
    assert.equal(acRes.ok, true);
    assert.ok(extractCalls >= 1);
    assert.ok(fs.existsSync(cfgFile), 'config.json written to target path');
    const saved = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    assert.equal(saved.token, fakeJwt);

    const badCfg = await (await fetch(url + 'api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gatewayIps: ['bad ip with spaces!'] }) })).json();
    assert.equal(badCfg.ok, false);
    const okCfg = await (await fetch(url + 'api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gatewayIps: ['1.2.3.4'] }) })).json();
    assert.equal(okCfg.ok, true);
    assert.deepEqual(okCfg.gatewayIps, ['1.2.3.4']);

    const selfRaw = await (await fetch(url + 'api/self')).text();
    assert.ok(!selfRaw.includes(fakeJwt));
  } finally {
    panel.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('RemoteDeskSession refreshes token on HTTP 401 once and retries request', async () => {
  const authSeen = [];
  const srv = http.createServer((req, res) => {
    authSeen.push(req.headers.authorization);
    res.writeHead(req.headers.authorization === 'Bearer fresh-token' ? 200 : 401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.headers.authorization === 'Bearer fresh-token'
      ? { code: 0, data: { devices: [] } }
      : { error: 'invalid_token', error_description: 'expired' }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  let refreshes = 0;
  try {
    const c = new RemoteDeskSession({
      baseUrl: base, token: 'stale-token',
      refreshToken: async () => { refreshes++; return 'fresh-token'; }
    });
    const list = await c.listDevices();
    assert.deepEqual(list, []);
    assert.equal(refreshes, 1);
    assert.deepEqual(authSeen, ['Bearer stale-token', 'Bearer fresh-token']);
  } finally { srv.close(); }
});

test('ensureConfigured supports async extractor and isolates cooldown state per config path', async () => {
  const { ensureConfigured } = await import('../server/autoconfig.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xdesk-iso-'));
  const cfgA = path.join(dir, 'a', 'config.json');
  const cfgB = path.join(dir, 'b', 'config.json');
  let callsA = 0, callsB = 0;
  try {
    const rA = await ensureConfigured({
      explicitPath: cfgA,
      minIntervalMs: 60000,
      extractor: async () => { callsA++; throw new Error('A failed'); }
    });
    assert.equal(rA.ok, false);
    assert.equal(callsA, 1);

    const rB = await ensureConfigured({
      explicitPath: cfgB,
      minIntervalMs: 60000,
      extractor: async () => {
        callsB++;
        await new Promise((r) => setTimeout(r, 10));
        return { token: makeJwt(3600), deviceId: 'dev-b', account: 'bob' };
      }
    });
    assert.equal(rB.ok, true);
    assert.equal(callsB, 1);
    assert.ok(fs.existsSync(cfgB));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
