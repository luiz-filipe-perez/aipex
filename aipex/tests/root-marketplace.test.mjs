// Spec 029 §3.3 item 3 / §12 item 1: `claude plugin marketplace add luiz-filipe-perez/aipex` needs the marketplace at the repository root.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(ROOT, '..');
const j = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

test('root .claude-plugin/marketplace.json is valid, named aipex, owned like the subfolder one, and lists only the aipex plugin from ./aipex', () => {
  const m = j(path.join(REPO, '.claude-plugin', 'marketplace.json'));
  const sub = j(path.join(ROOT, '.claude-plugin', 'marketplace.json'));
  assert.equal(m.name, 'aipex');
  assert.deepEqual(m.owner, sub.owner);
  assert.equal(m.plugins.length, 1);
  assert.equal(m.plugins[0].name, 'aipex');
  assert.equal(m.plugins[0].source, './aipex');
  assert.ok(fs.existsSync(path.join(REPO, m.plugins[0].source, '.claude-plugin', 'plugin.json')), 'the plugin folder has no plugin.json');
  assert.equal(j(path.join(REPO, m.plugins[0].source, '.claude-plugin', 'plugin.json')).name, 'aipex');
  if (m.plugins[0].icon) assert.ok(fs.existsSync(path.join(REPO, m.plugins[0].icon)), 'the icon path does not exist');
});

test('the AIPe plugin.json at the root is not touched: still the plugin "aipe"', () => {
  assert.equal(j(path.join(REPO, '.claude-plugin', 'plugin.json')).name, 'aipe');
  const up = fs.readFileSync(path.join(REPO, 'UPSTREAM.md'), 'utf8');
  assert.match(up, /\.claude-plugin\/marketplace\.json/);
});
