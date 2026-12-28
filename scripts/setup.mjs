#!/usr/bin/env node
// One-click installer & auto-configurator for community users.
// Usage:
//   node scripts/setup.mjs              # install plugin into WorkBuddy local marketplace + auto-configure token
//   node scripts/setup.mjs --start      # also start the local control panel and open the browser
//   node scripts/setup.mjs --no-token   # skip token extraction (manual token via panel settings or env)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureConfigured, workbuddyConfigDir, pluginDataConfigPath } from '../server/autoconfig.mjs';
import { VERSION } from '../server/version.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '..');
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);

const WB = workbuddyConfigDir();
const MARKET_DIR = path.join(WB, 'plugins', 'marketplaces', 'workbuddy-plugins-local');
const DEST = path.join(MARKET_DIR, 'xdesk-remote');

const INCLUDE = ['.codebuddy-plugin', 'ai.workbuddy', 'mcp.json', 'package.json', 'server', 'web', 'skills', 'README.md', 'README_EN.md', 'LICENSE'];
const RUNTIME_SCRIPTS = ['get_token.py', 'setup.mjs'];

function copyDirFiltered(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    if (ent.name === 'config.json' || ent.name === '__pycache__' || ent.name.endsWith('.pyc') || ent.name === '.DS_Store') continue;
    const s = path.join(from, ent.name);
    const d = path.join(to, ent.name);
    if (ent.isDirectory()) copyDirFiltered(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

console.log('=== xdesk-remote 一键安装与自动配置 ===');
console.log('来源目录:', SRC);

// 1. Copy plugin payload (never touches config.json in target).
if (path.resolve(DEST) !== SRC) {
  fs.mkdirSync(DEST, { recursive: true });
  for (const item of INCLUDE) {
    const s = path.join(SRC, item);
    if (!fs.existsSync(s)) continue;
    const st = fs.statSync(s);
    if (st.isDirectory()) copyDirFiltered(s, path.join(DEST, item));
    else fs.copyFileSync(s, path.join(DEST, item));
  }
  const destScripts = path.join(DEST, 'scripts');
  fs.mkdirSync(destScripts, { recursive: true });
  for (const s of RUNTIME_SCRIPTS) {
    const srcScript = path.join(SRC, 'scripts', s);
    if (fs.existsSync(srcScript)) fs.copyFileSync(srcScript, path.join(destScripts, s));
  }
  console.log('[1/3] 插件已安装到:', DEST);
} else {
  console.log('[1/3] 当前已在目标插件目录，跳过复制。');
}

// 2. Register into workbuddy-plugins-local marketplace manifest (idempotent merge).
const manifestDir = path.join(MARKET_DIR, '.codebuddy-plugin');
const manifestFile = path.join(manifestDir, 'marketplace.json');
fs.mkdirSync(manifestDir, { recursive: true });
let manifest = { name: 'workbuddy-plugins-local', description: 'workbuddy-plugins-local marketplace (auto-generated)', plugins: [] };
if (fs.existsSync(manifestFile)) {
  try { manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); } catch { /* regenerate */ }
}
if (!Array.isArray(manifest.plugins)) manifest.plugins = [];
manifest.name = manifest.name || 'workbuddy-plugins-local';
let meta = { description: 'PC-to-PC remote control plugin for WorkBuddy (xDesk protocol)', version: VERSION };
try { meta = JSON.parse(fs.readFileSync(path.join(DEST, '.codebuddy-plugin', 'plugin.json'), 'utf8')); } catch { /* defaults */ }
const entry = { name: 'xdesk-remote', source: './xdesk-remote', description: meta.description || manifest.description, version: meta.version || VERSION };
const idx = manifest.plugins.findIndex((p) => p && (p.name === 'xdesk-remote' || p.source === './xdesk-remote'));
if (idx >= 0) manifest.plugins[idx] = { ...manifest.plugins[idx], ...entry };
else manifest.plugins.push(entry);
const tmpFile = manifestFile + '.tmp';
fs.writeFileSync(tmpFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
fs.renameSync(tmpFile, manifestFile);
console.log('[2/3] 已注册到本地插件市场 workbuddy-plugins-local。重启 WorkBuddy 或刷新插件页后，可在插件市场搜索安装「XDesk 电脑远控」。');

// 3. Auto-configure token & local device identity into plugin data directory.
let tokenOk = false;
if (!has('--no-token')) {
  const r = await ensureConfigured({ explicitPath: pluginDataConfigPath(), forceRefreshToken: true });
  tokenOk = !!(r.ok && r.token);
  if (tokenOk) {
    console.log('[3/3] 令牌自动配置成功！配置文件:', r.configPath);
  } else {
    console.log('[3/3] 令牌自动配置未成功:', r.error || '未知原因');
    console.log('       请先打开并登录本机 WorkBuddy 桌面端，再重新运行本脚本，或打开面板「设置」手动填入 token。');
  }
} else {
  console.log('[3/3] 已按参数跳过令牌提取。');
}

if (has('--start')) {
  const child = spawn(process.execPath, [path.join(DEST, 'server', 'standalone.mjs'), '--open'], {
    detached: true, stdio: 'ignore', cwd: DEST, env: { ...process.env, XDESK_CONFIG: pluginDataConfigPath() }
  });
  child.unref();
  console.log('已启动独立控制台（http://127.0.0.1:18790/ ，若端口被占用请看进程输出）。');
} else {
  console.log('\n现在即可使用：');
  console.log('  - 独立控制台：node "' + path.join(DEST, 'server', 'standalone.mjs') + '" --open');
  console.log('  - 或重开 WorkBuddy 后在插件里调用 xdesk_open_panel');
}
console.log('');
