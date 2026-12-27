// Tracks keyboard keys and mouse buttons pressed on the remote host so releases are
// always delivered and never latched. Pure ES module: usable in browser and Node tests.

export class InputTracker {
  constructor() {
    this.keys = new Map();     // code -> { virtualKey, location }
    this.buttons = new Map();  // buttonId -> { x, y }
    this.lastPos = { x: 0, y: 0 };
  }

  setPos(x, y) {
    if (Number.isFinite(x) && Number.isFinite(y)) this.lastPos = { x, y };
  }

  /** Returns a KEY_DOWN body to send, or null if the key is already held (suppress OS key-repeat storms). */
  keyDown(code, virtualKey, location, repeat = false) {
    if (this.keys.has(code)) return null;
    if (repeat) return null; // key already down or missed keyup; avoid duplicate press
    if (virtualKey == null || !Number.isFinite(Number(virtualKey))) return null;
    const key = { virtualKey: Number(virtualKey), location: Number(location || 0) };
    this.keys.set(code, key);
    return { keyboardMsg: { action: 1, ...key } }; // KeyAction.KEY_DOWN = 1
  }

  /** Always returns KEY_UP for tracked keys, regardless of current pause state. */
  keyUp(code) {
    const key = this.keys.get(code);
    if (!key) return null;
    this.keys.delete(code);
    return { keyboardMsg: { action: 2, ...key } }; // KeyAction.KEY_UP = 2
  }

  mouseDown(buttonId, x, y) {
    this.setPos(x, y);
    this.buttons.set(buttonId, { x: this.lastPos.x, y: this.lastPos.y });
    return { mouseMsg: { action: 1, buttonData: { buttonId, x: this.lastPos.x, y: this.lastPos.y } } }; // BUTTON_DOWN = 1
  }

  /** Always releases tracked button even if pointer moved off the video element. */
  mouseUp(buttonId, x, y) {
    if (!this.buttons.has(buttonId)) return null;
    this.buttons.delete(buttonId);
    if (x !== undefined && y !== undefined) this.setPos(x, y);
    return { mouseMsg: { action: 2, buttonData: { buttonId, x: this.lastPos.x, y: this.lastPos.y } } }; // BUTTON_UP = 2
  }

  /**
   * Releases every held mouse button and every held keyboard key (in safe order: mouse first, then keys),
   * and clears internal state. Idempotent: a second call returns [].
   */
  releaseAll() {
    const out = [];
    for (const [buttonId] of this.buttons) {
      out.push({ mouseMsg: { action: 2, buttonData: { buttonId, x: this.lastPos.x, y: this.lastPos.y } } });
    }
    this.buttons.clear();
    for (const [, key] of this.keys) {
      out.push({ keyboardMsg: { action: 2, virtualKey: key.virtualKey, location: key.location } });
    }
    this.keys.clear();
    return out;
  }
}
