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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(ROOT, '..');
const git = (...args) => spawnSync('git', ['-C', REPO, ...args], { encoding: 'utf8' });

/** The newest `aipex-vX.Y.Z` tag whose commit is not HEAD, or `{ skip }` with the reason. Never a fixed version. */
export function previousTag() {
  const head = git('rev-parse', 'HEAD');
  if (head.error || head.status !== 0) return { skip: 'not a git checkout' };
  const tags = git('tag', '--list', 'aipex-v*', '--sort=-v:refname');
  const list = tags.status === 0 ? tags.stdout.split('\n').map((s) => s.trim()).filter((t) => /^aipex-v\d+\.\d+\.\d+$/.test(t)) : [];
  for (const t of list) {
    const c = git('rev-parse', `${t}^{commit}`);
    if (c.status === 0 && c.stdout.trim() !== head.stdout.trim()) return { tag: t };
  }
  return { skip: 'no earlier aipex-v* tag in this clone (shallow checkout? run `git fetch --tags`)' };
}

const prev = previousTag();
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const snap = (dir, skip = () => false) => {
  const out = {};
  const walk = (d) => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, n.name);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (skip(rel)) continue;
      if (n.isDirectory()) walk(p); else out[rel] = sha(p);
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

    // No `claude` on PATH: the plugin step stays pending, nothing outside the throwaway HOME is touched.
    const env = { ...process.env, HOME: home, USERPROFILE: home, AIPEX_HOME: '', AIPEX_LANG: 'en', XDG_CONFIG_HOME: path.join(tmp, 'xdg'),
      GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
      PATH: process.platform === 'win32' ? process.env.PATH : `${path.dirname(process.execPath)}:/usr/bin:/bin` };
    delete env.AGENTOP_MANAGED_ID; delete env.AIPEX_WORKSPACE;
    const aipex = (script, ...args) => {
      const r = spawnSync(process.execPath, [script, ...args], { cwd: ws, env, encoding: 'utf8' });
      return { code: r.status, out: `${r.stdout}${r.stderr}` };
    };
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: ws, env }).status, 0);

    // 1. The old release installs and builds real state with its own commands.
    let r = aipex(OLD, '--harness', 'codex', '--workspace', ws);
    assert.equal(r.code, 0, r.out);
    for (const [k, v] of [['hints.agentistics', 'false'], ['reports.enabled', 'false'], ['policy.learning.enabled', 'false'], ['agentistics.mode', 'off']]) {
      r = aipex(OLD, 'config', 'set', k, v, '--layer', 'user');
      assert.equal(r.code, 0, `${prev.tag} config set ${k}: ${r.out}`);
    }
    r = aipex(OLD, 'adjust', 'add', 'concise', '--kind', 'tone', '--why', 'upgrade test');
    assert.equal(r.code, 0, r.out);
    r = aipex(OLD, 'handoff', 'save', '--id', 'h-1', '--kind', 'leader', '--summary', 's', '--next', 'n');
    assert.equal(r.code, 0, r.out);
    // Files only a person or a later command writes: put real content in them, in the old release's format.
    const userState = path.join(home, '.aipex', 'state');
    fs.mkdirSync(userState, { recursive: true });
    fs.writeFileSync(path.join(userState, 'hints.json'), `${JSON.stringify({ schema: 'aipex/hints/1', agentistics: { lastShownAt: '2026-11-01T00:00:00.000Z', lastTextId: null, count: 2 } }, null, 2)}\n`);
    fs.writeFileSync(path.join(userState, 'approvals.json'), `${JSON.stringify({ schema: 'aipex/approvals/1', version: 1, tokens: [] }, null, 2)}\n`);
    fs.writeFileSync(path.join(userState, 'limits.json'), `${JSON.stringify({ schema: 'aipex/limits-observations/1', observations: [] }, null, 2)}\n`);
    fs.mkdirSync(path.join(ws, '.aipex', 'router'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.aipex', 'router', 'ledger.jsonl'), `${JSON.stringify({ t: '2026-12-01T00:00:00.000Z', kind: 'x' })}\n`);

    const keys = ['hints.agentistics', 'reports.enabled', 'policy.learning.enabled', 'agentistics.mode'];
    const valuesOf = (script) => keys.map((k) => { const g = aipex(script, 'config', 'get', k); assert.equal(g.code, 0, g.out); return g.out.trim(); });
    const valuesBefore = valuesOf(OLD);
    const isRuntime = (rel) => rel.startsWith('.aipex/runtime/') || rel.startsWith('runtime/') || rel.endsWith('.lock');
    const before = { home: snap(home, (rel) => isRuntime(rel) || rel.startsWith('.aipex/state/migrations/')), ws: snap(ws, (rel) => rel.startsWith('.git/')) };
    assert.ok(Object.keys(before.home).length >= 4 && Object.keys(before.ws).length >= 6, 'the old release built too little state to prove anything');

    // 2. This tree installs over it.
    r = aipex(NEW, '--harness', 'codex', '--workspace', ws);
    assert.equal(r.code, 0, r.out);
    const after = { home: snap(home, (rel) => isRuntime(rel) || rel.startsWith('.aipex/state/migrations/')), ws: snap(ws, (rel) => rel.startsWith('.git/')) };
    // (a) nothing vanished, nothing changed value.
    for (const side of ['home', 'ws']) {
      for (const [rel, h] of Object.entries(before[side])) {
        assert.ok(rel in after[side], `${side}/${rel} vanished in the update`);
        assert.equal(after[side][rel], h, `${side}/${rel} changed in the update`);
      }
    }
    assert.deepEqual(valuesOf(NEW), valuesBefore, 'config values changed');

    // (b) the new commands read the old state, exit 0.
    for (const args of [['status'], ['doctor'], ['config', 'show', '--effective'], ['limits'], ['spend'], ['learn', 'status'], ['adjust', 'list'], ['handoff', 'show', '--id', 'h-1'], ['config', 'validate']]) {
      const c = aipex(NEW, ...args);
      assert.equal(c.code, 0, `aipex ${args.join(' ')} -> ${c.code}: ${c.out}`);
    }

    // (c) installing again changes nothing, files or bytes.
    const once = { home: snap(home), ws: snap(ws, (rel) => rel.startsWith('.git/')) };
    r = aipex(NEW, '--harness', 'codex', '--workspace', ws);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual({ home: snap(home), ws: snap(ws, (rel) => rel.startsWith('.git/')) }, once, 'a second install changed something');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('previousTag never returns the tag at HEAD', () => {
  const head = git('rev-parse', 'HEAD').stdout.trim();
  if (prev.tag) assert.notEqual(git('rev-parse', `${prev.tag}^{commit}`).stdout.trim(), head);
  else assert.match(prev.skip, /tag|git/);
});
