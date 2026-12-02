// Spec 015 §4 and P3-P9: layout step 0 -> 1. Every run uses a temp HOME and workspace made here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { migrateLayers, rollback, removeLegacy, requireLayout1, IGNORED } from '../scripts/migrate.mjs';
import { aipeDir, aipeHomeDir, stateDir, userDir, wsPath, userPath, legacyWsDir, legacyUserDir } from '../scripts/lib/paths.mjs';
import { loadPairs } from '../scripts/lib/pair-core.mjs';
import { removeLegacyTree } from '../scripts/lib/safe-fs.mjs';
import { isolatedEnv } from './fixtures/agentistics/env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'tests', 'fixtures', 'paths');
const INSTALL = path.join(ROOT, 'install.mjs');
const ROLE = path.join(ROOT, 'scripts', 'role.mjs');

function setup(name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-mig-'));
  const ws = path.join(root, 'ws');
  const home = path.join(root, 'home');
  for (const [part, dir] of [['ws', ws], ['home', home]]) {
    const src = path.join(FIX, name, part);
    if (fs.existsSync(src)) fs.cpSync(src, dir, { recursive: true });
    else fs.mkdirSync(dir, { recursive: true });
  }
  fs.mkdirSync(aipeDir(ws), { recursive: true });
  const env = { HOME: home, USERPROFILE: home };
  const lines = [];
  return { ws, home, env, lines, log: (s) => lines.push(s) };
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const ADMIN = /^(\.migrate\/|state\/migrations\/|journal\.jsonl$|state\/journal\.jsonl$|\.migrate\.lock$|state\/\.migrate\.lock$)/;
function files(dir, { skipAdmin = false } = {}) {
  const out = {};
  const walk = (d) => {
    let names = [];
    try { names = fs.readdirSync(d); } catch { return; }
    for (const n of names) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p);
      else {
        const rel = path.relative(dir, p).split(path.sep).join('/');
        if (!(skipAdmin && ADMIN.test(rel))) out[rel] = sha(fs.readFileSync(p));
      }
    }
  };
  walk(dir);
  return out;
}
const stamp = (dir) => Object.fromEntries(Object.entries(files(dir)).map(([k, v]) => [k, `${v}:${fs.statSync(path.join(dir, k)).mtimeMs}`]));
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const runIds = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const journal = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []);
const cli = (s, args, env = {}) => spawnSync(process.execPath, [INSTALL, 'migrate', '--workspace', s.ws, ...args],
  { cwd: s.ws, encoding: 'utf8', env: { ...isolatedEnv(), ...s.env, AIPEX_LANG: 'en', ...env, AIPEX_HOME: '' } });

test('P3: legacy design copies per the map, AIPe folders stay byte-identical, layout 1 stamped', () => {
  const s = setup('legacy-design');
  const aipeWs = files(aipeDir(s.ws));
  const aipeHome = files(aipeHomeDir(s.env));
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 0, s.lines.join('\n'));
  assert.deepEqual(files(aipeDir(s.ws)), aipeWs);
  assert.deepEqual(files(aipeHomeDir(s.env)), aipeHome);
  const U = userDir(s.env);
  assert.deepEqual(json(wsPath(s.ws, 'config')), { pairs: [['spec.md', 'tests.md']] });
  assert.deepEqual(json(userPath(s.env, 'config')), { editor: 'vim', liveSessionsCommand: ['echo', 'l1'], language: 'pt' });
  assert.equal(json(path.join(wsPath(s.ws, 'roles'), 'l1.json')).id, 'l1');
  assert.deepEqual(json(wsPath(s.ws, 'policy')), { maxParallel: 2 });
  assert.deepEqual(json(userPath(s.env, 'catalog')), { models: [] });
  assert.equal(json(userPath(s.env, 'limits')).stale, true);
  assert.equal(fs.readFileSync(wsPath(s.ws, 'ledger'), 'utf8').trim().split('\n').length, 2);
  assert.deepEqual(json(path.join(wsPath(s.ws, 'nay'), 'roster.json')), { members: [] });
  assert.deepEqual(json(userPath(s.env, 'accounts')), { accounts: [] });
  assert.deepEqual(json(path.join(U, 'presets', 'fast.json')), { name: 'fast' });
  for (const f of [wsPath(s.ws, 'layout'), userPath(s.env, 'layout')]) {
    const l = json(f);
    assert.equal(l.schema, 'aipex/layout/1');
    assert.equal(l.layout, 1);
  }
  const gi = fs.readFileSync(wsPath(s.ws, 'gitignore'), 'utf8');
  for (const line of ['adjustments.local.md', 'roles/', 'router/', 'upstream/', 'nay/', '.migrate/']) assert.ok(gi.split('\n').includes(line), line);
  const [id] = runIds(wsPath(s.ws, 'migrate'));
  const rep = json(path.join(wsPath(s.ws, 'migrate'), id, 'report.json'));
  assert.ok(rep.movedKeys.includes('liveSessionsCommand') && rep.movedKeys.includes('language'));
  const wj = journal(wsPath(s.ws, 'journal'));
  const uj = journal(userPath(s.env, 'journal'));
  assert.ok(wj.length > 0 && uj.length > 0);
  for (const e of [...wj, ...uj]) {
    assert.equal(e.actor.kind, 'migration');
    assert.ok(!JSON.stringify(e).includes(s.home), 'journal carries no absolute path');
  }
  assert.ok(s.lines.some((l) => /Layout migration .* written/.test(l)));
});

test('P4: a second run says nothing to do, changes no file and adds no journal line', () => {
  const s = setup('legacy-design');
  migrateLayers({ ws: s.ws, env: s.env, log: s.log });
  const before = [stamp(stateDir(s.ws)), stamp(userDir(s.env))];
  const out = [];
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: (l) => out.push(l) }), 0);
  assert.deepEqual([stamp(stateDir(s.ws)), stamp(userDir(s.env))], before);
  assert.match(out.join('\n'), /Nothing to do/);
});

test('P5: rollback restores the layout-0 trees; a second rollback does nothing', () => {
  const s = setup('both-base');
  fs.cpSync(path.join(FIX, 'phase1-ws', 'ws'), s.ws, { recursive: true });
  fs.cpSync(path.join(FIX, 'legacy-design', 'home'), s.home, { recursive: true });
  fs.mkdirSync(legacyWsDir(s.ws), { recursive: true });
  fs.writeFileSync(path.join(legacyWsDir(s.ws), 'config.json'), '{"language":"en"}\n');
  fs.mkdirSync(userDir(s.env), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'config'), '{"sessionIdEnv":["X"]}\n');
  const ws0 = files(stateDir(s.ws), { skipAdmin: true });
  const home0 = files(userDir(s.env), { skipAdmin: true });
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 0);
  assert.deepEqual(json(userPath(s.env, 'config')), { sessionIdEnv: ['X'], language: 'en', editor: 'vim' });
  const [id] = runIds(wsPath(s.ws, 'migrate'));
  assert.equal(rollback({ ws: s.ws, env: s.env, id, log: s.log }), 0);
  assert.deepEqual(files(stateDir(s.ws), { skipAdmin: true }), ws0);
  assert.deepEqual(files(userDir(s.env), { skipAdmin: true }), home0);
  const again = [stamp(stateDir(s.ws)), stamp(userDir(s.env))];
  const out = [];
  assert.equal(rollback({ ws: s.ws, env: s.env, id, log: (l) => out.push(l) }), 0);
  assert.deepEqual([stamp(stateDir(s.ws)), stamp(userDir(s.env))], again);
  assert.match(out.join('\n'), /already rolled back/);
  assert.equal(rollback({ ws: s.ws, env: s.env, id: 'm-nope', log: s.log }), 2);
});

test('P5: rollback keeps a created file the user edited since, and reports it', () => {
  const s = setup('legacy-design');
  migrateLayers({ ws: s.ws, env: s.env, log: s.log });
  fs.writeFileSync(wsPath(s.ws, 'policy'), '{"maxParallel":1}\n');
  const [id] = runIds(wsPath(s.ws, 'migrate'));
  const out = [];
  assert.equal(rollback({ ws: s.ws, env: s.env, id, log: (l) => out.push(l) }), 0);
  assert.equal(fs.readFileSync(wsPath(s.ws, 'policy'), 'utf8'), '{"maxParallel":1}\n');
  assert.ok(!fs.existsSync(wsPath(s.ws, 'layout')));
  assert.match(out.join('\n'), /kept.*policy\.json/);
});

test('P6: a conflicting target is never overwritten; exit 3 names both hashes', () => {
  const s = setup('legacy-design');
  fs.mkdirSync(stateDir(s.ws), { recursive: true });
  fs.writeFileSync(wsPath(s.ws, 'policy'), '{"maxParallel":9}\n');
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 3);
  assert.equal(fs.readFileSync(wsPath(s.ws, 'policy'), 'utf8'), '{"maxParallel":9}\n');
  const [id] = runIds(wsPath(s.ws, 'migrate'));
  const c = json(path.join(wsPath(s.ws, 'migrate'), id, 'report.json')).conflicts;
  assert.equal(c.length, 1);
  assert.equal(c[0].code, 'MIGRATE_CONFLICT');
  assert.equal(c[0].rel, 'policy.json');
  assert.match(c[0].sourceHash, /^[0-9a-f]{64}$/);
  assert.match(c[0].targetHash, /^[0-9a-f]{64}$/);
  assert.notEqual(c[0].sourceHash, c[0].targetHash);
  assert.ok(s.lines.some((l) => l.includes('MIGRATE_CONFLICT') && l.includes(c[0].targetHash)));
});

test('both: phase-1 config plus a different legacy config keeps the target value (exit 3)', () => {
  const s = setup('phase1-ws');
  fs.mkdirSync(legacyWsDir(s.ws), { recursive: true });
  fs.writeFileSync(path.join(legacyWsDir(s.ws), 'config.json'), '{"pairs":[["a.md","b.md"]]}\n');
  const cfg = fs.readFileSync(wsPath(s.ws, 'config'), 'utf8');
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 3);
  assert.equal(fs.readFileSync(wsPath(s.ws, 'config'), 'utf8'), cfg);
  assert.ok(s.lines.some((l) => /MIGRATE_CONFLICT config\.json key pairs/.test(l)));
});

test('P7: a crash before layout.json leaves layout 0; the rerun ends with the same tree', () => {
  const crashed = setup('legacy-design');
  const r = cli(crashed, [], { AIPEX_TEST_CRASH_AFTER: '3' });
  assert.equal(r.status, 70, r.stderr + r.stdout);
  assert.ok(!fs.existsSync(wsPath(crashed.ws, 'layout')));
  assert.ok(fs.existsSync(wsPath(crashed.ws, 'lock')), 'the dead run left its lock');
  const r2 = cli(crashed, []);
  assert.equal(r2.status, 0, r2.stderr + r2.stdout);
  const clean = setup('legacy-design');
  assert.equal(cli(clean, []).status, 0);
  const strip = (o) => { const c = { ...o }; delete c['layout.json']; return c; };
  assert.deepEqual(strip(files(stateDir(crashed.ws), { skipAdmin: true })), strip(files(stateDir(clean.ws), { skipAdmin: true })));
  assert.deepEqual(strip(files(userDir(crashed.env), { skipAdmin: true })), strip(files(userDir(clean.env), { skipAdmin: true })));
  assert.equal(json(wsPath(crashed.ws, 'layout')).layout, 1);
  assert.ok(!fs.existsSync(wsPath(crashed.ws, 'lock')));
});

test('lock: a live lock exits 9 and writes nothing', () => {
  const s = setup('legacy-design');
  fs.mkdirSync(stateDir(s.ws), { recursive: true });
  fs.writeFileSync(wsPath(s.ws, 'lock'), JSON.stringify({ pid: process.pid }));
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 9);
  assert.deepEqual(Object.keys(files(stateDir(s.ws))), ['.migrate.lock']);
  assert.ok(!fs.existsSync(userDir(s.env)) || !fs.existsSync(userPath(s.env, 'layout')));
});

test('--dry-run prints the plan and writes nothing', () => {
  const s = setup('legacy-design');
  const snap = () => [files(s.ws), files(s.home), fs.readdirSync(s.ws), fs.readdirSync(s.home)];
  const before = snap();
  const r = cli(s, ['--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(snap(), before);
  assert.match(r.stdout, /\[dry-run\] .*policy\.json/);
});

test('--layer user migrates only the user tree; bad flags exit 2', () => {
  const s = setup('legacy-design');
  assert.equal(cli(s, ['--layer', 'user']).status, 0);
  assert.equal(json(userPath(s.env, 'layout')).layout, 1);
  assert.ok(!fs.existsSync(stateDir(s.ws)));
  assert.equal(cli(s, ['--layer', 'both']).status, 2);
  assert.equal(cli(s, ['--bogus']).status, 2);
});

test('SCHEMA_NEWER: a layout above 1 is read-only (exit 3, no write)', () => {
  const s = setup('phase1-ws');
  fs.writeFileSync(wsPath(s.ws, 'layout'), '{"schema":"aipex/layout/1","layout":2}\n');
  const before = files(s.ws);
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 3);
  assert.deepEqual(files(s.ws), before);
  assert.match(s.lines.join('\n'), /SCHEMA_NEWER/);
});

test('policy with an account, command or secret key is refused; UNMAPPED is reported and left', () => {
  const s = setup('legacy-design');
  fs.writeFileSync(path.join(legacyWsDir(s.ws), 'router', 'policy.json'), '{"accounts":[{"id":"a"}]}\n');
  fs.writeFileSync(path.join(legacyWsDir(s.ws), 'notes.txt'), 'x\n');
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 3);
  assert.ok(!fs.existsSync(wsPath(s.ws, 'policy')));
  const [id] = runIds(wsPath(s.ws, 'migrate'));
  const rep = json(path.join(wsPath(s.ws, 'migrate'), id, 'report.json'));
  assert.deepEqual(rep.rejected.map((x) => x.code), ['POLICY_REJECTED']);
  assert.deepEqual(rep.unmapped.map((x) => x.rel), ['notes.txt']);
  assert.ok(s.lines.some((l) => l.includes('UNMAPPED') && l.includes('notes.txt')));
});

test('summary in pt', () => {
  const s = setup('phase1-ws');
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, lang: 'pt', log: s.log }), 0);
  assert.match(s.lines.join('\n'), /Migracao de layout/);
});

test('--remove-legacy: needs --yes (exit 5), refuses on UNMAPPED or a changed source, then removes only the two folders', () => {
  const s = setup('legacy-design');
  assert.equal(removeLegacy({ ws: s.ws, env: s.env, yes: false, log: s.log }), 5);
  assert.equal(removeLegacy({ ws: s.ws, env: s.env, yes: true, log: s.log }), 8, 'not migrated yet');
  migrateLayers({ ws: s.ws, env: s.env, log: s.log });
  const ledger = path.join(legacyWsDir(s.ws), 'router', 'ledger.jsonl');
  const orig = fs.readFileSync(ledger);
  fs.appendFileSync(ledger, '{"late":1}\n');
  assert.equal(removeLegacy({ ws: s.ws, env: s.env, yes: true, log: s.log }), 3);
  fs.writeFileSync(ledger, orig);
  const brain = fs.readFileSync(path.join(aipeDir(s.ws), 'brain.yaml'));
  assert.equal(removeLegacy({ ws: s.ws, env: s.env, yes: true, log: s.log }), 0);
  assert.ok(!fs.existsSync(legacyWsDir(s.ws)) && !fs.existsSync(legacyUserDir(s.env)));
  assert.deepEqual(fs.readdirSync(aipeDir(s.ws)), ['brain.yaml']);
  assert.deepEqual(fs.readFileSync(path.join(aipeDir(s.ws), 'brain.yaml')), brain);
  assert.ok(fs.existsSync(aipeHomeDir(s.env)));
  const u = setup('legacy-design');
  fs.writeFileSync(path.join(legacyWsDir(u.ws), 'notes.txt'), 'x\n');
  migrateLayers({ ws: u.ws, env: u.env, log: u.log });
  assert.equal(removeLegacy({ ws: u.ws, env: u.env, yes: true, log: u.log }), 3);
  assert.ok(fs.existsSync(legacyWsDir(u.ws)));
});

test('QA note 3: --remove-legacy refuses a legacy folder that resolves outside AIPe\'s folder', () => {
  const s = setup('phase1-ws');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-outside-'));
  fs.writeFileSync(path.join(outside, 'precious.txt'), 'keep\n');
  fs.symlinkSync(outside, legacyWsDir(s.ws), 'dir');
  migrateLayers({ ws: s.ws, env: s.env, log: s.log });
  const out = [];
  assert.equal(removeLegacy({ ws: s.ws, env: s.env, yes: true, log: (l) => out.push(l) }), 3);
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'keep\n');
  assert.ok(fs.lstatSync(legacyWsDir(s.ws)).isSymbolicLink());
  assert.match(out.join('\n'), /kept: .*(symlink|outside)/);
});

// Gate 6 QA blocker 1 (015 §4.2.1): a link anywhere below the legacy folder is never followed, at either layer.
const SENTINEL = 'outside-sentinel-7f3a';
function outsideTree() {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-outside-'));
  fs.mkdirSync(path.join(outside, 'dir'));
  for (const f of ['dir/roster.json', 'dir/fast.json', 'file.json']) fs.writeFileSync(path.join(outside, f), JSON.stringify({ s: SENTINEL }) + '\n');
  return { outside, before: files(outside) };
}
// Every file below `dir`, links listed by name and never followed; true when any holds the sentinel.
function holdsSentinel(dir) {
  let hit = false;
  const go = (d) => {
    let names = [];
    try { names = fs.readdirSync(d); } catch { return; }
    for (const n of names) {
      const p = path.join(d, n);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) hit = true;
      else if (st.isDirectory()) go(p);
      else if (fs.readFileSync(p, 'utf8').includes(SENTINEL) && !/^(report\.json|journal\.jsonl)$/.test(n)) hit = true;
    }
  };
  go(dir);
  return hit;
}

test('QA gate 6: a descendant link (to a folder and to a file) at the workspace layer is reported and never followed', () => {
  const s = setup('legacy-design');
  const { outside, before } = outsideTree();
  fs.rmSync(path.join(legacyWsDir(s.ws), 'nay'), { recursive: true });
  fs.symlinkSync(path.join(outside, 'dir'), path.join(legacyWsDir(s.ws), 'nay'), 'dir');
  fs.rmSync(path.join(legacyWsDir(s.ws), 'router', 'catalog.json'));
  fs.symlinkSync(path.join(outside, 'file.json'), path.join(legacyWsDir(s.ws), 'router', 'catalog.json'), 'file');
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 3, s.lines.join('\n'));
  assert.ok(!holdsSentinel(stateDir(s.ws)) && !holdsSentinel(userDir(s.env)), 'nothing from outside reached .aipex/ or ~/.aipex/');
  assert.ok(!fs.existsSync(wsPath(s.ws, 'nay')) && !fs.existsSync(userPath(s.env, 'catalog')));
  assert.ok(s.lines.some((l) => /^SYMLINK nay: not copied/.test(l)) && s.lines.some((l) => /^SYMLINK router\/catalog\.json: not copied/.test(l)));
  assert.deepEqual(json(wsPath(s.ws, 'policy')), { maxParallel: 2 }, 'the real files still migrate');
  assert.deepEqual(files(outside), before);
  assert.equal(removeLegacy({ ws: s.ws, env: s.env, yes: true, log: s.log }), 3, 'a rejected link keeps the legacy folder');
  assert.ok(fs.lstatSync(path.join(legacyWsDir(s.ws), 'nay')).isSymbolicLink());
});

test('QA gate 6: a descendant link (to a folder and to a file) at the user layer is reported and never followed', () => {
  const s = setup('legacy-design');
  const { outside, before } = outsideTree();
  fs.rmSync(path.join(legacyUserDir(s.env), 'presets'), { recursive: true });
  fs.symlinkSync(path.join(outside, 'dir'), path.join(legacyUserDir(s.env), 'presets'), 'dir');
  fs.symlinkSync(path.join(outside, 'file.json'), path.join(legacyUserDir(s.env), 'plans.json'), 'file');
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, layers: ['user'], log: s.log }), 3, s.lines.join('\n'));
  assert.ok(!holdsSentinel(userDir(s.env)) && !holdsSentinel(stateDir(s.ws)));
  assert.ok(!fs.existsSync(path.join(userDir(s.env), 'presets')) && !fs.existsSync(userPath(s.env, 'plans')));
  assert.ok(s.lines.some((l) => /^SYMLINK presets: not copied/.test(l)) && s.lines.some((l) => /^SYMLINK plans\.json: not copied/.test(l)));
  assert.deepEqual(json(userPath(s.env, 'accounts')), { accounts: [] });
  assert.deepEqual(files(outside), before);
});

test('QA gate 6: a link deeper down and a legacy root link are never followed by migrate either', () => {
  const s = setup('legacy-design');
  const { outside } = outsideTree();
  fs.symlinkSync(path.join(outside, 'file.json'), path.join(legacyWsDir(s.ws), 'nay', 'deep.json'), 'file');
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 3);
  assert.ok(!holdsSentinel(stateDir(s.ws)) && !fs.existsSync(path.join(wsPath(s.ws, 'nay'), 'deep.json')));
  assert.deepEqual(json(path.join(wsPath(s.ws, 'nay'), 'roster.json')), { members: [] });
  const r = setup('phase1-ws');
  fs.mkdirSync(path.join(outside, 'mod', 'nay'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'mod', 'nay', 'x.json'), JSON.stringify({ s: SENTINEL }));
  fs.symlinkSync(path.join(outside, 'mod'), legacyWsDir(r.ws), 'dir');
  assert.equal(migrateLayers({ ws: r.ws, env: r.env, log: r.log }), 3);
  assert.ok(!holdsSentinel(stateDir(r.ws)) && !fs.existsSync(wsPath(r.ws, 'nay')));
  assert.ok(r.lines.some((l) => /^SYMLINK \.: not copied/.test(l)));
});

test('QA note 3: removeLegacyTree re-checks containment and refuses any other folder', () => {
  const s = setup('legacy-design');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-outside-'));
  fs.mkdirSync(path.join(outside, 'mod'));
  assert.throws(() => removeLegacyTree(path.join(outside, 'mod'), aipeDir(s.ws)), /not the legacy folder/);
  assert.throws(() => removeLegacyTree(aipeDir(s.ws), aipeDir(s.ws)), /not the legacy folder/);
  assert.throws(() => removeLegacyTree(path.join(aipeDir(s.ws), 'mod', '..', '..'), aipeDir(s.ws)), /not the legacy folder/);
  assert.ok(fs.existsSync(path.join(outside, 'mod')) && fs.existsSync(legacyWsDir(s.ws)));
});

test('P8: a phase-1 workspace gains only layout.json and .gitignore; roster, context and pairs unchanged', () => {
  const s = setup('phase1-ws');
  const env = { ...isolatedEnv(), ...s.env, AIPEX_LANG: 'en', AIPEX_SESSION_ID: 'w1', AIPEX_HOME: '' };
  delete env.AIPEX_WORKSPACE; delete env.CLAUDE_PROJECT_DIR;
  const outputs = () => [
    spawnSync(process.execPath, [ROLE, 'roster'], { cwd: s.ws, env, encoding: 'utf8' }).stdout,
    spawnSync(process.execPath, [ROLE, 'context'], { cwd: s.ws, env, encoding: 'utf8' }).stdout,
    JSON.stringify(loadPairs(s.ws)),
  ];
  const before = outputs();
  assert.match(before[1], /This session is leader/);
  const tree0 = files(stateDir(s.ws));
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 0);
  const tree1 = files(stateDir(s.ws), { skipAdmin: true });
  const added = Object.keys(tree1).filter((k) => !(k in tree0)).sort();
  assert.deepEqual(added, ['.gitignore', 'layout.json']);
  for (const k of Object.keys(tree0)) assert.equal(tree1[k], tree0[k], k);
  assert.deepEqual(outputs(), before);
});

test('P9: requireLayout1 exits 8 on layout 0 and passes on layout 1', () => {
  const s = setup('phase1-ws');
  assert.throws(() => requireLayout1(wsPath(s.ws, 'layout')), (e) => e.code === 8 && /aipex migrate/.test(e.message));
  migrateLayers({ ws: s.ws, env: s.env, log: s.log });
  assert.doesNotThrow(() => requireLayout1(wsPath(s.ws, 'layout')));
});

test('foreign AIPe files and ~/.aipe/workspaces.json stay byte-identical', () => {
  const s = setup('foreign-aipe');
  const a = files(aipeDir(s.ws));
  const h = files(aipeHomeDir(s.env));
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 0);
  assert.equal(migrateLayers({ ws: s.ws, env: s.env, log: s.log }), 0);
  assert.deepEqual(files(aipeDir(s.ws)), a);
  assert.deepEqual(files(aipeHomeDir(s.env)), h);
  assert.deepEqual(Object.keys(files(stateDir(s.ws), { skipAdmin: true })).sort(), ['.gitignore', 'layout.json']);
});

test('P3: git really ignores a leaked .migrate.lock and handoffs/<id>.lock under .aipex/', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-ign-'));
  fs.mkdirSync(path.join(d, '.aipex/handoffs'), { recursive: true });
  fs.writeFileSync(path.join(d, '.aipex/.gitignore'), `${IGNORED.join('\n')}\n`);
  const git = (...a) => spawnSync('git', a, { cwd: d, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
  assert.equal(git('init', '-q').status, 0);
  for (const f of ['.aipex/.migrate.lock', '.aipex/handoffs/h-1.lock']) { fs.writeFileSync(path.join(d, f), '1'); assert.equal(git('check-ignore', '-q', f).status, 0, f); }
  fs.writeFileSync(path.join(d, '.aipex/handoffs/h-1.md'), 'x'); assert.equal(git('check-ignore', '-q', '.aipex/handoffs/h-1.md').status, 1); // handoffs themselves stay tracked
});
