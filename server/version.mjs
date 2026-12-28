// Single source of truth for the xdesk-remote version string.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

function readVersion(rel) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    if (typeof data?.version === 'string' && data.version.trim()) return data.version.trim();
  } catch { /* fallback */ }
  return '';
}

export const VERSION =
  readVersion('package.json')
  || readVersion(path.join('.codebuddy-plugin', 'plugin.json'))
  || '1.3.0';
