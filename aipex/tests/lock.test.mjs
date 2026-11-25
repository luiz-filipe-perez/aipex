// QA gate 6 blocker 2: the one lock protocol (`acquireLock` in scripts/lib/safe-fs.mjs) shared by handoff, cortex and
// migrate. Contenders are interleaved deterministically through the helper's hooks, never with sleeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { acquireLock, lockIsStale, lockGuardPath } from '../scripts/lib/safe-fs.mjs';
import { wsPath } from '../scripts/lib/paths.mjs';
import { isolatedEnv } from './fixtures/agentistics/env.mjs';
import { world, run as runCortex } from './fixtures/cortex/fixture.mjs';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-lock-'));
  return { root, file: path.join(root, 'state', 'x.lock'), roots: [root] };
}
// A pid that was running a moment ago and is gone now: the holder of a crashed run.
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
const plant = (file, text, ageMs = 0) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (ageMs) { const t = new Date(Date.now() - ageMs); fs.utimesSync(file, t, t); }
  return fs.readFileSync(file, 'utf8');
};
const quick = { tries: 3, waitMs: 1 };
const leftovers = (s) => fs.readdirSync(path.dirname(s.file)).filter((n) => n !== 'x.lock');

test('lock: an exclusive create is taken and released; nothing is left behind', () => {
  const s = setup();
  const release = acquireLock(s.file, s.roots, quick);
  assert.equal(typeof release, 'function');
  assert.equal(JSON.parse(fs.readFileSync(s.file, 'utf8')).pid, process.pid);
  assert.equal(acquireLock(s.file, s.roots, quick), null, 'a held lock is not taken twice');
  release();
  assert.ok(!fs.existsSync(s.file));
  assert.deepEqual(leftovers(s), []);
});

test('lock: two contenders over one stale lock, the second breaking it between the first one\'s check and break: exactly one wins', () => {
  const s = setup();
  const stale = plant(s.file, JSON.stringify({ pid: deadPid(), at: '2026-01-01T00:00:00Z' }), 3600e3);
  let b = null;
  // A judged the lock stale; before A breaks it, B runs whole: breaks the same stale lock and takes a fresh one.
  const a = acquireLock(s.file, s.roots, { ...quick, hooks: { onStale: () => { if (!b) b = acquireLock(s.file, s.roots, quick); } } });
  assert.equal(typeof b, 'function', 'B took the lock');
  assert.equal(a, null, 'A did not: it never removed B\'s fresh lock');
  const fresh = fs.readFileSync(s.file, 'utf8');
  assert.notEqual(fresh, stale);
  assert.equal(JSON.parse(fresh).pid, process.pid);
  b();
  assert.ok(!fs.existsSync(s.file));
  assert.deepEqual(leftovers(s), []);
});

test('lock: two breakers of the same stale lock, the second arriving while the first holds its guard: exactly one wins', () => {
  const s = setup();
  plant(s.file, JSON.stringify({ pid: deadPid() }));
  let b;
  let ran = false;
  const a = acquireLock(s.file, s.roots, { ...quick, hooks: { underGuard: () => { if (!ran) { ran = true; b = acquireLock(s.file, s.roots, quick); } } } });
  assert.equal(b, null, 'B waited on A\'s guard and never removed anything');
  assert.equal(typeof a, 'function', 'A broke the stale lock and took it');
  assert.equal(JSON.parse(fs.readFileSync(s.file, 'utf8')).pid, process.pid);
  a();
  assert.deepEqual(leftovers(s), []);
});

test('lock: a fresh lock is never removed, whatever it holds', () => {
  for (const text of [JSON.stringify({ pid: process.pid }), '', 'garbage', `${process.pid} 2026-11-25T00:00:00.000Z\n`]) {
    const s = setup();
    const before = plant(s.file, text);
    assert.equal(acquireLock(s.file, s.roots, quick), null, JSON.stringify(text));
    assert.equal(fs.readFileSync(s.file, 'utf8'), before);
    assert.deepEqual(leftovers(s), []);
  }
});

test('lock: an old lock whose pid is alive is not broken (JSON and the older "<pid> <iso>" form)', () => {
  for (const text of [JSON.stringify({ pid: process.pid, host: os.hostname(), at: '2020-01-01T00:00:00Z' }), `${process.pid} 2020-01-01T00:00:00.000Z\n`]) {
    const s = setup();
    const before = plant(s.file, text, 24 * 3600e3);
    assert.equal(acquireLock(s.file, s.roots, quick), null);
    assert.equal(fs.readFileSync(s.file, 'utf8'), before);
  }
});

test('lock: a dead pid is broken at once; unreadable content or another host only after staleMs', () => {
  const now = Date.now();
  const obs = (text, ageMs) => ({ text, mtimeMs: now - ageMs });
  assert.equal(lockIsStale(obs(JSON.stringify({ pid: deadPid() }), 0), 30000, now), true);
  assert.equal(lockIsStale(obs(`${deadPid()} 2026-11-25T00:00:00Z\n`, 0), 30000, now), true);
  assert.equal(lockIsStale(obs(JSON.stringify({ pid: process.pid }), 1e9), 30000, now), false);
  assert.equal(lockIsStale(obs('', 1000), 30000, now), false);
  assert.equal(lockIsStale(obs('', 31000), 30000, now), true);
  const other = JSON.stringify({ pid: process.pid, host: `${os.hostname()}-elsewhere` });
  assert.equal(lockIsStale(obs(other, 1000), 30000, now), false);
  assert.equal(lockIsStale(obs(other, 31000), 30000, now), true);
  const s = setup();
  plant(s.file, JSON.stringify({ pid: deadPid() }));
  const release = acquireLock(s.file, s.roots, quick);
  assert.equal(typeof release, 'function', 'the crashed holder\'s lock is broken and taken');
  release();
});

test('lock: a release removes only its own lock, never one taken after it', () => {
  const s = setup();
  const release = acquireLock(s.file, s.roots, quick);
  // Simulate another holder's lock now at the pathname (ours gone, theirs created).
  fs.unlinkSync(s.file);
  const theirs = plant(s.file, JSON.stringify({ pid: process.pid, nonce: 'theirs' }));
  release();
  assert.equal(fs.readFileSync(s.file, 'utf8'), theirs);
  assert.deepEqual(leftovers(s), []);
});

test('lock: handoff and cortex use the protocol: a live old lock exits 9 and is kept, a crashed one is broken', () => {
  const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-lock-ws-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-lock-home-'));
  fs.mkdirSync(path.join(ws, '.aipe'));
  const env = { ...isolatedEnv(), HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws, AIPEX_NOW: '2026-11-25T12:00:00Z' };
  const run = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'handoff.mjs'), ...args, '--json'], { cwd: ws, env, encoding: 'utf8' });
  assert.equal(run(['save', '--id', 'p1', '--kind', 'leader', '--reason', 'limit', '--from-session', 'lead-old', '--summary', 's']).status, 0);
  const lock = path.join(wsPath(ws, 'handoffs'), 'p1.lock');
  // A day-old lock of a live process (this test) is not broken: CLAIM_LOCKED, packet untouched.
  const packet = fs.readFileSync(path.join(wsPath(ws, 'handoffs'), 'p1.json'), 'utf8');
  plant(lock, `${process.pid} 2026-11-24T12:00:00.000Z\n`, 24 * 3600e3);
  const held = run(['claim', '--id', 'p1', '--session', 'lead-new']);
  assert.equal(held.status, 9, held.stdout + held.stderr);
  assert.equal(JSON.parse(held.stdout).errors[0].id, 'CLAIM_LOCKED');
  assert.equal(fs.readFileSync(path.join(wsPath(ws, 'handoffs'), 'p1.json'), 'utf8'), packet);
  // The same lock left by a crashed process is broken and the claim goes through; no lock or guard is left.
  fs.unlinkSync(lock);
  plant(lock, `${deadPid()} 2026-11-25T11:59:59.000Z\n`);
  const claimed = run(['claim', '--id', 'p1', '--session', 'lead-new']);
  assert.equal(claimed.status, 0, claimed.stdout + claimed.stderr);
  assert.deepEqual(fs.readdirSync(wsPath(ws, 'handoffs')).filter((n) => n.includes('.lock')), []);
  // The rival still gets ALREADY_CLAIMED exit 5 through the new lock.
  assert.equal(run(['claim', '--id', 'p1', '--session', 'lead-rival']).status, 5);
  // Cortex: an hour-old router/ledger.lock of a live process is waited on, then CORTEX_LOCKED exit 9, lock kept;
  // the same lock of a crashed process is broken and the command runs.
  const s = world({ roles: [{ id: 'lead-1', role: 'leader' }], live: ['lead-1'] });
  const ledgerLock = wsPath(s.ws, 'ledgerLock');
  const live = plant(ledgerLock, JSON.stringify({ pid: process.pid, host: os.hostname() }), 3600e3);
  const cx = runCortex(s, ['prune', '--older-than', '1', '--json'], { as: 'lead-1' });
  assert.equal(cx.code, 9, cx.out + cx.errs);
  assert.match(cx.out, /CORTEX_LOCKED/);
  assert.equal(fs.readFileSync(ledgerLock, 'utf8'), live, 'the live holder\'s lock is never removed');
  fs.unlinkSync(ledgerLock);
  plant(ledgerLock, `${deadPid()} 2026-11-25T11:00:00.000Z\n`);
  const cx2 = runCortex(s, ['prune', '--older-than', '1', '--json'], { as: 'lead-1' });
  assert.equal(cx2.code, 0, cx2.out + cx2.errs);
  assert.ok(!fs.existsSync(ledgerLock));
  // Migrate: the live case is "lock: a live lock exits 9" and the crashed case P7 in tests/migrate-layout.test.mjs.
});

// The guard of the stale instance now at `file`, as the protocol names it.
const guardOf = (file) => { const st = fs.statSync(file); return lockGuardPath(file, { dev: st.dev, ino: st.ino, text: fs.readFileSync(file, 'utf8') }); };

test('lock: a live breaker\'s guard is waited on; a guard left by a crashed breaker is broken', () => {
  const s = setup();
  const stale = plant(s.file, JSON.stringify({ pid: deadPid() }));
  const guard = guardOf(s.file);
  fs.writeFileSync(guard, JSON.stringify({ pid: process.pid, host: os.hostname() }));
  assert.equal(acquireLock(s.file, s.roots, quick), null, 'a live breaker holds the guard: the stale lock is left to it');
  assert.equal(fs.readFileSync(s.file, 'utf8'), stale);
  assert.ok(fs.existsSync(guard));
  fs.writeFileSync(guard, JSON.stringify({ pid: deadPid() }));
  const release = acquireLock(s.file, s.roots, quick);
  assert.equal(typeof release, 'function', 'the dead breaker\'s guard is broken, then the stale lock');
  release();
  assert.deepEqual(leftovers(s), []);
});

