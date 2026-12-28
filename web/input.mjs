// Pure isomorphic input mapping helpers (keyboard, mouse, coordinates, hotkeys, ASCII text).
// Usable in both browsers and Node.js unit tests (no DOM globals required).
import { MODIFIER_VKS } from './input-tracker.mjs';
export { MODIFIER_VKS };

const CODE_ENTRIES = {
  Backspace: 8, Tab: 9, Enter: 13, NumpadEnter: 13,
  ShiftLeft: 16, ShiftRight: 16,
  ControlLeft: 17, ControlRight: 17,
  AltLeft: 18, AltRight: 18,
  Pause: 19, CapsLock: 20, Escape: 27, Space: 32,
  PageUp: 33, PageDown: 34, End: 35, Home: 36,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  PrintScreen: 44, Insert: 45, Delete: 46,
  MetaLeft: 91, MetaRight: 92, ContextMenu: 93,
  Numpad0: 96, Numpad1: 97, Numpad2: 98, Numpad3: 99, Numpad4: 100,
  Numpad5: 101, Numpad6: 102, Numpad7: 103, Numpad8: 104, Numpad9: 105,
  NumpadMultiply: 106, NumpadAdd: 107, NumpadSubtract: 109, NumpadDecimal: 110, NumpadDivide: 111,
  F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117,
  F7: 118, F8: 119, F9: 120, F10: 121, F11: 122, F12: 123,
  NumLock: 144, ScrollLock: 145,
  Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190,
  Slash: 191, Backquote: 192, BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222
};
for (let i = 0; i < 26; i++) {
  const ch = String.fromCharCode(65 + i);
  CODE_ENTRIES['Key' + ch] = 65 + i;
}
for (let i = 0; i <= 9; i++) {
  CODE_ENTRIES['Digit' + i] = 48 + i;
}
export const CODE_TO_VK = Object.freeze(CODE_ENTRIES);

export const KEY_TO_VK = Object.freeze({
  Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Pause: 19,
  CapsLock: 20, Escape: 27, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  PrintScreen: 44, Insert: 45, Delete: 46, Meta: 91, ContextMenu: 93,
  NumLock: 144, ScrollLock: 145,
  F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117,
  F7: 118, F8: 119, F9: 120, F10: 121, F11: 122, F12: 123,
  ';': 186, ':': 186, '=': 187, '+': 187, ',': 188, '<': 188,
  '-': 189, '_': 189, '.': 190, '>': 190, '/': 191, '?': 191,
  '`': 192, '~': 192, '[': 219, '{': 219, '\\': 220, '|': 220,
  ']': 221, '}': 221, "'": 222, '"': 222,
  '!': 49, '@': 50, '#': 51, '$': 52, '%': 53, '^': 54, '&': 55, '*': 56, '(': 57, ')': 48
});

/** Converts a KeyboardEvent-like object to a Windows Virtual-Key code, or null for IME/unknown keys. */
export function eventToVK(e) {
  if (!e) return null;
  if (e.isComposing || e.key === 'Process' || e.keyCode === 229) return null;
  if (e.code && CODE_TO_VK[e.code] !== undefined) return CODE_TO_VK[e.code];
  if (typeof e.key === 'string' && e.key.length > 0) {
    if (KEY_TO_VK[e.key] !== undefined) return KEY_TO_VK[e.key];
    if (e.key.length === 1) {
      const up = e.key.toUpperCase();
      const c = up.codePointAt(0);
      if (c === 0x20 || (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a)) return c;
    }
  }
  if (typeof e.keyCode === 'number' && e.keyCode > 0 && e.keyCode !== 229) return e.keyCode;
  return null;
}

/** Maps KeyboardEvent location / code to xDesk KeyboardLocation enum value (0..3). */
export function keyLocationOf(e) {
  if (!e) return 0;
  if (e.location === 1 || e.location === 2 || e.location === 3) return e.location;
  if (typeof e.code === 'string') {
    if (e.code.endsWith('Left')) return 1;
    if (e.code.endsWith('Right')) return 2;
    if (e.code.startsWith('Numpad')) return 3;
  }
  return 0;
}

/** Maps PointerEvent.button to xDesk MouseButton enum value (1..5), or null if unsupported. */
export function mouseButtonIdOf(button) {
  switch (button) {
    case 0: return 1; // BUTTON_LEFT
    case 1: return 2; // BUTTON_MIDDLE
    case 2: return 3; // BUTTON_RIGHT
    case 3: return 4; // BUTTON_X1
    case 4: return 5; // BUTTON_X2
    default: return null;
  }
}

/** Computes rendered video rectangle accounting for object-fit (contain/cover/100%). */
export function computeContentRect({ rect, offsetWidth, videoWidth, videoHeight, fit = 'contain' }) {
  if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  const vw = Number(videoWidth);
  const vh = Number(videoHeight);
  if (!Number.isFinite(vw) || !Number.isFinite(vh) || vw <= 0 || vh <= 0) return null;
  let scale;
  if (fit === 'contain') scale = Math.min(rect.width / vw, rect.height / vh);
  else if (fit === 'cover') scale = Math.max(rect.width / vw, rect.height / vh);
  else scale = rect.width / (offsetWidth || rect.width);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const cw = vw * scale;
  const ch = vh * scale;
  return {
    left: rect.left + (rect.width - cw) / 2,
    top: rect.top + (rect.height - ch) / 2,
    scale,
    vw,
    vh
  };
}

/** Maps client pointer coordinates into clamped [0..vw-1, 0..vh-1] video coordinates, or null if not ready. */
export function mapPointerToTarget(clientX, clientY, params) {
  const c = computeContentRect(params);
  if (!c) return null;
  const x = Math.round((clientX - c.left) / c.scale);
  const y = Math.round((clientY - c.top) / c.scale);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return {
    x: Math.max(0, Math.min(c.vw - 1, x)),
    y: Math.max(0, Math.min(c.vh - 1, y))
  };
}

export const SYSTEM_HOTKEYS = Object.freeze({
  win: { label: 'Win 开始菜单', vks: [91] },
  'win-d': { label: 'Win + D 显示桌面', vks: [91, 68] },
  'alt-tab': { label: 'Alt + Tab 切换窗口', vks: [18, 9] },
  'ctrl-shift-esc': { label: 'Ctrl + Shift + Esc 任务管理器', vks: [17, 16, 27] },
  'win-r': { label: 'Win + R 运行', vks: [91, 82] },
  'win-l': { label: 'Win + L 锁屏', vks: [91, 76] },
  'alt-f4': { label: 'Alt + F4 关闭窗口', vks: [18, 115] },
  'print-screen': { label: 'PrintScreen 截屏', vks: [44] }
});

/** Emits KEY_DOWN in order followed by KEY_UP in reverse order. */
export function buildHotkeyMessages(vks) {
  const list = Array.isArray(vks) ? vks.filter((n) => Number.isFinite(Number(n))).map(Number) : [];
  if (!list.length) return [];
  const out = [];
  for (const vk of list) out.push({ keyboardMsg: { action: 1, virtualKey: vk, location: 0 } });
  for (let i = list.length - 1; i >= 0; i--) out.push({ keyboardMsg: { action: 2, virtualKey: list[i], location: 0 } });
  return out;
}

const ASCII_SHIFTED = Object.freeze({
  '~': 192, '!': 49, '@': 50, '#': 51, '$': 52, '%': 53, '^': 54, '&': 55, '*': 56, '(': 57, ')': 48,
  '_': 189, '+': 187, '{': 219, '}': 221, '|': 220, ':': 186, '"': 222, '<': 188, '>': 190, '?': 191
});
const ASCII_PLAIN = Object.freeze({
  ' ': 32, '`': 192, '-': 189, '=': 187, '[': 219, ']': 221, '\\': 220, ';': 186, "'": 222, ',': 188, '.': 190, '/': 191
});

/**
 * Encodes printable ASCII text (plus \t and \r\n/\n) into keyboard InputMessage payloads
 * using a standard US Windows layout. Non-ASCII characters are skipped and counted.
 */
export function encodeTextToKeyEvents(text) {
  const s = String(text ?? '');
  const messages = [];
  let skippedCount = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\r') {
      if (s[i + 1] === '\n') i++;
      messages.push({ keyboardMsg: { action: 1, virtualKey: 13, location: 0 } });
      messages.push({ keyboardMsg: { action: 2, virtualKey: 13, location: 0 } });
      continue;
    }
    if (ch === '\n') {
      messages.push({ keyboardMsg: { action: 1, virtualKey: 13, location: 0 } });
      messages.push({ keyboardMsg: { action: 2, virtualKey: 13, location: 0 } });
      continue;
    }
    if (ch === '\t') {
      messages.push({ keyboardMsg: { action: 1, virtualKey: 9, location: 0 } });
      messages.push({ keyboardMsg: { action: 2, virtualKey: 9, location: 0 } });
      continue;
    }
    const code = ch.charCodeAt(0);
    let vk = null;
    let shift = false;
    if (code >= 0x61 && code <= 0x7a) { // a-z
      vk = code - 32;
    } else if (code >= 0x41 && code <= 0x5a) { // A-Z
      vk = code;
      shift = true;
    } else if (code >= 0x30 && code <= 0x39) { // 0-9
      vk = code;
    } else if (ASCII_PLAIN[ch] !== undefined) {
      vk = ASCII_PLAIN[ch];
    } else if (ASCII_SHIFTED[ch] !== undefined) {
      vk = ASCII_SHIFTED[ch];
      shift = true;
    } else {
      skippedCount++;
      continue;
    }
    if (shift) messages.push({ keyboardMsg: { action: 1, virtualKey: 16, location: 1 } });
    messages.push({ keyboardMsg: { action: 1, virtualKey: vk, location: 0 } });
    messages.push({ keyboardMsg: { action: 2, virtualKey: vk, location: 0 } });
    if (shift) messages.push({ keyboardMsg: { action: 2, virtualKey: 16, location: 1 } });
  }
  return { messages, skippedCount };
}
