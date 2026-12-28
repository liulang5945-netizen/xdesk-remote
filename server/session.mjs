// WorkBuddy cloud "conversation-sync / remotedesk" session client (control side).
// Routes were found in the Android controller build (libapp.so strings, 2026-12-19):
//   /console/as/conversation-sync/devices/online
//   /console/as/conversation-sync/remotedesk/alloc
//   /console/as/conversation-sync/remotedesk/start
//   /console/as/conversation-sync/remotedesk/urlsign
//   /console/as/conversation-sync/remotedesk/stop
// Field names below were confirmed on 2026-12-21 by authenticated calls to the
// production API (validation-error oracle + success envelopes):
//   devices/online  GET  -> data.devices[] {deviceId, deviceType(local|cloud), displayName,
//                           lastSeenAtMs, onlineFlag, remoteViewFlag, xdeskViewFlag,
//                           chSdkVersion, appVersion, extInfo}
//   remotedesk/pushtoken POST {deviceId} -> data {token, expiresAt, renewAfter}
//   remotedesk/alloc     POST {deviceId, peerDeviceId, pushToken}
//   remotedesk/start     POST {connId, ...}
//   remotedesk/urlsign   POST {deviceType, streamUrl}
//   remotedesk/stop      POST {connId, ...} (fields to confirm)
// Every payload can still be overridden through config.sessionPayloads.

export const ROUTES = Object.freeze({
  online: '/console/as/conversation-sync/devices/online',
  pushtoken: '/console/as/conversation-sync/remotedesk/pushtoken',
  alloc: '/console/as/conversation-sync/remotedesk/alloc',
  start: '/console/as/conversation-sync/remotedesk/start',
  urlsign: '/console/as/conversation-sync/remotedesk/urlsign',
  stop: '/console/as/conversation-sync/remotedesk/stop'
});

export class CloudApiError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'CloudApiError';
    Object.assign(this, info);
  }
}

export function unwrapEnvelope(json) {
  if (!json || typeof json !== 'object') return json;
  if (typeof json.code === 'number') {
    if (json.code !== 0) {
      throw new CloudApiError(`cloud api error code=${json.code} message=${json.message || json.msg || ''}`, { code: json.code, raw: json });
    }
    return json.data !== undefined ? json.data : json;
  }
  if (json.error || json.error_description) {
    throw new CloudApiError(`cloud auth error: ${json.error || ''} ${json.error_description || ''}`.trim(), { raw: json });
  }
  return json.data !== undefined ? json.data : json;
}

export class RemoteDeskSession {
  constructor({ baseUrl, token, fetchImpl = fetch, payloads = {}, refreshToken } = {}) {
    this.baseUrl = String(baseUrl || 'https://www.codebuddy.cn').replace(/\/$/, '');
    this.token = token;
    this._fetch = fetchImpl;
    this.payloads = payloads || {};
    this.refreshToken = refreshToken;
  }

  async request(method, path, body, _retried = false) {
    if (!this.token && typeof this.refreshToken === 'function' && !_retried) {
      try { const t = await this.refreshToken(); if (t) this.token = t; } catch { /* fall through */ }
    }
    if (!this.token) throw new CloudApiError('missing token: configure token in plugin data config.json or XDESK_TOKEN');
    const headers = { Authorization: `Bearer ${this.token}`, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await this._fetch(this.baseUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    if (!res.ok || json?.code === 401 || json?.code === 40100) {
      const unauthorized = res.status === 401 || json?.code === 401 || json?.code === 40100;
      if (unauthorized && !_retried && typeof this.refreshToken === 'function') {
        let nt = null;
        try { nt = await this.refreshToken(); } catch { nt = null; }
        if (nt) { this.token = nt; return this.request(method, path, body, true); }
      }
      const msg = json ? [json.error_description, json.error, json.msg || json.message].filter(Boolean).join(' / ') || text.slice(0, 200) : text.slice(0, 200);
      throw new CloudApiError(`HTTP ${res.status} ${method} ${path}: ${msg}`, { status: res.status, code: json?.code, raw: json ?? text });
    }
    return unwrapEnvelope(json);
  }

  bodyFor(kind, params = {}) {
    const override = this.payloads[kind];
    if (override !== undefined) {
      if (typeof override === 'function') return override(params);
      return { ...override, ...params.body };
    }
    switch (kind) {
      case 'alloc': return { deviceId: params.deviceId, peerDeviceId: params.peerDeviceId, pushToken: params.pushToken };
      case 'start': return { connId: params.connId };
      case 'urlsign': return { deviceType: params.deviceType, streamUrl: params.streamUrl, connId: params.connId };
      case 'stop': return { connId: params.connId };
      default: return params.body || {};
    }
  }

  async listDevices() {
    const data = await this.request('GET', ROUTES.online);
    const list = Array.isArray(data) ? data : (data && (data.devices || data.list || data.items)) || [];
    return list;
  }

  // POST {deviceId} -> {token, expiresAt, renewAfter}; token is bound to that deviceId
  async pushToken(deviceId) {
    const data = await this.request('POST', ROUTES.pushtoken, { deviceId });
    return data && typeof data === 'object' ? data : { token: data };
  }

  // params: {deviceId, peerDeviceId, pushToken}
  async alloc(params) {
    const p = typeof params === 'string' ? { deviceId: params } : (params || {});
    if (!p.deviceId) throw new CloudApiError('alloc requires deviceId');
    if (!p.peerDeviceId) throw new CloudApiError('alloc requires peerDeviceId');
    if (!p.pushToken) throw new CloudApiError('alloc requires pushToken (POST remotedesk/pushtoken for deviceId)');
    const body = this.bodyFor('alloc', p);
    const data = await this.request('POST', ROUTES.alloc, body);
    return normalizeSession(data, { deviceId: p.deviceId, peerDeviceId: p.peerDeviceId });
  }

  // session.connId (or session.sessionId) is required; extra fields pass through session.extra
  async start(session) {
    const s = session || {};
    const connId = s.connId || s.sessionId;
    if (!connId) throw new CloudApiError('start requires connId');
    const body = this.bodyFor('start', { connId, deviceId: s.deviceId, body: s.extra });
    const data = await this.request('POST', ROUTES.start, body);
    return normalizeSession(data, s);
  }

  // body: {deviceType: "local"|"cloud", streamUrl, connId}
  async urlsign(session) {
    const s = session || {};
    const streamUrl = s.streamUrl || s.url;
    if (!streamUrl) throw new CloudApiError('urlsign requires streamUrl');
    const deviceType = s.deviceType || s.device_type || 'local';
    const body = this.bodyFor('urlsign', { deviceType, streamUrl, connId: s.connId, body: s.extra });
    const data = await this.request('POST', ROUTES.urlsign, body);
    return normalizeSession(data, s);
  }

  async stop(session) {
    const s = session || {};
    const connId = s.connId || s.sessionId;
    const body = this.bodyFor('stop', { connId, deviceId: s.deviceId, body: s.extra });
    try {
      await this.request('POST', ROUTES.stop, body);
    } catch (e) {
      // stopping is best-effort; surface but do not throw away caller state
      return { ok: false, error: e.message };
    }
    return { ok: true };
  }

  /**
   * Full viewer bootstrap, mirroring the official Android controller flow captured on
   * 2026-12-21 (see reports/REPORT_remotedesk_api_20261221.md):
   *   pushtoken -> alloc {deviceId(target), peerDeviceId(controller), pushToken}
   *   -> build webrtc:// pull URL with instance params -> urlsign {deviceType:"local", connId}
   * Returns {connId, deviceId, peerDeviceId, signedStreamUrl, userId, userName}.
   */
  async prepareView({ deviceId, peerDeviceId, userId, userName, deviceName, traceId, quality }) {
    if (!deviceId) throw new CloudApiError('prepareView requires deviceId');
    const qOpt = normalizeQuality(quality);
    const pt = await this.pushToken(deviceId);
    const pushToken = pt.token || (typeof pt === 'string' ? pt : undefined);
    if (!pushToken) throw new CloudApiError('pushtoken returned no token');
    const payload = this.token ? decodeJwtPayload(this.token) : {};
    userId = userId || payload.sub || '';
    userName = userName || payload.nickname || payload.preferred_username || payload.name || 'PC Controller';
    deviceName = deviceName || 'WorkBuddy PC Controller';
    const alloc = await this.alloc({ deviceId, peerDeviceId, pushToken });
    const connId = alloc.connId || alloc.sessionId;
    const inst = (alloc.extra && alloc.extra.instance) || {};
    const instanceId = inst.instanceId || inst.instance_id || pushToken;
    let instanceExt = '', cgmanager = '';
    const extParam = inst.extParam;
    if (extParam) for (const kv of String(extParam).split('&')) { const [k, v] = kv.split('='); if (k === 'instance_ext') instanceExt = v; if (k === 'cgmanager') cgmanager = v; }
    const q = [
      'business_id=6000', `sessionid=${connId}`,
      `traceid=${traceId || cryptoRandomUuid()}`,
      `deviceid=${peerDeviceId}`, 'version=latest', `userid=${userId}`,
      `codec=${qOpt.codec}&pixel_format=420&appid=remotedesktop`,
      `instance_id=${instanceId}`, `resw=${qOpt.width}&resh=${qOpt.height}&render_timeout=0&framerate=${qOpt.fps}`,
      `instance_ext=${instanceExt}`, `cgmanager=${cgmanager}`
    ].join('&');
    const signed = await this.urlsign({ deviceType: 'local', streamUrl: 'webrtc://wbrtc.liveplay.myqcloud.com/metarender?' + q, connId });
    const signedStreamUrl = signed.signedStreamUrl || (signed.extra && signed.extra.signedStreamUrl);
    if (!signedStreamUrl) throw new CloudApiError('urlsign returned no signedStreamUrl');
    return { connId, deviceId, peerDeviceId, userId, userName, deviceName, quality: qOpt, signedStreamUrl, pushToken };
  }
}

export const QUALITY_PRESETS = Object.freeze({
  smooth: { label: '流畅', width: 1280, height: 720, fps: 30 },
  balanced: { label: '均衡', width: 1920, height: 1080, fps: 30 },
  hd: { label: '高清', width: 1920, height: 1080, fps: 60 },
  original: { label: '原画', width: 2560, height: 1440, fps: 60 }
});

export function normalizeQuality(quality) {
  const q = (quality && typeof quality === 'object') ? quality : {};
  const preset = QUALITY_PRESETS[q.preset] || null;
  const clamp = (v, min, max, def) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= min && n <= max ? n : def;
  };
  // codec=1 is H.264 (browser-decodable); codec=2 requests the non-H.264 stream used by native mobile decoders.
  return {
    preset: preset ? q.preset : (q.preset === 'custom' ? 'custom' : 'balanced'),
    width: clamp(q.width, 640, 3840, preset ? preset.width : 1920),
    height: clamp(q.height, 360, 2160, preset ? preset.height : 1080),
    fps: clamp(q.fps, 15, 60, preset ? preset.fps : 30),
    codec: q.codec !== undefined ? (Number(q.codec) === 1 || Number(q.codec) === 0 ? '1' : '2') : '1'
  };
}

// Accepts the common field spellings the cloud may use and returns a normalised shape.
export function normalizeSession(data, fallback = {}) {
  const d = data && typeof data === 'object' ? data : {};
  const extra = { ...(fallback.extra || {}), ...d };
  return {
    deviceId: d.deviceId || d.device_id || fallback.deviceId,
    peerDeviceId: d.peerDeviceId || d.peer_device_id || fallback.peerDeviceId,
    connId: d.connId || d.conn_id || d.sessionId || d.session_id || fallback.connId || fallback.sessionId,
    sessionId: d.sessionId || d.session_id || d.connId || d.conn_id || fallback.sessionId,
    streamUrl: d.streamUrl || d.stream_url || d.url || fallback.streamUrl,
    signedStreamUrl: d.signedStreamUrl || d.signed_stream_url || fallback.signedStreamUrl,
    authTime: d.authTime ?? fallback.authTime,
    expiresAt: d.expiresAt ?? fallback.expiresAt,
    channelId: (d.channelId || d.channel_id) ?? fallback.channelId,
    token: d.token || d.authSign || d.auth_sign,
    extra
  };
}

// ---- viewer media helpers (confirmed against the production media gateway) ----

export function decodeJwtPayload(token) {
  try {
    const part = String(token || '').split('.')[1] || '';
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = (typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary'));
    return JSON.parse(decodeURIComponent(escape(json)));
  } catch {
    return {};
  }
}

function cryptoRandomUuid() {
  return (globalThis.crypto && globalThis.crypto.randomUUID) ? globalThis.crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); });
}

export const GATEWAY_HOST = 'wbrtc.liveplay.myqcloud.com';
export const FALLBACK_GATEWAY_IP = '223.95.57.197';

function parseGatewayTarget(raw) {
  const s = String(raw || '').trim();
  const plain = s.startsWith('http://');
  const stripped = plain
    ? s.slice('http://'.length).replace(/\/+$/, '')
    : (s.startsWith('https://') ? s.slice('https://'.length).replace(/\/+$/, '') : s.replace(/\/+$/, ''));
  let host = stripped;
  let port = plain ? 80 : 443;
  if (stripped.startsWith('[')) {
    const end = stripped.indexOf(']');
    if (end > 0) {
      host = stripped.slice(1, end);
      const rest = stripped.slice(end + 1);
      if (rest.startsWith(':')) port = Number(rest.slice(1)) || port;
    }
  } else {
    const idx = stripped.lastIndexOf(':');
    if (idx > 0 && stripped.indexOf(':') === idx) {
      host = stripped.slice(0, idx);
      port = Number(stripped.slice(idx + 1)) || port;
    }
  }
  return { plain, host, port };
}

/**
 * POSTs the local WebRTC offer to the media gateway (standard HTTPS; the phone app
 * talks the same JSON API). Tries each gateway IP because the media edge returned in
 * the answer is per-gateway and only some edges are reachable from a given network.
 * Returns {errcode, errmsg, remotesdp:{type,sdp}, svrsig, gatewayIp}.
 */
export async function gatewayPull({ signedStreamUrl, offerSdp, offerType = 'offer', gatewayIps, excludeIps = [], fetchImpl, playerParams, rejectUnauthorized }) {
  const allIps = (gatewayIps && gatewayIps.length ? gatewayIps : await defaultGatewayIps())
    .map((x) => String(x).trim()).filter(Boolean);
  const excluded = new Set((Array.isArray(excludeIps) ? excludeIps : []).map((x) => String(x).trim()).filter(Boolean));
  const filtered = allIps.filter((ip) => !excluded.has(ip));
  const ips = filtered.length ? filtered : allIps;
  const body = JSON.stringify({
    streamurl: signedStreamUrl,
    sessionid: randomSessionId(),
    localsdp: { type: offerType, sdp: offerSdp },
    params: playerParams || 'player_os=windows_11&player_ver=pc_1.0.0'
  });
  let lastErr = null;
  for (const ip of ips) {
    try {
      const { plain, host, port } = parseGatewayTarget(ip);
      const res = await rawHttpsPost({
        host,
        port,
        servername: plain ? undefined : GATEWAY_HOST,
        hostHeader: GATEWAY_HOST,
        path: '/webrtc.liveplay.myqcloud.com/webrtc/v1/pullstream',
        body,
        timeoutMs: 15000,
        fetchImpl,
        tls: !plain,
        rejectUnauthorized
      });
      if (typeof res === 'string') {
        let j = null;
        try { j = JSON.parse(res); } catch { j = null; }
        if (j && typeof j.errcode !== 'undefined') { j.gatewayIp = ip; return j; }
        const [head] = splitHttp(res);
        if (!/^HTTP\/1\.[01] 200/.test(head.split('\r\n')[0])) { lastErr = new Error('gateway ' + ip + ' -> ' + head.split('\r\n')[0]); continue; }
        const [, rb] = splitHttp(res);
        const parsed = JSON.parse(rb);
        parsed.gatewayIp = ip;
        return parsed;
      }
      const j = res;
      j.gatewayIp = ip;
      return j;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('gateway pull failed');
}

export async function defaultGatewayIps() {
  const out = [];
  try {
    const dns = await import('node:dns');
    const r = await dns.promises.lookup(GATEWAY_HOST, { all: true, family: 4 });
    for (const x of r) {
      if (x && x.address && !out.includes(x.address)) out.push(x.address);
    }
  } catch { /* fall through to fallback */ }
  if (!out.includes(FALLBACK_GATEWAY_IP)) out.push(FALLBACK_GATEWAY_IP);
  return out;
}

function randomSessionId() {
  const abc = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let s = '';
  for (let i = 0; i < 4; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}

function splitHttp(txt) {
  const i = txt.indexOf('\r\n\r\n');
  return i >= 0 ? [txt.slice(0, i + 4), txt.slice(i + 4)] : [txt, ''];
}

/** Minimal HTTP/1.1 POST (TLS by default) to a literal host with a custom SNI. Returns parsed JSON or raw text. */
export async function rawHttpsPost({ host, servername, hostHeader, path, body, timeoutMs = 15000, fetchImpl, tls = true, port, rejectUnauthorized }) {
  const https = await import('node:https');
  const http = await import('node:http');
  const mod = tls ? https : http;
  const verifyTls = rejectUnauthorized !== undefined
    ? Boolean(rejectUnauthorized)
    : (process.env.XDESK_INSECURE_GATEWAY_TLS !== '1');
  return await new Promise((resolve, reject) => {
    const data = Buffer.from(body);
    const reqOpts = {
      host,
      port: port || (tls ? 443 : 80),
      method: 'POST',
      path,
      headers: { Host: hostHeader || host, 'Content-Type': 'application/json', 'Content-Length': data.length, Connection: 'close' },
      timeout: timeoutMs
    };
    if (tls) {
      reqOpts.servername = servername || GATEWAY_HOST;
      reqOpts.rejectUnauthorized = verifyTls;
    }
    const req = mod.request(reqOpts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('timeout', () => { req.destroy(new Error('gateway timeout')); });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}
