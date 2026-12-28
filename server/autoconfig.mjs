// Zero-configuration token & device identity bootstrap for xdesk-remote.
// Reads local WorkBuddy desktop identity (device-report) and account JWT via
// scripts/get_token.py, caches it outside the repository (plugin data dir or
// ~/.xdesk-remote/config.json) with 0600 permissions, and refreshes on expiry.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(HERE, '..');
const TOKEN_SCRIPT = path.join(PLUGIN_ROOT, 'scripts', 'get_token.py');
export const DEFAULT_API_BASE = 'https://www.codebuddy.cn';

export function workbuddyConfigDir() {
  return (process.env.WORKBUDDY_CONFIG_DIR || process.env.CODEBUDDY_CONFIG_DIR || '').trim()
    || path.join(os.homedir(), '.workbuddy');
}

export function pluginDataConfigPath() {
  return path.join(workbuddyConfigDir(), 'plugins', 'data', 'xdesk-remote-workbuddy-plugins-local', 'config.json');
}

export function standaloneConfigPath() {
  return path.join(os.homedir(), '.xdesk-remote', 'config.json');
}

export function legacyPluginConfigPath() {
  return path.join(PLUGIN_ROOT, 'config.json');
}

// Explicit path (CLI arg / XDESK_CONFIG) always wins for writes; otherwise keep secrets
// OUT of the project directory (plugin data dir if inside WorkBuddy plugins, else ~/.xdesk-remote).
export function resolveWriteConfigPath(explicitPath) {
  if (explicitPath) return path.resolve(explicitPath);
  const envCfg = (process.env.XDESK_CONFIG || '').trim();
  if (envCfg) return path.resolve(envCfg);
  const wbPluginsDir = path.join(workbuddyConfigDir(), 'plugins') + path.sep;
  if (PLUGIN_ROOT.startsWith(wbPluginsDir)) return pluginDataConfigPath();
  return standaloneConfigPath();
}

function readJsonSafe(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

export function candidateConfigPaths(explicitPath) {
  // An explicit --config / XDESK_CONFIG path is fully self-contained (no cross-config bleed).
  const exp = explicitPath || process.env.XDESK_CONFIG || '';
  if (exp) return [path.resolve(exp)];
  const list = [
    legacyPluginConfigPath(),      // legacy installs (lowest priority)
    standaloneConfigPath(),        // standalone installs
    pluginDataConfigPath()         // WorkBuddy plugin data directory (highest priority)
  ];
  return [...new Set(list.map((p) => path.resolve(p)))];
}

export function loadEffectiveConfig(explicitPath) {
  let merged = {};
  for (const p of candidateConfigPaths(explicitPath)) {
    const obj = readJsonSafe(p);
    if (obj && typeof obj === 'object') merged = { ...merged, ...obj };
  }
  if (process.env.XDESK_TOKEN) merged.token = process.env.XDESK_TOKEN.trim();
  if (process.env.XDESK_API_BASE) merged.apiBase = process.env.XDESK_API_BASE.trim();
  if (!merged.apiBase) merged.apiBase = DEFAULT_API_BASE;
  return merged;
}

export function saveConfig(patch, explicitPath) {
  const target = resolveWriteConfigPath(explicitPath);
  let existing = readJsonSafe(target) || {};
  // If upgrading from legacy in-plugin config.json, preserve custom fields like gatewayIps/sessionPayloads.
  if (!Object.keys(existing).length) {
    const legacy = readJsonSafe(legacyPluginConfigPath());
    if (legacy) {
      const { token: _t, ...rest } = legacy;
      existing = rest;
    }
  }
  const next = { ...existing, ...patch };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(target, 0o600); } catch { /* Windows ACLs */ }
  return { configPath: target, config: next };
}

export function decodeJwtPayloadSafe(token) {
  try {
    const part = String(token || '').split('.')[1] || '';
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  } catch {
    return {};
  }
}

export function isTokenExpired(token, skewSeconds = 60) {
  if (!token) return true;
  const p = decodeJwtPayloadSafe(token);
  if (typeof p.exp !== 'number') return false; // opaque/non-JWT token: let server decide
  return p.exp <= Math.floor(Date.now() / 1000) + skewSeconds;
}

export function readLocalDeviceIdentity() {
  try {
    const file = path.join(workbuddyConfigDir(), 'auth', 'workbuddy-desktop.device-report');
    const raw = fs.readFileSync(file, 'utf8');
    const fields = raw.split('\u001f').map((s) => s.replace(/[\s\r\n]+/g, ''));
    if (fields.length >= 3 && /^[0-9a-fA-F-]{36}$/.test(fields[0]) && /^[0-9a-fA-F-]{36}$/.test(fields[2])) {
      return { deviceId: fields[0], deviceName: fields[1], userId: fields[2] };
    }
  } catch { /* not present / not logged in */ }
  return null;
}

export function maskAccount(account) {
  const s = String(account || '').trim();
  if (!s) return '';
  if (/^\d{7,}$/.test(s)) return s.slice(0, 3) + '****' + s.slice(-4);
  if (s.length <= 4) return s[0] + '***';
  return s.slice(0, 2) + '***' + s.slice(-2);
}

let cachedPython = undefined;
async function findPython() {
  if (cachedPython !== undefined) return cachedPython;
  const candidates = process.env.PYTHON
    ? [[process.env.PYTHON, []]]
    : [['python', []], ['py', ['-3']], ['python3', []]];
  for (const [cmd, pre] of candidates) {
    try {
      await execFileAsync(cmd, [...pre, '--version'], { windowsHide: true, timeout: 5000 });
      cachedPython = [cmd, pre];
      return cachedPython;
    } catch { /* try next */ }
  }
  cachedPython = null;
  return cachedPython;
}

export async function extractTokenFromDesktop({ timeoutMs = 30000 } = {}) {
  const py = await findPython();
  if (!py) throw new Error('未找到 Python（自动提取令牌需要本机 Python 3；也可在 config.json 手动配置 token 或设置 XDESK_TOKEN）');
  const [cmd, pre] = py;
  let stdout;
  try {
    const res = await execFileAsync(cmd, [...pre, TOKEN_SCRIPT, '--json'], {
      encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, WORKBUDDY_CONFIG_DIR: workbuddyConfigDir() }
    });
    stdout = res.stdout || '';
  } catch (e) {
    const detail = (e.stdout || e.stderr || e.message || '').toString().trim().slice(0, 240);
    throw new Error('未能从本机 WorkBuddy 桌面端自动提取令牌：请先打开并登录 WorkBuddy 桌面端后再试。' + (detail ? `（${detail}）` : ''));
  }
  const line = stdout.trim().split(/\r?\n/).pop();
  let parsed;
  try { parsed = JSON.parse(line); } catch { throw new Error('令牌提取脚本返回了非预期输出'); }
  if (parsed.error || !parsed.token) throw new Error(parsed.error || '未提取到有效令牌，请确认 WorkBuddy 桌面端已登录');
  return parsed;
}

// Per-config-target in-flight dedup & cooldown so distinct config paths never collide.
const stateByPath = new Map();
function getTargetState(targetPath) {
  let st = stateByPath.get(targetPath);
  if (!st) {
    st = { inflight: null, lastAttemptAt: 0, lastError: '' };
    stateByPath.set(targetPath, st);
  }
  return st;
}

export async function ensureConfigured({ explicitPath, forceRefreshToken = false, extractor = extractTokenFromDesktop, minIntervalMs = 15000 } = {}) {
  const cfg = loadEffectiveConfig(explicitPath);
  const needToken = forceRefreshToken || isTokenExpired(cfg.token);
  const targetPath = resolveWriteConfigPath(explicitPath);
  if (!needToken) {
    return { ok: true, token: cfg.token, cfg, configPath: targetPath, refreshed: false, expired: false };
  }
  const st = getTargetState(targetPath);
  const now = Date.now();
  if (!forceRefreshToken && st.lastError && now - st.lastAttemptAt < minIntervalMs) {
    return { ok: false, token: cfg.token, cfg, configPath: targetPath, refreshed: false, error: st.lastError };
  }
  if (st.inflight && forceRefreshToken) {
    const prev = await st.inflight;
    if (prev && !prev.error) {
      return {
        ok: true,
        token: prev.res.token,
        cfg: loadEffectiveConfig(explicitPath),
        configPath: prev.saved.configPath,
        refreshed: true,
        accountMasked: maskAccount(prev.res.account || decodeJwtPayloadSafe(prev.res.token).nickname),
        deviceName: prev.res.deviceName || undefined
      };
    }
  }
  if (!st.inflight) {
    st.lastAttemptAt = Date.now();
    const p = Promise.resolve()
      .then(() => extractor())
      .then((res) => {
        st.lastError = '';
        const identity = readLocalDeviceIdentity();
        const nextCfg = saveConfig({
          token: res.token,
          apiBase: cfg.apiBase || res.apiBase || DEFAULT_API_BASE,
          defaultPeerDeviceId: cfg.defaultPeerDeviceId || res.deviceId || identity?.deviceId
        }, explicitPath);
        return { res, saved: nextCfg };
      })
      .catch((e) => {
        st.lastError = String(e && e.message || e);
        return { error: st.lastError };
      })
      .finally(() => {
        if (st.inflight === p) st.inflight = null;
      });
    st.inflight = p;
  }
  const out = await st.inflight;
  if (out.error) {
    return { ok: false, token: cfg.token && !isTokenExpired(cfg.token) ? cfg.token : undefined, cfg, configPath: targetPath, error: out.error };
  }
  return {
    ok: true,
    token: out.res.token,
    cfg: loadEffectiveConfig(explicitPath),
    configPath: out.saved.configPath,
    refreshed: true,
    accountMasked: maskAccount(out.res.account || decodeJwtPayloadSafe(out.res.token).nickname),
    deviceName: out.res.deviceName || undefined
  };
}

export function publicStatus(explicitPath) {
  const cfg = loadEffectiveConfig(explicitPath);
  const p = cfg.token ? decodeJwtPayloadSafe(cfg.token) : {};
  const local = readLocalDeviceIdentity();
  return {
    hasToken: !!cfg.token,
    tokenExpired: cfg.token ? isTokenExpired(cfg.token) : false,
    accountMasked: maskAccount(p.nickname || p.preferred_username || ''),
    apiBase: cfg.apiBase || DEFAULT_API_BASE,
    gatewayIps: Array.isArray(cfg.gatewayIps) ? cfg.gatewayIps : [],
    defaultPeerDeviceId: cfg.defaultPeerDeviceId || local?.deviceId || null,
    localDevice: local ? { deviceId: local.deviceId, deviceName: local.deviceName } : null,
    writeConfigPath: resolveWriteConfigPath(explicitPath)
  };
}
