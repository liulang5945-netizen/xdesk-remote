// Frontend controller for XDesk remote control panel (zero build, pure ES modules).
import { encodeInputMessage, decodeInputMessage, MouseAction, JpAction, NegotiateType } from '/protocol.mjs';
import { InputTracker } from '/input-tracker.mjs';
import { normalizeSettings, DEFAULT_SETTINGS } from '/settings-store.mjs';
import {
  eventToVK, keyLocationOf, mouseButtonIdOf, mapPointerToTarget,
  SYSTEM_HOTKEYS, buildHotkeyMessages, encodeTextToKeyEvents
} from '/input.mjs';
import { DC_LABELS, applyBitrateLimit, gatherComplete, computeStatsDelta } from '/webrtc.mjs';
import { demoDevices, mockApi, startDemoDesktop, fillDemoHud } from '/demo.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DEMO = params.get('demo') === '1';
const DIAG = params.get('diag') === '1';

const QUALITY = {
  smooth:   { label: '流畅', width: 1280, height: 720,  fps: 30 },
  balanced: { label: '均衡', width: 1920, height: 1080, fps: 30 },
  hd:       { label: '高清', width: 1920, height: 1080, fps: 60 },
  original: { label: '原画', width: 2560, height: 1440, fps: 60 }
};

// ---------------- state ----------------
let devices = [];
let selectedDevice = null;
let selfDeviceId = '';
let navMode = 'detail'; // 'detail' | 'all' | 'guide'
let qualityPreset = 'balanced', activeQualityKey = 'balanced', qualityDirty = false;
let view = { fit: 'contain', zoom: 100, panX: 0, panY: 0 };
let privacyEnabled = false, kbdPaused = false, pseudoFull = false, immersiveClean = false;
let pc = null, dcs = {}, session = null, connecting = false, targetSize = { w: 1920, h: 1080 };
let pendingInput = [], userId = '', userName = 'PC Controller';
let sessionStartAt = 0, timerInterval = null, statsTimer = null, prevStats = null, idleTimer = null;
let gotConnId = false, diagTick = 0, lastSessionConnId = '', disconnecting = false;
let connectEpoch = 0, activeConnectAbort = null;
let currentGatewayIp = '', failedGatewayIps = [], reconnectAttempts = 0;
let reconnectTimer = null, disconnectedGraceTimer = null;
const tracker = new InputTracker();
let userSettings = { ...DEFAULT_SETTINGS }, settingsSaveTimer = null;
let gatewayIpsFromServer = [];

const video = $('video'), stage = $('videoStage');

// ---------------- helpers ----------------
function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
let toastTimer = null;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

async function j(url, opts = {}) {
  if (DEMO) return mockApi(url, opts);
  const headers = { 'X-XDesk-Panel': '1', ...(opts.headers || {}) };
  if (opts.method === 'POST' && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }
  const r = await fetch(url, { ...opts, headers });
  return r.json();
}

function isPopoverOpen() {
  return $('hotkeyMenu').style.display !== 'none' || $('textSendBox').style.display !== 'none';
}
function closePopovers() {
  $('hotkeyMenu').style.display = 'none';
  $('textSendBox').style.display = 'none';
  $('btn-hotkeys').classList.remove('active');
  $('btn-send-text').classList.remove('active');
}

// ---------------- Status & Auto-config ----------------
async function refreshStatus() {
  try {
    const s = await j('/api/status');
    $('verTag').textContent = 'v' + s.version;
    gatewayIpsFromServer = Array.isArray(s.gatewayIps) ? s.gatewayIps : [];
    $('gatewayIpsInput').value = gatewayIpsFromServer.join(', ');
    $('apiBaseInput').value = s.apiBase || '';
    applyAuthUi(s);
    try { const me = await j('/api/self'); if (me && me.deviceId) selfDeviceId = me.deviceId; } catch {}
    return s;
  } catch {
    $('authText').textContent = '面板服务连接失败';
    $('authChip').className = 'auth-chip warn';
    return null;
  }
}
function applyAuthUi(s) {
  const chip = $('authChip'), badge = $('setAuthBadge');
  if (s.hasToken) {
    chip.className = 'auth-chip ok';
    $('authDot').className = 'dot g';
    $('authText').textContent = '令牌就绪' + (s.accountMasked ? ' · ' + s.accountMasked : '');
    badge.className = 'tag-ok'; badge.textContent = '已就绪';
  } else {
    chip.className = 'auth-chip warn';
    $('authDot').className = 'dot y';
    $('authText').textContent = s.tokenExpired ? '令牌已过期，点击重配' : '令牌未配置 · 点击自检';
    badge.className = 'tag-warn'; badge.textContent = '未配置';
  }
  $('setAuthInfo').textContent = s.hasToken
    ? `当前账号标识：${s.accountMasked || '已加载'}；过期或返回 401 时后端会自动重提并重试一次。`
    : '尚未获取到令牌。请打开并登录本机 WorkBuddy 桌面端后点击下方「一键自动配置」，或在下方手动粘贴 token。';
}
$('authChip').onclick = () => runAutoConfig(true);
$('qAutoToken').onclick = () => runAutoConfig(true);
$('btn-auto-config').onclick = () => runAutoConfig(true);

async function runAutoConfig(force = true) {
  const btn = $('btn-auto-config');
  btn.disabled = true;
  try {
    toast('正在从本机 WorkBuddy 桌面端提取令牌…');
    const r = await j('/api/auto-config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force }) });
    if (r.ok) {
      toast('令牌配置成功' + (r.accountMasked ? '（' + r.accountMasked + '）' : ''));
      applyAuthUi({ hasToken: true, accountMasked: r.accountMasked });
      $('manualToken').value = '';
      await loadDevices(true);
    } else {
      toast('自动配置失败：' + (r.error || '请确认 WorkBuddy 桌面端已登录'));
      await refreshStatus();
    }
  } catch (e) { toast('请求失败：' + e.message); }
  finally { btn.disabled = false; }
}

$('btn-save-token').onclick = async () => {
  const tok = $('manualToken').value.trim();
  if (!tok) { toast('请先粘贴 token'); return; }
  const r = await j('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: tok }) });
  if (r.ok) { $('manualToken').value = ''; toast('Token 已保存到本机配置文件'); await refreshStatus(); await loadDevices(true); }
  else toast('保存失败：' + (r.error || ''));
};

$('btn-save-net').onclick = async () => {
  const ips = $('gatewayIpsInput').value.split(',').map((s) => s.trim()).filter(Boolean);
  const apiBase = $('apiBaseInput').value.trim();
  const r = await j('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gatewayIps: ips, apiBase }) });
  if (r.ok) { toast('网关与接口设置已保存'); await refreshStatus(); }
  else toast('保存失败：' + (r.error || ''));
};

$('btn-apply-manual').onclick = async () => {
  const d = $('devId').value.trim();
  if (d) selectDevice(d, false);
  await j('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ defaultPeerDeviceId: $('peerId').value.trim() }) });
  toast('身份设置已应用');
};

// ---------------- Devices ----------------
async function loadDevices(silent = true) {
  try {
    const r = await j('/api/devices');
    if (r.error) {
      if (!silent) toast(r.error);
      return;
    }
    devices = r.devices || [];
    renderNavDevices();
    renderAllDevicesGrid();
    renderDetail();
    if (!selectedDevice) {
      const notSelf = (d) => d.deviceId !== selfDeviceId && $('peerId').value.trim() !== d.deviceId;
      const saved = userSettings.lastDeviceId ? devices.find((d) => d.deviceId === userSettings.lastDeviceId) : null;
      const first = saved
        || devices.find((d) => d.onlineFlag && Number(d.xdeskViewFlag) === 1 && d.deviceType === 'local' && notSelf(d))
        || devices.find((d) => d.onlineFlag && Number(d.xdeskViewFlag) === 1 && d.deviceType === 'local')
        || devices.find((d) => d.onlineFlag);
      if (first) selectDevice(first.deviceId, false);
    } else {
      selectedDevice = devices.find((d) => d.deviceId === selectedDevice.deviceId) || selectedDevice;
      renderDetail();
    }
  } catch (e) { if (!silent) toast('查询设备失败：' + e.message); }
}
$('btn-refresh').onclick = () => loadDevices(false).then(() => toast('设备列表已刷新'));
$('btn-reload-dev').onclick = () => loadDevices(false);
$('btn-all-refresh').onclick = () => loadDevices(false);

function renderNavDevices() {
  $('devCount').textContent = String(devices.length);
  $('switchDevText').textContent = `切换设备 (${devices.length})`;
  const wrap = $('navDevices'); wrap.innerHTML = '';
  for (const d of devices) {
    const div = document.createElement('div');
    const active = navMode === 'detail' && selectedDevice && selectedDevice.deviceId === d.deviceId;
    div.className = 'nav-item' + (active ? ' active' : '');
    const dotCls = d.onlineFlag ? 'dot g' : 'dot gray';
    const right = d.onlineFlag && Number(d.xdeskViewFlag) === 1 ? '' : `<span style="font-size:10px;color:${d.onlineFlag ? '#d97706' : '#b3b8c2'}">${d.onlineFlag ? '未授权' : ''}</span>`;
    div.innerHTML = `<span class="${dotCls}" style="margin-left:-2px"></span><span class="label" title="${escapeHtml(d.displayName || d.deviceId)}">${escapeHtml(d.displayName || d.deviceId)}</span>${right}`;
    div.onclick = () => selectDevice(d.deviceId, true);
    wrap.appendChild(div);
  }
}

function renderAllDevicesGrid() {
  const kw = ($('searchInput').value || '').trim().toLowerCase();
  const grid = $('deviceGrid'); grid.innerHTML = '';
  const list = devices.filter((d) => !kw || String(d.displayName || '').toLowerCase().includes(kw) || String(d.deviceId || '').toLowerCase().includes(kw));
  if (!list.length) {
    grid.innerHTML = `<div style="color:var(--text-3);padding:30px;background:#fff;border-radius:12px;border:1px dashed var(--border-strong);grid-column:1/-1;text-align:center">未找到匹配设备。请确认本机与目标机登录同一 WorkBuddy 账号且在线。</div>`;
    return;
  }
  list.forEach((d, i) => {
    const card = document.createElement('div');
    card.className = 'dev-card';
    const can = d.onlineFlag && Number(d.xdeskViewFlag) === 1;
    card.innerHTML = `
      <div class="dev-card-banner ${!d.onlineFlag ? 'off' : 'alt' + (i % 3 + 1)}">
        <span class="uu-status-pill ${d.onlineFlag ? '' : 'offline'}"><span class="dot" style="background:${d.onlineFlag ? 'var(--green-bright)' : '#98a2b3'}"></span>${d.onlineFlag ? '在线' : '离线'}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>
      </div>
      <div class="dev-card-body">
        <div style="min-width:0"><div class="dev-card-name">${escapeHtml(d.displayName || d.deviceId)}</div><div class="dev-card-sub">${can ? '可远控 · 已开启授权' : (d.onlineFlag ? '未开启远程连接' : '离线')}</div></div>
        <button class="uu-btn sm ${can ? 'primary' : ''}" ${can ? '' : 'disabled'}>进入桌面</button>
      </div>`;
    card.onclick = () => selectDevice(d.deviceId, false);
    card.querySelector('button').onclick = (e) => { e.stopPropagation(); selectDevice(d.deviceId, false); connectSession(); };
    grid.appendChild(card);
  });
}
$('searchInput').oninput = renderAllDevicesGrid;

function selectDevice(id, userInitiated) {
  const found = devices.find((x) => x.deviceId === id);
  if (found) selectedDevice = found;
  $('devId').value = id;
  if (userInitiated) persistSettings({ lastDeviceId: id });
  setNavMode('detail');
  renderNavDevices();
  renderDetail();
  if (userInitiated && found && found.onlineFlag && Number(found.xdeskViewFlag) !== 1) {
    toast('该设备未开启「允许远程连接」，请在目标机 WorkBuddy 桌面端设置中开启');
  }
}

function renderDetail() {
  const d = selectedDevice;
  const pill = $('detailPill');
  const btnEnter = $('btn-enter-desktop');
  if (!d) {
    pill.className = 'uu-status-pill offline';
    pill.innerHTML = '<span class="dot gray"></span>未选择';
    $('devTitle').textContent = '选择一台远程电脑';
    $('devMeta').textContent = '从左侧设备列表选择被控电脑。若列表为空，请先登录 WorkBuddy 桌面端并点击「令牌自检」。';
    btnEnter.disabled = true;
    return;
  }
  const can = d.onlineFlag && Number(d.xdeskViewFlag) === 1;
  pill.className = 'uu-status-pill' + (d.onlineFlag ? '' : ' offline');
  pill.innerHTML = `<span class="dot" style="background:${d.onlineFlag ? 'var(--green-bright)' : '#98a2b3'}"></span>${d.onlineFlag ? '在线' : '离线'}`;
  $('devTitle').textContent = d.displayName || d.deviceId;
  const idShort = String(d.deviceId || '');
  $('devMeta').innerHTML = `
    <span class="copy-id" title="点击复制完整 deviceId" id="copyDevId">ID: ${escapeHtml(idShort.length > 22 ? idShort.slice(0, 10) + '…' + idShort.slice(-6) : idShort)}</span>
    ${d.appVersion ? `<span>客户端 v${escapeHtml(d.appVersion)}</span>` : ''}
    ${can ? '<span class="tag-ok">已开启远程控制</span>' : (d.onlineFlag ? '<span class="tag-warn">未开启远程连接（xdeskViewFlag=0）</span>' : '<span class="tag-warn">设备当前离线</span>')}`;
  const copyEl = $('copyDevId');
  if (copyEl) copyEl.onclick = () => { navigator.clipboard?.writeText(idShort).then(() => toast('已复制设备 ID')).catch(() => {}); };
  btnEnter.disabled = !can;
  $('enterBtnText').textContent = can ? '进入桌面' : (d.onlineFlag ? '未开启远程权限' : '设备离线');
  $('heroSub').textContent = can ? '点击立即建立远程桌面连接 · 支持画质/缩放/防窥/组合键调节' : '请确认目标机在线，并在目标机 WorkBuddy「设置 → 设备连接」中开启允许远程连接';
  $('devId').value = d.deviceId;
}

function setNavMode(mode) {
  navMode = mode;
  $('detailView').style.display = mode === 'detail' ? '' : 'none';
  $('allDevicesView').style.display = mode === 'all' ? '' : 'none';
  $('guideView').style.display = mode === 'guide' ? '' : 'none';
  $('navAll').classList.toggle('active', mode === 'all');
  $('navGuide').classList.toggle('active', mode === 'guide');
  renderNavDevices();
}
$('navAll').onclick = () => setNavMode('all');
$('navGuide').onclick = () => setNavMode('guide');
$('btn-help-top').onclick = () => setNavMode('guide');
$('btn-switch-dev').onclick = () => setNavMode('all');
$('linkAllDevices').onclick = () => setNavMode('all');
$('navSettings').onclick = () => openDrawer('settings');
$('btn-settings-top').onclick = () => openDrawer('settings');
$('navQuality').onclick = () => openDrawer('quality');

// ---------------- Drawer ----------------
let drawerTab = 'quality';
function openDrawer(tab) {
  closePopovers();
  releaseAllRemoteInputs();
  drawerTab = tab || drawerTab;
  $('drawer').classList.add('open');
  $('drawerMask').classList.add('open');
  syncDrawerTabs();
  pokeChrome();
}
function closeDrawer() {
  $('drawer').classList.remove('open');
  $('drawerMask').classList.remove('open');
  pokeChrome();
}
function toggleDrawer() { $('drawer').classList.contains('open') ? closeDrawer() : openDrawer('quality'); }
function syncDrawerTabs() {
  document.querySelectorAll('#drawerTabs .drawer-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === drawerTab));
  document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + drawerTab));
}
document.querySelectorAll('#drawerTabs .drawer-tab').forEach((b) => (b.onclick = () => { drawerTab = b.dataset.tab; syncDrawerTabs(); }));
document.querySelectorAll('[data-open-tab]').forEach((b) => (b.addEventListener('click', (e) => { e.stopPropagation(); openDrawer(b.dataset.openTab); })));
$('btn-close-drawer').onclick = closeDrawer;
$('drawerMask').onclick = closeDrawer;
$('btn-ctrl-center').onclick = toggleDrawer;

// ---------------- Persistent user settings ----------------
function persistSettings(patch = {}) {
  userSettings = normalizeSettings({ ...userSettings, ...patch }, userSettings);
  try { localStorage.setItem('xdesk.settings.v1', JSON.stringify(userSettings)); } catch {}
  clearTimeout(settingsSaveTimer);
  settingsSaveTimer = setTimeout(() => {
    if (DEMO) return;
    j('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uiSettings: userSettings }) }).catch(() => {});
  }, 120);
}
function applyUserSettingsToUi() {
  setQuality(userSettings.qualityPreset, false);
  if (userSettings.maxBitrate !== undefined) $('maxBitrate').value = String(userSettings.maxBitrate);
  privacyEnabled = !!userSettings.privacyScreen;
  syncPrivacyUi();
  view.fit = userSettings.fit; view.zoom = userSettings.zoom; view.panX = 0; view.panY = 0;
  applyViewTransform();
  applyHudState(userSettings.hudEnabled);
  applyCursorStyle(userSettings.cursorStyle || 'default', false);
  tracker.setAllowKeyRepeat(!!userSettings.keyRepeat);
  $('swKeyRepeat').classList.toggle('on', !!userSettings.keyRepeat);
  $('swAutoReconnect').classList.toggle('on', userSettings.autoReconnect !== false);
}
function applyHudState(on) {
  document.body.classList.toggle('hud-off', !on);
  $('swHud').classList.toggle('on', !!on);
}

// ---------------- Quality & Display ----------------
function setQuality(key, save = true) {
  if (!QUALITY[key]) return;
  qualityPreset = key;
  document.querySelectorAll('#qCards .q-card').forEach((b) => b.classList.toggle('active', b.dataset.q === key));
  const q = QUALITY[key];
  $('chipQuality').textContent = `${q.label} · ${q.height}P ${q.fps}fps`;
  $('stripQuality').textContent = `${q.label} · ${q.width}×${q.height} @ ${q.fps}fps（已固定）`;
  $('capQuality').textContent = `${q.height}P·${q.fps}`;
  qualityDirty = !!(session && activeQualityKey !== key);
  syncReconnectBtn();
  if (save) {
    persistSettings({ qualityPreset: key });
    toast(`画质已固定为「${q.label} ${q.width}×${q.height}@${q.fps}」${session ? '（当前会话点「重连以应用」即可切换）' : '，后续连接自动使用'}`);
  }
}
function syncReconnectBtn() {
  const btn = $('btn-reconnect-q');
  if (session) {
    btn.disabled = !qualityDirty && !pc;
    btn.textContent = qualityDirty ? '重连以应用新画质' : '重新连接当前会话';
  } else {
    btn.disabled = !selectedDevice || !(selectedDevice.onlineFlag && Number(selectedDevice.xdeskViewFlag) === 1);
    btn.textContent = '连接并应用此画质';
  }
}
document.querySelectorAll('#qCards .q-card').forEach((b) => (b.onclick = () => {
  setQuality(b.dataset.q);
  if (session && qualityDirty) toast('画质已切换为「' + QUALITY[qualityPreset].label + '」，点击「重连以应用新画质」生效');
}));
$('btn-reconnect-q').onclick = () => connectSession({ force: true });
$('maxBitrate').onchange = (e) => { persistSettings({ maxBitrate: Number(e.target.value) || 0 }); if (session) toast('码率上限已保存，重连拉流时生效'); };

function setFit(fit) {
  view.fit = fit; view.zoom = 100; view.panX = 0; view.panY = 0;
  applyViewTransform();
  persistSettings({ fit, zoom: 100 });
}
document.querySelectorAll('#fitSeg button').forEach((b) => (b.onclick = () => setFit(b.dataset.fit)));

function applyCursorStyle(style, save = true) {
  if (!['default', 'crosshair', 'none'].includes(style)) style = 'default';
  document.body.classList.toggle('cur-crosshair', style === 'crosshair');
  document.body.classList.toggle('cur-none', style === 'none');
  document.querySelectorAll('#cursorSeg button').forEach((b) => b.classList.toggle('active', b.dataset.cur === style));
  if (save) persistSettings({ cursorStyle: style });
}
document.querySelectorAll('#cursorSeg button').forEach((b) => (b.onclick = () => applyCursorStyle(b.dataset.cur)));

let hintTimer = null;
function showSessionHintBriefly() {
  const el = $('sessHint');
  if (!el) return;
  el.classList.remove('hint-fade');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => el.classList.add('hint-fade'), 5000);
}
$('video').addEventListener('pointerdown', () => {
  const el = $('sessHint');
  if (el) { clearTimeout(hintTimer); el.classList.add('hint-fade'); }
});
$('zoomRange').oninput = (e) => { view.zoom = Number(e.target.value); applyViewTransform(); };
$('zoomRange').onchange = (e) => { persistSettings({ zoom: Number(e.target.value) }); };
$('btn-zoom-reset').onclick = () => { view = { fit: view.fit, zoom: 100, panX: 0, panY: 0 }; applyViewTransform(); persistSettings({ zoom: 100 }); };

function applyViewTransform() {
  const z = view.zoom / 100;
  document.querySelectorAll('#fitSeg button').forEach((b) => b.classList.toggle('active', b.dataset.fit === view.fit));
  $('videoBox').style.transform = `translate(${view.panX}px, ${view.panY}px) scale(${z})`;
  $('video').style.objectFit = view.fit === '100%' ? 'none' : view.fit;
  $('zoomLabel').textContent = view.zoom + '%';
  $('zoomRange').value = String(Math.min(200, Math.max(50, view.zoom)));
  const names = { contain: '适应窗口', cover: '铺满裁切', '100%': '原始像素' };
  $('stripDisplay').textContent = `${names[view.fit] || '适应窗口'} · ${view.zoom}%`;
}

$('swHud').onclick = () => {
  const nextOn = document.body.classList.contains('hud-off');
  applyHudState(nextOn);
  persistSettings({ hudEnabled: nextOn });
};
$('swKeyRepeat').onclick = () => {
  const next = !userSettings.keyRepeat;
  tracker.setAllowKeyRepeat(next);
  $('swKeyRepeat').classList.toggle('on', next);
  persistSettings({ keyRepeat: next });
  toast(next ? '已开启非修饰键长按连发' : '已关闭长按连发（防重复按键）');
};
$('swAutoReconnect').onclick = () => {
  const next = userSettings.autoReconnect === false;
  $('swAutoReconnect').classList.toggle('on', next);
  persistSettings({ autoReconnect: next });
  toast(next ? '已开启断线自动切换边缘节点重连' : '已关闭自动重连');
};
function toggleSound() {
  const v = $('video'); v.muted = !v.muted;
  $('swSound').classList.toggle('on', !v.muted);
  $('btn-sound-cap').textContent = v.muted ? '声音关' : '声音开';
  $('btn-sound-cap').classList.toggle('active', !v.muted);
}
$('swSound').onclick = toggleSound;
$('btn-sound-cap').onclick = toggleSound;

function togglePrivacy() {
  privacyEnabled = !privacyEnabled;
  persistSettings({ privacyScreen: privacyEnabled });
  syncPrivacyUi();
  if (session && !DEMO) {
    sendCtl({ controlSettingsMsg: { privacyScreenEnabled: privacyEnabled } });
  }
  if (privacyEnabled) {
    toast('隐私屏已开启并固定保存：远端会黑屏保护，本端也可能看到黑/暗画面。点顶部黄色「隐私屏:开」可关闭');
  } else {
    toast('隐私屏已关闭并固定保存' + (session ? '，已实时下发关闭指令' : ''));
  }
}
function syncPrivacyUi() {
  const btn = $('btn-toggle-privacy');
  btn.classList.toggle('privacy-on', privacyEnabled);
  btn.textContent = privacyEnabled ? '隐私屏:开' : '隐私屏';
  $('qPrivacyLabel').textContent = privacyEnabled ? '隐私屏:开' : '隐私屏';
  $('qPrivacy').style.outline = privacyEnabled ? '2px solid #f59e0b' : 'none';
  const hb = $('privacyHomeBanner');
  if (hb) hb.style.display = privacyEnabled ? '' : 'none';
}
$('privacyHomeBanner').onclick = togglePrivacy;
$('qPrivacy').onclick = togglePrivacy;
$('btn-toggle-privacy').onclick = togglePrivacy;

function syncPauseUi() {
  $('btn-toggle-kbd').textContent = (kbdPaused ? '恢复' : '暂停') + '键鼠发送（快捷键 Ctrl+Esc）';
  $('inputStateText').textContent = kbdPaused ? '键鼠发送已暂停，所有输入留在本机。' : '键鼠未暂停，焦点在画面时输入发送到远端。';
  const pb = $('btn-pause-input');
  pb.textContent = kbdPaused ? '恢复输入' : '暂停输入';
  pb.classList.toggle('active', kbdPaused);
}
function toggleKbdPaused(force) {
  const next = typeof force === 'boolean' ? force : !kbdPaused;
  if (next) {
    releaseAllRemoteInputs();
    kbdPaused = true;
  } else {
    kbdPaused = false;
  }
  syncPauseUi();
  toast(kbdPaused ? '键鼠输入已暂停（已释放远端全部按键）' : '键鼠输入已恢复发送至远端');
}
$('btn-pause-input').onclick = () => toggleKbdPaused();
$('btn-toggle-kbd').onclick = () => toggleKbdPaused();

// ---------------- Hotkeys & Quick Text Sender ----------------
$('btn-hotkeys').onclick = (e) => {
  e.stopPropagation();
  const menu = $('hotkeyMenu');
  const open = menu.style.display === 'none';
  closePopovers();
  if (open) {
    releaseAllRemoteInputs();
    menu.style.display = 'grid';
    $('btn-hotkeys').classList.add('active');
    pokeChrome();
  }
};
document.querySelectorAll('#hotkeyMenu .hotkey-item').forEach((btn) => {
  btn.onclick = (e) => {
    e.stopPropagation();
    const key = btn.dataset.hotkey;
    const hk = SYSTEM_HOTKEYS[key];
    if (!hk) return;
    const msgs = buildHotkeyMessages(hk.vks);
    for (const m of msgs) sendCtl(m, true);
    closePopovers();
    toast(`已发送组合键：${hk.label}`);
  };
});

$('btn-send-text').onclick = (e) => {
  e.stopPropagation();
  const box = $('textSendBox');
  const open = box.style.display === 'none';
  closePopovers();
  if (open) {
    releaseAllRemoteInputs();
    box.style.display = 'block';
    $('btn-send-text').classList.add('active');
    pokeChrome();
    setTimeout(() => $('textSendInput').focus(), 0);
  }
};
$('btn-send-text-close').onclick = (e) => { e.stopPropagation(); closePopovers(); };
function sendQuickText() {
  const txt = $('textSendInput').value;
  if (!txt) { toast('请输入要发送的 ASCII 文本'); return; }
  const { messages, skippedCount } = encodeTextToKeyEvents(txt);
  for (const m of messages) sendCtl(m, true);
  $('textSendInput').value = '';
  closePopovers();
  if (skippedCount > 0) toast(`已发送文本（跳过 ${skippedCount} 个非 ASCII 字符，中文请切远端输入法）`);
  else toast('已发送文本到远端');
}
$('btn-send-text-go').onclick = (e) => { e.stopPropagation(); sendQuickText(); };
$('textSendInput').addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); sendQuickText(); }
  else if (e.key === 'Escape') { e.preventDefault(); closePopovers(); }
});
document.addEventListener('click', (e) => {
  if (!isPopoverOpen()) return;
  if (!e.target.closest('#hotkeyMenu, #textSendBox, #btn-hotkeys, #btn-send-text')) closePopovers();
});

$('btn-enter-desktop').onclick = () => connectSession();
$('qConnect').onclick = () => connectSession();
$('qHighQ').onclick = () => { setQuality('hd'); toast('已切换为「高清 1080P 60fps」，正在连接…'); connectSession(); };
$('qSmooth').onclick = () => {
  setQuality('smooth', false);
  $('maxBitrate').value = '4000';
  persistSettings({ qualityPreset: 'smooth', maxBitrate: 4000 });
  toast('已切换并固定弱网流畅模式（720p30 + 4Mbps 上限）');
};
$('qPrivacy').ondblclick = () => connectSession();
$('qFullConnect').onclick = async () => {
  setPseudoFull(true);
  if (!session) await connectSession();
};

// ---------------- Fullscreen & Immersive Clean Mode ----------------
function isFull() { return !!document.fullscreenElement || pseudoFull; }
function setPseudoFull(on) {
  pseudoFull = on;
  $('sessionApp').style.position = on ? 'fixed' : '';
  $('sessionApp').style.inset = on ? '0' : '';
  if (on) toast('已进入沉浸全屏（Esc 退出）');
}
async function toggleFullscreen() {
  if (document.fullscreenElement) {
    try { await document.exitFullscreen(); } catch {}
    return;
  }
  if (pseudoFull) { setPseudoFull(false); return; }
  if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
    try { await document.documentElement.requestFullscreen(); pokeChrome(); return; } catch { /* fallback */ }
  }
  setPseudoFull(true);
}
function toggleImmersiveClean() {
  immersiveClean = !immersiveClean;
  document.body.classList.toggle('immersive-clean', immersiveClean);
  $('btn-drawer-fill').classList.toggle('primary', immersiveClean);
  if (immersiveClean) {
    closeDrawer();
    document.body.classList.add('chrome-idle');
    toast('已进入沉浸无栏模式（鼠标移至顶部边缘唤出工具栏，再点一次恢复）');
  } else {
    pokeChrome();
    toast('已退出沉浸无栏模式');
  }
}
$('btn-full-cap').onclick = toggleFullscreen;
$('btn-drawer-full').onclick = toggleFullscreen;
$('btn-drawer-fill').onclick = toggleImmersiveClean;
document.addEventListener('fullscreenchange', () => { pokeChrome(); });
window.addEventListener('resize', applyViewTransform);

// ---------------- Session connection ----------------
async function ensurePeer() {
  let peer = $('peerId').value.trim();
  if (peer) return peer;
  const r = await j('/api/self');
  peer = r.deviceId;
  if (!peer) throw new Error('无法确定控制端设备 ID，请登录 WorkBuddy 桌面端或手动指定');
  return peer;
}

function setSessionOverlay(visible, title, sub, isError = false, showRetry = false) {
  const ov = $('sessOverlay');
  ov.classList.toggle('hidden', !visible);
  $('ovSpinner').style.display = isError ? 'none' : '';
  if (title) $('ovTitle').textContent = title;
  if (sub) $('ovSub').textContent = sub;
  $('btn-ov-back').style.display = isError ? '' : 'none';
  $('btn-ov-retry').style.display = (isError && showRetry) ? '' : 'none';
  $('btn-ov-cancel').textContent = isError ? '关闭' : '取消并断开';
}
$('btn-ov-cancel').onclick = () => disconnectSession();
$('btn-ov-back').onclick = () => disconnectSession();
$('btn-ov-retry').onclick = () => {
  failedGatewayIps = [];
  reconnectAttempts = 0;
  connectSession({ force: true });
};

function enterSessionUI() {
  document.body.classList.add('mode-session');
  document.body.classList.remove('chrome-idle');
  closeDrawer();
  closePopovers();
  const name = selectedDevice ? (selectedDevice.displayName || selectedDevice.deviceId) : ($('devId').value || '远程电脑');
  $('capDevName').textContent = name;
  setControlQualityBadge();
  applyViewTransform();
  sessionStartAt = Date.now();
  clearInterval(timerInterval);
  timerInterval = setInterval(updateTimer, 1000);
  updateTimer();
  pokeChrome();
  showSessionHintBriefly();
}
function setControlQualityBadge() {
  const q = QUALITY[activeQualityKey] || QUALITY.balanced;
  $('capQuality').textContent = `${q.height}P·${q.fps}`;
}
function updateTimer() {
  if (!sessionStartAt) return;
  const s = Math.max(0, Math.floor((Date.now() - sessionStartAt) / 1000));
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  $('sessTimer').textContent = `${h}:${m}:${sec}`;
}

async function connectSession(opts = {}) {
  if (connecting && !opts.force && !opts.isAutoReconnect) return;
  const deviceId = (selectedDevice && selectedDevice.deviceId) || $('devId').value.trim();
  if (!deviceId) { toast('请先选择一台被控电脑'); return; }
  if (selectedDevice && !(selectedDevice.onlineFlag && Number(selectedDevice.xdeskViewFlag) === 1)) {
    toast('该设备当前离线或未开启「允许远程连接」'); return;
  }

  clearTimeout(reconnectTimer);
  clearTimeout(disconnectedGraceTimer);
  if (!opts.isAutoReconnect) {
    failedGatewayIps = [];
    reconnectAttempts = 0;
  }

  if (activeConnectAbort) { activeConnectAbort.abort(); activeConnectAbort = null; }
  const myEpoch = ++connectEpoch;
  const abortCtrl = new AbortController();
  activeConnectAbort = abortCtrl;

  enterSessionUI();
  setSessionOverlay(true, '正在进入桌面…', '正在建立会话（pushtoken → alloc → urlsign）');

  if (DEMO) {
    await new Promise((r) => setTimeout(r, 350));
    if (myEpoch !== connectEpoch || abortCtrl.signal.aborted) return;
    session = { connId: 'demo-conn-001', peerDeviceId: 'demo-local-device-0001', deviceId, quality: QUALITY[qualityPreset] };
    activeQualityKey = qualityPreset; qualityDirty = false; syncReconnectBtn(); setControlQualityBadge();
    startDemoDesktop($('demoDesktop'), () => DEMO && document.body.classList.contains('mode-session'));
    $('demoDesktop').style.display = 'block';
    setSessionOverlay(false);
    fillDemoHud($, () => DEMO && document.body.classList.contains('mode-session'));
    return;
  }

  connecting = true;
  try {
    if (session) {
      const oldConnId = lastSessionConnId || session.connId || undefined;
      try {
        await j('/api/remote/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ connId: oldConnId }),
          signal: abortCtrl.signal
        });
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
      if (myEpoch !== connectEpoch || abortCtrl.signal.aborted) return;
    }
    closePc();

    const peer = await ensurePeer();
    if (myEpoch !== connectEpoch || abortCtrl.signal.aborted) return;
    const q = QUALITY[qualityPreset];
    const p = await j('/api/remote/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId,
        peerDeviceId: peer,
        targetName: selectedDevice ? selectedDevice.displayName : deviceId,
        quality: { preset: qualityPreset, width: q.width, height: q.height, fps: q.fps }
      }),
      signal: abortCtrl.signal
    });
    if (myEpoch !== connectEpoch || abortCtrl.signal.aborted) return;
    if (p.error) {
      toast('连接失败：' + p.error);
      setSessionOverlay(true, '无法建立会话', p.error, true, true);
      return;
    }
    session = p.session;
    lastSessionConnId = session.connId || '';
    gatewayIpsFromServer = Array.isArray(p.gatewayIps) ? p.gatewayIps : [];
    userId = session.userId || ''; userName = session.userName || 'PC Controller';
    activeQualityKey = qualityPreset; qualityDirty = false; syncReconnectBtn(); setControlQualityBadge();

    setSessionOverlay(true, '正在拉取实时画面…', 'WebRTC pullstream · DNS 自动选路并协商 ICE/DTLS 加密通道');
    await startWebrtc(gatewayIpsFromServer, myEpoch, abortCtrl, { excludeGatewayIps: failedGatewayIps });
  } catch (e) {
    if ((e && e.name === 'AbortError') || myEpoch !== connectEpoch) return;
    toast('连接异常：' + e.message);
    setSessionOverlay(true, '连接异常', e.message, true, true);
  } finally {
    if (activeConnectAbort === abortCtrl) activeConnectAbort = null;
    if (myEpoch === connectEpoch) connecting = false;
  }
}

async function disconnectSession() {
  if (disconnecting) return;
  disconnecting = true;
  clearTimeout(reconnectTimer); reconnectTimer = null;
  clearTimeout(disconnectedGraceTimer); disconnectedGraceTimer = null;
  connectEpoch++;
  if (activeConnectAbort) { activeConnectAbort.abort(); activeConnectAbort = null; }
  connecting = false;

  const wasInSession = document.body.classList.contains('mode-session');
  const stoppedConnId = lastSessionConnId;
  closePopovers();
  releaseAllRemoteInputs();
  try { await new Promise((r) => setTimeout(r, 120)); } catch {}
  closePc();
  const hadSession = !!session;
  session = null; lastSessionConnId = ''; currentGatewayIp = '';
  failedGatewayIps = []; reconnectAttempts = 0;
  qualityDirty = false; syncReconnectBtn(); setQuality(qualityPreset, false);
  clearInterval(timerInterval);
  $('sessTimer').textContent = '00:00:00';
  setPseudoFull(false);
  immersiveClean = false;
  document.body.classList.remove('immersive-clean');
  $('btn-drawer-fill').classList.remove('primary');
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  if (hadSession && !DEMO) {
    try { await j('/api/remote/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connId: stoppedConnId || undefined }) }); } catch {}
  }
  document.body.classList.remove('mode-session');
  $('demoDesktop').style.display = 'none';
  closeDrawer();
  disconnecting = false;
  if (wasInSession) { toast('已断开远控连接'); loadDevices(true); }
}
$('btn-disconnect').onclick = disconnectSession;
window.addEventListener('beforeunload', () => {
  if (session && !DEMO && lastSessionConnId) {
    try { navigator.sendBeacon('/api/remote/stop', new Blob([JSON.stringify({ connId: lastSessionConnId })], { type: 'application/json' })); } catch {}
  }
});

// ---------------- WebRTC ----------------
function handleMediaFailure(epoch) {
  if (disconnecting || epoch !== connectEpoch) return;
  if (currentGatewayIp && !failedGatewayIps.includes(currentGatewayIp)) {
    failedGatewayIps.push(currentGatewayIp);
  }
  if (!DEMO && userSettings.autoReconnect !== false && reconnectAttempts < 2 && session) {
    reconnectAttempts++;
    setSessionOverlay(true, '媒体通道中断', `正在切换边缘节点重连（第 ${reconnectAttempts}/2 次）…`);
    clearTimeout(reconnectTimer);
    const retryEpoch = epoch;
    reconnectTimer = setTimeout(() => {
      if (retryEpoch !== connectEpoch || disconnecting || !session) return;
      const abortCtrl = new AbortController();
      activeConnectAbort = abortCtrl;
      startWebrtc(gatewayIpsFromServer, retryEpoch, abortCtrl, { excludeGatewayIps: [...failedGatewayIps] })
        .catch((e) => {
          if ((e && e.name === 'AbortError') || retryEpoch !== connectEpoch) return;
          setSessionOverlay(true, '重连失败', e.message, true, true);
        })
        .finally(() => {
          if (activeConnectAbort === abortCtrl) activeConnectAbort = null;
        });
    }, 1200);
    return;
  }
  setSessionOverlay(true, '媒体通道连接失败', '可能是媒体边缘节点当前网络不可达。可点击「立即重试」，或在「设置」中指定可用网关 IP（gatewayIps）。', true, true);
}

async function startWebrtc(gatewayIps, myEpoch, abortCtrl, { excludeGatewayIps = [] } = {}) {
  closePc();
  const maxKbps = Number($('maxBitrate').value) || 0;
  const thisPc = new RTCPeerConnection({ iceServers: [] });
  pc = thisPc;
  thisPc.addTransceiver('video', { direction: 'recvonly' });
  thisPc.addTransceiver('audio', { direction: 'recvonly' });
  dcs = {};
  for (const l of DC_LABELS) {
    const dc = thisPc.createDataChannel(l, { ordered: true });
    dcs[l] = dc;
    dc.onmessage = (e) => onDataChannel(l, e.data);
  }
  thisPc.ontrack = (e) => {
    if (pc !== thisPc) return;
    if (!video.srcObject) video.srcObject = new MediaStream();
    if (!video.srcObject.getTracks().some((t) => t.id === e.track.id)) video.srcObject.addTrack(e.track);
    video.play().catch(() => {});
    $('demoDesktop').style.display = 'none';
    setSessionOverlay(false);
    applyViewTransform();
  };
  thisPc.onconnectionstatechange = () => {
    if (pc !== thisPc || myEpoch !== connectEpoch || disconnecting) return;
    const st = thisPc.connectionState;
    if (st === 'connected') {
      reconnectAttempts = 0;
      clearTimeout(disconnectedGraceTimer);
      disconnectedGraceTimer = null;
      setSessionOverlay(false);
    } else if (st === 'disconnected') {
      clearTimeout(disconnectedGraceTimer);
      disconnectedGraceTimer = setTimeout(() => {
        if (pc === thisPc && !disconnecting && (thisPc.connectionState === 'disconnected' || thisPc.connectionState === 'failed')) {
          handleMediaFailure(myEpoch);
        }
      }, 5000);
    } else if (st === 'failed') {
      clearTimeout(disconnectedGraceTimer);
      disconnectedGraceTimer = null;
      handleMediaFailure(myEpoch);
    }
  };
  const offer = await thisPc.createOffer();
  if (myEpoch !== connectEpoch || (abortCtrl && abortCtrl.signal.aborted)) return;
  const sdp = applyBitrateLimit(offer.sdp, maxKbps);
  await thisPc.setLocalDescription({ type: offer.type, sdp });
  await gatherComplete(thisPc);
  if (myEpoch !== connectEpoch || (abortCtrl && abortCtrl.signal.aborted)) return;

  const r = await j('/api/remote/pull', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      offerSdp: thisPc.localDescription.sdp,
      offerType: 'offer',
      gatewayIps,
      excludeGatewayIps
    }),
    signal: abortCtrl ? abortCtrl.signal : undefined
  });
  if (myEpoch !== connectEpoch || (abortCtrl && abortCtrl.signal.aborted)) return;
  if (r.error) {
    setSessionOverlay(true, '拉流失败', r.error, true, true);
    return;
  }
  currentGatewayIp = r.gatewayIp || '';
  await thisPc.setRemoteDescription({ type: r.type || 'answer', sdp: r.sdp });
  prevStats = null;
  clearInterval(statsTimer);
  statsTimer = setInterval(pollStats, 1000);
  pokeChrome();
}

function closePc() {
  clearTimeout(disconnectedGraceTimer); disconnectedGraceTimer = null;
  clearInterval(statsTimer); statsTimer = null; prevStats = null; gotConnId = false; diagTick = 0;
  pendingInput.length = 0;
  tracker.keys.clear(); tracker.buttons.clear();
  if (pc) {
    const old = pc; pc = null;
    try { old.onconnectionstatechange = null; old.ontrack = null; old.close(); } catch {}
  }
  video.srcObject = null;
  dcs = {};
}

function onDataChannel(label, data) {
  if (typeof data === 'string') return;
  if (label !== 'protobuf') return;
  let msg;
  try { msg = decodeInputMessage(new Uint8Array(data)); } catch { return; }
  if (msg.jpMsg && msg.jpMsg.action === JpAction.CONN_ID) {
    gotConnId = true;
    const cu = { userId, userName, deviceId: session && session.peerDeviceId, deviceName: 'WorkBuddy PC Controller' };
    sendCtl({ jpMsg: { action: JpAction.CONN_ID_ACK, connIdAck: msg.jpMsg.connIdData } });
    sendCtl({
      negotiateMsg: {
        version: 1, type: NegotiateType.XDESK, startPbVersion: 1,
        xdeskVersion: { version: 1, xdeskVersion: '1.0.0', capabilityWord: { capabilityWord: 3 } },
        controlUserMsg: cu,
        controlSettingsMsg: { privacyScreenEnabled: privacyEnabled }
      }
    });
    sendCtl({ controlUserMsg: cu });
    sendCtl({ controlSettingsMsg: { privacyScreenEnabled: privacyEnabled } });
    const pend = pendingInput.splice(0);
    for (const b of pend) sendCtl(b);
  }
}
function sendCtl(body, bypassQueue = false) {
  if (DEMO) return;
  const dc = dcs['protobuf'];
  if (!dc || dc.readyState !== 'open') {
    if (!bypassQueue && session && pendingInput.length < 60) pendingInput.push(body);
    return;
  }
  try { dc.send(encodeInputMessage(body)); } catch { /* ignore transient send errors */ }
}
function releaseAllRemoteInputs() {
  const msgs = tracker.releaseAll();
  pendingInput.length = 0;
  for (const m of msgs) sendCtl(m, true);
}

// ---------------- Stats / Latency ----------------
function clsForRtt(v) { return v < 40 ? 'ok' : v < 90 ? 'mid' : 'bad'; }
function fmtBitrate(kbps) { return kbps >= 1000 ? (kbps / 1000).toFixed(2) + ' Mbps' : Math.round(kbps) + ' kbps'; }

async function pollStats() {
  if (!pc || pc.connectionState === 'closed') return;
  let report;
  try { report = await pc.getStats(); } catch { return; }
  let inbound = null, pair = null, remoteIn = null;
  report.forEach((s) => {
    if (s.type === 'inbound-rtp' && (s.kind === 'video' || s.mediaType === 'video')) inbound = s;
    if (s.type === 'candidate-pair' && s.state === 'succeeded' && s.currentRoundTripTime != null) {
      if (!pair || s.nominated) pair = s;
    }
    if (s.type === 'remote-inbound-rtp' && (s.kind === 'video' || s.mediaType === 'video')) remoteIn = s;
  });
  const st = computeStatsDelta(inbound, pair, remoteIn, prevStats, performance.now(), {
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight
  });
  prevStats = st.nextPrev;
  if (st.width && st.height) $('hRes').textContent = `${st.width}×${st.height}`;
  if (st.rtt != null) {
    const r = Math.round(st.rtt);
    const tr = $('topRtt'); tr.textContent = r + ' ms'; tr.className = clsForRtt(r);
    $('hRtt').textContent = r + ' ms';
    $('hLat').textContent = st.estLat + ' ms';
  }
  $('topFps').textContent = (st.fps != null ? Math.round(st.fps) : '--') + ' fps';
  $('hFps').textContent = st.fps != null ? String(Math.round(st.fps)) : '--';
  $('hBr').textContent = st.kbps != null ? fmtBitrate(st.kbps) : '--';
  $('hJit').textContent = st.jit != null ? st.jit.toFixed(1) + ' ms' : '--';
  $('hLoss').textContent = st.lossPct != null ? st.lossPct.toFixed(2) + '%' : '--';

  if (!DIAG || DEMO || (++diagTick % 3 !== 0 && diagTick !== 1)) return;
  const codecStat = inbound && inbound.codecId ? report.get(inbound.codecId) : null;
  const protoDc = dcs['protobuf'];
  try {
    j('/api/diag', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pcState: pc.connectionState,
        iceState: pc.iceConnectionState,
        codec: codecStat ? String(codecStat.mimeType || '') : '',
        fmtp: codecStat && codecStat.sdpFmtpLine ? String(codecStat.sdpFmtpLine).slice(0, 80) : '',
        pkts: inbound ? (inbound.packetsReceived || 0) : 0,
        lost: inbound ? (inbound.packetsLost || 0) : 0,
        bytes: inbound ? (inbound.bytesReceived || 0) : 0,
        framesRecv: inbound ? (inbound.framesReceived || 0) : 0,
        framesDec: inbound ? (inbound.framesDecoded || 0) : 0,
        keyFrames: inbound ? (inbound.keyFramesDecoded || 0) : 0,
        dropped: inbound ? (inbound.framesDropped || 0) : 0,
        decoder: inbound && inbound.decoderImplementation ? String(inbound.decoderImplementation) : '',
        vw: video.videoWidth || 0, vh: video.videoHeight || 0, curTime: Number((video.currentTime || 0).toFixed(2)),
        readyState: video.readyState || 0,
        protoDc: protoDc ? protoDc.readyState : 'none',
        dcOpenCount: Object.values(dcs).filter((d) => d.readyState === 'open').length,
        gotConnId, privacyEnabled
      })
    }).catch(() => {});
  } catch {}
}

// ---------------- Input mapping (letterbox, zoom & IME aware) ----------------
function videoParams() {
  return {
    rect: video.getBoundingClientRect(),
    offsetWidth: video.offsetWidth,
    videoWidth: video.videoWidth || targetSize.w,
    videoHeight: video.videoHeight || targetSize.h,
    fit: view.fit
  };
}
video.addEventListener('loadedmetadata', () => {
  if (video.videoWidth) targetSize = { w: video.videoWidth, h: video.videoHeight };
  applyViewTransform();
});
stage.addEventListener('contextmenu', (e) => e.preventDefault());

let panDrag = null, moveQueued = null, moveScheduled = false;
video.addEventListener('pointerdown', (e) => {
  if (e.button === 1) {
    e.preventDefault();
    panDrag = { x: e.clientX, y: e.clientY, px: view.panX, py: view.panY };
    try { video.setPointerCapture(e.pointerId); } catch {}
    return;
  }
  if (kbdPaused) return;
  const btnId = mouseButtonIdOf(e.button);
  if (btnId === null) return;
  const p = mapPointerToTarget(e.clientX, e.clientY, videoParams());
  if (!p) return;
  e.preventDefault();
  try { video.setPointerCapture(e.pointerId); } catch {}
  const m = tracker.mouseDown(btnId, p.x, p.y);
  if (m) sendCtl(m);
});
video.addEventListener('pointermove', (e) => {
  if (panDrag) {
    view.panX = panDrag.px + (e.clientX - panDrag.x);
    view.panY = panDrag.py + (e.clientY - panDrag.y);
    applyViewTransform();
    return;
  }
  moveQueued = { clientX: e.clientX, clientY: e.clientY };
  if (moveScheduled) return;
  moveScheduled = true;
  requestAnimationFrame(() => {
    moveScheduled = false;
    if (!moveQueued || kbdPaused) return;
    const p = mapPointerToTarget(moveQueued.clientX, moveQueued.clientY, videoParams());
    if (!p) return;
    tracker.setPos(p.x, p.y);
    sendCtl({ mouseMsg: { action: MouseAction.MOUSE_MOVE, moveData: { x: p.x, y: p.y } } });
  });
});
window.addEventListener('pointerup', (e) => {
  if (panDrag) { panDrag = null; return; }
  const btnId = mouseButtonIdOf(e.button);
  if (btnId === null) return;
  const m = tracker.mouseUp(btnId, undefined, undefined);
  if (m) sendCtl(m, true);
}, true);
video.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey) {
    view.zoom = Math.max(50, Math.min(200, view.zoom + (e.deltaY < 0 ? 10 : -10)));
    applyViewTransform();
    persistSettings({ zoom: view.zoom });
    return;
  }
  if (kbdPaused) return;
  const p = mapPointerToTarget(e.clientX, e.clientY, videoParams());
  if (!p) return;
  const d = e.deltaY < 0 ? 120 : -120;
  sendCtl({ mouseMsg: { action: e.shiftKey ? MouseAction.HORIZONTAL_WHEEL : MouseAction.VERTICAL_WHEEL, wheelData: { wheelDelta: d, x: p.x, y: p.y } } });
}, { passive: false });

document.addEventListener('click', (e) => {
  const b = e.target && e.target.closest && e.target.closest('#topCapsule button, #drawer button, #hotkeyMenu button');
  if (b) b.blur();
}, true);

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.altKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); releaseAllRemoteInputs(); toggleFullscreen(); return; }
  if (e.ctrlKey && e.key === 'Escape') { e.preventDefault(); if (document.body.classList.contains('mode-session')) toggleKbdPaused(); return; }
  if (e.key === 'Escape' && e.shiftKey) { e.preventDefault(); if (document.body.classList.contains('mode-session')) disconnectSession(); return; }
  if (e.key === 'Escape' && isPopoverOpen()) { e.preventDefault(); closePopovers(); return; }
  if (e.key === 'Escape' && isFull()) { e.preventDefault(); releaseAllRemoteInputs(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else setPseudoFull(false); return; }
  if (e.key === 'Escape' && $('drawer').classList.contains('open')) { e.preventDefault(); releaseAllRemoteInputs(); closeDrawer(); return; }
  if (!document.body.classList.contains('mode-session') || kbdPaused) return;
  if ($('drawer').classList.contains('open') || isPopoverOpen()) return;
  const inField = e.target && e.target.closest && e.target.closest('input, select, textarea, button');
  if (inField) return;
  if (e.isComposing || e.key === 'Process' || e.keyCode === 229) return;
  const vk = eventToVK(e);
  if (!vk) return;
  e.preventDefault();
  const m = tracker.keyDown(e.code || String(vk), vk, keyLocationOf(e), !!e.repeat);
  if (m) sendCtl(m);
}, true);

window.addEventListener('keyup', (e) => {
  const m = tracker.keyUp(e.code || String(e.keyCode || ''));
  if (m) {
    if (document.body.classList.contains('mode-session')) e.preventDefault();
    sendCtl(m, true);
  }
}, true);

window.addEventListener('blur', () => { releaseAllRemoteInputs(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAllRemoteInputs(); });

// Auto-hide top capsule in fullscreen / immersive-clean / idle
function pokeChrome(e) {
  if (immersiveClean && e && typeof e.clientY === 'number' && e.clientY > 24 && !isPopoverOpen() && !$('drawer').classList.contains('open')) {
    return;
  }
  document.body.classList.remove('chrome-idle');
  clearTimeout(idleTimer);
  if (document.body.classList.contains('mode-session') && (isFull() || immersiveClean || !$('drawer').classList.contains('open'))) {
    idleTimer = setTimeout(() => {
      if (!document.body.classList.contains('mode-session')) return;
      if ($('drawer').classList.contains('open') || isPopoverOpen()) return;
      document.body.classList.add('chrome-idle');
    }, immersiveClean ? 2200 : 4000);
  }
}
document.addEventListener('pointermove', pokeChrome);

// Periodic background device refresh when on home screen
setInterval(() => { if (!session && !DEMO) loadDevices(true); }, 20000);

// ---------------- Boot ----------------
(async () => {
  const st = await refreshStatus();
  const srvSettings = (st && st.settings) || {};
  userSettings = normalizeSettings(srvSettings, DEFAULT_SETTINGS);
  if (!srvSettings.cursorStyle) {
    try {
      const lc = JSON.parse(localStorage.getItem('xdesk.settings.v1') || '{}');
      if (lc && lc.cursorStyle) userSettings.cursorStyle = normalizeSettings({ cursorStyle: lc.cursorStyle }).cursorStyle;
    } catch { /* ignore invalid cache */ }
  }
  applyUserSettingsToUi();
  await loadDevices(true);
  if (params.get('auto') === '1' && !DEMO) {
    if (!selectedDevice || selectedDevice.deviceId === selfDeviceId) {
      const cand = devices.find((d) => d.onlineFlag && Number(d.xdeskViewFlag) === 1 && d.deviceType === 'local' && d.deviceId !== selfDeviceId);
      if (cand) selectDevice(cand.deviceId, false);
    }
    if (selectedDevice) connectSession();
  }
})();
if (DEMO) {
  document.body.classList.add('no-anim');
  setTimeout(() => {
    const first = demoDevices().find((d) => d.onlineFlag && d.xdeskViewFlag === 1);
    if (first) selectDevice(first.deviceId, false);
    if (params.get('view') === 'session') {
      selectedDevice = devices.find((d) => d.deviceId === (params.get('device') || 'demo-office-pc-0001')) || devices[0];
      $('devTitle').textContent = selectedDevice ? selectedDevice.displayName : '';
      connectSession().then(() => { if (params.get('drawer')) openDrawer(params.get('drawer')); });
    } else if (params.get('drawer')) {
      openDrawer(params.get('drawer'));
    }
  }, 60);
}
