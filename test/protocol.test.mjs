import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeInputMessage, decodeInputMessage, MouseAction, KeyAction, JpAction } from '../server/protocol.mjs';

const hex = (bytes) => Buffer.from(bytes).toString('hex');

test('keyboard key-down encodes into InputMessage.keyboard_msg (field 2)', () => {
  const b = encodeInputMessage({ keyboardMsg: { action: KeyAction.KEY_DOWN, virtualKey: 0x41 } });
  assert.equal(hex(b), '120408011041');
});
test('mouse move encodes into InputMessage.mouse_msg (field 3) > move_data (field 5)', () => {
  const b = encodeInputMessage({ mouseMsg: { action: MouseAction.MOUSE_MOVE, moveData: { x: 100, y: 200 } } });
  assert.equal(hex(b), '1a0908052a05086410c801');
});
test('mouse button down encodes button_data (field 3)', () => {
  const b = encodeInputMessage({ mouseMsg: { action: MouseAction.BUTTON_DOWN, buttonData: { buttonId: 1, x: 10, y: 20 } } });
  assert.equal(hex(b), '1a0a08011a060801100a1814');
});
test('CONN_ID message encodes jp_msg (field 9) > conn_id_data (field 2) > id (field 1)', () => {
  const b = encodeInputMessage({ jpMsg: { action: JpAction.CONN_ID, connId: 'abc' } });
  assert.equal(hex(b), '4a09080112050a03616263');
});
test('empty InputMessage encodes to empty buffer', () => {
  assert.equal(encodeInputMessage({}).length, 0);
});
test('decodeInputMessage parses a 42-byte host CONN_ID frame with a 32-char hex id', () => {
  // Synthetic 42-byte CONN_ID frame with a fixed, non-live 32-char id (no real session data).
  const hexFrame = '08014a26080112220a203031323334353637383961626364656630313233343536373839616263646566';
  const msg = decodeInputMessage(Buffer.from(hexFrame, 'hex'));
  assert.equal(msg.version, 1);
  assert.equal(msg.jpMsg.action, JpAction.CONN_ID);
  assert.match(msg.jpMsg.connIdData, /^[0-9a-f]{32}$/);
});
test('encode/decode roundtrip for CONN_ID_ACK', () => {
  const bytes = encodeInputMessage({ jpMsg: { action: JpAction.CONN_ID_ACK, connIdAck: 'aabbcc' } });
  const msg = decodeInputMessage(bytes);
  assert.equal(msg.jpMsg.action, JpAction.CONN_ID_ACK);
  assert.equal(msg.jpMsg.connIdAck, 'aabbcc');
});
