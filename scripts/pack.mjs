#!/usr/bin/env node
// Zero-dependency release packer + generic secret scanner.
// Builds dist/xdesk-remote-<version>.zip with a top-level `xdesk-remote/` folder
// (ready to unzip directly into WorkBuddy's workbuddy-plugins-local directory).
// Usage:
//   node scripts/pack.mjs          # scan + build dist/xdesk-remote-<version>.zip
//   node scripts/pack.mjs --check  # only run secret/privacy hygiene scan
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const CHECK_ONLY = process.argv.includes('--check');

// Never ship user secrets or local runtime config.
const EXCLUDED_NAMES = new Set(['config.json', '.git', 'node_modules', 'dist', '__pycache__']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.zip', '.woff2']);

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDED_NAMES.has(ent.name)) continue;
    if (ent.name.startsWith('.env') && ent.name !== '.env.example') continue;
    if (ent.name.endsWith('.miora')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (ent.isFile()) out.push(full);
  }
  return out;
}

// Generic secret / credential patterns (do NOT list real personal identifiers here!).
const SECRET_PATTERNS = [
  { name: 'JWT token literal', re: /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/ },
  { name: 'GitHub token literal', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/ },
  { name: 'GitHub fine-grained PAT', re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/ },
  { name: 'Private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ }
];

function scanForSecrets(files) {
  const findings = [];
  for (const f of files) {
    const ext = path.extname(f).toLowerCase();
    if (BINARY_EXT.has(ext)) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const p of SECRET_PATTERNS) {
      if (p.re.test(text)) findings.push(`${path.relative(ROOT, f)}: ${p.name}`);
    }
  }
  return findings;
}

const allFiles = walk(ROOT);
const findings = scanForSecrets(allFiles);
if (findings.length) {
  console.error('❌ Privacy/secret check failed:');
  for (const f of findings) console.error('   - ' + f);
  process.exit(1);
}
console.log(`✅ Secret scan clean (${allFiles.length} text/binary files checked; config.json/.env excluded).`);
if (CHECK_ONLY) process.exit(0);

// Release archive payload (plugin runtime bundle).
const PAYLOAD_ROOTS = ['.codebuddy-plugin', 'ai.workbuddy', 'mcp.json', 'package.json', 'server', 'web', 'skills', 'README.md', 'README_EN.md', 'LICENSE', 'install.cmd'];
const PAYLOAD_SCRIPTS = ['get_token.py', 'setup.mjs'];

const filesToPack = [];
function addFile(full, arcRel) {
  filesToPack.push({ full, arc: arcRel.split(path.sep).join('/') });
}
for (const item of PAYLOAD_ROOTS) {
  const full = path.join(ROOT, item);
  if (!fs.existsSync(full)) continue;
  if (fs.statSync(full).isDirectory()) {
    for (const f of walk(full)) addFile(f, path.join(item, path.relative(full, f)));
  } else addFile(full, item);
}
for (const s of PAYLOAD_SCRIPTS) {
  const full = path.join(ROOT, 'scripts', s);
  if (fs.existsSync(full)) addFile(full, path.join('scripts', s));
}
filesToPack.sort((a, b) => a.arc.localeCompare(b.arc));

if (filesToPack.some((f) => path.basename(f.arc) === 'config.json')) {
  console.error('❌ config.json must never be included in the release archive.');
  process.exit(1);
}

// ---- Minimal ZIP writer (method 8 deflate, UTF-8 names) ----
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function dosDateTime(d) {
  const year = Math.max(1980, d.getFullYear());
  const time = ((d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)) & 0xffff;
  const date = (((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  return { time, date };
}

const chunks = [];
const central = [];
let offset = 0;
const now = dosDateTime(new Date());

for (const item of filesToPack) {
  const nameBuf = Buffer.from(`xdesk-remote/${item.arc}`, 'utf8');
  const raw = fs.readFileSync(item.full);
  const comp = zlib.deflateRawSync(raw, { level: 9 });
  const crc = crc32(raw);

  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4);       // version needed
  lh.writeUInt16LE(0x0800, 6);   // UTF-8 flag
  lh.writeUInt16LE(8, 8);        // deflate
  lh.writeUInt16LE(now.time, 10);
  lh.writeUInt16LE(now.date, 12);
  lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(comp.length, 18);
  lh.writeUInt32LE(raw.length, 22);
  lh.writeUInt16LE(nameBuf.length, 26);
  lh.writeUInt16LE(0, 28);

  chunks.push(lh, nameBuf, comp);

  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0);
  ch.writeUInt16LE(20, 4);
  ch.writeUInt16LE(20, 6);
  ch.writeUInt16LE(0x0800, 8);
  ch.writeUInt16LE(8, 10);
  ch.writeUInt16LE(now.time, 12);
  ch.writeUInt16LE(now.date, 14);
  ch.writeUInt32LE(crc, 16);
  ch.writeUInt32LE(comp.length, 20);
  ch.writeUInt32LE(raw.length, 24);
  ch.writeUInt16LE(nameBuf.length, 28);
  ch.writeUInt32LE(offset, 42);
  central.push(Buffer.concat([ch, nameBuf]));

  offset += lh.length + nameBuf.length + comp.length;
}

const centralBuf = Buffer.concat(central);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(filesToPack.length, 8);
eocd.writeUInt16LE(filesToPack.length, 10);
eocd.writeUInt32LE(centralBuf.length, 12);
eocd.writeUInt32LE(offset, 16);

const zipBuf = Buffer.concat([...chunks, centralBuf, eocd]);
const distDir = path.join(ROOT, 'dist');
fs.mkdirSync(distDir, { recursive: true });
const outFile = path.join(distDir, `xdesk-remote-${pkg.version}.zip`);
fs.writeFileSync(outFile, zipBuf);
console.log(`✅ Release archive written: ${outFile} (${zipBuf.length} bytes, ${filesToPack.length} files, 0 secrets).`);
