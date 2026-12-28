// Tracks keyboard keys and mouse buttons pressed on the remote host so releases are
// always delivered and never latched. Pure ES module: usable in browser and Node tests.

export const MODIFIER_VKS = new Set([16, 17, 18, 20, 91, 92, 144, 145]);

export class InputTracker {
  constructor({ allowKeyRepeat = false } = {}) {
    this.allowKeyRepeat = Boolean(allowKeyRepeat);
    this.keys = new Map();     // code -> { virtualKey, location }
    this.buttons = new Map();  // buttonId -> { x, y }
    this.lastPos = { x: 0, y: 0 };
  }

  setAllowKeyRepeat(on) {
    this.allowKeyRepeat = Boolean(on);
  }

  setPos(x, y) {
    if (Number.isFinite(x) && Number.isFinite(y)) this.lastPos = { x, y };
  }

  /**
   * Returns a KEY_DOWN body to send, or null if suppressed.
   * When allowKeyRepeat is true, non-modifier keys already held may emit repeat:1
   * while keeping a single entry in `keys` so keyUp/releaseAll sends exactly one KEY_UP.
   */
  keyDown(code, virtualKey, location, repeat = false) {
    if (virtualKey == null || !Number.isFinite(Number(virtualKey))) return null;
    const vk = Number(virtualKey);
    const loc = Number(location || 0);
    if (this.keys.has(code) || repeat) {
      if (this.allowKeyRepeat && repeat && this.keys.has(code) && !MODIFIER_VKS.has(vk)) {
        return { keyboardMsg: { action: 1, virtualKey: vk, location: loc, repeat: 1 } };
      }
      return null;
    }
    const key = { virtualKey: vk, location: loc };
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
