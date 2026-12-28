// Local control panel HTTP server (127.0.0.1 only) for xdesk-remote.
// Serves the browser UI and a small JSON API. Secrets (token) stay server-side
// and are never serialized to the browser.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RemoteDeskSession, gatewayPull, decodeJwtPayload } from './session.mjs';
import {
  ensureConfigured, loadEffectiveConfig, saveConfig, publicStatus,
  readLocalDeviceIdentity, extractTokenFromDesktop, resolveWriteConfigPath
} from './autoconfig.mjs';
import { normalizeSettings } from '../web/settings-store.mjs';
import { VERSION } from './version.mjs';

export { readLocalDeviceIdentity } from './autoconfig.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const UI_TITLE = 'XDesk 远程控制台';
const LOOPBACK_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const ALLOWED_API_HOST_RE = /^(?:[a-z0-9-]+\.)*(?:codebuddy\.cn|workbuddy\.ai|myqcloud\.com)$/i;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

function json(res, status, obj) {
  if (res.headersSent) { try { res.end(); } catch {} return; }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    let settled = false;
    const fail = (statusCode, message) => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error(message), { statusCode }));
    };
    req.on('data', (c) => {
      if (settled) return;
      b += c;
      if (b.length > 2_000_000) {
        fail(413, 'request body too large');
        req.destroy();
      }
    });
    req.on('aborted', () => fail(400, 'request aborted'));
    req.on('error', (err) => fail(400, err && err.message || 'request error'));
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!b.trim()) return resolve({});
      try { resolve(JSON.parse(b)); }
      catch { reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 })); }
    });
  });
}

function validateApiBase(raw) {
  const b = String(raw || '').trim().replace(/\/+$/, '');
  let u;
  try { u = new URL(b); } catch { return { ok: false, error: 'apiBase 不是合法 URL' }; }
  if (u.protocol === 'https:') {
    if (process.env.XDESK_ALLOW_CUSTOM_API_BASE === '1' || ALLOWED_API_HOST_RE.test(u.hostname)) {
      const cleanPath = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
      return { ok: true, value: u.origin + cleanPath };
    }
    return { ok: false, error: 'apiBase 仅允许 codebuddy.cn / workbuddy.ai / myqcloud.com 的 https 地址（自定义域名请设 XDESK_ALLOW_CUSTOM_API_BASE=1）' };
  }
  if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
    const cleanPath = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
    return { ok: true, value: u.origin + cleanPath };
  }
  return { ok: false, error: 'apiBase 必须使用 https://（本地联调可用 http://127.0.0.1 或 http://localhost）' };
}

function publicSession(s, targetName) {
  if (!s) return null;
  return {
    connId: s.connId,
    deviceId: s.deviceId,
    peerDeviceId: s.peerDeviceId,
    userId: s.userId,
    userName: s.userName,
    deviceName: s.deviceName,
    quality: s.quality,
    targetName: targetName ?? s.targetName ?? null,
    signed: !!s.signedStreamUrl
  };
}

function checkRequestSecurity(req, url) {
  const host = String(req.headers.host || '').trim();
  if (!host || !LOOPBACK_HOST_RE.test(host)) {
    return { status: 403, error: 'invalid host header' };
  }
  if (req.method === 'OPTIONS') {
    return { status: 403, error: 'cors not allowed' };
  }
  if (req.headers.origin) {
    const expected = ('http://' + host).toLowerCase();
    if (String(req.headers.origin).toLowerCase() !== expected) {
      return { status: 403, error: 'cross-origin request blocked' };
    }
  }
  if (req.headers['sec-fetch-site']) {
    const sfs = String(req.headers['sec-fetch-site']).toLowerCase();
    if (MUTATING_METHODS.has(req.method)) {
      if (sfs !== 'same-origin') return { status: 403, error: 'cross-site request blocked' };
    } else if (url.pathname.startsWith('/api/') && sfs !== 'same-origin' && sfs !== 'none') {
      return { status: 403, error: 'cross-site api request blocked' };
    }
  }
  if (req.method === 'POST') {
    const ct = String(req.headers['content-type'] || '').trim().toLowerCase();
    if (!ct.startsWith('application/json')) {
      return { status: 415, error: 'Content-Type must be application/json' };
    }
  }
  return null;
}

export function createPanel({ configPath, token, autoConfig = false, extractor = extractTokenFromDesktop } = {}) {
  const state = { session: null, lastInputs: [], lastPeer: null, mediaAnswer: null, targetName: null, diags: [] };

  async function readyToken() {
    if (token) return token;
    if (autoConfig) {
      const r = await ensureConfigured({ explicitPath: configPath, extractor });
      if (r.token) return r.token;
    }
    return loadEffectiveConfig(configPath).token;
  }

  async function refreshToken() {
    if (!autoConfig) return token || null;
    const r = await ensureConfigured({ explicitPath: configPath, forceRefreshToken: true, extractor });
    return r.token || null;
  }

  async function client() {
    const tok = await readyToken();
    const cfg = loadEffectiveConfig(configPath);
    const api = new RemoteDeskSession({
      baseUrl: cfg.apiBase || process.env.XDESK_API_BASE,
      token: tok,
      payloads: cfg.sessionPayloads || {},
      refreshToken
    });
    return { cfg, tok, api };
  }

  const srv = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const secErr = checkRequestSecurity(req, url);
      if (secErr) return json(res, secErr.status, { error: secErr.error });
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(fs.readFileSync(path.join(HERE, '..', 'web', 'index.html')));
      }
      if (req.method === 'GET' && url.pathname === '/styles.css') {
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(fs.readFileSync(path.join(HERE, '..', 'web', 'styles.css')));
      }
      const moduleMap = {
        '/protocol.mjs': path.join(HERE, 'protocol.mjs'),
        '/input-tracker.mjs': path.join(HERE, '..', 'web', 'input-tracker.mjs'),
        '/settings-store.mjs': path.join(HERE, '..', 'web', 'settings-store.mjs'),
        '/input.mjs': path.join(HERE, '..', 'web', 'input.mjs'),
        '/webrtc.mjs': path.join(HERE, '..', 'web', 'webrtc.mjs'),
        '/demo.mjs': path.join(HERE, '..', 'web', 'demo.mjs'),
        '/app.mjs': path.join(HERE, '..', 'web', 'app.mjs')
      };
      if (req.method === 'GET' && moduleMap[url.pathname]) {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(fs.readFileSync(moduleMap[url.pathname]));
      }
      if (req.method === 'GET' && url.pathname === '/api/status') {
        if (autoConfig) await ensureConfigured({ explicitPath: configPath, extractor });
        const pub = publicStatus(configPath);
        const { tok } = await client();
        const sess = publicSession(state.session, state.targetName);
        return json(res, 200, {
          version: VERSION,
          hasToken: !!tok,
          tokenExpired: tok ? false : pub.tokenExpired,
          accountMasked: pub.accountMasked,
          apiBase: pub.apiBase,
          gatewayIps: pub.gatewayIps,
          autoConfig: !!autoConfig,
          configPath: resolveWriteConfigPath(configPath),
          settings: normalizeSettings(loadEffectiveConfig(configPath).uiSettings || {}),
          session: sess
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/devices') {
        const { tok, api } = await client();
        if (!tok) return json(res, 200, { error: '未配置会话令牌（请确认本机 WorkBuddy 桌面端已登录，或在「设置 → 令牌与身份」点击一键自动配置）', devices: [] });
        try { return json(res, 200, { devices: await api.listDevices() }); }
        catch (e) { return json(res, 200, { error: e.message, devices: [] }); }
      }
      if (req.method === 'GET' && url.pathname === '/api/self') {
        if (autoConfig) await ensureConfigured({ explicitPath: configPath, extractor });
        const cfg = loadEffectiveConfig(configPath);
        const payload = cfg.token ? decodeJwtPayload(cfg.token) : {};
        const local = readLocalDeviceIdentity();
        const deviceId = cfg.defaultPeerDeviceId || payload.device_id || (local && local.deviceId) || state.lastPeer || null;
        return json(res, 200, {
          deviceId,
          source: cfg.defaultPeerDeviceId ? 'config' : payload.device_id ? 'jwt' : local ? 'device-report' : null,
          deviceName: local && local.deviceName || null,
          userName: payload.nickname || payload.preferred_username || payload.name || null
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/auto-config') {
        const body = await readBody(req);
        const r = await ensureConfigured({
          explicitPath: configPath,
          forceRefreshToken: body.force !== false,
          extractor
        });
        if (!r.ok || !r.token) return json(res, 200, { ok: false, error: r.error || '未能获取令牌，请确认 WorkBuddy 桌面端已登录' });
        const pub = publicStatus(configPath);
        return json(res, 200, {
          ok: true, hasToken: true, accountMasked: r.accountMasked || pub.accountMasked,
          deviceId: pub.defaultPeerDeviceId, localDevice: pub.localDevice, configPath: r.configPath,
          refreshed: r.refreshed !== false
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/config') {
        const body = await readBody(req);
        const patch = {};
        if (typeof body.token === 'string' && body.token.trim()) {
          patch.token = body.token.trim().replace(/^Bearer\s+/i, '');
        }
        if (typeof body.apiBase === 'string' && body.apiBase.trim()) {
          const check = validateApiBase(body.apiBase);
          if (!check.ok) return json(res, 200, { ok: false, error: check.error });
          patch.apiBase = check.value;
        }
        if (body.gatewayIps !== undefined) {
          if (!Array.isArray(body.gatewayIps) || body.gatewayIps.length > 16 || !body.gatewayIps.every((x) => typeof x === 'string' && (x.trim() === '' || /^[a-zA-Z0-9.:-]{3,64}$/.test(x.trim())))) {
            return json(res, 200, { ok: false, error: 'gatewayIps 必须是合法的 IP 或 host:port 字符串数组（最多 16 项）' });
          }
          patch.gatewayIps = body.gatewayIps.map((x) => x.trim()).filter(Boolean);
        }
        if (body.defaultPeerDeviceId !== undefined) {
          const d = String(body.defaultPeerDeviceId).trim();
          if (d) patch.defaultPeerDeviceId = d;
          else patch.defaultPeerDeviceId = '';
        }
        if (body.uiSettings !== undefined) {
          if (!body.uiSettings || typeof body.uiSettings !== 'object' || Array.isArray(body.uiSettings)) {
            return json(res, 200, { ok: false, error: 'uiSettings 必须是对象' });
          }
          const cur = normalizeSettings(loadEffectiveConfig(configPath).uiSettings || {});
          patch.uiSettings = normalizeSettings({ ...cur, ...body.uiSettings }, cur);
        }
        saveConfig(patch, configPath);
        const pub = publicStatus(configPath);
        return json(res, 200, {
          ok: true, gatewayIps: pub.gatewayIps, apiBase: pub.apiBase, defaultPeerDeviceId: pub.defaultPeerDeviceId,
          settings: normalizeSettings(loadEffectiveConfig(configPath).uiSettings || {})
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/remote/prepare') {
        const body = await readBody(req);
        const { tok, api, cfg } = await client();
        if (!tok) return json(res, 200, { error: '未配置会话令牌（请先登录本机 WorkBuddy 桌面端，或点击一键自动配置）' });
        if (!body.deviceId) return json(res, 400, { error: 'deviceId required' });
        const payload = tok ? decodeJwtPayload(tok) : {};
        const local = readLocalDeviceIdentity();
        const peerDeviceId = body.peerDeviceId || cfg.defaultPeerDeviceId || payload.device_id || (local && local.deviceId);
        if (!peerDeviceId) return json(res, 200, { error: 'peerDeviceId required（控制端设备 ID：留空时自动取本机桌面端身份）' });
        try {
          const s = await api.prepareView({
            deviceId: String(body.deviceId),
            peerDeviceId: String(peerDeviceId),
            deviceName: body.deviceName,
            quality: body.quality
          });
          state.session = s;
          state.lastPeer = String(peerDeviceId);
          state.targetName = body.targetName || body.deviceId;
          return json(res, 200, {
            ok: true,
            session: publicSession(s, state.targetName),
            gatewayIps: Array.isArray(cfg.gatewayIps) ? cfg.gatewayIps : []
          });
        } catch (e) { console.error('[panel] prepare failed:', e.message); return json(res, 200, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/remote/pull') {
        const body = await readBody(req);
        const { tok, api, cfg } = await client();
        if (!tok) return json(res, 200, { error: '未配置会话令牌' });
        if (!body.offerSdp) return json(res, 400, { error: 'offerSdp required' });
        const sess = state.session;
        if (!sess || !sess.signedStreamUrl) return json(res, 200, { error: '请先建立会话（缺少 signedStreamUrl）' });
        try {
          const ips = (Array.isArray(cfg.gatewayIps) && cfg.gatewayIps.length)
            ? cfg.gatewayIps
            : (Array.isArray(body.gatewayIps) && body.gatewayIps.length ? body.gatewayIps : undefined);
          const excludeIps = Array.isArray(body.excludeGatewayIps)
            ? body.excludeGatewayIps.map(String).filter(Boolean)
            : [];
          const ans = await gatewayPull({
            signedStreamUrl: sess.signedStreamUrl,
            offerSdp: String(body.offerSdp),
            offerType: body.offerType || 'offer',
            gatewayIps: ips,
            excludeIps
          });
          if (ans.errcode !== 0) { console.error('[panel] pullstream errcode=' + ans.errcode + ' ' + (ans.errmsg || '')); return json(res, 200, { error: 'pullstream errcode=' + ans.errcode + ' ' + (ans.errmsg || '') }); }
          api.start({ connId: sess.connId }).catch(() => {});
          state.mediaAnswer = ans;
          return json(res, 200, { ok: true, type: (ans.remotesdp && ans.remotesdp.type) || 'answer', sdp: ans.remotesdp && ans.remotesdp.sdp, gatewayIp: ans.gatewayIp });
        } catch (e) { console.error('[panel] pull failed:', e.message); return json(res, 200, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/remote/stop') {
        const body = await readBody(req);
        const sess = state.session || body.session || {};
        const activeConnId = sess.connId || null;
        // Guard against cross-tab / stale-tab stop calls killing an unrelated active session.
        if (body.connId && activeConnId && body.connId !== activeConnId) {
          return json(res, 200, { ok: true, ignored: true });
        }
        const connId = body.connId || activeConnId;
        if (!body.connId || body.connId === activeConnId) {
          state.session = null;
          state.mediaAnswer = null;
          state.targetName = null;
        }
        if (!connId) return json(res, 200, { ok: true, skipped: true });
        const { tok, api } = await client();
        if (!tok) return json(res, 200, { ok: true, skipped: true });
        try {
          const r = await api.stop({ connId, deviceId: sess.deviceId || body.deviceId });
          return json(res, 200, { ok: r.ok !== false, result: r });
        } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/alloc') {
        const body = await readBody(req);
        const { tok, api } = await client();
        if (!tok) return json(res, 200, { error: '未配置会话令牌（token）' });
        if (!body.deviceId) return json(res, 400, { error: 'deviceId required' });
        if (!body.peerDeviceId) return json(res, 400, { error: 'peerDeviceId required' });
        try {
          let pt = body.pushToken;
          if (!pt) pt = (await api.pushToken(String(body.deviceId))).token;
          const s = await api.alloc({ deviceId: String(body.deviceId), peerDeviceId: String(body.peerDeviceId), pushToken: pt });
          state.session = s;
          return json(res, 200, {
            ok: true,
            session: {
              connId: s.connId,
              sessionId: s.sessionId,
              deviceId: s.deviceId,
              peerDeviceId: s.peerDeviceId,
              channelId: s.channelId
            }
          });
        } catch (e) { return json(res, 200, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/input') {
        const body = await readBody(req);
        const b64 = typeof body.base64 === 'string' ? body.base64 : '';
        if (!b64 || b64.length > 200000) return json(res, 400, { error: 'base64 required' });
        const bytes = Buffer.from(b64, 'base64');
        const item = { ts: Date.now(), bytes: bytes.length, hexHead: bytes.subarray(0, 24).toString('hex') };
        state.lastInputs.push(item);
        if (state.lastInputs.length > 50) state.lastInputs.shift();
        return json(res, 200, { ok: true, accepted: item, transport: 'datachannel' });
      }
      if (req.method === 'GET' && url.pathname === '/api/inputs') return json(res, 200, { inputs: state.lastInputs });
      if (req.method === 'POST' && url.pathname === '/api/diag') {
        const body = await readBody(req);
        // Keep only primitive telemetry fields, bounded in size; never log tokens or URLs.
        const clean = {};
        for (const [k, v] of Object.entries(body).slice(0, 30)) {
          if (typeof v === 'number' || typeof v === 'boolean' || v === null) clean[k] = v;
          else if (typeof v === 'string') clean[k] = v.slice(0, 120);
        }
        clean.ts = new Date().toISOString();
        state.diags.push(clean);
        if (state.diags.length > 20) state.diags.shift();
        console.log('[diag]', JSON.stringify(clean));
        return json(res, 200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/api/diag') return json(res, 200, { diags: state.diags });
      if (req.method === 'POST' && url.pathname === '/api/session-action') {
        const body = await readBody(req);
        const { api } = await client();
        const act = body.action;
        try {
          let out;
          if (act === 'start') out = await api.start(state.session || body.session || {});
          else if (act === 'urlsign') out = await api.urlsign(state.session || body.session || {});
          else if (act === 'stop') out = await api.stop(state.session || body.session || {});
          else return json(res, 400, { error: 'action must be start|urlsign|stop' });
          state.session = { ...state.session, ...out };
          const safeResult = {
            connId: out.connId,
            sessionId: out.sessionId,
            signed: !!out.signedStreamUrl,
            ...(act === 'stop' ? { ok: out.ok !== false, ...(out.error ? { error: out.error } : {}) } : {})
          };
          return json(res, 200, { ok: true, result: safeResult });
        } catch (e) { return json(res, 200, { error: e.message }); }
      }
      json(res, 404, { error: 'not found' });
    } catch (e) {
      const code = (e && Number.isInteger(e.statusCode) && e.statusCode >= 400 && e.statusCode < 600) ? e.statusCode : 500;
      json(res, code, { error: String(e && e.message || e) });
    }
  });
  return {
    srv,
    listen(port = 0) {
      return new Promise((resolve, reject) => {
        const onError = (err) => { srv.off('listening', onListen); reject(err); };
        const onListen = () => {
          srv.off('error', onError);
          resolve({ url: `http://127.0.0.1:${srv.address().port}/`, port: srv.address().port });
        };
        srv.once('error', onError);
        srv.once('listening', onListen);
        srv.listen(port || 0, '127.0.0.1');
      });
    },
    close() {
      try { srv.closeAllConnections && srv.closeAllConnections(); } catch {}
      try { srv.close(); } catch {}
    }
  };
}
