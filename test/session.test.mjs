import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { RemoteDeskSession, CloudApiError, ROUTES, gatewayPull, normalizeQuality, QUALITY_PRESETS, FALLBACK_GATEWAY_IP, defaultGatewayIps } from '../server/session.mjs';

function startMock(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const info = { method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : undefined };
        const out = handler(info);
        res.writeHead(out.status || 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out.body));
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}` }));
  });
}
const DEV = '11111111-2222-4333-8444-555555555555';
const JWT = 'x.' + Buffer.from(JSON.stringify({ sub: 'user-1', nickname: 'tester' })).toString('base64url') + '.y';

test('pushtoken -> alloc -> start -> urlsign -> stop walks real remotedesk routes & payload shapes', async () => {
  const seen = [];
  const { srv, base } = await startMock((r) => {
    seen.push(r);
    if (r.url === ROUTES.online) return { body: { code: 0, data: { devices: [{ deviceId: DEV, deviceType: 'local', onlineFlag: true, xdeskViewFlag: 1 }] } } };
    if (r.url === ROUTES.pushtoken) return { body: { code: 0, data: { token: 'pt-1', expiresAt: 1, renewAfter: 2 } } };
    if (r.url === ROUTES.alloc) return { body: { code: 0, data: { connId: 'conn-1', sessionId: 'conn-1', channelId: 551434325 } } };
    if (r.url === ROUTES.start) return { body: { code: 0, data: { streamUrl: 'webrtc://wbrtc.liveplay.myqcloud.com/metarender?sessionid=conn-1' } } };
    if (r.url === ROUTES.urlsign) return { body: { code: 0, data: { signedStreamUrl: 'webrtc://signed' } } };
    if (r.url === ROUTES.stop) return { body: { code: 0, data: {} } };
    return { status: 404, body: { code: 404, message: 'nope' } };
  });
  try {
    const c = new RemoteDeskSession({ baseUrl: base, token: 'tok-abc' });
    const devices = await c.listDevices();
    assert.equal(devices[0].xdeskViewFlag, 1);
    const pt = await c.pushToken(DEV);
    assert.equal(pt.token, 'pt-1');
    const s1 = await c.alloc({ deviceId: DEV, peerDeviceId: 'controller-test-id', pushToken: pt.token });
    assert.equal(s1.connId, 'conn-1');
    assert.equal(s1.connId, s1.sessionId);
    assert.equal(s1.channelId, 551434325);
    const s2 = await c.start(s1);
    assert.ok(s2.streamUrl.startsWith('webrtc://'));
    const s3 = await c.urlsign({ ...s2, deviceType: 'local', streamUrl: 'webrtc://unsigned' });
    assert.equal(s3.signedStreamUrl, 'webrtc://signed');
    const r = await c.stop(s3);
    assert.equal(r.ok, true);
    assert.deepEqual(seen.map((x) => x.method + ' ' + x.url), [
      'GET ' + ROUTES.online, 'POST ' + ROUTES.pushtoken, 'POST ' + ROUTES.alloc, 'POST ' + ROUTES.start, 'POST ' + ROUTES.urlsign, 'POST ' + ROUTES.stop
    ]);
    assert.ok(seen.every((x) => x.auth === 'Bearer tok-abc'));
    assert.deepEqual(seen[1].body, { deviceId: DEV });
    assert.deepEqual(seen[2].body, { deviceId: DEV, peerDeviceId: 'controller-test-id', pushToken: 'pt-1' });
    assert.deepEqual(seen[3].body, { connId: 'conn-1' });
    assert.deepEqual(seen[4].body, { deviceType: 'local', streamUrl: 'webrtc://unsigned', connId: 'conn-1' });
    assert.deepEqual(seen[5].body, { connId: 'conn-1' });
  } finally { srv.close(); }
});

test('prepareView mirrors the official controller flow (alloc -> urlsign with instance params)', async () => {
  const seen = [];
  const { srv, base } = await startMock((r) => {
    seen.push(r);
    if (r.url === ROUTES.pushtoken) return { body: { code: 0, data: { token: 'pt-1' } } };
    if (r.url === ROUTES.alloc) return { body: { code: 0, data: { connId: 'conn-9', instance: { instanceId: 'inst-9', extParam: 'instance_ext=123&cgmanager=456' } } } };
    if (r.url === ROUTES.urlsign) return { body: { code: 0, data: { signedStreamUrl: 'webrtc://signed', authTime: 1, expiresAt: 2 } } };
    return { status: 404, body: { code: 404, message: 'nope' } };
  });
  try {
    const c = new RemoteDeskSession({ baseUrl: base, token: JWT });
    const s = await c.prepareView({ deviceId: DEV, peerDeviceId: 'peer-1' });
    assert.equal(s.connId, 'conn-9');
    assert.equal(s.userId, 'user-1');
    assert.equal(s.userName, 'tester');
    assert.equal(s.signedStreamUrl, 'webrtc://signed');
    const allocBody = seen.find((x) => x.url === ROUTES.alloc).body;
    assert.deepEqual(allocBody, { deviceId: DEV, peerDeviceId: 'peer-1', pushToken: 'pt-1' });
    const signBody = seen.find((x) => x.url === ROUTES.urlsign).body;
    assert.equal(signBody.deviceType, 'local');
    assert.equal(signBody.connId, 'conn-9');
    for (const frag of ['sessionid=conn-9', 'instance_id=inst-9', 'instance_ext=123', 'cgmanager=456', 'deviceid=peer-1', 'userid=user-1', 'appid=remotedesktop']) {
      assert.ok(signBody.streamUrl.includes(frag), 'streamUrl missing ' + frag);
    }
  } finally { srv.close(); }
});

test('gatewayPull posts the offer to /webrtc/v1/pullstream and unwraps the answer', async () => {
  let captured = null;
  const { srv, base } = await startMock((r) => {
    captured = r;
    if (r.url === '/webrtc.liveplay.myqcloud.com/webrtc/v1/pullstream') {
      return { body: { errcode: 0, errmsg: 'success', remotesdp: { type: 'answer', sdp: 'v=0\r\n' }, svrsig: 'sig' } };
    }
    return { status: 404, body: { code: 404, message: 'nope' } };
  });
  try {
    const ans = await gatewayPull({
      signedStreamUrl: 'webrtc://wbrtc.liveplay.myqcloud.com/metarender?sessionid=c1',
      offerSdp: 'v=0\r\nm=video 9\r\n',
      gatewayIps: [base]
    });
    assert.equal(ans.errcode, 0);
    assert.equal(ans.remotesdp.type, 'answer');
    assert.equal(captured.method, 'POST');
    const payload = captured.body;
    assert.equal(payload.streamurl, 'webrtc://wbrtc.liveplay.myqcloud.com/metarender?sessionid=c1');
    assert.equal(payload.localsdp.type, 'offer');
    assert.ok(/^[A-Za-z]{4}$/.test(payload.sessionid));
    assert.ok(payload.params.includes('player_os='));
  } finally { srv.close(); }
});

test('prepareView defaults to browser-decodable H.264 (codec=1) even without quality argument', async () => {
  const seen = [];
  const { srv, base } = await startMock((r) => {
    seen.push(r);
    if (r.url === ROUTES.pushtoken) return { body: { code: 0, data: { token: 'pt-1' } } };
    if (r.url === ROUTES.alloc) return { body: { code: 0, data: { connId: 'conn-h264' } } };
    if (r.url === ROUTES.urlsign) return { body: { code: 0, data: { signedStreamUrl: 'webrtc://signed' } } };
    return { status: 404, body: { code: 404, message: 'nope' } };
  });
  try {
    const c = new RemoteDeskSession({ baseUrl: base, token: JWT });
    await c.prepareView({ deviceId: DEV, peerDeviceId: 'peer-1' });
    const signBody = seen.find((x) => x.url === ROUTES.urlsign).body;
    assert.ok(signBody.streamUrl.includes('codec=1&'), signBody.streamUrl);
  } finally { srv.close(); }
});

test('missing required params fail locally with clear messages', async () => {
  const c = new RemoteDeskSession({ baseUrl: 'http://127.0.0.1:1', token: 't' });
  await assert.rejects(() => c.alloc({ deviceId: DEV }), /peerDeviceId/);
  await assert.rejects(() => c.alloc({ deviceId: DEV, peerDeviceId: 'p' }), /pushToken/);
  await assert.rejects(() => c.start({}), /connId/);
  await assert.rejects(() => c.urlsign({ connId: 'c' }), /streamUrl/);
  await assert.rejects(() => c.prepareView({}), /deviceId/);
});

test('business error code surfaces as CloudApiError', async () => {
  const { srv, base } = await startMock(() => ({ body: { code: 17633, message: 'CONV_SYNC_4092: xdesk error ret=32005 msg=no ready streamer' } }));
  try {
    const c = new RemoteDeskSession({ baseUrl: base, token: 't' });
    await assert.rejects(() => c.alloc({ deviceId: DEV, peerDeviceId: 'p', pushToken: 'pt' }), (e) => e instanceof CloudApiError && /17633/.test(e.message) && /no ready streamer/.test(e.message));
  } finally { srv.close(); }
});

test('401 without envelope and missing token are handled', async () => {
  const { srv, base } = await startMock(() => ({ status: 401, body: { error: 'invalid_token', error_description: 'session expired' } }));
  try {
    const c = new RemoteDeskSession({ baseUrl: base, token: 'bad' });
    await assert.rejects(() => c.listDevices(), /HTTP 401.*invalid_token/);
    const none = new RemoteDeskSession({ baseUrl: base });
    await assert.rejects(() => none.listDevices(), /missing token/);
  } finally { srv.close(); }
});

test('payloads override lets us drop in confirmed request schemas without code changes', async () => {
  let captured;
  const { srv, base } = await startMock((r) => { captured = r; return { body: { code: 0, data: { connId: 'c-9' } } }; });
  try {
    const c = new RemoteDeskSession({ baseUrl: base, token: 't', payloads: { alloc: (p) => ({ dev_id: p.deviceId, mode: 'v2' }) } });
    const s = await c.alloc({ deviceId: 'dev-7', peerDeviceId: 'p', pushToken: 'pt' });
    assert.deepEqual(captured.body, { dev_id: 'dev-7', mode: 'v2' });
    assert.equal(s.sessionId, 'c-9');
  } finally { srv.close(); }
});

test('prepareView propagates quality preset and clamps custom dimensions into urlsign streamUrl', async () => {
  assert.deepEqual(normalizeQuality({ preset: 'smooth' }), { preset: 'smooth', width: 1280, height: 720, fps: 30, codec: '1' });
  assert.equal(normalizeQuality({ preset: 'custom', width: 99999, height: 10, fps: 500 }).width, 1920);
  assert.equal(QUALITY_PRESETS.hd.fps, 60);

  const seen = [];
  const { srv, base } = await startMock((r) => {
    seen.push(r);
    if (r.url === ROUTES.pushtoken) return { body: { code: 0, data: { token: 'pt-1' } } };
    if (r.url === ROUTES.alloc) return { body: { code: 0, data: { connId: 'conn-q', instance: { instanceId: 'inst-q', extParam: 'instance_ext=7&cgmanager=8' } } } };
    if (r.url === ROUTES.urlsign) return { body: { code: 0, data: { signedStreamUrl: 'webrtc://signed-q' } } };
    return { status: 404, body: { code: 404, message: 'nope' } };
  });
  try {
    const c = new RemoteDeskSession({ baseUrl: base, token: JWT });
    const s = await c.prepareView({ deviceId: DEV, peerDeviceId: 'peer-1', quality: { preset: 'hd' } });
    assert.deepEqual(s.quality, { preset: 'hd', width: 1920, height: 1080, fps: 60, codec: '1' });
    const signBody = seen.find((x) => x.url === ROUTES.urlsign).body;
    assert.ok(signBody.streamUrl.includes('resw=1920&resh=1080&render_timeout=0&framerate=60'), signBody.streamUrl);
    assert.ok(signBody.streamUrl.includes('codec=1&'), 'default streamUrl must request browser-decodable H.264 (codec=1)');
  } finally { srv.close(); }
});

test('gatewayPull excludes failed edge IPs and wraps around when all are excluded', async () => {
  const hit = [];
  const s1 = await startMock(() => { hit.push('s1'); return { body: { errcode: 0, remotesdp: { type: 'answer', sdp: 'v=0\r\n' } } }; });
  const s2 = await startMock(() => { hit.push('s2'); return { body: { errcode: 0, remotesdp: { type: 'answer', sdp: 'v=0\r\n' } } }; });
  try {
    const r1 = await gatewayPull({
      signedStreamUrl: 'webrtc://example/stream',
      offerSdp: 'v=0\r\n',
      gatewayIps: [s1.base, s2.base],
      excludeIps: [s1.base]
    });
    assert.equal(r1.gatewayIp, s2.base);
    assert.deepEqual(hit, ['s2']);

    hit.length = 0;
    const r2 = await gatewayPull({
      signedStreamUrl: 'webrtc://example/stream',
      offerSdp: 'v=0\r\n',
      gatewayIps: [s1.base, s2.base],
      excludeIps: [s1.base, s2.base]
    });
    assert.equal(r2.gatewayIp, s1.base);
    assert.deepEqual(hit, ['s1']);

    const defaults = await defaultGatewayIps();
    assert.ok(Array.isArray(defaults) && defaults.includes(FALLBACK_GATEWAY_IP));
  } finally {
    s1.srv.close();
    s2.srv.close();
  }
});
