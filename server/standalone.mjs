#!/usr/bin/env node
// Standalone launcher for the xdesk-remote control panel (127.0.0.1 only).
// Usage: node server/standalone.mjs [--config <config.json>] [--port 18790] [--open] [--no-auto-config]
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createPanel } from './panel.mjs';
import { ensureConfigured, publicStatus, resolveWriteConfigPath } from './autoconfig.mjs';
import { VERSION } from './version.mjs';

const argv = process.argv.slice(2);
function argOf(name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}
const hasFlag = (name) => argv.includes(name);

const configPath = argOf('--config', undefined);
const port = Number(argOf('--port', '18790'));
const autoConfig = !hasFlag('--no-auto-config') && process.env.XDESK_AUTO_CONFIG !== '0';

function openBrowser(url) {
  try {
    let p;
    if (process.platform === 'win32') {
      const cmdExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
      p = spawn(cmdExe, ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
    } else if (process.platform === 'darwin') {
      p = spawn('open', [url], { detached: true, stdio: 'ignore' });
    } else {
      p = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    }
    p.on('error', () => { /* browser open is best-effort */ });
    p.unref();
  } catch { /* browser open is best-effort */ }
}

const panel = createPanel({ configPath, autoConfig });
const { url } = await panel.listen(port);

let authMsg = '';
if (autoConfig) {
  process.stdout.write('正在自动配置本机 WorkBuddy 身份与令牌…\n');
  const r = await ensureConfigured({ explicitPath: configPath });
  const pub = publicStatus(configPath);
  if (r.ok && r.token) {
    authMsg = `令牌已就绪（账号 ${pub.accountMasked || '已识别'}，控制端设备 ${pub.defaultPeerDeviceId || '自动'}）`;
  } else {
    authMsg = `自动配置未完成：${r.error || '未获取到令牌'}。请先登录 WorkBuddy 桌面端，或在面板「设置」中一键重试 / 手动配置。`;
  }
} else {
  authMsg = `令牌配置：${publicStatus(configPath).hasToken ? '已配置' : '未配置（已关闭自动提取）'}`;
}

console.log('');
console.log('  XDesk 远程控制台 v' + VERSION);
console.log('  面板地址: ' + url);
console.log('  配置位置: ' + resolveWriteConfigPath(configPath));
console.log('  ' + authMsg);
console.log('  按 Ctrl+C 退出');
console.log('');

if (hasFlag('--open') || process.env.XDESK_OPEN_BROWSER === '1') openBrowser(url);
