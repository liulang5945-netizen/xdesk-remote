// User settings schema, defaults and validation. Pure ES module (browser + Node).

export const QUALITY_KEYS = Object.freeze(['smooth', 'balanced', 'hd', 'original']);
export const FIT_KEYS = Object.freeze(['contain', 'cover', '100%']);
export const CURSOR_STYLES = Object.freeze(['default', 'crosshair', 'none']);
export const MAX_BITRATE_OPTIONS = Object.freeze([0, 4000, 8000, 15000, 25000]);

export const DEFAULT_SETTINGS = Object.freeze({
  qualityPreset: 'balanced',
  maxBitrate: 0,
  privacyScreen: false,
  fit: 'contain',
  zoom: 100,
  cursorStyle: 'default',
  hudEnabled: true,
  lastDeviceId: '',
  keyRepeat: false,
  autoReconnect: true
});

export function normalizeSettings(raw, base = DEFAULT_SETTINGS) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = { ...base };
  if (QUALITY_KEYS.includes(src.qualityPreset)) out.qualityPreset = src.qualityPreset;
  if (src.maxBitrate !== undefined) {
    const n = Number(src.maxBitrate);
    if (Number.isFinite(n) && n >= 0 && n <= 50000) out.maxBitrate = Math.round(n);
  }
  if (typeof src.privacyScreen === 'boolean') out.privacyScreen = src.privacyScreen;
  if (FIT_KEYS.includes(src.fit)) out.fit = src.fit;
  if (CURSOR_STYLES.includes(src.cursorStyle)) out.cursorStyle = src.cursorStyle;
  if (src.zoom !== undefined) {
    const z = Number(src.zoom);
    if (Number.isFinite(z)) out.zoom = Math.max(50, Math.min(200, Math.round(z)));
  }
  if (typeof src.hudEnabled === 'boolean') out.hudEnabled = src.hudEnabled;
  if (typeof src.lastDeviceId === 'string' && /^[a-zA-Z0-9-]{0,64}$/.test(src.lastDeviceId)) {
    out.lastDeviceId = src.lastDeviceId;
  }
  if (typeof src.keyRepeat === 'boolean') out.keyRepeat = src.keyRepeat;
  if (typeof src.autoReconnect === 'boolean') out.autoReconnect = src.autoReconnect;
  return out;
}
