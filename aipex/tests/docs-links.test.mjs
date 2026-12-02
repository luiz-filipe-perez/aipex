// Fails when a relative markdown link in aipex/ docs (or the fork's README/UPSTREAM) points to a file
// or heading that does not exist. Node built-ins only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const aipex = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(aipex, '..');
const SKIP = new Set(['node_modules', '.git', 'fixtures']);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.md')) out.push(p);
  }
  return out;
}

const noFences = (s) => s.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '');
const strip = (s) => noFences(s).replace(/`[^`\n]*`/g, '');
const slug = (h) =>
  h.trim().toLowerCase().replace(/[`*_~]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-');
const anchors = (file) =>
  new Set([...noFences(readFileSync(file, 'utf8')).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)].map((m) => slug(m[1])));

test('relative markdown links resolve (file and #heading)', () => {
  const files = walk(aipex);
  for (const extra of ['.github/README.md', 'UPSTREAM.md']) {
    const p = join(root, extra);
    if (existsSync(p)) files.push(p);
  }
  const broken = [];
  for (const file of files) {
    const text = strip(readFileSync(file, 'utf8'));
    for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const href = m[1];
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue; // http:, mailto:, ...
      const [path, hash] = href.split('#');
      const target = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
      const where = `${relative(root, file)} -> ${href}`;
      if (!existsSync(target)) { broken.push(where); continue; }
      if (hash && target.endsWith('.md') && statSync(target).isFile() && !anchors(target).has(hash.toLowerCase())) {
        broken.push(`${where} (no such heading)`);
      }
    }
  }
  assert.deepEqual(broken, [], `broken links:\n${broken.join('\n')}`);
});
