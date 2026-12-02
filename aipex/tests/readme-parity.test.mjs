// README.md and README.pt-BR.md have the same section structure (same count and levels of headings, outside code fences).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const levels = (f) => { let fence = false; const out = []; for (const l of fs.readFileSync(path.join(root, f), 'utf8').split('\n')) { if (/^```/.test(l)) fence = !fence; const m = !fence && /^(#{1,6}) /.exec(l); if (m) out.push(m[1].length); } return out; };

test('README EN and PT have the same heading structure', () => {
  assert.deepEqual(levels('README.pt-BR.md'), levels('README.md'));
});

test('llms.txt points to docs/INDEX.md, which exists', () => {
  assert.match(fs.readFileSync(path.join(root, 'llms.txt'), 'utf8'), /\(docs\/INDEX\.md\)/);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'INDEX.md')));
});
