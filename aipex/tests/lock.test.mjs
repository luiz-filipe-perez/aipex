// QA gate 6 blocker 2: the one lock protocol (`acquireLock` in scripts/lib/safe-fs.mjs) shared by handoff, cortex and
// migrate. Contenders are interleaved deterministically through the helper's hooks, never with sleeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { acquireLock, lockIsStale, lockGuardPath, processStart, LIVE_LOCK_MAX_AGE_MS } from '../scripts/lib/safe-fs.mjs';
import { wsPath } from '../scripts/lib/paths.mjs';
import { isolatedEnv } from './fixtures/agentistics/env.mjs';
import { world, run as runCortex } from './fixtures/cortex/fixture.mjs';
import { fileURLToPath } from 'node:url';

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

// The start of a pid, as `processStart` gives it, injected so the reused-pid rule is the same on every OS.
const startIs = (start, boot = 'boot-1') => () => ({ start, boot });
const noStart = () => null;

test('lock: a live pid with the recorded start is never broken, however old', () => {
  const s = setup();
  const before = plant(s.file, JSON.stringify({ pid: process.pid, host: os.hostname(), start: '777', boot: 'boot-1' }), 30 * 24 * 3600e3);
  assert.equal(acquireLock(s.file, s.roots, { ...quick, startOf: startIs('777') }), null);
  assert.equal(fs.readFileSync(s.file, 'utf8'), before);
  assert.deepEqual(leftovers(s), []);
});

test('lock: a live pid whose start or boot id differs is a reused pid: broken at once', () => {
  const now = Date.now();
  const text = JSON.stringify({ pid: process.pid, host: os.hostname(), start: '777', boot: 'boot-1' });
  assert.equal(lockIsStale({ text, mtimeMs: now }, 30000, now, startIs('778')), true, 'another start');
  assert.equal(lockIsStale({ text, mtimeMs: now }, 30000, now, startIs('777', 'boot-2')), true, 'another boot');
  assert.equal(lockIsStale({ text, mtimeMs: now }, 30000, now, startIs('777')), false, 'the same process');
  const s = setup();
  plant(s.file, text);
  const release = acquireLock(s.file, s.roots, { ...quick, startOf: startIs('778') });
  assert.equal(typeof release, 'function', 'the reused pid\'s lock is broken and taken');
  assert.equal(JSON.parse(fs.readFileSync(s.file, 'utf8')).start, '778', 'the new lock records this process\'s start');
  release();
  assert.deepEqual(leftovers(s), []);
});

test('lock: a live pid without a comparable start is stale only after LIVE_LOCK_MAX_AGE_MS', () => {
  const now = Date.now();
  const young = now - LIVE_LOCK_MAX_AGE_MS + 60e3;
  const old = now - LIVE_LOCK_MAX_AGE_MS - 1000;
  const cases = [
    [JSON.stringify({ pid: process.pid, host: os.hostname() }), startIs('777')], // an older lock without the field
    [`${process.pid} 2020-01-01T00:00:00.000Z\n`, startIs('777')], // the older "<pid> <iso>" form
    [JSON.stringify({ pid: process.pid, start: '777' }), noStart], // recorded, but not readable here (another OS)
  ];
  for (const [text, startOf] of cases) {
    assert.equal(lockIsStale({ text, mtimeMs: young }, 30000, now, startOf), false, text);
    assert.equal(lockIsStale({ text, mtimeMs: old }, 30000, now, startOf), true, text);
  }
  const s = setup();
  const before = plant(s.file, `${process.pid} 2020-01-01T00:00:00.000Z\n`, LIVE_LOCK_MAX_AGE_MS - 60e3);
  assert.equal(acquireLock(s.file, s.roots, { ...quick, startOf: noStart }), null, 'younger than the ceiling: kept');
  assert.equal(fs.readFileSync(s.file, 'utf8'), before);
  fs.unlinkSync(s.file);
  plant(s.file, `${process.pid} 2020-01-01T00:00:00.000Z\n`, LIVE_LOCK_MAX_AGE_MS + 60e3);
  const release = acquireLock(s.file, s.roots, { ...quick, startOf: noStart });
  assert.equal(typeof release, 'function', 'past the ceiling: broken, so the command never stops by itself');
  release();
});

test('lock: on Linux a lock records this process\'s real start from /proc, and it matches', { skip: !processStart(process.pid) && 'no /proc here' }, () => {
  const s = setup();
  const release = acquireLock(s.file, s.roots, quick);
  const held = JSON.parse(fs.readFileSync(s.file, 'utf8'));
  assert.deepEqual({ start: held.start, boot: held.boot }, processStart(process.pid));
  assert.match(held.start, /^\d+$/);
  const st = fs.statSync(s.file);
  assert.equal(lockIsStale({ text: fs.readFileSync(s.file, 'utf8'), mtimeMs: st.mtimeMs - 365 * 24 * 3600e3 }, 30000), false, 'the real holder, a year old');
  release();
});

test('lock: a dead pid is broken at once; unreadable content or another host only after staleMs', () => {
  const now = Date.now();
  const obs = (text, ageMs) => ({ text, mtimeMs: now - ageMs });
  assert.equal(lockIsStale(obs(JSON.stringify({ pid: deadPid() }), 0), 30000, now), true);
  assert.equal(lockIsStale(obs(`${deadPid()} 2026-11-25T00:00:00Z\n`, 0), 30000, now), true);
  assert.equal(lockIsStale(obs(JSON.stringify({ pid: process.pid }), LIVE_LOCK_MAX_AGE_MS - 1000), 30000, now), false);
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

// A lock of this live test process as acquireLock would write it, and an age past 30 s that it survives.
const liveHolder = () => JSON.stringify({ pid: process.pid, host: os.hostname(), ...(processStart(process.pid) || {}) }) + '\n';
const liveAge = processStart(process.pid) ? 24 * 3600e3 : LIVE_LOCK_MAX_AGE_MS / 2;

test('lock: handoff and cortex use the protocol: a live old lock exits 9 and is kept, a crashed one is broken', () => {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-lock-ws-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-lock-home-'));
  fs.mkdirSync(path.join(ws, '.aipe'));
  const env = { ...isolatedEnv(), HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws, AIPEX_NOW: '2026-11-25T12:00:00Z' };
  const run = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'handoff.mjs'), ...args, '--json'], { cwd: ws, env, encoding: 'utf8' });
  assert.equal(run(['save', '--id', 'p1', '--kind', 'leader', '--reason', 'limit', '--from-session', 'lead-old', '--summary', 's']).status, 0);
  const lock = path.join(wsPath(ws, 'handoffs'), 'p1.lock');
  // An old lock of a live process (this test) is not broken: CLAIM_LOCKED naming the lock file, packet untouched.
  // Where the start is readable (Linux) the lock records it and may be a day old; elsewhere it stays under the ceiling.
  const packet = fs.readFileSync(path.join(wsPath(ws, 'handoffs'), 'p1.json'), 'utf8');
  plant(lock, liveHolder(), liveAge);
  const held = run(['claim', '--id', 'p1', '--session', 'lead-new']);
  assert.equal(held.status, 9, held.stdout + held.stderr);
  const heldErr = JSON.parse(held.stdout).errors[0];
  assert.equal(heldErr.id, 'CLAIM_LOCKED');
  assert.ok(heldErr.message_en.includes(lock) && heldErr.message_pt.includes(lock), 'the message names the lock file, en and pt');
  assert.notEqual(heldErr.message_en, heldErr.message_pt);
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
  const live = plant(ledgerLock, liveHolder(), liveAge);
  const cx = runCortex(s, ['prune', '--older-than', '1', '--json'], { as: 'lead-1' });
  assert.equal(cx.code, 9, cx.out + cx.errs);
  const cxErr = JSON.parse(cx.out).errors[0];
  assert.equal(cxErr.id, 'CORTEX_LOCKED');
  assert.ok(cxErr.message_en.includes(ledgerLock) && cxErr.message_pt.includes(ledgerLock), 'the message names the lock file, en and pt');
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

// Real processes, not hooks (gate 6 QA note 4): 10 contenders x 60 turns over one lock, 2% of turns exiting with the
// lock held. Safety is the assertion: never two inside, no lost update, no guard left; the crashed holders' locks
// (dead pids) are broken so everyone finishes.
test('lock: 10 processes contending, some crashing with the lock held: never two inside, every turn counted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-lock-stress-'));
  fs.writeFileSync(path.join(dir, 'count'), '0');
  const worker = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'lock', 'stress-worker.mjs');
  const W = 10;
  const codes = await Promise.all(Array.from({ length: W }, () => new Promise((resolve) => {
    let err = '';
    const p = spawn(process.execPath, [worker, dir, '60', '2'], { stdio: ['ignore', 'inherit', 'pipe'] });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => { if (code) process.stderr.write(`stress worker exit ${code}: ${err.slice(0, 1500)}\n`); resolve(code); });
  })));
  assert.deepEqual(codes, Array(W).fill(0));
  const res = fs.readFileSync(path.join(dir, 'res'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const sum = (k) => res.reduce((a, r) => a + r[k], 0);
  assert.equal(res.length, W);
  assert.equal(sum('violations'), 0, 'two processes were inside the lock at once');
  assert.equal(Number(fs.readFileSync(path.join(dir, 'count'), 'utf8')), sum('done'), 'an update was lost');
  assert.equal(sum('failed'), 0, 'a crashed holder\'s lock was never broken');
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes('.break-') || n === 'marker'), []);
});
