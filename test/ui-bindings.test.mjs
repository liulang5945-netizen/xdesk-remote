import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(HERE, '..', 'web', 'index.html'), 'utf8');

test('every button with an id in web/index.html is wired to an event handler', () => {
  const tags = html.match(/<button\b[^>]*>/g) || [];
  const unbound = [];
  for (const tag of tags) {
    const idMatch = tag.match(/\bid="([^"]+)"/);
    if (!idMatch) continue;
    const id = idMatch[1];
    const $id = "$('" + id + "')";
    const hasDirectBinding = [`${$id}.onclick`, `${$id}.ondblclick`, `${$id}.onchange`, `${$id}.oninput`, `${$id}.addEventListener`]
      .some((s) => html.includes(s));
    const hasDelegatedBinding =
      (tag.includes('data-open-tab=') && html.includes("querySelectorAll('[data-open-tab]')")) ||
      (tag.includes('data-q=') && html.includes("querySelectorAll('#qCards .q-card')")) ||
      (tag.includes('data-fit=') && html.includes("querySelectorAll('#fitSeg button')")) ||
      (tag.includes('data-tab=') && html.includes("querySelectorAll('#drawerTabs .drawer-tab')"));
    if (!hasDirectBinding && !hasDelegatedBinding) unbound.push(id);
  }
  assert.deepEqual(unbound, [], 'Buttons missing click/handler bindings: ' + unbound.join(', '));
});

test('hero Enter Desktop button explicitly calls connectSession', () => {
  assert.match(html, /\$\('btn-enter-desktop'\)\.onclick\s*=\s*\(\)\s*=>\s*connectSession\(\)/);
});
