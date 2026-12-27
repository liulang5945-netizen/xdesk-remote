<div align="center">

<img src="docs/assets/social-preview.png" alt="xdesk-remote" width="100%" />

**PC-to-PC WebRTC Remote Desktop for WorkBuddy — Local MCP Plugin & Standalone Control Panel**

View and control another computer from your desktop browser using the xDesk protocol (cloud session allocation → stream URL signing → WebRTC media → DataChannel `windows_input` input injection). Works across networks through the cloud relay — **no shared LAN required**, **zero runtime npm dependencies**.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/liulang5945-netizen/xdesk-remote/actions/workflows/ci.yml/badge.svg)](https://github.com/liulang5945-netizen/xdesk-remote/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/liulang5945-netizen/xdesk-remote?color=2b6aff)](https://github.com/liulang5945-netizen/xdesk-remote/releases)
![Node](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)
![Deps](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen)

[中文文档](README.md) · [Download Releases](https://github.com/liulang5945-netizen/xdesk-remote/releases) · [Report an Issue](https://github.com/liulang5945-netizen/xdesk-remote/issues)

</div>

---

## Screenshots

| Device Home | Remote Session + Floating Capsule Bar | Control Center Drawer |
|---|---|---|
| ![Home](docs/assets/screenshot-home.png) | ![Session](docs/assets/screenshot-session.png) | ![Drawer](docs/assets/screenshot-drawer.png) |

Screenshots are rendered in the built-in **account-free demo mode** (`?demo=1`), using synthetic devices and a canvas mock desktop — zero personal data.

## Highlights

- **Real PC → PC remote desktop**: device discovery (`devices/online`), `pushtoken → alloc → urlsign → WebRTC pullstream`, CONN_ID handshake over `DataChannel("protobuf")`, and mouse/keyboard input encoded as `windows_input.InputMessage`.
- **Zero-config bootstrap & self-healing tokens**:
  - Automatically reads local controller identity from the WorkBuddy desktop `device-report` file and extracts the signed-in account JWT via bundled `scripts/get_token.py` (Windows).
  - Proactive JWT `exp` check **plus automatic re-extraction and retry on HTTP 401**.
  - Token stays in a local config file (`0600` permissions) outside the repository and is **never serialized to browser HTTP responses**.
- **Quality & bitrate control**: presets `720p30`, `1080p30`, `1080p60`, `2K60` encoded into signed stream parameters (`resw`/`resh`/`framerate`), plus SDP `b=AS` bitrate cap. Apply quality changes mid-session with one-click reconnect.
- **Live latency telemetry**: 1-second `getStats()` polling for RTT, estimated link latency (RTT/2 + decode + jitter buffer), FPS, bitrate, resolution, jitter and packet loss.
- **Fullscreen & zoom that actually work in iframes**: automatic CSS fullscreen fallback when native `requestFullscreen()` is blocked; 50–200% zoom, contain/cover/native-fit modes, Ctrl+wheel zoom, middle-button pan, letterbox-accurate mouse mapping.
- **Privacy screen toggle & audio toggle**: sends `controlSettingsMsg.privacyScreenEnabled` (effect depends on host client support) and toggles WebRTC audio playback.

## Quick Start

### Prerequisites

- Node.js **18+**; Python 3 on Windows if you want automatic token extraction.
- WorkBuddy desktop client installed and signed in with the **same account** on both machines. Target machine must enable **Allow remote connection** (`xdeskViewFlag=1`). One active remote session per host at a time.

### Option A — One-click WorkBuddy plugin install (recommended)

Download and unzip the release zip (or `git clone` this repo), then run:

```bash
# Windows: double-click install.cmd, or:
node scripts/setup.mjs --start
```

This copies the plugin into `~/.workbuddy/plugins/marketplaces/workbuddy-plugins-local/xdesk-remote` (never touches an existing `config.json`), registers it in `workbuddy-plugins-local/.codebuddy-plugin/marketplace.json`, extracts your local token and device ID into the plugin data directory, and launches the panel. Restart/refresh WorkBuddy to enable the **XDesk PC Remote** connector and `pc-remote` skill.

### Option B — Standalone control panel

```bash
git clone https://github.com/liulang5945-netizen/xdesk-remote.git
cd xdesk-remote
npm start
# opens http://127.0.0.1:18790/ (token stored in ~/.xdesk-remote/config.json, outside the repo)
```

### Non-Windows platforms (macOS / Linux)

Automatic process-memory extraction is Windows-only. Supply a token via any of:
1. Panel **Control Center → Settings → Save manual Token** (UI, password-masked input).
2. Environment variable: `XDESK_TOKEN="<token>" npm start`.
3. `~/.xdesk-remote/config.json`: `{ "apiBase": "https://www.codebuddy.cn", "token": "<token>" }`.

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl + Alt + F` | Toggle fullscreen |
| `Esc` (in fullscreen) | Exit fullscreen (otherwise sent to remote host) |
| `Ctrl + Esc` | Pause / resume sending keyboard input to remote |
| `Shift + Esc` | Disconnect and return to home |
| `Ctrl + wheel` / middle-button drag | Zoom (50–200%) / pan |

## Project Structure

- `server/protocol.mjs` — isomorphic `windows_input.InputMessage` protobuf wire encoder & minimal decoder (no Node APIs inside).
- `server/session.mjs` — cloud `remotedesk` REST client (`pushtoken`, `alloc`, `urlsign`, `start`, `stop`) with automatic 401 token refresh, plus media gateway `gatewayPull` SDP exchange.
- `server/autoconfig.mjs` — local identity & token bootstrap, expiry detection, merge-safe external config storage.
- `server/panel.mjs` — loopback-only HTTP API & UI server; keeps secrets server-side.
- `server/mcp.mjs` — stdio MCP server exposing `xdesk_open_panel`, `xdesk_status`, `xdesk_protocol_info`, `xdesk_encode_input`, `xdesk_session_action`, `xdesk_cloud_request`.
- `web/index.html` — self-contained frontend (no build step, no external assets).

## Development

```bash
npm test                 # node:test unit tests on synthetic fixtures
node scripts/pack.mjs    # builds dist/xdesk-remote-<version>.zip + runs secret scan
# UI preview without an account:
node server/standalone.mjs --port 18790
# then open http://127.0.0.1:18790/?demo=1
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## Security, Disclaimer & License

- **Unofficial community project.** Not affiliated with, endorsed by, or sponsored by WorkBuddy / CodeBuddy or NetEase UU Remote. UU Remote is referenced solely as a UI/UX inspiration.
- Panel binds strictly to `127.0.0.1`. Tokens and signed URLs are never sent to the frontend. CI runs a generic secret scanner on every commit.
- **Use only on devices you own or have explicit permission to access.** You are responsible for complying with applicable laws and service terms.
- Licensed under the [MIT License](LICENSE).
