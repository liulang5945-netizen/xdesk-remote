// Local verification helper: extracts dist zip to temp dir and smoke-tests unpacked panel.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const zipPath = path.join(ROOT, 'dist', `xdesk-remote-${pkg.version}.zip`);

// Use PowerShell Expand-Archive on Windows, unzip elsewhere.
const td = fs.mkdtempSync(path.join(os.tmpdir(), 'xdesk-verify-'));
try {
  if (process.platform === 'win32') {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const r = spawnSync(ps, ['-NoProfile', '-Command', `Expand-Archive -LiteralPath "${zipPath}" -DestinationPath "${td}" -Force`], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('Expand-Archive failed: ' + r.stderr);
  } else {
    const r = spawnSync('unzip', ['-q', zipPath, '-d', td], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('unzip failed: ' + r.stderr);
  }
  const pluginDir = path.join(td, 'xdesk-remote');
  if (fs.existsSync(path.join(pluginDir, 'config.json'))) throw new Error('config.json present in extracted zip!');
  const smoke = `
    import('./server/panel.mjs').then(async (m) => {
      const p = m.createPanel({ configPath: 'Z:/no-such-file.json', autoConfig: false });
      const { url } = await p.listen(0);
      const html = await (await fetch(url)).text();
      const st = await (await fetch(url + 'api/status')).json();
      if (!html.includes('XDesk 远程控制台') || st.version !== ${JSON.stringify(pkg.version)}) throw new Error('unexpected panel response: ' + JSON.stringify(st));
      p.close();
      console.log('unpacked smoke OK; html bytes=' + html.length);
    });
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', smoke], { cwd: pluginDir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('smoke failed: ' + r.stderr);
  console.log(r.stdout.trim());
  console.log('verify-release PASSED');
} finally {
  fs.rmSync(td, { recursive: true, force: true });
}
