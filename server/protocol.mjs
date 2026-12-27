// xDesk remote-control wire protocol codec (protobuf manual encoder/decoder).
// Schema reconstructed from the WorkBuddy host binary: see proto/windows_input.proto
// (package windows_input) in the project repo. This file encodes/decodes the subset of
// InputMessage used by a controller (mouse / keyboard / touch / jp / negotiate / control user).
// Isomorphic: works in Node and browsers (uses Uint8Array only).

export const MouseAction = { UNKNOWN: 0, BUTTON_DOWN: 1, BUTTON_UP: 2, VERTICAL_WHEEL: 3, HORIZONTAL_WHEEL: 4, MOUSE_MOVE: 5, FOCUS: 6, BUTTON_DB_CLICK: 7 };
export const MouseButton = { UNKNOWN: 0, BUTTON_LEFT: 1, BUTTON_MIDDLE: 2, BUTTON_RIGHT: 3, BUTTON_X1: 4, BUTTON_X2: 5 };
export const KeyAction = { UNKNOWN: 0, KEY_DOWN: 1, KEY_UP: 2 };
export const KeyboardLocation = { STANDARD: 0, LEFT: 1, RIGHT: 2, NUMPAD: 3, MOBILE: 4, JOYSTICK: 5 };
export const TouchAction = { UNKNOWN: 0, TOUCH_START: 1, TOUCH_MOVE: 2, TOUCH_END: 3 };
export const TouchModel = { DEFAULT: 0, TOUCH: 1, MOUSE: 2 };
export const JpAction = { UNKNOWN: 0, CONN_ID: 1, CONN_ID_ACK: 2, REPORT_DATA: 3 };
export const NegotiateType = { UNKNOWN: 0, CLIENT: 1, CGS: 2, XDESK: 3 };

function u8(parts) {
  let n = 0;
  for (const p of parts) if (p) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { if (!p) continue; out.set(p, o); o += p.length; }
  return out;
}
function varintBig(n) {
  let v = BigInt.asUintN(64, BigInt(n));
  const out = [];
  while (v > 0x7fn) { out.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; }
  out.push(Number(v));
  return new Uint8Array(out);
}
function tag(field, wire) { return varintBig((field << 3) | wire); }
function fVarint(field, n) { return u8([tag(field, 0), varintBig(n)]); }
function fBytes(field, buf) { return u8([tag(field, 2), varintBig(buf.length ?? buf.byteLength), buf]); }
function str(s) { return new TextEncoder().encode(String(s)); }
function msg(field, parts) { return fBytes(field, u8(parts)); }
function enc(parts) { return u8(parts); }

// ---- leaf messages ----
export function encodeKeyboardMessage(k) {
  const p = [];
  if (k.action !== undefined) p.push(fVarint(1, k.action));
  if (k.virtualKey !== undefined) p.push(fVarint(2, k.virtualKey));
  if (k.repeat !== undefined) p.push(fVarint(3, k.repeat));
  if (k.location !== undefined) p.push(fVarint(5, k.location));
  if (k.toggle !== undefined) p.push(fVarint(6, k.toggle));
  if (k.enableAutoRepeat !== undefined) p.push(fVarint(7, k.enableAutoRepeat ? 1 : 0));
  return enc(p);
}
export function encodeMouseMessage(m) {
  const p = [];
  if (m.action !== undefined) p.push(fVarint(1, m.action));
  if (m.mouseVirtualKey !== undefined) p.push(fVarint(2, m.mouseVirtualKey));
  if (m.buttonData) { const b = []; if (m.buttonData.buttonId !== undefined) b.push(fVarint(1, m.buttonData.buttonId)); if (m.buttonData.x !== undefined) b.push(fVarint(2, m.buttonData.x)); if (m.buttonData.y !== undefined) b.push(fVarint(3, m.buttonData.y)); p.push(msg(3, b)); }
  if (m.wheelData) { const b = []; if (m.wheelData.wheelDelta !== undefined) b.push(fVarint(1, m.wheelData.wheelDelta)); if (m.wheelData.x !== undefined) b.push(fVarint(2, m.wheelData.x)); if (m.wheelData.y !== undefined) b.push(fVarint(3, m.wheelData.y)); p.push(msg(4, b)); }
  if (m.moveData) { const b = []; if (m.moveData.x !== undefined) b.push(fVarint(1, m.moveData.x)); if (m.moveData.y !== undefined) b.push(fVarint(2, m.moveData.y)); if (m.moveData.relativeX !== undefined) b.push(fVarint(3, m.moveData.relativeX)); if (m.moveData.relativeY !== undefined) b.push(fVarint(4, m.moveData.relativeY)); p.push(msg(5, b)); }
  if (m.focusData) { p.push(msg(6, [fVarint(1, m.focusData.focusState ?? 0)])); }
  if (m.rateButtonData) { const b = []; if (m.rateButtonData.buttonId !== undefined) b.push(fVarint(1, m.rateButtonData.buttonId)); if (m.rateButtonData.x !== undefined) b.push(fVarint(2, m.rateButtonData.x)); if (m.rateButtonData.y !== undefined) b.push(fVarint(3, m.rateButtonData.y)); p.push(msg(7, b)); }
  if (m.rateWheelData) { const b = []; if (m.rateWheelData.wheelDelta !== undefined) b.push(fVarint(1, m.rateWheelData.wheelDelta)); if (m.rateWheelData.x !== undefined) b.push(fVarint(2, m.rateWheelData.x)); if (m.rateWheelData.y !== undefined) b.push(fVarint(3, m.rateWheelData.y)); if (m.rateWheelData.buttonId !== undefined) b.push(fVarint(4, m.rateWheelData.buttonId)); p.push(msg(8, b)); }
  if (m.rateMoveData) { const b = []; if (m.rateMoveData.x !== undefined) b.push(fVarint(1, m.rateMoveData.x)); if (m.rateMoveData.y !== undefined) b.push(fVarint(2, m.rateMoveData.y)); if (m.rateMoveData.relativeX !== undefined) b.push(fVarint(3, m.rateMoveData.relativeX)); if (m.rateMoveData.relativeY !== undefined) b.push(fVarint(4, m.rateMoveData.relativeY)); p.push(msg(9, b)); }
  return enc(p);
}
export function encodeTouchMessage(t) {
  const p = [];
  if (t.action !== undefined) p.push(fVarint(1, t.action));
  if (t.eventCount !== undefined) p.push(fVarint(2, t.eventCount));
  for (const e of (t.events || [])) {
    const b = [];
    if (e.posX !== undefined) b.push(fVarint(1, e.posX));
    if (e.posY !== undefined) b.push(fVarint(2, e.posY));
    if (e.touchIndex !== undefined) b.push(fVarint(3, e.touchIndex));
    if (e.force !== undefined) b.push(fVarint(4, e.force));
    if (e.timestamp !== undefined) b.push(fVarint(5, e.timestamp));
    p.push(msg(3, b));
  }
  return enc(p);
}
export function encodeJpMessage(j) {
  const p = [];
  if (j.action !== undefined) p.push(fVarint(1, j.action));
  if (j.connId !== undefined) p.push(msg(2, [fBytes(1, str(j.connId))]));
  if (j.connIdAck !== undefined) p.push(msg(3, [fBytes(1, str(j.connIdAck))]));
  if (j.reportEvent !== undefined) p.push(msg(4, [fVarint(1, j.reportEvent)]));
  return enc(p);
}
export function encodeNegotiateMessage(n) {
  const p = [];
  if (n.version !== undefined) p.push(fVarint(1, n.version));
  if (n.comment !== undefined) p.push(fBytes(2, str(n.comment)));
  if (n.type !== undefined) p.push(fVarint(3, n.type));
  if (n.content !== undefined) p.push(fBytes(4, str(n.content)));
  if (n.startPbVersion !== undefined) p.push(fVarint(5, n.startPbVersion));
  if (n.serverOsType !== undefined) p.push(fVarint(6, n.serverOsType));
  if (n.xdeskVersion) {
    const x = [];
    if (n.xdeskVersion.version !== undefined) x.push(fVarint(1, n.xdeskVersion.version));
    if (n.xdeskVersion.xdeskVersion !== undefined) x.push(fBytes(3, str(n.xdeskVersion.xdeskVersion)));
    const cw = n.xdeskVersion.capabilityWord;
    const cwv = (cw && typeof cw === 'object') ? (cw.capabilityWord ?? 0) : cw;
    if (cwv !== undefined) x.push(msg(6, [fVarint(1, cwv)]));
    p.push(msg(7, x));
  }
  if (n.controlUserMsg) p.push(msg(8, encodeControlUserMessage(n.controlUserMsg)));
  if (n.controlSettingsMsg) p.push(msg(9, [n.controlSettingsMsg.privacyScreenEnabled !== undefined ? fVarint(1, n.controlSettingsMsg.privacyScreenEnabled ? 1 : 0) : null]));
  if (n.appliedControlSettingsMsg) p.push(msg(10, [n.appliedControlSettingsMsg.privacyScreenEnabled !== undefined ? fVarint(1, n.appliedControlSettingsMsg.privacyScreenEnabled ? 1 : 0) : null]));
  return enc(p);
}
export function encodeControlUserMessage(c) {
  const p = [];
  if (c.userId !== undefined) p.push(fBytes(1, str(c.userId)));
  if (c.userName !== undefined) p.push(fBytes(2, str(c.userName)));
  if (c.deviceId !== undefined) p.push(fBytes(3, str(c.deviceId)));
  if (c.deviceName !== undefined) p.push(fBytes(4, str(c.deviceName)));
  return enc(p);
}

// ---- top-level InputMessage ----
export function encodeInputMessage(body) {
  const p = [];
  if (body.version !== undefined) p.push(fVarint(1, body.version));
  if (body.keyboardMsg) p.push(msg(2, [(encodeKeyboardMessage(body.keyboardMsg))]));
  if (body.mouseMsg) p.push(msg(3, [(encodeMouseMessage(body.mouseMsg))]));
  if (body.touchMsg) p.push(msg(4, [(encodeTouchMessage(body.touchMsg))]));
  if (body.jpMsg) p.push(msg(9, [(encodeJpMessage(body.jpMsg))]));
  if (body.negotiateMsg) p.push(msg(21, [(encodeNegotiateMessage(body.negotiateMsg))]));
  if (body.controlUserMsg) p.push(msg(31, [(encodeControlUserMessage(body.controlUserMsg))]));
  if (body.controlSettingsMsg) p.push(msg(33, [body.controlSettingsMsg.privacyScreenEnabled !== undefined ? fVarint(1, body.controlSettingsMsg.privacyScreenEnabled ? 1 : 0) : null]));
  if (body.encodeParamsMsg) { const b = []; for (const [k, v] of [['switchMask', 1], ['width', 2], ['height', 3], ['fps', 4], ['resolutionMode', 7]]) if (body.encodeParamsMsg[k] !== undefined) b.push(fVarint(v, body.encodeParamsMsg[k])); p.push(msg(30, b)); }
  if (body.resolutionMsg) { const b = []; if (body.resolutionMsg.width !== undefined) b.push(fVarint(1, body.resolutionMsg.width)); if (body.resolutionMsg.height !== undefined) b.push(fVarint(2, body.resolutionMsg.height)); p.push(msg(15, b)); }
  return enc(p);
}

// ---- minimal decoder (enough for the controller handshake) ----
function readVarint(b, i) {
  let v = 0n, shift = 0n;
  while (true) {
    if (i >= b.length) throw new Error('varint out of range');
    const c = b[i++];
    v |= BigInt(c & 0x7f) << shift;
    if (!(c & 0x80)) break;
    shift += 7n;
    if (shift > 63n) throw new Error('varint too long');
  }
  return [Number(v), i];
}
function readLen(b, i) { const [n, i2] = readVarint(b, i); if (i2 + n > b.length) throw new Error('length out of range'); return [b.slice(i2, i2 + n), i2 + n]; }

// conn_id_data / conn_id_ack are messages wrapping the id at field 1 (string)
function parseIdField(v2) {
  let k = 0;
  while (k < v2.length) {
    const [t, k1] = readVarint(v2, k); k = k1;
    if ((t & 7) !== 2) break;
    const [sv, k2] = readLen(v2, k); k = k2;
    if ((t >> 3) === 1) return new TextDecoder().decode(sv);
  }
  return new TextDecoder().decode(v2);
}

/** Parses an InputMessage buffer into a plain object (only fields the controller needs). */
export function decodeInputMessage(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const out = {};
  let i = 0;
  while (i < b.length) {
    const [t, i1] = readVarint(b, i); i = i1;
    const field = t >> 3, wire = t & 7;
    if (wire === 0) { const [v, i2] = readVarint(b, i); i = i2; if (field === 1) out.version = v; continue; }
    if (wire !== 2) break;
    const [val, i2] = readLen(b, i); i = i2;
    if (field === 9) {
      const jp = {}; let j = 0;
      while (j < val.length) {
        const [t2, j1] = readVarint(val, j); j = j1;
        const f2 = t2 >> 3, w2 = t2 & 7;
        if (w2 === 0) { const [v, j2] = readVarint(val, j); j = j2; jp.action = v; continue; }
        if (w2 !== 2) break;
        const [v2, j2] = readLen(val, j); j = j2;
        if (f2 === 2) { jp.connIdData = parseIdField(v2); jp.action ??= JpAction.CONN_ID; }
        else if (f2 === 3) { jp.connIdAck = parseIdField(v2); jp.action ??= JpAction.CONN_ID_ACK; }
        else if (f2 === 4) jp.reportEvent = new TextDecoder().decode(v2);
      }
      out.jpMsg = jp;
    } else if (field === 21) {
      out.negotiateMsg = { raw: val.length };
    } else if (field === 31) {
      out.controlUserMsg = { raw: val.length };
    } else if (field === 3) {
      out.mouseMsg = { raw: val.length };
    } else if (field === 2) {
      out.keyboardMsg = { raw: val.length };
    } else {
      out['field_' + field] = val.length;
    }
  }
  return out;
}
