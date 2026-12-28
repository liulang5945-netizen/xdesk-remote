#!/usr/bin/env node
// xdesk-remote local MCP server (stdio, newline-delimited JSON-RPC 2.0, zero dependencies).
// Tools: status, protocol descriptors, InputMessage encoder, and an authenticated
// pass-through for WorkBuddy cloud console APIs (base URL + Bearer token from config).
import fs from 'node:fs';
import readline from 'node:readline';
import { encodeInputMessage } from './protocol.mjs';
import { RemoteDeskSession, ROUTES } from './session.mjs';
import { createPanel } from './panel.mjs';
import { ensureConfigured, publicStatus } from './autoconfig.mjs';
import { VERSION } from './version.mjs';

let panelSingleton = null;
const CONFIG_PATH = process.env.XDESK_CONFIG || '';
const DEFAULT_BASE = process.env.XDESK_API_BASE || 'https://www.codebuddy.cn';

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch { return {}; }
}
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }
function textResult(value, isError = false) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }], ...(isError ? { isError: true } : {}) };
}

const TOOLS = [
  {
    name: 'xdesk_status',
    description: '查看 XDesk 控制端插件状态：版本、配置文件、云端接口地址与是否已配置会话令牌。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'xdesk_protocol_info',
    description: '列出已还原的 xDesk windows_input.InputMessage 字段号与可用动作（鼠标/键盘/触摸/Jp/协商）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'xdesk_encode_input',
    description: '把动作 JSON 编码为 windows_input.InputMessage 的 base64 线格式（供 DataChannel/控制通道发送）。',
    inputSchema: {
      type: 'object', required: ['message'],
      properties: { message: { type: 'object', description: 'InputMessage 结构，如 {"keyboardMsg":{"action":1,"virtualKey":65}}' } },
      additionalProperties: false
    }
  },
  {
    name: 'xdesk_session_action',
    description: 'remotedesk 云端会话调试：pushtoken/alloc/start/urlsign/stop。正式看画面请用 xdesk_open_panel 打开控制台。',
    inputSchema: {
      type: 'object', required: ['action'],
      properties: {
        action: { type: 'string', enum: ['alloc', 'start', 'urlsign', 'stop'] },
        deviceId: { type: 'string' },
        peerDeviceId: { type: 'string', description: 'alloc: 控制端/对端设备 id' },
        pushToken: { type: 'string', description: 'alloc: 可省略，自动调 remotedesk/pushtoken 获取' },
        session: { type: 'object', description: '上一步返回的会话对象（start/urlsign/stop 用）' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'xdesk_open_panel',
    description: '启动/获取本地控制台页面（127.0.0.1）：选择被控电脑、WebRTC 实时画面、鼠标键盘直接操控、结束会话。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'xdesk_cloud_request',
    description: '带 Bearer 令牌调用 WorkBuddy 云端 console/as 接口（如 conversation-sync 下的 devices/online、remotedesk/*），用于调试与后续会话建立。',
    inputSchema: {
      type: 'object', required: ['method', 'path'],
      properties: {
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE'] },
        path: { type: 'string', description: '以 /console/as/ 开头的路径' },
        body: { type: 'object' }
      },
      additionalProperties: false
    }
  }
];

async function callTool(name, args) {
  if (name === 'xdesk_status') {
    const r = await ensureConfigured({ explicitPath: CONFIG_PATH || undefined });
    const pub = publicStatus(CONFIG_PATH || undefined);
    return textResult({
      version: VERSION,
      configPath: r.configPath || null,
      configPresent: fs.existsSync(r.configPath),
      apiBase: pub.apiBase || DEFAULT_BASE,
      hasToken: !!(r.token || pub.hasToken),
      tokenAutoConfigured: r.refreshed || undefined,
      accountMasked: pub.accountMasked || undefined,
      autoConfigError: r.ok ? undefined : r.error,
      protocol: 'windows_input.InputMessage (47 messages reconstructed)'
    });
  }
  if (name === 'xdesk_protocol_info') {
    return textResult({
      envelope: 'windows_input.InputMessage',
      fields: { version: 1, keyboard_msg: 2, mouse_msg: 3, touch_msg: 4, jp_msg: 9, negotiate_msg: 21, control_user_msg: 31, encode_params_msg: 30, resolution_msg: 15 },
      mouseActions: { BUTTON_DOWN: 1, BUTTON_UP: 2, VERTICAL_WHEEL: 3, HORIZONTAL_WHEEL: 4, MOUSE_MOVE: 5, FOCUS: 6, BUTTON_DB_CLICK: 7 },
      mouseFields: { action: 1, mouse_virtual_key: 2, button_data: 3, wheel_data: 4, move_data: 5, rate_button_data: 7, rate_wheel_data: 8, rate_move_data: 9 },
      keyboardActions: { KEY_DOWN: 1, KEY_UP: 2 },
      keyboardFields: { action: 1, virtual_key: 2, repeat: 3, location: 5, toggle: 6, enable_auto_repeat: 7 },
      jpActions: { CONN_ID: 1, CONN_ID_ACK: 2, REPORT_DATA: 3 }
    });
  }
  if (name === 'xdesk_encode_input') {
    try {
      const buf = encodeInputMessage(args.message || {});
      return textResult({ base64: buf.toString('base64'), hex: buf.toString('hex'), bytes: buf.length });
    } catch (e) { return textResult('encode failed: ' + e.message, true); }
  }
  if (name === 'xdesk_session_action') {
    const r = await ensureConfigured({ explicitPath: CONFIG_PATH || undefined });
    const cfg = r.cfg || loadConfig();
    const token = r.token;
    if (!token) return textResult('缺少会话令牌：请登录本机 WorkBuddy 桌面端（或设置 XDESK_TOKEN / 在 config.json 配置 token）。' + (r.error ? ' ' + r.error : ''), true);
    const refreshToken = async () => { const x = await ensureConfigured({ explicitPath: CONFIG_PATH || undefined, forceRefreshToken: true }); return x.token || null; };
    const api = new RemoteDeskSession({ baseUrl: cfg.apiBase || DEFAULT_BASE, token, payloads: cfg.sessionPayloads || {}, refreshToken });
    try {
      const s = args.session || {};
      if (args.action === 'alloc') {
        let pt = args.pushToken;
        if (!pt) pt = (await api.pushToken(args.deviceId)).token;
        return textResult(await api.alloc({ deviceId: args.deviceId, peerDeviceId: args.peerDeviceId, pushToken: pt }));
      }
      if (args.action === 'start') return textResult(await api.start({ ...s, deviceId: args.deviceId || s.deviceId }));
      if (args.action === 'urlsign') return textResult(await api.urlsign(s));
      if (args.action === 'stop') return textResult(await api.stop(s));
      return textResult('unknown action', true);
    } catch (e) { return textResult('session action failed: ' + e.message, true); }
  }
  if (name === 'xdesk_open_panel') {
    try {
      if (!panelSingleton) {
        panelSingleton = createPanel({ configPath: CONFIG_PATH || undefined, autoConfig: true });
        try {
          const { url } = await panelSingleton.listen(Number(process.env.XDESK_PANEL_PORT) || 18790);
          panelSingleton.url = url;
        } catch (e) {
          if (e && e.code === 'EADDRINUSE') {
            try { panelSingleton.close(); } catch {}
            panelSingleton = createPanel({ configPath: CONFIG_PATH || undefined, autoConfig: true });
            const { url } = await panelSingleton.listen(0);
            panelSingleton.url = url;
          } else {
            try { panelSingleton.close(); } catch {}
            panelSingleton = null;
            throw e;
          }
        }
      }
      return textResult({ url: panelSingleton.url, note: '只在 127.0.0.1 监听；在浏览器打开即可。' });
    } catch (e) { return textResult('panel failed: ' + e.message, true); }
  }
  if (name === 'xdesk_cloud_request') {
    const reqPath = String(args.path || '');
    if (!/^\/console\/as\/[A-Za-z0-9/_.~-]+(\?[^\s#]*)?$/.test(reqPath) || reqPath.includes('..') || reqPath.includes('//')) {
      return textResult('非法路径：path 必须以 /console/as/ 开头且不包含 .. 或 // 片段。', true);
    }
    const r = await ensureConfigured({ explicitPath: CONFIG_PATH || undefined });
    const cfg = r.cfg || loadConfig();
    const token = r.token;
    if (!token) return textResult('缺少会话令牌：请登录本机 WorkBuddy 桌面端（或设置 XDESK_TOKEN / 在 config.json 配置 token）。' + (r.error ? ' ' + r.error : ''), true);
    const refreshToken = async () => { const x = await ensureConfigured({ explicitPath: CONFIG_PATH || undefined, forceRefreshToken: true }); return x.token || null; };
    const api = new RemoteDeskSession({ baseUrl: cfg.apiBase || DEFAULT_BASE, token, payloads: cfg.sessionPayloads || {}, refreshToken });
    try {
      const data = await api.request(args.method, reqPath, args.method !== 'GET' ? args.body : undefined);
      return textResult({ status: 200, data });
    } catch (e) {
      return textResult({ status: e.status ?? null, code: e.code ?? null, error: e.message, data: e.raw }, true);
    }
  }
  return textResult('unknown tool: ' + name, true);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const t = line.trim();
  if (!t) return;
  let req;
  try { req = JSON.parse(t); } catch { return; }
  const id = req.id;
  const method = req.method;
  try {
    if (method === 'initialize') {
      send({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'xdesk-remote', version: VERSION } } });
    } else if (method === 'notifications/initialized') {
      // notification, no response
    } else if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
    } else if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    } else if (method === 'tools/call') {
      const result = await callTool(req.params?.name, req.params?.arguments || {});
      send({ jsonrpc: '2.0', id, result });
    } else if (id !== undefined) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found: ' + method } });
    }
  } catch (e) {
    if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32000, message: String(e && e.message || e) } });
  }
});
function shutdown(exitCode) {
  if (panelSingleton) {
    try { panelSingleton.close(); } catch {}
    panelSingleton = null;
  }
  if (exitCode !== undefined) process.exit(exitCode);
}
rl.on('close', () => shutdown());
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.stderr.write('xdesk-remote MCP server ' + VERSION + ' ready (stdio)\n');
