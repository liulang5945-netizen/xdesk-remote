# Contributing to xdesk-remote

Thanks for considering contributing! This project stays **zero-dependency at runtime** — please keep PRs free of npm runtime packages unless there is a compelling reason.

## Development setup

Requirements:
- Node.js >= 18 (Node 20/22 recommended)
- For token auto-extraction on Windows: Python 3 and a logged-in WorkBuddy desktop client

```bash
git clone https://github.com/liulang5945-netizen/xdesk-remote.git
cd xdesk-remote
npm test                 # run unit tests (node:test, no external packages)
npm run check:privacy    # generic secret / token scan
npm start                # start local panel at http://127.0.0.1:18790/
```

### UI preview without an account

Open `http://127.0.0.1:18790/?demo=1` after `npm start` to explore the UI with synthetic demo devices and a mock desktop canvas — no WorkBuddy account or cloud session needed.

## Commit & PR guidelines

1. Branch from `main` (`feat/...`, `fix/...`).
2. Add or update tests in `test/` using `node:test`. Bug fixes should include a test that fails without the fix.
3. Never commit `config.json`, `.env`, signed stream URLs, tokens, or real device IDs. Test fixtures use synthetic UUIDs and generated tokens.
4. Run `npm test` and `node scripts/pack.mjs --check` before opening a PR.
5. Keep the browser UI self-contained in `web/index.html` and protocol codec isomorphic in `server/protocol.mjs` (no Node-only APIs inside `protocol.mjs`).
