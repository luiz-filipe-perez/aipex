// Guard for tests/_isolate-home.mjs: the suite never touches the real home (spec: test isolation).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const real = process.env.AIPEX_TEST_REAL_HOME;
const snap = (dir) => { try { return fs.readdirSync(dir, { recursive: true }).sort().join('\n'); } catch { return 'absent'; } };

test('the preload points HOME, USERPROFILE and os.homedir() at a temp folder', () => {
  assert.ok(process.env.AIPEX_TEST_HOME, 'run through npm test (node --import ./tests/_isolate-home.mjs --test)');
  assert.equal(process.env.HOME, process.env.AIPEX_TEST_HOME);
  assert.equal(process.env.USERPROFILE, process.env.AIPEX_TEST_HOME);
  assert.equal(os.homedir(), process.env.AIPEX_TEST_HOME);
  assert.notEqual(path.resolve(os.homedir()), path.resolve(real));
  assert.equal(process.env.AIPEX_HOME, undefined);
});

test('an aipex command spawned without an explicit HOME writes only to the temp home', () => {
  const before = snap(path.join(real, '.aipex'));
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-guard-ws-'));
  try {
    const r = spawnSync(process.execPath, [path.join(root, 'install.mjs'), '--help'], { cwd: ws, encoding: 'utf8', env: process.env });
    assert.equal(r.status, 0, r.stderr);
    // doctor reads (and may create) user state through paths.mjs, the same resolver every command uses
    spawnSync(process.execPath, [path.join(root, 'scripts', 'init.mjs')], { cwd: ws, encoding: 'utf8', env: { ...process.env, AIPEX_WORKSPACE: ws } });
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
  assert.equal(snap(path.join(real, '.aipex')), before, 'real ~/.aipex must not change');
});

test('the preload starts the test process inside the temp home, so workspace discovery cannot climb into a real folder that has its own .aipex', () => {
  assert.equal(fs.realpathSync(process.cwd()), fs.realpathSync(process.env.AIPEX_TEST_HOME));
  // a child that inherits the cwd sees no .aipex/.aipe above it (the temp home is not under the real home)
  let d = fs.realpathSync(process.cwd()); const found = [];
  for (;;) { for (const n of ['.aipex', '.aipe']) if (fs.existsSync(path.join(d, n))) found.push(path.join(d, n)); const up = path.dirname(d); if (up === d) break; d = up; }
  assert.deepEqual(found, []);
});

test('the preload drops the variables of the calling session that point a command at a real folder', () => {
  const names = ['AIPEX_WORKSPACE', 'CLAUDE_PROJECT_DIR', 'CLAUDE_CONFIG_DIR', 'CLAUDE_PLUGIN_ROOT'];
  const env = { ...process.env, ...Object.fromEntries(names.map((n) => [n, root])) };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--import', './tests/_isolate-home.mjs', '-p', `JSON.stringify(${JSON.stringify(names)}.filter((n) => process.env[n] !== undefined))`], { cwd: root, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '[]');
});
