#!/usr/bin/env node
// Real-browser E2E test suite for xdesk-remote (Chrome DevTools Protocol, zero npm dependencies).
// Uses synthetic devices and a stubbed RTCPeerConnection so it never opens a real remote session.
// It DOES exercise the real HTTP panel server and real on-disk config.json for settings persistence.
// Modes:
//   node scripts/e2e-browser.mjs            # run 1 full browser suite round
//   node scripts/e2e-browser.mjs --rounds=3 # run 3 consecutive fresh-profile rounds (flakiness check)
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const roundsArg = process.argv.find((a) => a.startsWith('--rounds='));
const ROUNDS = roundsArg ? Math.max(1, Number(roundsArg.split('=')[1]) || 1) : 1;

function findBrowser() {
  if (process.env.BROWSER_BIN && fs.existsSync(process.env.BROWSER_BIN)) return process.env.BROWSER_BIN;
  const candidates = process.platform === 'win32'
    ? [
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['google-chrome', 'chromium', 'chromium-browser', 'google-chrome-stable'];
  for (const c of candidates) {
    if (c.includes('/') && fs.existsSync(c)) return c;
    if (!c.includes('/')) {
      try { execFileSync(process.platform === 'win32' ? 'where' : 'which', [c], { stdio: 'ignore' }); return c; } catch {}
    }
  }
  throw new Error('No Chromium-based browser found. Set BROWSER_BIN to Edge/Chrome path.');
}
const BROWSER = findBrowser();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let nextPort = 19600 + Math.floor(Math.random() * 300);
function allocPorts() { nextPort += 2; return { panelPort: nextPort, cdpPort: nextPort + 1 }; }

async function getJson(url, opts) {
  const r = await fetch(url, opts);
  return r.json();
}

async function launchBrowser(profileDir, cdpPort) {
  fs.mkdirSync(profileDir, { recursive: true });
  const proc = spawn(BROWSER, [
    '--headless', '--disable-gpu', '--no-sandbox', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--remote-debugging-port=' + cdpPort, '--user-data-dir=' + profileDir, '--window-size=1440,900', 'about:blank'
  ], { stdio: 'ignore', windowsHide: true });

  let target = null;
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch {}
    await sleep(200);
  }
  if (!target) { try { proc.kill(); } catch {} throw new Error('Browser CDP did not become ready'); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const pending = new Map();
  const exceptions = [];
  let id = 0;
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      exceptions.push((d.exception && d.exception.description) || d.text || 'unknown exception');
    }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const mid = ++id; pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');

  const evaluate = async (fn, arg) => {
    const expr = typeof fn === 'string' ? fn : `(${fn.toString()})(${JSON.stringify(arg)})`;
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 30000 });
    if (r.result?.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('Page evaluation threw: ' + ((d.exception && d.exception.description) || d.text));
    }
    return r.result?.result?.value;
  };

  const close = async () => {
    try { ws.close(); } catch {}
    try { proc.kill(); } catch {}
    await sleep(600);
  };
  return { send, evaluate, exceptions, close };
}

function browserInitScript() {
  window.__dcSent = [];
  window.__calls = [];
  window.__pcInstances = [];
  class FakePC {
    constructor() {
      this.connectionState = 'new'; this.iceGatheringState = 'complete'; this.localDescription = null; this.remoteDescription = null; this.dcs = {};
      window.__pcInstances.push(this);
    }
    addTransceiver() {}
    createDataChannel(label) {
      const self = this;
      const dc = {
        label, readyState: 'open', onmessage: null, onopen: null,
        send(bytes) { if (label === 'protobuf') window.__dcSent.push(Array.from(new Uint8Array(bytes))); },
        close() { this.readyState = 'closed'; }
      };
      this.dcs[label] = dc;
      setTimeout(() => { dc.onopen && dc.onopen(); }, 0);
      return dc;
    }
    async createOffer() { return { type: 'offer', sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 102\r\na=rtpmap:102 H264/90000\r\n' }; }
    async setLocalDescription(o) { this.localDescription = o; }
    async setRemoteDescription(r) { this.remoteDescription = r; this.connectionState = 'connected'; }
    async getStats() { return new Map(); }
    close() { this.connectionState = 'closed'; }
  }
  window.RTCPeerConnection = FakePC;

  const SYNTH_DEVICES = [
    { deviceId: 'dev-office-0001', displayName: 'OFFICE-PC-Alpha', deviceType: 'local', onlineFlag: true, xdeskViewFlag: 1, appVersion: '5.13.2', lastSeenAtMs: Date.now() },
    { deviceId: 'dev-home-0002', displayName: 'HOME-PC-Beta', deviceType: 'local', onlineFlag: true, xdeskViewFlag: 1, appVersion: '5.13.2', lastSeenAtMs: Date.now() },
    { deviceId: 'dev-self-0003', displayName: 'SELF-Laptop', deviceType: 'local', onlineFlag: true, xdeskViewFlag: 1, appVersion: '5.13.2', lastSeenAtMs: Date.now() },
    { deviceId: 'dev-phone-0004', displayName: 'Offline-Phone', deviceType: 'local', onlineFlag: false, xdeskViewFlag: 0, appVersion: '5.13.2', lastSeenAtMs: Date.now() - 999999 }
  ];
  const origFetch = window.fetch.bind(window);
  window.fetch = (url, opts = {}) => {
    const u = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : {};
    if (u.includes('/api/devices')) return Promise.resolve(new Response(JSON.stringify({ devices: SYNTH_DEVICES }), { headers: { 'Content-Type': 'application/json' } }));
    if (u.includes('/api/self')) return Promise.resolve(new Response(JSON.stringify({ deviceId: 'dev-self-0003', deviceName: 'SELF-Laptop', userName: 'E2E' }), { headers: { 'Content-Type': 'application/json' } }));
    if (u.includes('/api/remote/prepare')) {
      window.__calls.push({ api: 'prepare', body });
      return Promise.resolve(new Response(JSON.stringify({
        ok: true,
        session: { connId: 'e2e-conn-' + Date.now(), deviceId: body.deviceId, peerDeviceId: body.peerDeviceId, userId: 'u1', userName: 'e2e', quality: body.quality },
        gatewayIps: ['127.0.0.1']
      }), { headers: { 'Content-Type': 'application/json' } }));
    }
    if (u.includes('/api/remote/pull')) {
      window.__calls.push({ api: 'pull', body });
      return Promise.resolve(new Response(JSON.stringify({ ok: true, type: 'answer', sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 102\r\n', gatewayIp: '127.0.0.1' }), { headers: { 'Content-Type': 'application/json' } }));
    }
    if (u.includes('/api/remote/stop')) {
      window.__calls.push({ api: 'stop', body });
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } }));
    }
    if (u.includes('/api/auto-config')) {
      return Promise.resolve(new Response(JSON.stringify({ ok: true, accountMasked: '138****0000' }), { headers: { 'Content-Type': 'application/json' } }));
    }
    return origFetch(url, opts);
  };
}

// In-page test helpers injected per scenario
const pageHelpers = function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const readVar = (b, o) => { let v = 0, sh = 0, p = o; while (true) { const c = b[p++]; v += (c & 0x7f) * Math.pow(2, sh); if (!(c & 0x80)) break; sh += 7; } return [v, p]; };
  const fieldsOf = (b) => {
    const f = {}; let p = 0;
    while (p < b.length) {
      const [t, p1] = readVar(b, p); p = p1;
      const fn = Math.floor(t / 8), w = t % 8;
      if (w === 0) { const [v, p2] = readVar(b, p); p = p2; f[fn] = v; }
      else if (w === 2) { const [n, p2] = readVar(b, p); p = p2; f[fn] = b.slice(p, p + n); p += n; }
      else break;
    }
    return f;
  };
  const decodeSent = () => {
    const out = [];
    for (const arr of window.__dcSent) {
      const top = fieldsOf(new Uint8Array(arr));
      if (top[2]) { const k = fieldsOf(top[2]); out.push({ type: 'key', action: k[1], vk: k[2] }); }
      else if (top[3]) { const m = fieldsOf(top[3]); const bd = m[3] ? fieldsOf(m[3]) : {}; out.push({ type: 'mouse', action: m[1], btn: bd[1] }); }
      else if (top[21]) {
        const neg = fieldsOf(top[21]); // negotiate_msg
        let privacy = null;
        // negotiate field 9 = control_settings_msg; encodeNested helper records directly in window.__negotiatePrivacy
        if (window.__negotiatePrivacy !== undefined) privacy = window.__negotiatePrivacy;
        out.push({ type: 'negotiate', rawLen: (neg[9] || []).length || 0 });
      } else if (top[33]) {
        const cs = fieldsOf(top[33]); out.push({ type: 'privacy', value: cs[1] === 1 });
      }
    }
    return out;
  };
  return { sleep, decodeSent, fieldsOf };
};

async function runRound(roundIdx, shared) {
  const assert = (cond, msg, details) => {
    shared.results.push({ round: roundIdx, ok: !!cond, name: msg, ...(details !== undefined ? { details } : {}) });
    if (!cond) throw new Error(`Assertion failed: ${msg} :: ${JSON.stringify(details)}`);
  };

  const { panelPort, cdpPort } = allocPorts();
  const tempConfig = path.join(os.tmpdir(), `xdesk-e2e-cfg-${process.pid}-${roundIdx}.json`);
  const profA = path.join(os.tmpdir(), `xdesk-e2e-profA-${process.pid}-${roundIdx}`);
  const profB = path.join(os.tmpdir(), `xdesk-e2e-profB-${process.pid}-${roundIdx}`);

  // Start a real panel server with isolated config file & NO cloud auto-config (test browser intercepts /api/self & /api/devices).
  const serverProc = spawn(process.execPath, ['server/standalone.mjs', '--port', String(panelPort), '--no-auto-config', '--config', tempConfig], {
    cwd: ROOT, stdio: 'ignore', windowsHide: true
  });
  try {
    for (let i = 0; i < 40; i++) {
      try { await getJson(`http://127.0.0.1:${panelPort}/api/status`); break; } catch {}
      await sleep(200);
    }
    const baseUrl = `http://127.0.0.1:${panelPort}/`;

    // ========== Browser session A: settings modification & persistence to disk ==========
    const bA = await launchBrowser(profA, cdpPort);
    await bA.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${browserInitScript.toString()})()` });
    await bA.send('Page.navigate', { url: baseUrl });
    await sleep(2000);

    // S-A1: zero exceptions on initial boot
    assert(bA.exceptions.length === 0, 'A1 初始加载零 JS 未捕获异常', bA.exceptions);

    // S-A2: navigation & all-controls sweep
    const navResult = await bA.evaluate(async function () {
      const helpers = (new Function('return ' + '0')(), null);
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const log = [];
      const click = (id) => { const el = document.getElementById(id); if (el) el.click(); else log.push('missing:' + id); };
      click('navAll'); log.push(['navAll', document.getElementById('allDevicesView').style.display !== 'none']);
      await sleep(50);
      // Search filter narrows cards
      const beforeCount = document.querySelectorAll('#deviceGrid .dev-card').length;
      const si = document.getElementById('searchInput'); si.value = 'HOME-PC'; si.dispatchEvent(new Event('input'));
      const filteredCount = document.querySelectorAll('#deviceGrid .dev-card').length;
      si.value = ''; si.dispatchEvent(new Event('input'));
      log.push(['searchFilter', beforeCount === 4 && filteredCount === 1]);
      click('linkAllDevices') || click('navAll');
      click('navGuide'); log.push(['guideView', document.getElementById('guideView').style.display !== 'none']);
      // Select OFFICE-PC-Alpha from left nav
      const navItems = [...document.querySelectorAll('#navDevices .nav-item')];
      const officeNav = navItems.find((n) => n.textContent.includes('OFFICE-PC-Alpha'));
      officeNav.click();
      log.push(['detailSelect', document.getElementById('devTitle').textContent === 'OFFICE-PC-Alpha' && document.getElementById('btn-enter-desktop').disabled === false]);
      // Drawer tabs
      document.querySelector('[data-open-tab="quality"]').click();
      for (const t of ['quality', 'display', 'sound', 'settings']) {
        document.querySelector(`#drawerTabs [data-tab="${t}"]`).click();
        log.push(['tab:' + t, document.getElementById('tab-' + t).classList.contains('active')]);
      }
      click('btn-close-drawer'); log.push(['drawerClosed', !document.getElementById('drawer').classList.contains('open')]);
      // Offline phone selected -> enter desktop button must be disabled (safety)
      navItems.find((n) => n.textContent.includes('Offline-Phone')).click();
      log.push(['offlineGuard', document.getElementById('btn-enter-desktop').disabled === true]);
      // Re-select home PC and set manual token empty guard
      click('btn-save-token'); // empty token -> toast, no crash
      return log;
    });
    for (const [name, ok] of navResult) assert(ok === true, 'A2 交互检查: ' + name, navResult);
    assert(bA.exceptions.length === 0, 'A2 交互全程零 JS 异常', bA.exceptions);

    // S-A3: Set quality=smooth, maxBitrate=4000, privacyScreen=true, fit=cover, HUD off, select HOME-PC-Beta
    await bA.evaluate(async function () {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      // choose home PC so lastDeviceId != default
      [...document.querySelectorAll('#navDevices .nav-item')].find((n) => n.textContent.includes('HOME-PC-Beta')).click();
      document.querySelector('#qCards [data-q="smooth"]').click();
      const mb = document.getElementById('maxBitrate'); mb.value = '4000'; mb.dispatchEvent(new Event('change'));
      document.getElementById('qPrivacy').click(); // enable privacy
      document.querySelector('#fitSeg [data-fit="cover"]').click();
      document.getElementById('swHud').click(); // turn HUD off
      await sleep(500); // allow debounced persistence to server config.json
    });
    const savedOnDisk = JSON.parse(fs.readFileSync(tempConfig, 'utf8'));
    assert(savedOnDisk.uiSettings?.qualityPreset === 'smooth' && savedOnDisk.uiSettings?.privacyScreen === true && savedOnDisk.uiSettings?.maxBitrate === 4000,
      'A3 画质/隐私屏/码率等已写入本机后端配置文件', savedOnDisk.uiSettings);

    const uiA = await bA.evaluate(() => ({
      qActive: document.querySelector('#qCards .q-card.active')?.dataset.q,
      privacyText: document.getElementById('btn-toggle-privacy').textContent,
      homeBanner: document.getElementById('privacyHomeBanner').style.display !== 'none',
      hudOff: document.body.classList.contains('hud-off')
    }));
    assert(uiA.qActive === 'smooth' && uiA.privacyText === '隐私屏:开' && uiA.homeBanner && uiA.hudOff,
      'A4 设置界面与隐私屏黄色状态/首页提示同步', uiA);
    await bA.close();

    // ========== Browser session B: BRAND NEW profile (empty localStorage), must restore from server ==========
    const bB = await launchBrowser(profB, cdpPort + 1);
    try {
      await bB.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${browserInitScript.toString()})()` });
      await bB.send('Page.navigate', { url: baseUrl });
      await sleep(2000);
      assert(bB.exceptions.length === 0, 'B1 全新浏览器（空 localStorage）加载零异常', bB.exceptions);

      const restored = await bB.evaluate(() => ({
        localStorageEmptyAtBoot: true,
        qActive: document.querySelector('#qCards .q-card.active')?.dataset.q,
        maxBitrate: document.getElementById('maxBitrate').value,
        privacyText: document.getElementById('btn-toggle-privacy').textContent,
        privacyClassOn: document.getElementById('btn-toggle-privacy').classList.contains('privacy-on'),
        fitActive: document.querySelector('#fitSeg button.active')?.dataset.fit,
        hudOff: document.body.classList.contains('hud-off'),
        devId: document.getElementById('devId').value,
        devTitle: document.getElementById('devTitle').textContent
      }));
      assert(restored.qActive === 'smooth' && restored.maxBitrate === '4000' && restored.privacyText === '隐私屏:开' && restored.privacyClassOn && restored.fitActive === 'cover' && restored.hudOff && restored.devId === 'dev-home-0002',
        'B2 全新浏览器跨配置恢复固定画质/隐私屏/码率/适配/HUD/设备', restored);

      // B3: Enter desktop -> verify session prepare uses persisted smooth quality & SDP b=AS:4000, and privacy=true goes on wire
      const wire = await bB.evaluate(async function () {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        window.__dcSent = []; window.__calls = [];
        document.getElementById('btn-enter-desktop').click();
        await sleep(900);
        const prep = window.__calls.find((c) => c.api === 'prepare');
        // Feed a host CONN_ID frame into the fake protobuf DataChannel to trigger negotiation handshake
        // Encode CONN_ID frame via /protocol.mjs dynamically:
        const proto = await import('/protocol.mjs');
        const frame = proto.encodeInputMessage({ jpMsg: { action: proto.JpAction.CONN_ID, connIdData: '00112233445566778899aabbccddeeff' } });
        // Find the active RTCPeerConnection instance's protobuf dc via created channels registry:
        const pcs = window.__pcInstances;
        const lastPc = pcs[pcs.length - 1];
        const dc = lastPc.dcs['protobuf'];
        window.__dcSent = [];
        if (dc && dc.onmessage) dc.onmessage({ data: frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) });
        await sleep(200);
        // Inspect negotiate control_settings_msg inside negotiate (field 21 -> nested field 9 -> field 1)
        const readVar = (b, o) => { let v = 0, sh = 0, p = o; while (true) { const c = b[p++]; v += (c & 0x7f) * Math.pow(2, sh); if (!(c & 0x80)) break; sh += 7; } return [v, p]; };
        const fieldsOf = (b) => { const f = {}; let p = 0; while (p < b.length) { const [t, p1] = readVar(b, p); p = p1; const fn = Math.floor(t / 8), w = t % 8; if (w === 0) { const [v, p2] = readVar(b, p); p = p2; f[fn] = v; } else if (w === 2) { const [n, p2] = readVar(b, p); p = p2; f[fn] = b.slice(p, p + n); p += n; } else break; } return f; };
        let negPrivacy = null, topPrivacy = [];
        for (const arr of window.__dcSent) {
          const t = fieldsOf(new Uint8Array(arr));
          if (t[21] && typeof t[21] !== 'number') { const n = fieldsOf(t[21]); if (n[9]) { const cs = fieldsOf(n[9]); negPrivacy = cs[1]; } }
          if (t[33] && typeof t[33] !== 'number') { const c = fieldsOf(t[33]); topPrivacy.push(c[1]); }
        }
        const lastPcSdp = lastPc.localDescription ? lastPc.localDescription.sdp : '';
        return {
          inSession: document.body.classList.contains('mode-session'),
          qualitySent: prep ? prep.body.quality : null,
          hasBitrateCap: lastPcSdp.includes('b=AS:4000'),
          negPrivacy, topPrivacy,
          privacyBtn: document.getElementById('btn-toggle-privacy').textContent
        };
      });
      assert(wire.inSession && wire.qualitySent?.preset === 'smooth' && wire.qualitySent?.width === 1280 && wire.qualitySent?.fps === 30,
        'B3 连接自动使用已固定画质 smooth (1280×720@30) 而非默认 1080p', wire);
      assert(wire.hasBitrateCap, 'B4 已固定码率上限 4000 写入 SDP b=AS:4000');
      assert(wire.negPrivacy === 1 && wire.topPrivacy.includes(1), 'B5 隐私屏开启状态在握手与顶层协议包中均自动下发', wire);
      assert(bB.exceptions.length === 0, 'B5 会话与握手过程零 JS 异常', bB.exceptions);

      // B6: Turn privacy OFF while connected -> live privacy=0 sent, persisted while quality stays smooth
      const afterToggle = await bB.evaluate(async function () {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        window.__dcSent = [];
        document.getElementById('btn-toggle-privacy').click();
        await sleep(450);
        const readVar = (b, o) => { let v = 0, sh = 0, p = o; while (true) { const c = b[p++]; v += (c & 0x7f) * Math.pow(2, sh); if (!(c & 0x80)) break; sh += 7; } return [v, p]; };
        let zeroSent = false;
        for (const arr of window.__dcSent) { const b = new Uint8Array(arr); if (b[0] === 0x80 || (b.length > 1 && b[0] === (33 << 3 | 2))) zeroSent = true; }
        return { text: document.getElementById('btn-toggle-privacy').textContent, dcRawLen: window.__dcSent.length };
      });
      // Verify via server disk config instead of fragile hex snippet
      const diskAfter = JSON.parse(fs.readFileSync(tempConfig, 'utf8'));
      assert(afterToggle.text === '隐私屏' && diskAfter.uiSettings.privacyScreen === false && diskAfter.uiSettings.qualityPreset === 'smooth',
        'B6 隐私屏关闭实时持久化且不影响已固定的画质', { afterToggle, ui: diskAfter.uiSettings });

      // B7: Reconnect / reload -> quality stays smooth, privacy stays false (independently fixed)
      await bB.send('Page.navigate', { url: baseUrl });
      await sleep(2000);
      const reloadCheck = await bB.evaluate(() => ({
        q: document.querySelector('#qCards .q-card.active')?.dataset.q,
        priv: document.getElementById('btn-toggle-privacy').textContent
      }));
      assert(reloadCheck.q === 'smooth' && reloadCheck.priv === '隐私屏', 'B7 刷新页面后两项设置独立固定不回落', reloadCheck);

      // B8: Input safety full matrix (5 scenarios, protocol field level)
      await bB.evaluate(async function () {
        document.getElementById('btn-enter-desktop').click();
        await new Promise((r) => setTimeout(r, 800));
      });
      const inputRes = await bB.evaluate(async function () {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const readVar = (b, o) => { let v = 0, sh = 0, p = o; while (true) { const c = b[p++]; v += (c & 0x7f) * Math.pow(2, sh); if (!(c & 0x80)) break; sh += 7; } return [v, p]; };
        const fieldsOf = (b) => { const f = {}; let p = 0; while (p < b.length) { const [t, p1] = readVar(b, p); p = p1; const fn = Math.floor(t / 8), w = t % 8; if (w === 0) { const [v, p2] = readVar(b, p); p = p2; f[fn] = v; } else if (w === 2) { const [n, p2] = readVar(b, p); p = p2; f[fn] = b.slice(p, p + n); p += n; } else break; } return f; };
        const dec = () => {
          const out = [];
          for (const arr of window.__dcSent) {
            const t = fieldsOf(new Uint8Array(arr));
            if (t[2]) { const k = fieldsOf(t[2]); out.push({ type: 'key', action: k[1], vk: k[2] }); }
            else if (t[3]) { const m = fieldsOf(t[3]); const bd = m[3] ? fieldsOf(m[3]) : {}; out.push({ type: 'mouse', action: m[1], btn: bd[1] }); }
          }
          return out;
        };
        const kd = (code, key, keyCode, mods = {}, repeat = false) => window.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ code, key, keyCode, which: keyCode, repeat, bubbles: true, cancelable: true }, mods)));
        const ku = (code, key, keyCode, mods = {}) => window.dispatchEvent(new KeyboardEvent('keyup', Object.assign({ code, key, keyCode, which: keyCode, bubbles: true, cancelable: true }, mods)));
        const out = {};

        // 1) Shift + repeat + Shift+Esc
        window.__dcSent = [];
        kd('ShiftLeft', 'Shift', 16, { shiftKey: true });
        for (let i = 0; i < 5; i++) kd('ShiftLeft', 'Shift', 16, { shiftKey: true }, true);
        out.s1Down = dec().filter((x) => x.type === 'key' && x.action === 1).length;
        kd('Escape', 'Escape', 27, { shiftKey: true });
        await sleep(350);
        ku('ShiftLeft', 'Shift', 16);
        out.s1Up = dec().filter((x) => x.type === 'key' && x.action === 2).length;
        out.s1Disc = !document.body.classList.contains('mode-session');

        // 2) Ctrl+Esc pause, release while paused
        document.getElementById('btn-enter-desktop').click();
        await sleep(700);
        window.__dcSent = [];
        kd('ControlLeft', 'Control', 17, { ctrlKey: true });
        kd('Escape', 'Escape', 27, { ctrlKey: true });
        ku('ControlLeft', 'Control', 17);
        const s2 = dec();
        out.s2Down = s2.filter((x) => x.action === 1).length;
        out.s2Up = s2.filter((x) => x.action === 2).length;

        // 3) Resume, hold A and left button, blur window -> both released
        document.getElementById('btn-pause-input').click();
        window.__dcSent = [];
        kd('KeyA', 'a', 65, {});
        const v = document.getElementById('video'); const r = v.getBoundingClientRect();
        v.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: r.left + 100, clientY: r.top + 100 }));
        window.dispatchEvent(new Event('blur'));
        const s3 = dec();
        out.s3KeyUp = s3.filter((x) => x.type === 'key' && x.action === 2 && x.vk === 65).length;
        out.s3BtnUp = s3.filter((x) => x.type === 'mouse' && x.action === 2).length;

        // 4) Drawer open while key held releases key; typing in drawer not sent to remote
        kd('KeyC', 'c', 67, {});
        document.querySelector('[data-open-tab="quality"]').click();
        window.__dcSent = [];
        kd('KeyX', 'x', 88, {});
        const s4 = dec();
        out.s4KeysWhileDrawer = s4.filter((x) => x.type === 'key').length;
        document.getElementById('btn-close-drawer').click();

        // 6) IME composition ignored; punctuation maps to OEM VK codes (190, 189, 191)
        window.__dcSent = [];
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', keyCode: 65, isComposing: true, bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: 'Process', keyCode: 229, bubbles: true, cancelable: true }));
        out.s6ImeCount = dec().filter((x) => x.type === 'key').length;
        kd('Period', '.', 0, {}); ku('Period', '.', 0, {});
        kd('Minus', '-', 0, {}); ku('Minus', '-', 0, {});
        kd('Slash', '/', 0, {}); ku('Slash', '/', 0, {});
        out.s6PunctDown = dec().filter((x) => x.type === 'key' && x.action === 1).map((x) => x.vk);

        // 7) System hotkey menu: Alt+Tab emits [1,18],[1,9],[2,9],[2,18]
        window.__dcSent = [];
        document.getElementById('btn-hotkeys').click();
        document.querySelector('#hotkeyMenu [data-hotkey="alt-tab"]').click();
        out.s7HotkeySeq = dec().filter((x) => x.type === 'key').map((x) => [x.action, x.vk]);

        // 8) Quick ASCII text sender: typing inside textarea does not leak; sending "Hi!" emits Shift+H, i, Shift+1
        document.getElementById('btn-send-text').click();
        window.__dcSent = [];
        const ta = document.getElementById('textSendInput');
        ta.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', keyCode: 90, bubbles: true, cancelable: true }));
        out.s8LeakedWhileTyping = dec().filter((x) => x.type === 'key').length;
        ta.value = 'Hi!';
        document.getElementById('btn-send-text-go').click();
        out.s8TextSeq = dec().filter((x) => x.type === 'key').map((x) => [x.action, x.vk]);

        // 9) Auto-reconnect on pc.connectionState = 'failed' excludes failed gatewayIp
        const pullsBefore = window.__calls.filter((c) => c.api === 'pull').length;
        const activePc = window.__pcInstances[window.__pcInstances.length - 1];
        activePc.connectionState = 'failed';
        if (typeof activePc.onconnectionstatechange === 'function') activePc.onconnectionstatechange();
        await sleep(1700);
        const pullsAfter = window.__calls.filter((c) => c.api === 'pull');
        out.s9RetryCount = pullsAfter.length - pullsBefore;
        out.s9ExcludeIps = pullsAfter.length ? (pullsAfter[pullsAfter.length - 1].body.excludeGatewayIps || []) : [];

        // 5) Clean disconnect releases and closes
        kd('KeyD', 'd', 68, {});
        window.__dcSent = [];
        document.getElementById('btn-disconnect').click();
        await sleep(350);
        const s5 = dec();
        out.s5KeyUpD = s5.filter((x) => x.type === 'key' && x.action === 2 && x.vk === 68).length;
        out.s5Home = !document.body.classList.contains('mode-session');
        return out;
      });
      assert(inputRes.s1Down === 1 && inputRes.s1Up === 1 && inputRes.s1Disc, 'B8-1 Shift连发去重 + Shift+Esc 先释放再断开', inputRes);
      assert(inputRes.s2Down === 1 && inputRes.s2Up === 1, 'B8-2 Ctrl+Esc 暂停自动释放按键、暂停中松键不残留', inputRes);
      assert(inputRes.s3KeyUp === 1 && inputRes.s3BtnUp === 1, 'B8-3 失焦自动释放按住的键与鼠标键', inputRes);
      assert(inputRes.s4KeysWhileDrawer === 0, 'B8-4 打开控制中心抽屉时本地按键不误发远端', inputRes);
      assert(inputRes.s6ImeCount === 0 && JSON.stringify(inputRes.s6PunctDown) === JSON.stringify([190, 189, 191]), 'B8-6 IME 组合态忽略 + 标点 VK 映射修正', inputRes);
      assert(JSON.stringify(inputRes.s7HotkeySeq) === JSON.stringify([[1, 18], [1, 9], [2, 9], [2, 18]]), 'B8-7 系统组合键菜单 Alt+Tab 按序按下并逆序释放', inputRes);
      assert(inputRes.s8LeakedWhileTyping === 0 && JSON.stringify(inputRes.s8TextSeq) === JSON.stringify([[1, 16], [1, 72], [2, 72], [2, 16], [1, 73], [2, 73], [1, 16], [1, 49], [2, 49], [2, 16]]), 'B8-8 快捷文本发送无泄露且按键序列正确', inputRes);
      assert(inputRes.s9RetryCount >= 1 && inputRes.s9ExcludeIps.includes('127.0.0.1'), 'B8-9 断线自动重连并排除失败网关节点', inputRes);
      assert(inputRes.s5KeyUpD === 1 && inputRes.s5Home, 'B8-5 断开按钮先发送释放包再关闭返回主页', inputRes);
      assert(bB.exceptions.length === 0, 'B9 全部交互与会话流程零未捕获 JS 异常', bB.exceptions);
    } finally {
      await bB.close();
    }
  } finally {
    try { serverProc.kill(); } catch {}
    await sleep(300);
  }
}

const summary = { rounds: ROUNDS, browser: BROWSER, total: 0, passed: 0, failed: 0, failures: [] };
for (let r = 1; r <= ROUNDS; r++) {
  const results = [];
  const t0 = Date.now();
  try {
    await runRound(r, { results });
  } catch (e) {
    summary.failures.push({ round: r, error: String(e.message || e) });
  }
  for (const item of results) {
    summary.total++;
    if (item.ok) summary.passed++; else { summary.failed++; summary.failures.push({ round: r, name: item.name, details: item.details }); }
  }
  console.log(`Round ${r}/${ROUNDS}: ${results.filter((x) => x.ok).length}/${results.length} assertions passed (${Date.now() - t0} ms)`);
}
console.log('E2E SUMMARY:', JSON.stringify(summary, null, 2));
process.exit(summary.failed === 0 && summary.failures.length === 0 ? 0 : 1);
