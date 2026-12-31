// Spec 044 R1: the update test. Install the PREVIOUS release (the newest aipex-v* tag that is not HEAD), build real state with
// its own commands in a throwaway HOME, install THIS tree over it, and check: nothing changed or vanished, the new commands read
// the old state with exit 0, and a second install changes nothing. Skips with the reason when the tag is not in the clone
// (a shallow checkout): the aipex-ci workflow fetches tags so it runs there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MD_BEGIN, MD_END, stripBlock } from '../scripts/lib/blocks.mjs';
import { sysPath } from './_platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(ROOT, '..');
const git = (...args) => spawnSync('git', ['-C', REPO, ...args], { encoding: 'utf8' });

/** The newest `aipex-vX.Y.Z` tag whose commit is not HEAD and whose version is not this tree's version, or `{ skip }` with the
 * reason. Never a fixed version. Between two releases the tree still carries the last released version: installing it over that
 * tag is a same-version reinstall (no backup, nothing to migrate), not an update, so the previous release is the one before. */
const treeVersion = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

export function previousTag() {
  const head = git('rev-parse', 'HEAD');
  if (head.error || head.status !== 0) return { skip: 'not a git checkout' };
  const tags = git('tag', '--list', 'aipex-v*', '--sort=-v:refname');
  const list = tags.status === 0 ? tags.stdout.split('\n').map((s) => s.trim()).filter((t) => /^aipex-v\d+\.\d+\.\d+$/.test(t)) : [];
  const own = treeVersion();
  for (const t of list) {
    if (t === `aipex-v${own}`) continue;
    const c = git('rev-parse', `${t}^{commit}`);
    if (c.status === 0 && c.stdout.trim() !== head.stdout.trim()) return { tag: t };
  }
  return { skip: 'no earlier aipex-v* tag in this clone (shallow checkout? run `git fetch --tags`)' };
}

const prev = previousTag();
// In CI a missing tag is a broken checkout, not a reason to skip: the update test must really run there.
if (prev.skip && process.env.CI === 'true') prev.fail = prev.skip;
if (prev.fail) test('the previous release tag is available (CI)', () => assert.fail(prev.fail));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const snap = (dir, skip = () => false) => {
  const out = {};
  const walk = (d) => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, n.name);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (skip(rel)) continue;
      // A Markdown file the installer manages keeps everything outside its aipex block byte for byte; the block itself is the installer's and follows the release.
      if (n.isDirectory()) walk(p); else if (rel.endsWith('.md') && fs.readFileSync(p, 'utf8').includes(MD_BEGIN)) out[rel] = crypto.createHash('sha256').update(stripBlock(fs.readFileSync(p, 'utf8'), MD_BEGIN, MD_END)).digest('hex'); else out[rel] = sha(p);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
};

test('update from the previous release keeps all state', { skip: prev.skip, timeout: 240000 }, () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-upgrade-')));
  try {
    const home = path.join(tmp, 'home');
    const ws = path.join(tmp, 'ws');
    const old = path.join(tmp, 'old');
    for (const d of [home, ws, old, path.join(ws, '.aipe')]) fs.mkdirSync(d, { recursive: true });

    // The previous release, exactly as tagged.
    const tarFile = path.join(tmp, 'old.tar');
    const ar = git('archive', '--format=tar', '-o', tarFile, prev.tag);
    assert.equal(ar.status, 0, ar.stderr);
    const tar = spawnSync('tar', ['-xf', tarFile, '-C', old], { encoding: 'utf8' });
    assert.equal(tar.status, 0, tar.stderr);
    const OLD = path.join(old, 'aipex', 'install.mjs');
    const NEW = path.join(ROOT, 'install.mjs');
    assert.ok(fs.existsSync(OLD), `${prev.tag} has no aipex/install.mjs`);

    // No `claude` on PATH: the plugin step stays pending, nothing outside the throwaway HOME is touched. The PATH folder holds a link to node and nothing else.
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    if (process.platform === 'win32') fs.copyFileSync(process.execPath, path.join(bin, path.basename(process.execPath)));
    else fs.symlinkSync(process.execPath, path.join(bin, 'node'));
    const env = { ...process.env, HOME: home, USERPROFILE: home, AIPEX_HOME: '', AIPEX_LANG: 'en', XDG_CONFIG_HOME: path.join(tmp, 'xdg'),
      GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
      PATH: [bin, sysPath('/usr/bin:/bin')].join(path.delimiter) };
    // Also without the preload: the old release must never find the workspace of the session running the test.
    for (const n of ['AGENTOP_MANAGED_ID', 'AIPEX_WORKSPACE', 'CLAUDE_PROJECT_DIR', 'CLAUDE_CONFIG_DIR', 'CLAUDE_PLUGIN_ROOT']) delete env[n];
    const aipex = (script, ...args) => {
      const r = spawnSync(process.execPath, [script, ...args], { cwd: ws, env, encoding: 'utf8' });
      return { code: r.status, out: `${r.stdout}${r.stderr}` };
    };
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: ws, env }).status, 0);
    // The person's own text in the files the installer adds a block to: it must survive every install, byte for byte.
    const OWN = '# My project notes\n\nKeep this paragraph exactly as written.\n';
    fs.writeFileSync(path.join(ws, 'AGENTS.md'), OWN);

    // 1. The old release installs and builds real state with its own commands.
    let r = aipex(OLD, '--harness', 'codex', '--workspace', ws);
    assert.equal(r.code, 0, r.out);
    for (const [k, v] of [['hints.agentistics', 'false'], ['reports.enabled', 'false'], ['policy.learning.enabled', 'false'], ['agentistics.mode', 'off']]) {
      r = aipex(OLD, 'config', 'set', k, v, '--layer', 'user');
      assert.equal(r.code, 0, `${prev.tag} config set ${k}: ${r.out}`);
    }
    r = aipex(OLD, 'adjust', 'add', 'concise', '--kind', 'tone', '--why', 'upgrade test');
    assert.equal(r.code, 0, r.out);
    assert.ok(fs.existsSync(path.join(ws, '.aipex', 'adjustments.local.md')), 'the old release wrote outside the throwaway workspace');
    r = aipex(OLD, 'handoff', 'save', '--id', 'h-1', '--kind', 'leader', '--summary', 's', '--next', 'n');
    assert.equal(r.code, 0, r.out);
    // Declared accounts are a file a person writes (the old release has no command for it); the rest of the state comes from its own commands.
    const userState = path.join(home, '.aipex', 'state');
    fs.mkdirSync(userState, { recursive: true });
    fs.writeFileSync(path.join(home, '.aipex', 'accounts.json'), `${JSON.stringify({ schema: 'aipex/accounts/1', accounts: [{ harness: 'codex', identifier: 'codex-id', label: 'codex plan', billing: 'subscription', answeredBy: 'human' }] }, null, 2)}\n`);
    r = aipex(OLD, 'limits', 'set', 'codex plan', '--window', 'w5h', '--used', '40', '--unit', 'pct');
    assert.equal(r.code, 0, `${prev.tag} limits set: ${r.out}`);
    r = aipex(OLD, 'route', '--kind', 'docs', '--harness', 'codex', '--json');
    assert.equal(r.code, 0, `${prev.tag} route: ${r.out}`);
    const decisionId = JSON.parse(r.out).data.id;
    r = aipex(OLD, 'route', 'outcome', '--id', decisionId, '--result', 'ok', '--tokens', '1200');
    assert.equal(r.code, 0, `${prev.tag} route outcome: ${r.out}`);
    // Only two files have no command in the old release that writes them without a terminal: hints and the approvals store. Written by hand, in its format.
    fs.writeFileSync(path.join(userState, 'hints.json'), `${JSON.stringify({ schema: 'aipex/hints/1', agentistics: { lastShownAt: '2026-11-01T00:00:00.000Z', lastTextId: null, count: 2 } }, null, 2)}\n`);
    fs.writeFileSync(path.join(userState, 'approvals.json'), `${JSON.stringify({ schema: 'aipex/approvals/1', version: 1, tokens: [] }, null, 2)}\n`);
    assert.ok(fs.existsSync(path.join(ws, '.aipex', 'router', 'ledger.jsonl')) || fs.readdirSync(path.join(ws, '.aipex'), { recursive: true }).some((f) => String(f).endsWith('ledger.jsonl')), 'the old release wrote no ledger');

    const keys = ['hints.agentistics', 'reports.enabled', 'policy.learning.enabled', 'agentistics.mode'];
    const valuesOf = (script) => keys.map((k) => { const g = aipex(script, 'config', 'get', k); assert.equal(g.code, 0, g.out); return g.out.trim(); });
    const valuesBefore = valuesOf(OLD);
    // Installer-owned files that name the runtime version: they must change when the version changes (checked below), so they are not compared byte for byte.
    const PINS = '.aipex/state/runtime-pins.json';
    const isRuntime = (rel) => rel.startsWith('.aipex/runtime/') || rel.startsWith('runtime/') || rel.endsWith('.lock') || rel === PINS || rel === '.aipex/state/runtime-current.json';
    const pinsBefore = JSON.parse(fs.readFileSync(path.join(home, PINS), 'utf8'));
    const before = { home: snap(home, (rel) => isRuntime(rel) || rel.startsWith('.aipex/state/migrations/')), ws: snap(ws, (rel) => rel.startsWith('.git/') || rel === '.aipex/manifest.json') };
    // Native files the installer owns (skills, roles, hooks) name the runtime folder, so an update moves `runtime/<old>/` to `runtime/<new>/`
    // in them. That swap, and nothing else, is allowed: their text is kept to check it.
    const OLD_VERSION = JSON.parse(fs.readFileSync(path.join(old, 'aipex', 'package.json'), 'utf8')).version;
    const textBefore = Object.fromEntries(Object.keys(before.ws).map((rel) => [rel, fs.readFileSync(path.join(ws, rel), 'utf8')]));
    assert.ok(Object.keys(before.home).length >= 4 && Object.keys(before.ws).length >= 6, 'the old release built too little state to prove anything');

    const NEW_VERSION_EARLY = JSON.parse(fs.readFileSync(path.join(path.dirname(NEW), 'package.json'), 'utf8')).version;
    // 2. This tree installs over it.
    r = aipex(NEW, '--harness', 'codex', '--workspace', ws);
    assert.equal(r.code, 0, r.out);
    const after = { home: snap(home, (rel) => isRuntime(rel) || rel.startsWith('.aipex/state/migrations/')), ws: snap(ws, (rel) => rel.startsWith('.git/') || rel === '.aipex/manifest.json') };
    // (a) nothing vanished, nothing changed value.
    for (const side of ['home', 'ws']) {
      for (const [rel, h] of Object.entries(before[side])) {
        assert.ok(rel in after[side], `${side}/${rel} vanished in the update`);
        if (side === 'ws' && rel === '.aipex/native-ownership.json' && after.ws[rel] !== h) {
          // The ownership record follows its files: same entries and fields, and each owned file's hash is the file now on disk.
          const was = JSON.parse(textBefore[rel]); const now = JSON.parse(fs.readFileSync(path.join(ws, rel), 'utf8'));
          assert.deepEqual(Object.keys(now.entries).sort(), Object.keys(was.entries).sort(), 'the ownership record gained or lost entries in the update');
          for (const [k, e] of Object.entries(now.entries)) {
            const { hash: _a, ...restNow } = e; const { hash: _b, ...restWas } = was.entries[k];
            // A hook item stores its command, which names the runtime folder: only that version may move.
            assert.deepEqual(restNow, JSON.parse(JSON.stringify(restWas).split(`runtime/${OLD_VERSION}/`).join(`runtime/${NEW_VERSION_EARLY}/`)), `ownership entry ${k} changed beyond its hash and the runtime version`);
            if (e.kind === 'file') assert.equal(e.hash, sha(path.join(ws, k)), `ownership entry ${k} does not match the file on disk`);
          }
          continue;
        }
        if (side === 'ws' && after.ws[rel] !== h && textBefore[rel].includes(`runtime/${OLD_VERSION}/`)) {
          const want = textBefore[rel].split(`runtime/${OLD_VERSION}/`).join(`runtime/${NEW_VERSION_EARLY}/`);
          assert.equal(fs.readFileSync(path.join(ws, rel), 'utf8'), want, `ws/${rel} changed in the update beyond the runtime version in its paths`);
          continue;
        }
        assert.equal(after[side][rel], h, `${side}/${rel} changed in the update`);
      }
    }
    assert.deepEqual(valuesOf(NEW), valuesBefore, 'config values changed');
    assert.ok(fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8').startsWith(OWN), 'the person\'s own text in AGENTS.md was changed by the update');
    // Every workspace the old release pinned is still pinned (a workspace moves to the version that installed it last, spec 025), and this one now pins this tree's version.
    const pinsAfter = JSON.parse(fs.readFileSync(path.join(home, PINS), 'utf8'));
    const pinnedAfter = Object.values(pinsAfter.pins || {}).flat();
    for (const w of Object.values(pinsBefore.pins || {}).flat()) assert.ok(pinnedAfter.includes(w), `the pin of ${w} was lost in the update`);
    const NEW_VERSION = JSON.parse(fs.readFileSync(path.join(path.dirname(NEW), 'package.json'), 'utf8')).version;
    assert.ok((pinsAfter.pins?.[NEW_VERSION] || []).includes(fs.realpathSync(ws)), `the workspace is not pinned to ${NEW_VERSION} after the update`);
    // The workspace install manifest is the installer's own record: it now names this version.
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws, '.aipex', 'manifest.json'), 'utf8')).version, NEW_VERSION, 'the workspace manifest does not name the new version');

    // (b) the new commands read the old state, exit 0.
    for (const args of [['status'], ['doctor'], ['config', 'show', '--effective'], ['limits'], ['spend'], ['learn', 'status'], ['adjust', 'list'], ['handoff', 'show', '--id', 'h-1'], ['config', 'validate']]) {
      const c = aipex(NEW, ...args);
      // doctor exits 4 for a warning only (the declared subscription has no plan size); anything else non-zero is a failure.
      assert.ok(c.code === 0 || (args[0] === 'doctor' && c.code === 4 && !/\berror\b/i.test(c.out.replace(/0 errors?/gi, ''))), `aipex ${args.join(' ')} -> ${c.code}: ${c.out}`);
    }

    // (c) installing again changes nothing, files or bytes. The runtime manifest records the checkout's commit, so a commit made in
    // this repository while the test runs changes it for a good reason: in that case only, both installs are done again.
    const headNow = () => git('rev-parse', 'HEAD').stdout.trim();
    for (let attempt = 1; ; attempt++) {
      const head = headNow();
      r = aipex(NEW, '--harness', 'codex', '--workspace', ws);
      assert.equal(r.code, 0, r.out);
      const once = { home: snap(home), ws: snap(ws, (rel) => rel.startsWith('.git/')) };
      r = aipex(NEW, '--harness', 'codex', '--workspace', ws);
      assert.equal(r.code, 0, r.out);
      if (headNow() !== head && attempt < 3) continue;
      assert.deepEqual({ home: snap(home), ws: snap(ws, (rel) => rel.startsWith('.git/')) }, once, 'a second install changed something');
      break;
    }

    // (d) Spec 044 F2: the update left a backup of the old state (hashes as they were), kept the old runtime, and can be undone.
    const bdir = path.join(home, '.aipex', 'backups');
    const made = fs.existsSync(bdir) ? fs.readdirSync(bdir) : [];
    assert.equal(made.length, 1, `no backup after updating from ${prev.tag}`);
    const bm = JSON.parse(fs.readFileSync(path.join(bdir, made[0], 'manifest.json'), 'utf8'));
    for (const f of bm.files) assert.equal(sha(path.join(bdir, made[0], f.root, f.path)), f.sha256, `backup copy of ${f.path} differs from its manifest`);
    for (const [rel, h] of Object.entries(before.home)) {
      if (rel.startsWith('.aipex/')) assert.equal(bm.files.find((f) => f.root === 'user' && `.aipex/${f.path}` === rel)?.sha256, h, `${rel} is not in the backup with its old hash`);
    }
    const rts = fs.readdirSync(path.join(home, '.aipex', 'runtime'));
    if (rts.some((n) => n.includes('-prev.'))) {
      r = aipex(NEW, '--rollback', '--with-state', '--workspace', ws);
      assert.equal(r.code, 0, r.out);
      for (const [rel, h] of Object.entries(before.home)) if (rel !== '.aipex/state/runtime-pins.json') assert.equal(sha(path.join(home, rel)), h, `${rel} after rollback --with-state`);
      for (const args of [['status'], ['config', 'validate']]) { const c = aipex(NEW, ...args); assert.equal(c.code, 0, `${args.join(' ')} after rollback: ${c.out}`); }
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('previousTag never returns the tag at HEAD', () => {
  const head = git('rev-parse', 'HEAD').stdout.trim();
  if (prev.tag) assert.notEqual(git('rev-parse', `${prev.tag}^{commit}`).stdout.trim(), head);
  else assert.match(prev.skip, /tag|git/);
});

test('previousTag never returns the tag of this tree\'s own version (between releases that is a reinstall, not an update)', () => {
  if (prev.tag) assert.notEqual(prev.tag, `aipex-v${treeVersion()}`);
  else assert.match(prev.skip, /tag|git/);
});
