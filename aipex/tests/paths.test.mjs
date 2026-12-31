// Spec 015 P1, P2, P11, P12: one path module, a write guard for AIPe's folders, no legacy path left.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WS_ROWS, USER_ROWS, stateDir, userDir, aipeDir, aipeHomeDir, wsPath, userPath, upstreamDir,
  runtimeDir, assertWritable, inside,
} from '../scripts/lib/paths.mjs';
import { atomicWriteJson } from '../scripts/lib/common-workspace.mjs';
import { writeGuarded, removeGuarded } from '../scripts/lib/safe-fs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-paths-'));

// First-column paths of a 015 table, normalized to the row's base name (`roles/<id>.json` -> `roles`).
function specRows(heading) {
  const text = fs.readFileSync(path.join(ROOT, 'specs', '015-state-paths-migration.md'), 'utf8');
  const block = text.split(heading)[1].split(/\n### /)[0];
  const rows = [];
  for (const line of block.split('\n')) {
    if (!line.startsWith('| `')) continue;
    const cell = line.split('|')[1];
    for (const m of cell.matchAll(/`([^`]+)`/g)) rows.push(m[1].replace(/\/(\*|<).*$/, '').replace(/\/$/, ''));
  }
  return rows.sort();
}
const values = (rows) => Object.entries(rows).filter(([k]) => k !== 'lock').map(([, v]) => v).sort();

test('P1: one helper entry per row of 015 §3.1 and §3.2, no more, no less', () => {
  assert.deepEqual(values(WS_ROWS), specRows('### 3.1'));
  assert.deepEqual(values(USER_ROWS), specRows('### 3.2'));
});

test('helpers build the tree under the workspace and AIPEX_HOME', () => {
  const ws = tmp();
  const home = tmp();
  assert.equal(stateDir(ws), path.join(ws, '.aipex'));
  assert.equal(aipeDir(ws), path.join(ws, '.aipe'));
  assert.equal(wsPath(ws, 'roles'), path.join(ws, '.aipex', 'roles'));
  assert.equal(upstreamDir(ws), path.join(ws, '.aipex', 'upstream'));
  assert.equal(userDir({ AIPEX_HOME: home }), home);
  assert.equal(userDir({ HOME: home, USERPROFILE: home }), path.join(home, '.aipex'));
  assert.equal(aipeHomeDir({ HOME: home, USERPROFILE: home }), path.join(home, '.aipe'));
  assert.equal(userPath({ AIPEX_HOME: home }, 'limits'), path.join(home, 'state', 'limits.json'));
  assert.equal(runtimeDir({ AIPEX_HOME: home }, '9.9.9'), path.join(home, 'runtime', '9.9.9'));
  assert.throws(() => wsPath(ws, 'nope'), /unknown/);
});

test('P11: assertWritable refuses .aipe/ and ~/.aipe/, accepts .aipex/', () => {
  const ws = tmp();
  const home = tmp();
  const roots = [ws, home];
  assert.equal(assertWritable(path.join(ws, '.aipex', 'config.json'), { roots }), path.join(ws, '.aipex', 'config.json'));
  assert.doesNotThrow(() => assertWritable(path.join(ws, '.aipe-notes', 'x'), { roots }));
  assert.throws(() => assertWritable(path.join(ws, '.aipe', 'brain.yaml'), { roots }), /AIPe/);
  assert.throws(() => assertWritable(path.join(aipeHomeDir({ HOME: home }), 'workspaces.json'), { roots }), /AIPe/);
  const inAipe = userDir({ AIPEX_HOME: path.join(ws, '.aipe', 'h') });
  assert.throws(() => assertWritable(path.join(inAipe, 'config.json'), { roots: [inAipe] }), /AIPe/);
});

test('QA note 2: assertWritable refuses a path outside the workspace and the user directory', () => {
  const ws = tmp();
  const home = tmp();
  const env = { AIPEX_HOME: path.join(home, '.aipex') };
  const roots = [ws, userDir(env)];
  assert.doesNotThrow(() => assertWritable(path.join(userDir(env), 'runtime', 'x'), { env }), 'default root: the user dir');
  assert.throws(() => assertWritable(path.join(ws, 'x'), { env }), (e) => e.code === 'OUTSIDE_ROOTS', 'no workspace root given');
  for (const bad of [path.join(path.dirname(ws), 'sibling.txt'), path.join(ws, '..', 'up.txt'), path.join(home, 'outside-aipex.txt'), '/etc/x']) {
    assert.throws(() => assertWritable(bad, { roots }), (e) => e.code === 'OUTSIDE_ROOTS', bad);
  }
  assert.throws(() => assertWritable(path.join(ws, 'x'), { roots: [] }), (e) => e.code === 'OUTSIDE_ROOTS');
  const out = tmp();
  fs.symlinkSync(out, path.join(ws, 'link'), 'dir');
  assert.throws(() => assertWritable(path.join(ws, 'link', 'x.json'), { roots }), (e) => e.code === 'OUTSIDE_ROOTS', 'symlink escape');
  assert.ok(inside(path.join(ws, 'a'), ws) && inside(ws, ws) && !inside(path.dirname(ws), ws));
  assert.ok(inside('C:\\W\\a', 'c:\\w', 'win32') && !inside('C:\\x', 'C:\\w', 'win32'));
});

test('QA note 1: writeGuarded and removeGuarded refuse outside their roots and write nothing', () => {
  const ws = tmp();
  const out = tmp();
  const target = path.join(out, 'x.txt');
  assert.throws(() => writeGuarded(target, 'x', [ws]), (e) => e.code === 'OUTSIDE_ROOTS');
  assert.ok(!fs.existsSync(target));
  fs.writeFileSync(target, 'keep');
  assert.throws(() => removeGuarded(target, [ws]), (e) => e.code === 'OUTSIDE_ROOTS');
  assert.throws(() => writeGuarded(target, 'y', [ws], { append: true }), (e) => e.code === 'OUTSIDE_ROOTS');
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
  const f = path.join(ws, 'a', 'b.txt');
  writeGuarded(f, 'one', [ws], { mode: 0o755 });
  writeGuarded(f, 'two', [ws]);
  assert.equal(fs.readFileSync(f, 'utf8'), 'two');
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o755, 'an existing mode is kept');
  assert.throws(() => writeGuarded(f, 'three', [ws], { exclusive: true }), (e) => e.code === 'EEXIST');
  removeGuarded(f, [ws]);
  assert.ok(!fs.existsSync(f));
});

test('P11: a symlink into .aipe/ is resolved before the check', () => {
  const ws = tmp();
  fs.mkdirSync(path.join(ws, '.aipe'));
  fs.symlinkSync(path.join(ws, '.aipe'), path.join(ws, '.aipex'), 'dir');
  assert.throws(() => assertWritable(path.join(ws, '.aipex', 'config.json'), { roots: [ws] }), /AIPe/);
  assert.throws(() => assertWritable(path.join(ws, '.aipex', 'new', 'deep.json'), { roots: [ws] }), /AIPe/);
  assert.throws(() => atomicWriteJson(path.join(ws, '.aipex', 'config.json'), {}, [ws]), /AIPe/);
  assert.deepEqual(fs.readdirSync(path.join(ws, '.aipe')), []);
});

test('P11: Windows paths compare case-insensitively and with backslashes', () => {
  const roots = ['C:\\w', 'C:\\Users\\u'];
  assert.throws(() => assertWritable('C:\\Users\\u\\.AIPE\\mod\\x.json', { platform: 'win32', roots }), /AIPe/);
  assert.throws(() => assertWritable('C:\\w\\.Aipe\\brain.yaml', { platform: 'win32', roots }), /AIPe/);
  assert.doesNotThrow(() => assertWritable('c:\\W\\.aipex\\config.json', { platform: 'win32', roots }));
  assert.throws(() => assertWritable('C:\\other\\.aipex\\config.json', { platform: 'win32', roots }), (e) => e.code === 'OUTSIDE_ROOTS');
});

test('P12: upstream proposals live under .aipex/upstream/; AIPe policy files are never writable', () => {
  const ws = tmp();
  assert.doesNotThrow(() => assertWritable(path.join(upstreamDir(ws), 'model-policy.proposed.yaml'), { roots: [ws] }));
  for (const f of ['model-policy.yaml', 'execution-policy.yaml']) {
    assert.throws(() => assertWritable(path.join(aipeDir(ws), f), { roots: [ws] }), /AIPe/);
  }
});

// Static check of 015 §4.5 (scope split by PHASE2-CODE-CHANGES §2 decision 7).
const CODE = ['scripts', 'bin', 'hooks', 'install.mjs'];
const DOCS = ['skills', 'agents', 'method', 'templates', 'README.md', 'README.pt-BR.md', 'AGENTS.md', 'llms.txt', 'specs'];
function files(entries) {
  const out = [];
  const walk = (p) => {
    const st = fs.statSync(p);
    if (st.isDirectory()) for (const n of fs.readdirSync(p)) walk(path.join(p, n));
    else out.push(path.relative(ROOT, p).split(path.sep).join('/'));
  };
  for (const e of entries) if (fs.existsSync(path.join(ROOT, e))) walk(path.join(ROOT, e));
  return out;
}
const isComment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);
function scan(list, re, { skip = [], codeOnly = false } = {}) {
  const hits = [];
  for (const f of list) {
    if (skip.includes(f)) continue;
    fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((line, i) => {
      if (codeOnly && isComment(line)) return;
      if (re.test(line)) hits.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  return hits;
}

test('P2: no legacy state path in code or docs outside the allowed places', () => {
  const all = files([...CODE, ...DOCS]);
  const skip = ['specs/015-state-paths-migration.md', 'scripts/migrate.mjs'];
  const legacy = /\.aipe\/mod|~\/\.aipe(?!x)|\$HOME\/\.aipe(?!x)|%USERPROFILE%\\\.aipe(?!x)/;
  assert.deepEqual(scan(all, legacy, { skip }), []);
});

test('P2: code has no .aipex literal outside paths.mjs and never names AIPe policy files', () => {
  const code = files(CODE);
  assert.ok(code.includes('install.mjs') && code.includes('scripts/role.mjs'));
  assert.deepEqual(scan(code, /\.aipex\b/, { skip: ['scripts/lib/paths.mjs'], codeOnly: true }), []);
  assert.deepEqual(scan(code, /\.aipe\/(model|execution)-policy/, { codeOnly: true }), []);
  assert.deepEqual(scan(code, /['"`]\.aipe['"`/]/, { skip: ['scripts/lib/paths.mjs'], codeOnly: true }), []);
});

test('QA note 1: no raw write or remove call in code outside scripts/lib/safe-fs.mjs', () => {
  const raw = /\bfs\.(writeFileSync|appendFileSync|rmSync|rmdirSync|unlinkSync|renameSync|mkdirSync|cpSync|copyFileSync|chmodSync|writeFile|appendFile|rm|rmdir|unlink|rename|mkdir|cp|copyFile|chmod|createWriteStream|symlinkSync|truncateSync)\b/;
  assert.deepEqual(scan(files(CODE), raw, { skip: ['scripts/lib/safe-fs.mjs'], codeOnly: true }), []);
});
