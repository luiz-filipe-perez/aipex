// Spec 012 R2-N5: one common lock (`state/config.lock`) for every write of user state or configuration.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cli } from '../scripts/config-cmd.mjs';
import { cli as hintsCli } from '../scripts/hints.mjs';
import { cli as pauseCli } from '../scripts/pause.mjs';
import { cli as catalogCli } from '../scripts/catalog.mjs';
import { cli as valueCli } from '../scripts/value.mjs';
import { setup } from './config-fixture.mjs';
import { world, runInit } from './onboard-fixture.mjs';
import { applyChange, readUserFiles, acquireConfigLock } from '../scripts/lib/config-write.mjs';
import { acquireLock } from '../scripts/lib/safe-fs.mjs';
import { userDir, userPath } from '../scripts/lib/paths.mjs';

function mk() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-config-lock-'));
  const home = path.join(root, 'home');
  const ws = path.join(root, 'ws');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(ws, '.aipe'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.aipex'), { recursive: true });
  const env = { HOME: home, USERPROFILE: home, AIPEX_NOW: '2026-12-04T12:00:00Z' };
  fs.mkdirSync(path.join(userDir(env), 'state'), { recursive: true });
  fs.writeFileSync(userPath(env, 'hints'), '{"schema":"aipex/hints/1","version":1,"shown":{}}\n');
  return { root, ws, env };
}
const lockFile = (s) => path.join(userDir(s.env), 'state', 'config.lock');
const run = (s, argv, input) => {
  const out = [];
  const old = process.cwd();
  process.chdir(s.ws);
  try { const code = cli(argv, { log: (l) => out.push(l), err: (l) => out.push(l), env: { ...s.env }, input, terminal: () => null }); return { code, out: out.join('\n') }; } finally { process.chdir(old); }
};
const polPath = (s) => userPath(s.env, 'policy');
const journalPath = (s) => userPath(s.env, 'journal');
const take = (s) => { const r = acquireLock(lockFile(s), [userDir(s.env)]); assert.ok(r); return r; };

test('R2-N5: with the common lock held, applyChange gives CONFIG_BUSY and writes nothing', () => {
  const s = mk();
  const release = take(s);
  try {
    const f = readUserFiles(s.env);
    const w = applyChange({ env: s.env, files: { policy: { profile: 'frugal' } }, before: { policy: f.policy.hash }, changes: [{ file: 'policy', key: 'policy.profile', from: null, to: 'frugal' }], now: Date.parse(s.env.AIPEX_NOW) });
    assert.deepEqual([w.ok, w.id], [false, 'CONFIG_BUSY']);
    assert.equal(fs.existsSync(polPath(s)), false);
    assert.equal(fs.existsSync(journalPath(s)), false);
    assert.equal(fs.existsSync(userPath(s.env, 'snapshots')), false);
  } finally { release(); }
});

test('R2-N5: with the common lock held, a config set (writeLayer) exits 9 CONFIG_BUSY and writes nothing', () => {
  const s = mk();
  const release = take(s);
  try {
    const r = run(s, ['config', 'set', 'policy.caps.parallel.max', '2', '--why', 'save']);
    assert.equal(r.code, 9, r.out);
    assert.match(r.out, /CONFIG_BUSY/);
    assert.equal(fs.existsSync(polPath(s)), false);
    assert.equal(fs.existsSync(journalPath(s)), false);
  } finally { release(); }
});

test('R2-N5: with the common lock held, reset --all-state exits 9 RESET_BUSY and removes nothing', () => {
  const s = mk();
  const release = take(s);
  try {
    const r = run(s, ['reset', '--all-state', '--json'], ['y']);
    assert.equal(r.code, 9, r.out);
    assert.match(r.out, /RESET_BUSY/);
    assert.equal(fs.existsSync(userPath(s.env, 'hints')), true);
    assert.equal(fs.existsSync(journalPath(s)), false);
    assert.equal(fs.existsSync(lockFile(s)), true, 'the foreign lock is not ours to remove');
  } finally { release(); }
});

test('R2-N5: the lock is reentrant inside one process and released after the outermost release', () => {
  const s = mk();
  const outer = acquireConfigLock(s.env);
  const inner = acquireConfigLock(s.env);
  assert.ok(outer && inner);
  inner(); inner();
  assert.equal(fs.existsSync(lockFile(s)), true, 'the outer holder still has it');
  const third = acquireConfigLock(s.env); // after an inner release the count is still the outer's, so this nests instead of failing
  assert.ok(third, 'a nested take after an inner release still works');
  third();
  assert.equal(fs.existsSync(lockFile(s)), true, 'the outer holder still has it after the third');
  outer();
  assert.equal(fs.existsSync(lockFile(s)), false);
  // and a write leaves no lock behind
  assert.equal(run(s, ['config', 'set', 'policy.caps.parallel.max', '2', '--why', 'save']).code, 0);
  assert.equal(fs.existsSync(lockFile(s)), false);
});

// Two real processes: the other one holds the common lock for a while; the write and the reset wait for it, then go through.
// The holder writes a marker file just before it releases; a waiter that finished can only have done so after that (no clock).
function holder(s, ms) {
  const marker = path.join(s.root, 'released');
  const code = `import fs from 'node:fs';
import { acquireConfigLock } from ${JSON.stringify(new URL('../scripts/lib/config-write.mjs', import.meta.url).href)};
const r = acquireConfigLock(${JSON.stringify(s.env)}); if (!r) process.exit(3);
process.stdout.write('ready\\n'); setTimeout(() => { fs.writeFileSync(${JSON.stringify(marker)}, 'x'); r(); process.exit(0); }, ${ms});`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ready = new Promise((res, rej) => { child.stdout.once('data', res); child.once('exit', (c) => rej(new Error(`holder exited ${c}`))); });
  const exited = new Promise((res) => child.once('exit', res));
  return { ready, exited, released: () => fs.existsSync(marker) };
}

test('R2-N5: a layer write started while another process holds the lock waits for it and is not lost', async () => {
  const s = mk();
  const h = holder(s, 400);
  await h.ready;
  const r = run(s, ['config', 'set', 'policy.caps.parallel.max', '2', '--why', 'save']);
  assert.equal(r.code, 0, r.out);
  assert.equal(h.released(), true, 'the write only went through after the holder wrote its marker, i.e. released');
  assert.equal(JSON.parse(fs.readFileSync(polPath(s), 'utf8')).caps.parallel.max, 2);
  await h.exited;
});

test('R2-N5: a reset started while another process holds the lock waits, then removes the state', async () => {
  const s = mk();
  const h = holder(s, 400);
  await h.ready;
  const r = run(s, ['reset', '--all-state', '--json'], ['y']);
  assert.equal(r.code, 0, r.out);
  assert.equal(h.released(), true, 'the reset only went through after the holder released');
  assert.equal(fs.existsSync(userPath(s.env, 'hints')), false);
  assert.equal(fs.existsSync(lockFile(s)), false);
  await h.exited;
});

// ---- round 2 (QA F3 r1)

test('R2-N5 A1: hints off with the common lock held exits 9 CONFIG_BUSY and writes nothing', () => {
  const s = mk();
  const release = take(s);
  try {
    const out = [];
    const code = hintsCli(['off'], { log: (l) => out.push(l), err: (l) => out.push(l), env: { ...s.env } });
    assert.equal(code, 9, out.join('\n'));
    assert.match(out.join('\n'), /CONFIG_BUSY/);
    assert.equal(fs.existsSync(userPath(s.env, 'config')), false);
  } finally { release(); }
  const ok = hintsCli(['off'], { log: () => {}, err: () => {}, env: { ...s.env } });
  assert.equal(ok, 0);
  assert.equal(fs.existsSync(lockFile(s)), false, 'released after the write');
});

test('R2-N5 A1: undo of reset --all-state with the common lock held exits 9 RESET_BUSY and restores nothing', () => {
  const s = mk();
  const r = run(s, ['reset', '--all-state', '--json'], ['y']);
  assert.equal(r.code, 0, r.out);
  const id = /(ch-\d{8}T\d{6}-[0-9a-f]{4})/.exec(r.out)?.[1];
  assert.ok(id, r.out);
  assert.equal(fs.existsSync(userPath(s.env, 'hints')), false);
  const release = take(s);
  try {
    const u = run(s, ['undo', id, '--json'], ['y']);
    assert.equal(u.code, 9, u.out);
    assert.match(u.out, /RESET_BUSY/);
    assert.equal(fs.existsSync(userPath(s.env, 'hints')), false, 'nothing was restored');
  } finally { release(); }
  const again = run(s, ['undo', id, '--json'], ['y']);
  assert.equal(again.code, 0, again.out);
  assert.equal(fs.existsSync(userPath(s.env, 'hints')), true);
  assert.equal(fs.existsSync(lockFile(s)), false);
});

test('R2-N5 A2: pause with the common lock held exits 9 with the CONFIG_BUSY text, in en and pt', () => {
  for (const lang of ['en', 'pt']) {
    const s = mk();
    const release = take(s);
    try {
      const out = []; const errs = [];
      const code = pauseCli(['pause', '--reason', 'test', '--lang', lang], { log: (x) => out.push(x), err: (x) => errs.push(x), env: { ...s.env }, input: ['y'], terminal: () => null });
      assert.equal(code, 9, errs.join('\n'));
      assert.match(errs.join('\n'), lang === 'pt' ? /CONFIG_BUSY: Outro processo do aipex/ : /CONFIG_BUSY: Another aipex process/);
      assert.equal(fs.existsSync(polPath(s)), false);
    } finally { release(); }
  }
});

test('R2-N5 N1: writeLayer takes the lock before it prunes: with the lock held an expired override is not pruned', () => {
  const s = mk();
  const set = run(s, ['config', 'set', 'policy.caps.parallel.max', '2', '--expires', '1h', '--why', 'tmp']);
  assert.equal(set.code, 0, set.out);
  const ov = userPath(s.env, 'overrides');
  assert.equal(fs.existsSync(ov), true);
  const before = fs.readFileSync(ov, 'utf8');
  s.env.AIPEX_NOW = '2026-12-04T15:00:00Z'; // the override has expired
  const release = take(s);
  try {
    const r = run(s, ['config', 'set', 'policy.caps.parallel.max', '3', '--why', 'save']);
    assert.equal(r.code, 9, r.out);
    assert.equal(fs.readFileSync(ov, 'utf8'), before, 'the prune did not run without the lock');
  } finally { release(); }
});

test('R2-N5 N1: pause in a child process waits for the holder and is not lost', async () => {
  const s = mk();
  const h = holder(s, 400);
  await h.ready;
  const out = []; const errs = [];
  const code = pauseCli(['pause', '--reason', 'test'], { log: (x) => out.push(x), err: (x) => errs.push(x), env: { ...s.env }, input: ['y'], terminal: () => null });
  assert.equal(code, 0, errs.join('\n'));
  assert.equal(h.released(), true);
  assert.equal(JSON.parse(fs.readFileSync(polPath(s), 'utf8')).pause, true);
  await h.exited;
});

// ---- round 2b (QA F3 r2)

const BUSY_EN = /CONFIG_BUSY: Another aipex process/;
const BUSY_PT = /CONFIG_BUSY: Outro processo do aipex/;
const takeEnv = (env) => { const r = acquireLock(path.join(userDir(env), 'state', 'config.lock'), [userDir(env)]); assert.ok(r); return r; };

test('R2-N5 N1: init with the common lock held exits 9 with the CONFIG_BUSY text, in en and pt', () => {
  for (const [lang, re] of [['en', BUSY_EN], ['pt', BUSY_PT]]) {
    const s = world();
    const release = takeEnv(s.env);
    try {
      const r = runInit(s, ['--harness', 'h-b', '--lang', lang], { input: ['2', '4', 'y'] });
      assert.equal(r.code, 9, r.errs + r.out);
      assert.match(r.errs, re);
      assert.equal(fs.existsSync(userPath(s.env, 'policy')), false);
    } finally { release(); }
  }
});

test('R2-N5 N1: value on with the common lock held exits 9 with the CONFIG_BUSY text, in en and pt', () => {
  for (const [lang, re] of [['en', BUSY_EN], ['pt', BUSY_PT]]) {
    const s = world();
    const release = takeEnv(s.env);
    try {
      const out = []; const errs = [];
      const code = valueCli(['on', '--lang', lang], { log: (x) => out.push(x), err: (x) => errs.push(x), env: s.env, input: ['y'], terminal: () => null });
      assert.equal(code, 9, errs.join('\n') + out.join('\n'));
      assert.match(errs.join('\n') + out.join('\n'), re);
      assert.equal(fs.existsSync(userPath(s.env, 'config')), false);
    } finally { release(); }
  }
});

test('R2-N5 N1: catalog apply with the common lock held exits 9 with the CONFIG_BUSY text, in en and pt', () => {
  const reader = (h) => (h === 'claude' ? { status: 'ok', models: [{ model: 'sonnet', price: { in: 4, out: 20, unit: 'usd/Mtok' }, efforts: ['low', 'medium', 'high', 'max'] }, { model: 'opus', price: { in: 5, out: 25, unit: 'usd/Mtok' } }] } : { status: 'no-listing' });
  for (const [lang, re] of [['en', BUSY_EN], ['pt', BUSY_PT]]) {
    const s = setup({});
    const env = { ...s.env, AIPEX_NOW: '2026-11-24T10:00:00Z' };
    const go = (argv, extra = {}) => { const out = []; const errs = []; const code = catalogCli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env, read: reader, ...extra }); return { code, out: out.join('\n'), errs: errs.join('\n') }; };
    const rv = go(['refresh', '--review', '--json']);
    const id = JSON.parse(rv.out).data.reviewId;
    const release = takeEnv(env);
    try {
      const r = go(['apply', id, '--lang', lang]);
      assert.equal(r.code, 9, r.errs + r.out);
      assert.match(r.errs, re);
      assert.equal(fs.existsSync(userPath(env, 'catalog')), false);
    } finally { release(); }
  }
});

test('R2-N5 N2: undo of reset --all-state with overrides.lock or approvals.lock held exits 9 RESET_BUSY and restores nothing', () => {
  for (const row of ['overrides', 'approvals']) {
    const s = mk();
    const r = run(s, ['reset', '--all-state', '--json'], ['y']);
    assert.equal(r.code, 0, r.out);
    const id = /(ch-\d{8}T\d{6}-[0-9a-f]{4})/.exec(r.out)?.[1];
    assert.ok(id, r.out);
    const release = acquireLock(`${userPath(s.env, row)}.lock`, [userDir(s.env)]); // a live owner of the specific lock
    assert.ok(release);
    try {
      const u = run(s, ['undo', id, '--json'], ['y']);
      assert.equal(u.code, 9, `${row}: ${u.out}`);
      assert.match(u.out, /RESET_BUSY/);
      assert.equal(fs.existsSync(userPath(s.env, 'hints')), false, `${row}: nothing was restored`);
      assert.equal(fs.existsSync(lockFile(s)), false, 'the common lock taken first was released');
    } finally { release(); }
    assert.equal(run(s, ['undo', id, '--json'], ['y']).code, 0);
    assert.equal(fs.existsSync(userPath(s.env, 'hints')), true);
  }
});
