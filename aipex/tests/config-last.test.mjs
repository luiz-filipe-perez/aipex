// Spec 012 closing slice: `aipex reset --all-state` + `undo`, and `CATALOG_STALE` new-model branch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cli } from '../scripts/config-cmd.mjs';
import { cli as doctor } from '../scripts/doctor.mjs';
import { userDir, userPath, wsPath } from '../scripts/lib/paths.mjs';
import { loadCatalog } from '../scripts/lib/catalog.mjs';
import { restoreNoClobber } from '../scripts/lib/safe-fs.mjs';

function mkFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-config-last-'));
  const home = path.join(root, 'home');
  const ws = path.join(root, 'ws');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(ws, '.aipe'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.aipex'), { recursive: true });
  const env = { HOME: home, USERPROFILE: home, AIPEX_NOW: '2026-12-04T12:00:00Z' };
  fs.mkdirSync(path.join(userDir(env), 'state'), { recursive: true });
  return { root, home, ws, env };
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
}

function runCfg(s, argv, { input, tty = false } = {}) {
  const out = [];
  const errs = [];
  const code = cli(argv, {
    log: (l) => out.push(l),
    err: (l) => errs.push(l),
    env: { ...s.env },
    input,
    terminal: tty ? () => () => {} : () => null,
  });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}

function runDoc(s, argv = ['--json']) {
  const out = [];
  const errs = [];
  const oldCwd = process.cwd();
  process.chdir(s.ws);
  let code;
  try {
    code = doctor(argv, { log: (l) => out.push(l), err: (l) => errs.push(l), env: { ...s.env } });
  } finally {
    process.chdir(oldCwd);
  }
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}

function seedFullState(s) {
  writeJson(userPath(s.env, 'policy'), { schema: 'aipex/policy/1', version: 1, profile: 'frugal', pause: true, 'x-hand': 'keep', caps: { parallel: { max: 1 } } });
  writeJson(userPath(s.env, 'config'), { schema: 'aipex/config/1', version: 1, hints: { periodDays: 14 } });
  writeJson(wsPath(s.ws, 'policy'), { schema: 'aipex/policy/1', version: 1, caps: { parallel: { max: 2 } } });
  writeJson(userPath(s.env, 'accounts'), { schema: 'aipex/accounts/1', version: 1, accounts: [{ id: 'acc-1', harness: 'claude', billing: 'subscription' }] });
  writeJson(userPath(s.env, 'catalog'), { schema: 'aipex/catalog/1', version: 1, updated: '2026-12-01', rungs: [] });
  writeJson(userPath(s.env, 'plans'), { schema: 'aipex/plans/1', version: 1, updated: '2026-12-01', plans: {} });
  writeJson(userPath(s.env, 'overrides'), { schema: 'aipex/overrides/1', version: 1, overrides: [{ id: 'ov-1', set: { 'policy.profile': 'balanced' }, expiresAt: '2026-12-05T00:00:00Z' }] });
  writeJson(userPath(s.env, 'limits'), { schema: 'aipex/limits/1', version: 1, observations: [] });
  writeJson(userPath(s.env, 'hints'), { schema: 'aipex/hints/1', version: 1, shown: {} });
  writeJson(userPath(s.env, 'approvals'), { schema: 'aipex/approvals/1', version: 1, tokens: {} });
  writeJson(path.join(userPath(s.env, 'reviews'), 'cr-20261204T100000-abcd.json'), { schema: 'aipex/catalog-review/1', id: 'cr-20261204T100000-abcd', catalogHash: 'h', changes: [] });
  fs.writeFileSync(userPath(s.env, 'value'), '{"schema":"aipex/value/1"}\n');
  writeJson(userPath(s.env, 'runtimePins'), { pins: ['0.1.0'] });
  fs.mkdirSync(userPath(s.env, 'migrations'), { recursive: true });
  writeJson(path.join(userPath(s.env, 'migrations'), 'm1.json'), { ok: true });
}

test('reset --all-state: removes only state files & resets user/workspace layers, keeps accounts/catalog/plans/journal/snapshots/value/pins/migrations; undo restores all', () => {
  const s = mkFixture();
  seedFullState(s);

  const oldCwd = process.cwd();
  process.chdir(s.ws);
  let r;
  try {
    r = runCfg(s, ['reset', '--all-state', '--json'], { input: ['y'] });
  } finally {
    process.chdir(oldCwd);
  }
  assert.equal(r.code, 0, r.out + r.errs);
  const envJson = r.json();
  assert.equal(envJson.ok, true);
  assert.equal(envJson.command, 'reset');
  assert.equal(envJson.schemaVersion, 1);
  assert.equal(envJson.data.changed, true);
  const changeId = envJson.data.changeId;
  assert.ok(changeId);

  // Removed state files
  for (const row of ['overrides', 'limits', 'hints', 'approvals', 'reviews']) {
    assert.equal(fs.existsSync(userPath(s.env, row)), false, `${row} should be removed`);
  }

  // Kept files & accounts untouched
  for (const row of ['accounts', 'catalog', 'plans', 'journal', 'snapshots', 'value', 'runtimePins', 'migrations']) {
    assert.equal(fs.existsSync(userPath(s.env, row)), true, `${row} must be kept`);
  }
  const accts = JSON.parse(fs.readFileSync(userPath(s.env, 'accounts'), 'utf8'));
  assert.equal(accts.accounts[0].billing, 'subscription');

  // Layer files reset, pause & unknown key preserved
  const uPol = JSON.parse(fs.readFileSync(userPath(s.env, 'policy'), 'utf8'));
  assert.equal(uPol.pause, true);
  assert.equal(uPol['x-hand'], 'keep');
  assert.equal(uPol.profile, undefined);
  assert.equal(uPol.caps, undefined);
  const uCfg = JSON.parse(fs.readFileSync(userPath(s.env, 'config'), 'utf8'));
  assert.equal(uCfg.hints, undefined);
  const wPol = JSON.parse(fs.readFileSync(wsPath(s.ws, 'policy'), 'utf8'));
  assert.equal(wPol.caps, undefined);

  // Single journal entry with actor.kind === 'reset'
  const jLines = fs.readFileSync(userPath(s.env, 'journal'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(jLines.length, 1);
  assert.equal(jLines[0].actor.kind, 'reset');
  assert.ok(Array.isArray(jLines[0].files) && jLines[0].files.includes('state/overrides.json'));

  // Undo restores everything from snapshot
  process.chdir(s.ws);
  let u;
  try {
    u = runCfg(s, ['undo', changeId, '--json'], { input: ['y'] });
  } finally {
    process.chdir(oldCwd);
  }
  assert.equal(u.code, 0, u.out + u.errs);
  assert.equal(u.json().data.changed, true);
  assert.equal(fs.existsSync(userPath(s.env, 'overrides')), true);
  assert.equal(fs.existsSync(userPath(s.env, 'limits')), true);
  assert.equal(fs.existsSync(userPath(s.env, 'hints')), true);
  assert.equal(fs.existsSync(userPath(s.env, 'approvals')), true);
  assert.equal(fs.existsSync(path.join(userPath(s.env, 'reviews'), 'cr-20261204T100000-abcd.json')), true);
  const uPolAfter = JSON.parse(fs.readFileSync(userPath(s.env, 'policy'), 'utf8'));
  assert.equal(uPolAfter.profile, 'frugal');
  assert.equal(uPolAfter.caps.parallel.max, 1);
  const wPolAfter = JSON.parse(fs.readFileSync(wsPath(s.ws, 'policy'), 'utf8'));
  assert.equal(wPolAfter.caps.parallel.max, 2);
});

test('reset --all-state --dry-run writes nothing and --yes alone refuses (exit 5)', () => {
  const s = mkFixture();
  seedFullState(s);
  const oldCwd = process.cwd();
  process.chdir(s.ws);
  try {
    const yesOnly = runCfg(s, ['reset', '--all-state', '--yes', '--json']);
    assert.equal(yesOnly.code, 5, yesOnly.out + yesOnly.errs);
    assert.equal(fs.existsSync(userPath(s.env, 'overrides')), true);
    assert.equal(fs.existsSync(userPath(s.env, 'journal')), false);

    const dry = runCfg(s, ['reset', '--all-state', '--dry-run', '--json'], { tty: true });
    assert.equal(dry.code, 0, dry.out + dry.errs);
    const d = dry.json();
    assert.equal(d.ok, true);
    assert.equal(d.data.dryRun, true);
    assert.equal(d.data.changed, false);
    assert.ok(d.data.removed.includes('state/overrides.json'));
    assert.ok(d.needsApproval);
    assert.equal(fs.existsSync(userPath(s.env, 'overrides')), true);
    assert.equal(fs.existsSync(userPath(s.env, 'journal')), false);
  } finally {
    process.chdir(oldCwd);
  }
});

test('reset --all-state refuses symlinks in state files without following or deleting outside', () => {
  const s = mkFixture();
  seedFullState(s);
  const outside = path.join(s.root, 'outside-secret.json');
  fs.writeFileSync(outside, '{"secret":true}\n');
  fs.rmSync(userPath(s.env, 'overrides'));
  fs.symlinkSync(outside, userPath(s.env, 'overrides'));

  const oldCwd = process.cwd();
  process.chdir(s.ws);
  try {
    const r = runCfg(s, ['reset', '--all-state', '--json'], { input: ['y'] });
    assert.equal(r.code, 3, r.out + r.errs);
    assert.equal(fs.existsSync(outside), true);
    assert.equal(fs.readFileSync(outside, 'utf8'), '{"secret":true}\n');
    assert.equal(fs.existsSync(userPath(s.env, 'limits')), true);
  } finally {
    process.chdir(oldCwd);
  }
});

test('CATALOG_STALE new-model branch: pending review with matching catalogHash warns, other hash or no review does not', () => {
  const s = mkFixture();
  writeJson(userPath(s.env, 'catalog'), { schema: 'aipex/catalog/1', version: 1, updated: '2026-12-01', rungs: [] });
  writeJson(userPath(s.env, 'plans'), { schema: 'aipex/plans/1', version: 1, updated: '2026-12-01', plans: {} });

  // No review -> no CATALOG_STALE
  const noRev = runDoc(s);
  assert.equal(noRev.json().data.findings.some((f) => f.id === 'CATALOG_STALE'), false);

  // Review with different catalogHash -> no CATALOG_STALE
  const cat = loadCatalog({ env: s.env });
  assert.equal(cat.ok, true);
  writeJson(path.join(userPath(s.env, 'reviews'), 'cr-20261204T090000-0001.json'), {
    schema: 'aipex/catalog-review/1',
    id: 'cr-20261204T090000-0001',
    catalogHash: 'old-hash-not-matching',
    createdAt: '2026-12-04T09:00:00Z',
    changes: [{ n: 1, kind: 'new-model', rung: 'claude:new-1' }],
  });
  const otherHash = runDoc(s);
  assert.equal(otherHash.json().data.findings.some((f) => f.id === 'CATALOG_STALE'), false);

  // Latest review with matching catalogHash & new-model -> CATALOG_STALE with count
  writeJson(path.join(userPath(s.env, 'reviews'), 'cr-20261204T100000-0002.json'), {
    schema: 'aipex/catalog-review/1',
    id: 'cr-20261204T100000-0002',
    catalogHash: cat.catalog.hash,
    createdAt: '2026-12-04T10:00:00Z',
    changes: [
      { n: 1, kind: 'new-model', rung: 'claude:new-1' },
      { n: 2, kind: 'new-model', rung: 'codex:new-2' },
      { n: 3, kind: 'price-changed', rung: 'claude:old' },
    ],
  });
  const pending = runDoc(s);
  assert.equal(pending.code, 4);
  const f = pending.json().data.findings.find((x) => x.id === 'CATALOG_STALE');
  assert.ok(f);
  assert.equal(f.severity, 'warn');
  assert.equal(f.newModels, 2);
  assert.equal(f.reviewId, 'cr-20261204T100000-0002');
  assert.match(f.message_en, /2 new model/);
  assert.match(f.message_pt, /2 modelo/);
});

// ---- QA-CODEX-012 r1 fixes

function runWith(s, argv, { env = {}, input, terminal } = {}) {
  const out = [];
  const oldCwd = process.cwd();
  process.chdir(s.ws);
  try {
    const code = cli(argv, { log: (l) => out.push(l), err: () => {}, env: { ...s.env, ...env }, input, terminal: terminal || (() => null) });
    return { code, out: out.join('\n') };
  } finally { process.chdir(oldCwd); }
}

function dryRunToken(s) {
  const shown = [];
  const dry = runWith(s, ['reset', '--all-state', '--dry-run', '--json'], { terminal: () => (t) => shown.push(t) });
  assert.equal(dry.code, 0, dry.out);
  const m = /AIPEX_HUMAN_APPROVAL=(\S+)/.exec(shown.join(''));
  assert.ok(m, 'the token went to the fabricated terminal');
  return m[1];
}

const journalLines = (s) => { try { return fs.readFileSync(userPath(s.env, 'journal'), 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } };

test('reset --all-state: the dry-run token applies (exit 0) even with no approvals file before, and is single use', () => {
  const s = mkFixture();
  seedFullState(s);
  fs.rmSync(userPath(s.env, 'approvals')); // blocker 1: the dry run itself creates this file
  const token = dryRunToken(s);
  assert.equal(fs.existsSync(userPath(s.env, 'approvals')), true);
  const r = runWith(s, ['reset', '--all-state', '--json'], { env: { AIPEX_HUMAN_APPROVAL: token } });
  assert.equal(r.code, 0, r.out);
  assert.equal(fs.existsSync(userPath(s.env, 'overrides')), false);
  assert.equal(fs.existsSync(userPath(s.env, 'approvals')), false);
  // undo brings the approvals file back with the token marked spent: the same token must not work again
  const id = JSON.parse(r.out).data.changeId;
  const u = runWith(s, ['undo', id, '--json'], { input: ['y'] });
  assert.equal(u.code, 0, u.out);
  assert.equal(fs.existsSync(userPath(s.env, 'overrides')), true);
  const again = runWith(s, ['reset', '--all-state', '--json'], { env: { AIPEX_HUMAN_APPROVAL: token } });
  assert.equal(again.code, 5, again.out);
  assert.equal(fs.existsSync(userPath(s.env, 'overrides')), true, 'nothing removed by the replay');
  assert.equal(journalLines(s).length, 2); // the reset and its undo only
});

test('reset --all-state: approvals.json stays 0600 in the snapshot and after undo (follow-up N3)', { skip: process.platform === 'win32' }, () => {
  const s = mkFixture();
  seedFullState(s);
  const t = dryRunToken(s);
  const ap = userPath(s.env, 'approvals');
  fs.chmodSync(ap, 0o600);
  const r = runWith(s, ['reset', '--all-state', '--json'], { env: { AIPEX_HUMAN_APPROVAL: t } });
  assert.equal(r.code, 0, r.out);
  const id = JSON.parse(r.out).data.changeId;
  const snap = path.join(userDir(s.env), 'state', 'snapshots', id, 'state', 'approvals.json');
  assert.equal(fs.statSync(snap).mode & 0o777, 0o600, 'snapshot copy');
  const u = runWith(s, ['undo', id, '--json'], { input: ['y'] });
  assert.equal(u.code, 0, u.out);
  assert.equal(fs.statSync(ap).mode & 0o777, 0o600, 'restored file');
});

test('reset --all-state: any change to a target after the dry run voids the token (new file, new key, new override)', () => {
  const s = mkFixture();
  seedFullState(s);
  fs.rmSync(userPath(s.env, 'hints'));
  const t = dryRunToken(s);
  writeJson(userPath(s.env, 'hints'), { schema: 'aipex/hints/1', version: 1, shown: {} });
  const r = runWith(s, ['reset', '--all-state', '--json'], { env: { AIPEX_HUMAN_APPROVAL: t } });
  assert.equal(r.code, 5, r.out);
  assert.equal(fs.existsSync(userPath(s.env, 'overrides')), true);
  assert.equal(journalLines(s).length, 0);

  // M2: same file set, new content: a new override and a new layer key
  const s2 = mkFixture();
  seedFullState(s2);
  const t2 = dryRunToken(s2);
  const ovFile = userPath(s2.env, 'overrides');
  const ov = JSON.parse(fs.readFileSync(ovFile, 'utf8'));
  ov.overrides.push({ id: 'ov-2', set: { 'policy.profile': 'frugal' }, expiresAt: '2026-12-05T00:00:00Z' });
  fs.writeFileSync(ovFile, JSON.stringify(ov, null, 2) + '\n');
  const cfgFile = userPath(s2.env, 'config');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  cfg.hints = { ...cfg.hints, agentistics: true };
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n');
  const r2 = runWith(s2, ['reset', '--all-state', '--json'], { env: { AIPEX_HUMAN_APPROVAL: t2 } });
  assert.equal(r2.code, 5, r2.out);
  assert.equal(JSON.parse(fs.readFileSync(ovFile, 'utf8')).overrides.length, 2, 'nothing removed');
  assert.equal(fs.existsSync(userPath(s2.env, 'limits')), true);
  assert.equal(journalLines(s2).length, 0);
});

test('reset --all-state: a held lock gives RESET_BUSY (exit 9), says to dry-run again, and writes nothing', () => {
  for (const lock of ['overrides', 'approvals']) {
    const s = mkFixture();
    seedFullState(s);
    const lf = `${userPath(s.env, lock)}.lock`;
    fs.writeFileSync(lf, JSON.stringify({ pid: process.pid, at: Date.now() }));
    const r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] });
    assert.equal(r.code, 9, `${lock}: ${r.out}`);
    assert.match(r.out, /--dry-run/);
    assert.match(r.out, /--dry-run de novo/); // pt message too
    assert.equal(journalLines(s).length, 0);
    assert.equal(fs.existsSync(userPath(s.env, 'snapshots')), false);
    assert.equal(fs.existsSync(userPath(s.env, 'overrides')), true);
    assert.equal(fs.existsSync(lf), true, 'the foreign lock is not ours to remove');
  }
});

test('reset --all-state: a write that lands between the recheck and the removal is not lost (rename + compare)', () => {
  for (const victim of ['limits', 'hints']) {
    const s = mkFixture();
    seedFullState(s);
    const real = fs.renameSync;
    let hit = false;
    fs.renameSync = function (from, to) {
      if (!hit && String(to).includes(`${path.sep}.moved${path.sep}`)) {
        hit = true;
        fs.writeFileSync(userPath(s.env, victim), '{"schema":"x","late":true}\n'); // a lock-free writer
      }
      return real.call(this, from, to);
    };
    let r;
    try { r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] }); } finally { fs.renameSync = real; }
    assert.ok(hit);
    assert.equal(r.code, 9, r.out);
    assert.equal(journalLines(s).length, 0);
    for (const row of ['overrides', 'limits', 'hints', 'approvals']) assert.equal(fs.existsSync(userPath(s.env, row)), true, `${victim}: ${row} back in place`);
    assert.equal(fs.readFileSync(userPath(s.env, victim), 'utf8'), '{"schema":"x","late":true}\n');
    assert.equal(fs.existsSync(path.join(userPath(s.env, 'reviews'), 'cr-20261204T100000-abcd.json')), true);
    assert.equal(fs.existsSync(userPath(s.env, 'snapshots')) && fs.readdirSync(userPath(s.env, 'snapshots')).length > 0, false, 'the aborted snapshot is cleaned');
  }
});

test('reset --all-state: a target changed after it was read and before the removal gives CONFIG_CONCURRENT and writes nothing', () => {
  for (const victim of ['overrides', 'limits', 'policy']) {
    const s = mkFixture();
    seedFullState(s);
    const before = new Map();
    for (const row of ['overrides', 'limits', 'hints', 'approvals', 'policy', 'config']) before.set(row, fs.readFileSync(userPath(s.env, row)));
    // the "concurrent writer" acts while the human answers the prompt: after the plan was read, before the locks
    const input = { next: () => { fs.writeFileSync(userPath(s.env, victim), '{"schema":"x","changed":true}\n'); return 'y'; } };
    const r = runWith(s, ['reset', '--all-state', '--json'], { input });
    assert.equal(r.code, 9, `${victim}: ${r.out}`);
    assert.match(r.out, /CONFIG_CONCURRENT/);
    assert.equal(journalLines(s).length, 0, 'no journal entry');
    assert.equal(fs.existsSync(userPath(s.env, 'snapshots')), false, 'no snapshot');
    for (const row of ['overrides', 'limits', 'hints', 'policy', 'config']) {
      assert.equal(fs.existsSync(userPath(s.env, row)), true, `${victim}: ${row} kept`);
    }
    assert.equal(fs.existsSync(path.join(userPath(s.env, 'reviews'), 'cr-20261204T100000-abcd.json')), true);
    assert.equal(fs.readFileSync(userPath(s.env, victim), 'utf8'), '{"schema":"x","changed":true}\n');
    // the locks were released
    assert.equal(fs.existsSync(`${userPath(s.env, 'overrides')}.lock`), false);
    assert.equal(fs.existsSync(`${userPath(s.env, 'approvals')}.lock`), false);
  }
  // a review file added meanwhile counts too
  const s = mkFixture();
  seedFullState(s);
  const input = { next: () => { writeJson(path.join(userPath(s.env, 'reviews'), 'cr-new.json'), { a: 1 }); return 'y'; } };
  const r = runWith(s, ['reset', '--all-state', '--json'], { input });
  assert.equal(r.code, 9, r.out);
  assert.equal(journalLines(s).length, 0);
});

test('reset --all-state then undo keeps bytes: invalid UTF-8, CRLF and no trailing newline', () => {
  const s = mkFixture();
  seedFullState(s);
  const bad = Buffer.from([0xff, 0xfe, 0x00, 0x61]);
  const crlf = Buffer.from('{\r\n  "schema": "aipex/limits/1"\r\n}\r\n');
  const bare = Buffer.from('{"schema":"aipex/hints/1","version":1}'); // no final newline
  fs.writeFileSync(userPath(s.env, 'overrides'), bad);
  fs.writeFileSync(userPath(s.env, 'limits'), crlf);
  fs.writeFileSync(userPath(s.env, 'hints'), bare);
  const r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] });
  assert.equal(r.code, 0, r.out);
  const id = JSON.parse(r.out).data.changeId;
  assert.equal(fs.existsSync(userPath(s.env, 'overrides')), false);
  const u = runWith(s, ['undo', id, '--json'], { input: ['y'] });
  assert.equal(u.code, 0, u.out);
  assert.ok(fs.readFileSync(userPath(s.env, 'overrides')).equals(bad));
  assert.ok(fs.readFileSync(userPath(s.env, 'limits')).equals(crlf));
  assert.ok(fs.readFileSync(userPath(s.env, 'hints')).equals(bare));
});

// ---- reset --all-state r3: journal failure, rename failures, lock release, en/pt texts

function treeSnapshot(dir) {
  const acc = {};
  const walk = (d) => {
    for (const n of fs.readdirSync(d).sort()) {
      const f = path.join(d, n);
      if (fs.statSync(f).isDirectory()) walk(f); else acc[path.relative(dir, f)] = fs.readFileSync(f).toString('base64');
    }
  };
  walk(dir);
  return acc;
}

const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

test('reset --all-state: a journal that cannot be written puts everything back (no mock), exit 9, no partial entry', { skip: process.platform === 'win32' || isRoot }, () => {
  const s = mkFixture();
  seedFullState(s);
  const jf = userPath(s.env, 'journal');
  fs.writeFileSync(jf, '');
  fs.chmodSync(jf, 0o444);
  const before = treeSnapshot(s.home);
  const r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] });
  fs.chmodSync(jf, 0o644);
  assert.equal(r.code, 9, r.out);
  assert.match(r.out, /RESET_JOURNAL_FAILED/);
  assert.match(r.out, /everything was put back/);
  assert.match(r.out, /tudo foi devolvido/);
  assert.equal(fs.readFileSync(jf, 'utf8'), '', 'no partial entry');
  assert.deepEqual(treeSnapshot(s.home), before, 'tree identical byte for byte (no leftover snapshot)');
});

test('reset --all-state: when the way back also fails the message says where the files are, not "nothing was removed"', () => {
  const s = mkFixture();
  seedFullState(s);
  const real = fs.renameSync;
  const realLink = fs.linkSync;
  let moves = 0;
  fs.renameSync = function (from, to) {
    if (String(to).includes(`${path.sep}.moved${path.sep}`)) { if (++moves === 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real.call(this, from, to); }
    if (String(from).includes(`${path.sep}.moved${path.sep}`)) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return real.call(this, from, to);
  };
  fs.linkSync = function (from, to) {
    if (String(from).includes(`${path.sep}.moved${path.sep}`)) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return realLink.call(this, from, to);
  };
  let r;
  try { r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] }); } finally { fs.renameSync = real; fs.linkSync = realLink; }
  assert.equal(r.code, 9, r.out);
  assert.match(r.out, /RESET_STRANDED/);
  assert.match(r.out, /snapshots/);
  assert.match(r.out, /\.moved/);
  assert.doesNotMatch(r.out, /Nothing was removed/);
  assert.doesNotMatch(r.out, /Nada foi removido/);
  const moved = path.join(userPath(s.env, 'snapshots'), fs.readdirSync(userPath(s.env, 'snapshots'))[0], '.moved');
  const err = JSON.parse(r.out).errors[0];
  for (const m of [err.message_en, err.message_pt]) {
    assert.doesNotMatch(m, /\{key\}/, 'every {key} is filled');
    assert.equal(m.split(moved).length - 1, 3, 'the real .moved path appears at each of the three places');
  }
  assert.equal(fs.existsSync(moved), true, 'the files are still there to recover by hand');
  assert.equal(journalLines(s).length, 0);
});

test('reset --all-state: EXDEV is not reported as another process writing', () => {
  const s = mkFixture();
  seedFullState(s);
  const before = treeSnapshot(s.home);
  const real = fs.renameSync;
  fs.renameSync = function (from, to) {
    if (String(to).includes(`${path.sep}.moved${path.sep}`)) throw Object.assign(new Error('xdev'), { code: 'EXDEV' });
    return real.call(this, from, to);
  };
  let r;
  try { r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] }); } finally { fs.renameSync = real; }
  assert.equal(r.code, 9, r.out);
  assert.match(r.out, /RESET_MOVE_FAILED/);
  assert.match(r.out, /EXDEV/);
  assert.doesNotMatch(r.out, /Another aipex process/);
  assert.doesNotMatch(r.out, /Outro processo/);
  assert.deepEqual(treeSnapshot(s.home), before);
});

test('reset --all-state: a refused rename on the 2nd move is reversed (exit 9, identical tree)', () => {
  const s = mkFixture();
  seedFullState(s);
  const before = treeSnapshot(s.home);
  const real = fs.renameSync;
  let moves = 0;
  fs.renameSync = function (from, to) {
    if (String(to).includes(`${path.sep}.moved${path.sep}`) && ++moves === 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return real.call(this, from, to);
  };
  let r;
  try { r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] }); } finally { fs.renameSync = real; }
  assert.equal(r.code, 9, r.out);
  assert.equal(journalLines(s).length, 0);
  assert.deepEqual(treeSnapshot(s.home), before);
});

test('reset --all-state: a lock that cannot be released does not change the result (exit 0 kept)', () => {
  const s = mkFixture();
  seedFullState(s);
  const real = fs.unlinkSync;
  fs.unlinkSync = function (f) {
    if (String(f).endsWith('.lock')) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return real.call(this, f);
  };
  let r;
  try { r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] }); } finally { fs.unlinkSync = real; }
  assert.equal(r.code, 0, r.out);
  assert.equal(journalLines(s).length, 1);
  assert.equal(fs.existsSync(userPath(s.env, 'overrides')), false);
});

test('reset --all-state: the dry-run-again advice is in the en text and in the pt text, each on its own', () => {
  const s = mkFixture();
  seedFullState(s);
  fs.writeFileSync(`${userPath(s.env, 'overrides')}.lock`, JSON.stringify({ pid: process.pid, at: Date.now() }));
  const r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] });
  assert.equal(r.code, 9, r.out);
  const err = JSON.parse(r.out).errors[0];
  assert.match(err.message_en, /run with --dry-run again to get a new one/);
  assert.doesNotMatch(err.message_en, /de novo/);
  assert.match(err.message_pt, /rode com --dry-run de novo/);
  assert.doesNotMatch(err.message_pt, /run with/);
});

test('journal with a torn fragment (no final newline): the next reset writes a readable entry and undo works', () => {
  const s = mkFixture();
  seedFullState(s);
  const jf = userPath(s.env, 'journal');
  fs.writeFileSync(jf, '{"schema":"aipex/journal/1","id":"ch-x-1","change":"ch-');
  const r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] });
  assert.equal(r.code, 0, r.out);
  const id = JSON.parse(r.out).data.changeId;
  assert.equal(fs.readFileSync(jf, 'utf8').split('\n').length, 3, 'fragment, own line, trailing newline');
  const u = runWith(s, ['undo', id, '--json'], { input: ['y'] });
  assert.equal(u.code, 0, u.out);
});

test('reset --all-state: ENOSPC after a partial journal write cuts the journal back byte for byte and keeps the tree', () => {
  const s = mkFixture();
  seedFullState(s);
  const jf = userPath(s.env, 'journal');
  fs.writeFileSync(jf, '{"old":1}\n');
  const before = treeSnapshot(s.home);
  const real = fs.appendFileSync;
  fs.appendFileSync = function (f, data, ...rest) {
    if (String(f) === jf) { real.call(this, f, String(data).slice(0, 40), ...rest); throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); }
    return real.call(this, f, data, ...rest);
  };
  let r;
  try { r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] }); } finally { fs.appendFileSync = real; }
  assert.equal(r.code, 9, r.out);
  assert.match(r.out, /RESET_JOURNAL_FAILED/);
  assert.deepEqual(treeSnapshot(s.home), before, 'journal and tree identical byte for byte');
});

test('reset --all-state: a refused move without an error code shows its message, never an invented EIO', () => {
  const s = mkFixture();
  seedFullState(s);
  const real = fs.renameSync;
  fs.renameSync = function (from, to) {
    if (String(to).includes(`${path.sep}.moved${path.sep}`)) throw new Error('weird failure');
    return real.call(this, from, to);
  };
  let r;
  try { r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] }); } finally { fs.renameSync = real; }
  assert.equal(r.code, 9, r.out);
  assert.match(r.out, /RESET_MOVE_FAILED/);
  assert.match(r.out, /weird failure/);
  assert.doesNotMatch(r.out, /EIO/);
});

test('reset --all-state: with no journal before, a failed partial append leaves no journal.jsonl behind', () => {
  const s = mkFixture();
  seedFullState(s);
  const jf = userPath(s.env, 'journal');
  fs.rmSync(jf, { force: true });
  const before = treeSnapshot(s.home);
  const real = fs.appendFileSync;
  fs.appendFileSync = function (f, data, ...rest) {
    if (String(f) === jf) { real.call(this, f, String(data).slice(0, 40), ...rest); throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); }
    return real.call(this, f, data, ...rest);
  };
  let r;
  try { r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] }); } finally { fs.appendFileSync = real; }
  assert.equal(r.code, 9, r.out);
  assert.equal(fs.existsSync(jf), false);
  assert.deepEqual(treeSnapshot(s.home), before);
});

test('reset --all-state: a writer that creates a file during the way back is never overwritten (no TOCTOU)', () => {
  const s = mkFixture();
  seedFullState(s);
  const jf = userPath(s.env, 'journal');
  fs.writeFileSync(jf, '');
  fs.chmodSync(jf, 0o444); // forces the abort path, which undoes the moves
  const target = userPath(s.env, 'hints');
  const original = fs.readFileSync(target, 'utf8');
  const real = fs.linkSync;
  let injected = false;
  fs.linkSync = function (from, to) {
    if (!injected && String(to) === target) { injected = true; fs.writeFileSync(target, 'NEW-WRITER\n'); }
    return real.call(this, from, to);
  };
  let r;
  try { r = runWith(s, ['reset', '--all-state', '--json'], { input: ['y'] }); } finally { fs.linkSync = real; fs.chmodSync(jf, 0o644); }
  assert.equal(injected, true, 'the injection ran');
  assert.equal(r.code, 9, r.out);
  assert.match(r.out, /RESET_STRANDED/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'NEW-WRITER\n', 'the new file survives intact');
  const snaps = userPath(s.env, 'snapshots');
  const moved = path.join(snaps, fs.readdirSync(snaps)[0], '.moved', 'state', 'hints.json');
  assert.equal(fs.readFileSync(moved, 'utf8'), original, 'the moved copy stays in .moved');
});

test('restoreNoClobber: hard link refused -> copy without overwrite; existing destination -> EEXIST', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-rnc-'));
  const a = path.join(dir, 'a'); const b = path.join(dir, 'b');
  fs.writeFileSync(a, 'x', { mode: 0o600 });
  const real = fs.linkSync;
  fs.linkSync = () => { throw Object.assign(new Error('nope'), { code: 'EPERM' }); };
  try { restoreNoClobber(a, b, [dir]); } finally { fs.linkSync = real; }
  assert.equal(fs.readFileSync(b, 'utf8'), 'x');
  assert.equal(fs.existsSync(a), false);
  fs.writeFileSync(a, 'y');
  assert.throws(() => restoreNoClobber(a, b, [dir]), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(b, 'utf8'), 'x');
  assert.equal(fs.readFileSync(a, 'utf8'), 'y');
  fs.rmSync(dir, { recursive: true, force: true });
});
