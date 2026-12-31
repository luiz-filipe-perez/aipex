// Spec 047 §hooks/branch: local hook multiplexer and branch/worktree guard. Every git call runs with a throwaway HOME and global config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { GIT_MESSAGES, GIT_IDS, gitText } from '../scripts/lib/git-i18n.mjs';
import { decide, protectedBranches } from '../scripts/lib/git-policy.mjs';
import { wsPath } from '../scripts/lib/paths.mjs';
import { WIN } from './_platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = path.join(ROOT, 'install.mjs');
const VER = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const mk = (p = 'aipex-git-') => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), p));

/** A repo with its own HOME, global git config and AIPEx runtime (a copy of the scripts), so hooks really run. */
function world() {
  const home = mk('aipex-git-home-');
  const dir = mk();
  const aipexHome = path.join(home, 'aipex-home');
  const rt = path.join(aipexHome, 'runtime', VER);
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(rt, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(rt, 'package.json'));
  const gcfg = path.join(home, 'gitconfig');
  fs.writeFileSync(gcfg, '[user]\n\temail = t@example.invalid\n\tname = T\n[init]\n\tdefaultBranch = main\n');
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: '1', AIPEX_HOME: aipexHome, AIPEX_LANG: 'en', AIPEX_PAIR_ANY: '', AIPEX_GIT_BRANCH_ANY: '' };
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8', env });
  const gitIn = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', env });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git('add', '.'); git('commit', '-q', '-m', 'init');
  const aipex = (args, o = {}) => spawnSync(process.execPath, [INSTALL, ...args], { cwd: o.cwd || dir, encoding: 'utf8', env: { ...env, ...o.env } });
  return { home, dir, env, git, gitIn, aipex, put: (rel, s, mode) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); if (mode) fs.chmodSync(f, mode); return f; } };
}
const enable = (w, ...x) => w.aipex(['git', 'hooks', 'enable', '--local', ...x]);
/** sha of every file of a tree (the git object store excluded). */
function snap(dir) {
  const out = {};
  const walk = (p) => {
    for (const n of fs.readdirSync(p).sort()) {
      const f = path.join(p, n);
      const rel = path.relative(dir, f).split(path.sep).join('/');
      if (rel === '.git/objects') continue;
      const st = fs.lstatSync(f);
      if (st.isDirectory()) { out[`${rel}/`] = 'dir'; walk(f); } else out[rel] = st.isSymbolicLink() ? 'link' : crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    }
  };
  walk(dir);
  return out;
}

test('enable then restore: local hooksPath only, previous state back byte for byte', () => {
  const w = world();
  const before = snap(w.dir);
  let r = enable(w);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.git('config', '--local', '--get', 'core.hooksPath').stdout.trim(), path.join(w.dir, '.git', 'aipex-hooks')); // absolute, so a worktree added later still finds the hooks
  assert.ok(fs.existsSync(path.join(w.dir, '.git', 'aipex-hooks', 'pre-commit')));
  if (!WIN) assert.ok(fs.statSync(path.join(w.dir, '.git', 'aipex-hooks', 'pre-commit')).mode & 0o100); // no exec bit on Windows
  assert.match(fs.readFileSync(w.env.GIT_CONFIG_GLOBAL, 'utf8'), /^(?!.*hooksPath)/s);
  r = w.aipex(['git', 'hooks', 'status']);
  assert.match(r.stdout, /local hooks: on/); assert.match(r.stdout, /pre-commit: ok/);
  r = enable(w);
  assert.match(r.stdout, /already enabled/);
  r = w.aipex(['git', 'hooks', 'restore']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(snap(w.dir), before);
  assert.equal(w.git('config', '--local', '--get', 'core.hooksPath').status, 1);
  assert.match(w.aipex(['git', 'hooks', 'restore']).stdout, /nothing to restore/);
});

test('restore puts a previous repo-local hooksPath back exactly and keeps edited files', () => {
  const w = world();
  w.put('.husky/_/pre-commit', '#!/bin/sh\necho husky\n', 0o755);
  w.git('config', '--local', 'core.hooksPath', '.husky/_');
  assert.equal(enable(w).status, 0);
  w.put('.git/aipex-hooks/pre-push', '#!/bin/sh\n# aipex:git-hook v1 pre-push (edited by hand)\nexit 0\n', 0o755);
  assert.match(w.aipex(['git', 'hooks', 'status']).stdout, /pre-push: EDITED/);
  const r = w.aipex(['git', 'hooks', 'restore']);
  assert.match(r.stdout, /kept aipex-hooks\/pre-push/);
  assert.equal(w.git('config', '--local', '--get', 'core.hooksPath').stdout.trim(), '.husky/_');
  assert.ok(!fs.existsSync(path.join(w.dir, '.git', 'aipex-hooks', 'pre-commit')));
});

test('--dry-run writes nothing: tree, .git/config and the AIPEx home stay byte-equal', () => {
  const w = world();
  w.put('.git/hooks/pre-commit', '#!/bin/sh\nexit 0\n', 0o755);
  const before = snap(w.dir); const homeBefore = snap(w.home);
  const r = enable(w, '--dry-run');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /\[dry-run\] would enable/);
  assert.match(r.stdout, /chains hooks\/pre-commit/);
  assert.deepEqual(snap(w.dir), before); assert.deepEqual(snap(w.home), homeBefore);
});

test('enable needs --local and a git repository', () => {
  const w = world();
  assert.equal(w.aipex(['git', 'hooks', 'enable']).status, 2);
  const out = mk();
  const r = w.aipex(['git', 'hooks', 'enable', '--local'], { cwd: out });
  assert.equal(r.status, 3); assert.match(r.stdout, /not inside a git repository/);
});

test('refuses a global core.hooksPath and an external local one; fails closed with the manual line', () => {
  const w = world();
  fs.appendFileSync(w.env.GIT_CONFIG_GLOBAL, `[core]\n\thooksPath = ${path.join(w.home, 'global-hooks').replaceAll('\\', '/')}\n`);
  const before = snap(w.dir); const cfg = fs.readFileSync(w.env.GIT_CONFIG_GLOBAL, 'utf8');
  let r = enable(w);
  assert.equal(r.status, 3);
  assert.match(r.stdout, /comes from the global git config/);
  assert.match(r.stdout, /scripts\/git\.mjs" hook pre-commit/);
  assert.deepEqual(snap(w.dir), before);
  assert.equal(fs.readFileSync(w.env.GIT_CONFIG_GLOBAL, 'utf8'), cfg);
  // a local value beats the global one: that is this repository's own choice
  w.git('config', '--local', 'core.hooksPath', path.join(w.home, 'elsewhere'));
  r = enable(w);
  assert.equal(r.status, 3); assert.match(r.stdout, /points outside this repository/);
  assert.deepEqual(w.git('config', '--local', '--get', 'core.hooksPath').stdout.trim(), path.join(w.home, 'elsewhere'));
  assert.ok(!fs.existsSync(path.join(w.dir, '.git', 'aipex-hooks')));
});

test('a previous hook is chained: shell and non-shell run, order is pair guard then previous hook', () => {
  const w = world();
  const log = path.join(w.home, 'chain.log');
  w.put('.git/hooks/pre-commit', `#!/bin/sh\necho pre-commit-shell >> "${log}"\n`, 0o755);
  w.put('.git/hooks/commit-msg', `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(log)}, 'commit-msg-node ' + process.argv.length + '\\n');\n`, 0o755);
  w.put('.git/hooks/pre-push', `#!/bin/sh\necho prev-pre-push >> "${log}"\n`, 0o755);
  assert.equal(enable(w).status, 0);
  assert.ok(fs.existsSync(path.join(w.dir, '.git', 'aipex-hooks', 'commit-msg')));
  w.put('b.txt', 'b\n'); w.git('add', 'b.txt');
  const c = w.git('commit', '-m', 'second');
  assert.equal(c.status, 0, c.stderr);
  assert.equal(fs.readFileSync(log, 'utf8'), 'pre-commit-shell\ncommit-msg-node 3\n');
  // a failing previous hook still blocks the commit (exit status is passed through)
  w.put('.git/hooks/pre-commit', '#!/bin/sh\nexit 7\n', 0o755);
  w.put('c.txt', 'c\n'); w.git('add', 'c.txt');
  assert.notEqual(w.git('commit', '-m', 'third').status, 0);
});

test('pair guard keeps its semantics and runs before the chained hook', () => {
  const w = world();
  const log = path.join(w.home, 'order.log');
  w.put('CLAUDE.md', 'c\n'); w.put('AGENTS.md', 'a\n'); w.git('add', '.'); w.git('commit', '-q', '-m', 'pair');
  w.put('.git/hooks/pre-commit', `#!/bin/sh\necho previous >> "${log}"\n`, 0o755);
  assert.equal(enable(w).status, 0);
  w.put('CLAUDE.md', 'c2\n'); w.git('add', 'CLAUDE.md');
  let c = w.git('commit', '-m', 'half');
  assert.notEqual(c.status, 0); assert.match(c.stderr, /COMMIT BLOCKED/);
  assert.ok(!fs.existsSync(log), 'the previous hook must not run when the pair guard blocks');
  c = spawnSync('git', ['commit', '-m', 'half'], { cwd: w.dir, encoding: 'utf8', env: { ...w.env, AIPEX_PAIR_ANY: '1' } });
  assert.equal(c.status, 0, c.stderr);
  assert.equal(fs.readFileSync(log, 'utf8'), 'previous\n');
});

test('ambiguous or unreadable previous hooks are refused, nothing written', () => {
  const noShebang = world();
  noShebang.put('.git/hooks/pre-commit', 'echo hi\n', 0o755);
  const before = snap(noShebang.dir);
  let r = enable(noShebang);
  assert.equal(r.status, 3); assert.match(r.stdout, /no clear interpreter/);
  assert.deepEqual(snap(noShebang.dir), before);
  const link = world();
  fs.writeFileSync(path.join(link.home, 'real-hook'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.symlinkSync(path.join(link.home, 'real-hook'), path.join(link.dir, '.git', 'hooks', 'pre-commit'));
  r = enable(link);
  assert.equal(r.status, 3); assert.match(r.stdout, /cannot be read safely/);
  const dirHook = world();
  fs.mkdirSync(path.join(dirHook.dir, '.git', 'hooks', 'pre-push'));
  assert.match(enable(dirHook).stdout, /cannot be read safely/);
  const binary = world();
  fs.writeFileSync(path.join(binary.dir, '.git', 'hooks', 'pre-commit'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1]), { mode: 0o755 });
  assert.match(enable(binary).stdout, /no clear interpreter/);
  const hooks = world();
  hooks.put('.git/aipex-hooks/pre-commit', '#!/bin/sh\nexit 0\n', 0o755);
  assert.match(enable(hooks).stdout, /already exists and is not an AIPEx hook/);
  assert.equal(hooks.git('config', '--local', '--get', 'core.hooksPath').status, 1);
});

test('worktrees: shared config is refused with the reason; per-worktree config changes only this worktree', () => {
  const w = world();
  const other = path.join(w.home, 'wt2');
  assert.equal(w.git('worktree', 'add', '-q', other, '-b', 'feature').status, 0);
  const cfgBefore = fs.readFileSync(path.join(w.dir, '.git', 'config'), 'utf8');
  let r = enable(w);
  assert.equal(r.status, 3); assert.match(r.stdout, /2 worktrees that share one git config/);
  assert.equal(fs.readFileSync(path.join(w.dir, '.git', 'config'), 'utf8'), cfgBefore);
  r = w.aipex(['git', 'hooks', 'enable', '--local'], { cwd: other });
  assert.equal(r.status, 3);
  w.git('config', '--local', 'extensions.worktreeConfig', 'true');
  r = enable(w);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(w.git('config', '--worktree', '--get', 'core.hooksPath').stdout.trim(), path.join(w.dir, '.git', 'aipex-hooks'));
  assert.equal(w.gitIn(other, 'config', '--get', 'core.hooksPath').status, 1, 'the other worktree is untouched');
  assert.equal(w.aipex(['git', 'hooks', 'restore']).status, 0);
  assert.equal(w.git('config', '--worktree', '--get', 'core.hooksPath').status, 1);
});

test('nothing is written under ~/.config/git or the global config', () => {
  const w = world();
  const cfgDir = path.join(w.home, '.config', 'git');
  fs.mkdirSync(path.join(cfgDir, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(cfgDir, 'config'), '[user]\n\tname = X\n');
  fs.writeFileSync(path.join(cfgDir, 'hooks', 'pre-commit'), '#!/bin/sh\nexit 0\n');
  const g = fs.readFileSync(w.env.GIT_CONFIG_GLOBAL, 'utf8');
  const before = snap(cfgDir);
  assert.equal(enable(w).status, 0);
  w.aipex(['git', 'hooks', 'status']);
  w.aipex(['git', 'hooks', 'restore']);
  assert.deepEqual(snap(cfgDir), before);
  assert.equal(fs.readFileSync(w.env.GIT_CONFIG_GLOBAL, 'utf8'), g);
});

const facts = (o = {}) => ({ top: '/r', gitDir: '/r/.git', branch: 'feature', sha: 'abc1234', defaultBranch: null, rebasing: false, registered: null, ...o });
const on = (g = {}) => ({ state: 'ok', file: '/r/git-policy.json', policy: { enabled: true, ...g } });

test('branch decisions: detached, default branch, wrong worktree, push to a protected branch', () => {
  assert.equal(decide({ op: 'commit', facts: facts(), loaded: { state: 'absent' } }).applies, false);
  assert.equal(decide({ op: 'commit', facts: facts(), loaded: { state: 'ok', policy: { enabled: false } } }).code, 0);
  assert.equal(decide({ op: 'commit', facts: facts(), loaded: on() }).code, 0);
  let d = decide({ op: 'commit', facts: facts({ branch: null }), loaded: on() });
  assert.equal(d.code, 1); assert.equal(d.reasons[0].id, 'REF_DETACHED');
  assert.equal(decide({ op: 'commit', facts: facts({ branch: null, rebasing: true }), loaded: on() }).code, 0, 'a rebase in progress is detached on purpose');
  assert.equal(decide({ op: 'commit', facts: facts({ branch: 'main' }), loaded: on() }).reasons[0].id, 'REF_PROTECTED');
  assert.equal(decide({ op: 'commit', facts: facts({ branch: 'trunk', defaultBranch: 'trunk' }), loaded: on() }).code, 1);
  assert.equal(decide({ op: 'commit', facts: facts({ branch: 'main' }), loaded: on({ protected: ['release'] }) }).code, 0);
  d = decide({ op: 'commit', facts: facts({ registered: { branch: 'other', task: 't-1' } }), loaded: on() });
  assert.equal(d.code, 1); assert.equal(d.reasons[0].id, 'REF_MISMATCH'); assert.equal(d.reasons[0].task, ' (t-1)');
  assert.equal(decide({ op: 'commit', facts: facts({ registered: { branch: 'feature', task: null } }), loaded: on() }).code, 0);
  d = decide({ op: 'push', facts: facts(), loaded: on(), pushRefs: ['refs/heads/main'] });
  assert.equal(d.code, 1); assert.equal(d.reasons[0].id, 'REF_PUSH_PROTECTED');
  assert.equal(decide({ op: 'push', facts: facts(), loaded: on(), pushRefs: ['refs/heads/feature'] }).code, 0);
  d = decide({ op: 'commit', facts: facts(), loaded: { state: 'bad', file: 'x' } });
  assert.equal(d.code, 1); assert.equal(d.reasons[0].id, 'POLICY_BAD');
  d = decide({ op: 'commit', facts: facts({ branch: null }), loaded: on(), env: { AIPEX_GIT_BRANCH_ANY: '1' } });
  assert.equal(d.code, 0); assert.equal(d.released, true);
  assert.deepEqual(protectedBranches({}, facts({ defaultBranch: 'develop' })), ['develop', 'main', 'master']);
});

test('branch guard end to end through real commits and pushes, with the exact facts and an override', () => {
  const w = world();
  const policy = wsPath(w.dir, 'gitPolicy');
  w.put(path.relative(w.dir, policy), JSON.stringify({ branchGuard: { enabled: true } }));
  assert.equal(enable(w).status, 0);
  w.put('b.txt', 'b\n'); w.git('add', 'b.txt');
  let c = w.git('commit', '-m', 'on main');
  assert.notEqual(c.status, 0);
  assert.match(c.stderr, /BLOCKED \(commit\): main is a protected branch/);
  assert.match(c.stderr, /branch:\s+main/); assert.match(c.stderr, /HEAD:\s+[0-9a-f]{7}/); assert.match(c.stderr, new RegExp(`worktree:\\s+${w.dir.replaceAll('\\', '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  c = spawnSync('git', ['commit', '-m', 'on main'], { cwd: w.dir, encoding: 'utf8', env: { ...w.env, AIPEX_GIT_BRANCH_ANY: '1' } });
  assert.equal(c.status, 0, c.stderr); assert.match(c.stderr, /allowed anyway/);
  w.git('checkout', '-q', '-b', 'feature');
  w.put('c.txt', 'c\n'); w.git('add', 'c.txt');
  assert.equal(w.git('commit', '-m', 'on feature').status, 0);
  // registered worktree: another branch is refused
  assert.equal(w.aipex(['git', 'branch', 'register', '--task', 't-9']).status, 0);
  w.git('checkout', '-q', '-b', 'drift');
  w.put('d.txt', 'd\n'); w.git('add', 'd.txt');
  c = w.git('commit', '-m', 'wrong');
  assert.notEqual(c.status, 0); assert.match(c.stderr, /registered for branch feature \(t-9\), but HEAD is on drift/);
  w.git('checkout', '-q', '--detach');
  c = w.git('commit', '-m', 'detached');
  assert.match(c.stderr, /HEAD is detached/); assert.notEqual(c.status, 0);
  // push: to a bare remote, refspec onto the protected branch is refused before anything leaves
  const remote = mk('aipex-git-remote-'); w.gitIn(remote, 'init', '-q', '--bare');
  w.git('remote', 'add', 'origin', remote);
  w.git('checkout', '-q', 'feature'); w.git('branch', '-q', '-D', 'drift');
  fs.rmSync(path.join(w.dir, '.git', 'aipex-branch.json'));
  const p = w.git('push', 'origin', 'feature:main');
  assert.notEqual(p.status, 0); assert.match(p.stderr, /BLOCKED \(push\): this push updates the protected branch main/);
  assert.equal(w.gitIn(remote, 'rev-parse', '--verify', '-q', 'refs/heads/main').status, 1);
  assert.equal(w.git('push', 'origin', 'feature').status, 0);
  assert.match(w.aipex(['git', 'branch', 'status']).stdout, /branch guard: ok \(feature\)/);
});

test('policy off by default: no guard, install behavior unchanged', () => {
  const w = world();
  assert.equal(enable(w).status, 0);
  w.put('b.txt', 'b\n'); w.git('add', 'b.txt');
  assert.equal(w.git('commit', '-m', 'on main, no policy').status, 0);
  assert.match(w.aipex(['git', 'branch', 'status']).stdout, /branch guard: off/);
  w.put('.aipex/git-policy.json', '{ not json');
  w.put('c.txt', 'c\n'); w.git('add', 'c.txt');
  const c = w.git('commit', '-m', 'broken policy'); // opted in? unknown: fails closed
  assert.notEqual(c.status, 0);
});

test('messages exist in en, pt and es with the same placeholders; refusals carry the manual line in all three', () => {
  for (const id of GIT_IDS) {
    const t = GIT_MESSAGES[id];
    assert.equal(t.length, 3, id);
    const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    for (const c of t) assert.ok(c && c.length, id);
    assert.equal(ph(t[1]), ph(t[0]), `${id} pt placeholders`); assert.equal(ph(t[2]), ph(t[0]), `${id} es placeholders`);
  }
  const w = world();
  fs.appendFileSync(w.env.GIT_CONFIG_GLOBAL, '[core]\n\thooksPath = /nowhere\n');
  const seen = new Set();
  for (const l of ['en', 'pt', 'es']) {
    const r = w.aipex(['git', 'hooks', 'enable', '--local'], { env: { AIPEX_LANG: l } });
    assert.equal(r.status, 3);
    assert.match(r.stdout, /scripts\/git\.mjs" hook pre-commit/);
    assert.match(r.stdout, new RegExp(l === 'en' ? 'Manual alternative' : l === 'pt' ? 'Alternativa manual: acrescente' : 'Alternativa manual: añade'));
    seen.add(r.stdout);
  }
  assert.equal(seen.size, 3);
  assert.match(gitText('REF_DETACHED', { op: 'commit' }, 'pt'), /HEAD está destacado/);
  assert.match(gitText('REF_DETACHED', { op: 'commit' }, 'es'), /HEAD está desacoplado/);
  assert.match(w.aipex(['git', 'bogus']).stderr, /usage: aipex git/);
});

// ---- Round 2 (QA of F6): effective previous value, worktrees added later, fail-closed policy, refusals before writing, installer coexistence.
const gitDirOf = (w) => path.join(w.dir, '.git');
const husky = (w) => { w.put('.husky/pre-commit', '#!/bin/sh\necho HUSKY-RAN\n', 0o755); w.git('config', 'core.hooksPath', '.husky'); };

test('husky-style local hooksPath with per-worktree config: the effective previous hook keeps running and restore is exact', () => {
  const w = world();
  husky(w);
  w.git('config', 'extensions.worktreeConfig', 'true');
  w.git('add', '.'); w.git('commit', '-q', '-m', 'husky');
  const before = snap(w.dir);
  assert.equal(enable(w).status, 0);
  const rec = JSON.parse(fs.readFileSync(path.join(gitDirOf(w), 'aipex-hooks.json'), 'utf8'));
  assert.equal(rec.previous.hooksPath, '.husky'); assert.equal(rec.previous.scope, 'local');
  assert.ok(fs.existsSync(path.join(w.dir, '.git', 'aipex-hooks', 'pre-commit')));
  assert.match(fs.readFileSync(path.join(w.dir, '.git', 'aipex-hooks', 'pre-commit'), 'utf8'), /\.husky\/pre-commit/);
  w.put('a.txt', 'b\n');
  const c = w.git('commit', '-am', 'x');
  assert.match(c.stdout + c.stderr, /HUSKY-RAN/, 'the previous hook must still run while enabled');
  const st = w.aipex(['git', 'hooks', 'status']);
  assert.match(st.stdout, /previous \.husky/);
  const mid = snap(w.dir);
  assert.equal(w.aipex(['git', 'hooks', 'restore']).status, 0);
  assert.equal(w.git('config', '--get', 'core.hooksPath').stdout.trim(), '.husky');
  assert.ok(!fs.existsSync(path.join(gitDirOf(w), 'config.worktree')), 'the empty config.worktree AIPEx created is removed');
  const after = snap(w.dir);
  for (const k of Object.keys(before)) if (!k.startsWith('.git/') && k !== 'a.txt') assert.equal(after[k], before[k], k);
  assert.ok(mid['.git/aipex-hooks/'] === 'dir' && !after['.git/aipex-hooks/']);
});

test('a worktree added after enable still gets the hooks, and its status says so', () => {
  const w = world();
  w.put('.git/hooks/pre-commit', '#!/bin/sh\necho PREV-RAN\n', 0o755);
  assert.equal(enable(w).status, 0);
  const wt = path.join(w.home, 'later');
  assert.equal(w.git('worktree', 'add', '-q', wt, '-b', 'side').status, 0);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'z\n');
  const c = w.gitIn(wt, 'commit', '-qam', 'in new worktree');
  assert.match(c.stdout + c.stderr, /PREV-RAN/, 'the chained previous hook runs in the new worktree');
  const st = w.aipex(['git', 'hooks', 'status'], { cwd: wt });
  assert.doesNotMatch(st.stdout, /local hooks: off/);
  assert.match(st.stdout, /another worktree/);
  assert.equal(w.aipex(['git', 'hooks', 'restore']).status, 0);
  assert.equal(w.git('config', '--local', '--get', 'core.hooksPath').status, 1);
});

test('a policy that exists but cannot be read (unreadable file, or a folder) blocks; only a missing file means off', () => {
  const w = world();
  const pol = path.join(w.dir, '.aipex', 'git-policy.json');
  w.put('.aipex/git-policy.json', '{"branchGuard":{"enabled":true}}\n');
  assert.equal(enable(w).status, 0);
  w.put('a.txt', 'q\n');
  assert.notEqual(w.git('commit', '-qam', 'on main').status, 0, 'enabled policy blocks the default branch');
  fs.rmSync(pol); fs.mkdirSync(pol);
  let c = w.git('commit', '-qam', 'folder');
  assert.notEqual(c.status, 0, 'a folder in place of the policy fails closed'); assert.match(c.stderr, /cannot be read/);
  fs.rmdirSync(pol); fs.writeFileSync(pol, '{"branchGuard":{"enabled":true}}\n'); fs.chmodSync(pol, 0o000);
  const readable = (() => { try { fs.readFileSync(pol); return true; } catch { return false; } })();
  if (readable) { fs.chmodSync(pol, 0o644); return; } // running as a user that ignores modes: cannot make a file unreadable
  c = w.git('commit', '-qam', 'unreadable');
  fs.chmodSync(pol, 0o644);
  assert.notEqual(c.status, 0, 'an unreadable policy fails closed'); assert.match(c.stderr, /cannot be read/);
  fs.rmSync(pol);
  assert.equal(w.git('commit', '-qam', 'no policy').status, 0, 'a missing policy is simply off');
});

test('refusals happen before anything is written: aipex-hooks as a symlink or a file, a locked git config (exit 3, bytes equal, en/pt/es)', () => {
  const cases = {
    symlink: (w) => fs.symlinkSync(w.home, path.join(w.dir, '.git', 'aipex-hooks')),
    file: (w) => fs.writeFileSync(path.join(w.dir, '.git', 'aipex-hooks'), 'x\n'),
    lock: (w) => fs.writeFileSync(path.join(gitDirOf(w), 'config.lock'), ''),
  };
  for (const [name, make] of Object.entries(cases)) {
    for (const [l, re] of [['en', /Refused; nothing was written/], ['pt', /Recusado; nada foi gravado/], ['es', /Rechazado; no se escribió nada/]]) {
      const w = world();
      make(w);
      const before = snap(w.dir); const homeBefore = snap(w.home);
      const r = w.aipex(['git', 'hooks', 'enable', '--local'], { env: { AIPEX_LANG: l } });
      assert.equal(r.status, 3, `${name}/${l}: ${r.stdout}${r.stderr}`);
      assert.match(r.stdout, re, `${name}/${l}`);
      assert.doesNotMatch(r.stderr, /at .*\.mjs/, 'no stack trace');
      assert.deepEqual(snap(w.dir), before, `${name}/${l}: repository bytes`);
      assert.deepEqual(snap(w.home), homeBefore, `${name}/${l}: home bytes`);
    }
  }
});

test('installer after enable: no block in the AIPEx hook, status stays ok, restore is exact and the pair guard still runs', () => {
  const w = world();
  w.put('.aipe/keep', 'x\n');
  w.put('CLAUDE.md', 'c\n'); w.put('AGENTS.md', 'a\n'); w.git('add', '.'); w.git('commit', '-q', '-m', 'pair');
  const before = snap(w.dir);
  assert.equal(enable(w).status, 0);
  const hookBefore = fs.readFileSync(path.join(w.dir, '.git', 'aipex-hooks', 'pre-commit'), 'utf8');
  const r = w.aipex(['--workspace', w.dir, '--harness', 'codex']);
  assert.match(r.stdout, /multiplexer/);
  assert.equal(fs.readFileSync(path.join(w.dir, '.git', 'aipex-hooks', 'pre-commit'), 'utf8'), hookBefore);
  const st = w.aipex(['git', 'hooks', 'status']);
  assert.doesNotMatch(st.stdout, /EDITED/);
  w.put('CLAUDE.md', 'c2\n'); w.git('add', 'CLAUDE.md');
  const c = w.git('commit', '-m', 'half');
  assert.notEqual(c.status, 0); assert.match(c.stderr, /COMMIT BLOCKED/);
  w.git('reset', '-q');
  w.put('CLAUDE.md', 'c\n');
  // the installer skipped its block because the multiplexer covered the guard: restore must not leave the guard silently uncovered
  for (const [l, re] of [['en', /pair guard is now in no active pre-commit hook/], ['pt', /guarda de pares do AIPEx agora não está em nenhum/], ['es', /guarda de pares de AIPEx ya no está en ningún/]]) {
    const x = world(); x.put('CLAUDE.md', 'c\n'); x.put('AGENTS.md', 'a\n'); x.git('add', '.'); x.git('commit', '-q', '-m', 'pair');
    assert.equal(enable(x).status, 0); x.aipex(['--workspace', x.dir, '--harness', 'codex']);
    const rr = x.aipex(['git', 'hooks', 'restore'], { env: { AIPEX_LANG: l } });
    assert.equal(rr.status, 4, `${l}: ${rr.stdout}`); assert.match(rr.stdout, re);
    assert.ok(!fs.existsSync(path.join(x.dir, '.git', 'aipex-hooks')), 'nothing of ours is left behind');
    x.aipex(['--workspace', x.dir, '--harness', 'codex']); // the advice works: the block is written again
    x.put('CLAUDE.md', 'c2\n'); x.git('add', 'CLAUDE.md');
    assert.notEqual(x.git('commit', '-m', 'half').status, 0, `${l}: the pair guard runs again after aipex install`);
  }
  const rest = w.aipex(['git', 'hooks', 'restore']);
  assert.equal(rest.status, 4);
  const after = snap(w.dir);
  assert.ok(!after['.git/aipex-hooks/'], 'no orphan hook folder');
  assert.equal(after['.git/hooks/pre-commit'], before['.git/hooks/pre-commit']);
});

test('enable, install, install --uninstall, restore: no marker left, restore exits 0 without the warning', () => {
  const x = world(); x.put('CLAUDE.md', 'c\n'); x.put('AGENTS.md', 'a\n'); x.git('add', '.'); x.git('commit', '-q', '-m', 'pair');
  assert.equal(enable(x).status, 0);
  x.aipex(['--workspace', x.dir, '--harness', 'codex']);
  assert.ok(fs.existsSync(path.join(x.dir, '.git', 'aipex-hooks', 'installer-skipped')), 'the installer left its marker');
  x.aipex(['--workspace', x.dir, '--harness', 'codex', '--uninstall']);
  assert.ok(!fs.existsSync(path.join(x.dir, '.git', 'aipex-hooks', 'installer-skipped')), 'uninstall cleared the marker');
  const rr = x.aipex(['git', 'hooks', 'restore']);
  assert.equal(rr.status, 0, rr.stdout + rr.stderr); assert.doesNotMatch(rr.stdout + rr.stderr, /WARNING|AVISO/);
});

test('the guard-lost warning names the real command with the directory filled in, never aipex install', () => {
  for (const l of ['en', 'pt', 'es']) {
    const x = world(); x.put('CLAUDE.md', 'c\n'); x.put('AGENTS.md', 'a\n'); x.git('add', '.'); x.git('commit', '-q', '-m', 'pair');
    assert.equal(enable(x).status, 0); x.aipex(['--workspace', x.dir, '--harness', 'codex']);
    const rr = x.aipex(['git', 'hooks', 'restore'], { env: { AIPEX_LANG: l } });
    assert.equal(rr.status, 4);
    assert.ok(rr.stdout.includes('aipex --workspace "' + fs.realpathSync(x.dir) + '" --harness <harness>') || rr.stdout.includes('aipex --workspace "' + x.dir + '" --harness <harness>') || rr.stdout.includes('aipex --workspace "' + x.dir.replaceAll('\\', '/') + '" --harness <harness>'), `${l}: ${rr.stdout}`);
    assert.doesNotMatch(rr.stdout, /aipex install/);
  }
});

test('a push is judged by the refs it updates, not by where HEAD is', () => {
  const on = { state: 'ok', file: 'x', policy: { enabled: true } };
  const facts = { branch: 'main', sha: 'abc', top: '/w', rebasing: false, registered: null, defaultBranch: null };
  assert.equal(decide({ op: 'push', facts, loaded: on, pushRefs: ['refs/heads/feat'] }).code, 0);
  assert.equal(decide({ op: 'push', facts, loaded: on, pushRefs: ['refs/heads/main'] }).code, 1);
  assert.equal(decide({ op: 'commit', facts, loaded: on }).code, 1, 'a commit on main is still blocked');
});

// ---- Round 3 (QA r2): the multiplexer lives in the git dir, a moved repository is re-pointed, the pair guard never vanishes silently.
const prev = (w) => w.put('.git/hooks/pre-commit', '#!/bin/sh\necho PREV-RAN\n', 0o755);
const guardOn = (w) => w.put('.aipex/git-policy.json', '{"branchGuard":{"enabled":true}}\n');

test('a moved repository: status says the hooks are STOPPED, enable --local re-points them, the guard blocks again', () => {
  for (const [l, re] of [['en', /STOPPED/], ['pt', /PARADOS/], ['es', /DETENIDOS/]]) {
    const w = world();
    prev(w); guardOn(w);
    assert.equal(enable(w).status, 0);
    const to = path.join(path.dirname(w.dir), `${path.basename(w.dir)} moved`);
    fs.renameSync(w.dir, to);
    const m = { ...w, dir: to };
    const run = (...a) => spawnSync('git', a, { cwd: to, encoding: 'utf8', env: w.env });
    const aip = (args) => spawnSync(process.execPath, [INSTALL, ...args], { cwd: to, encoding: 'utf8', env: { ...w.env, AIPEX_LANG: l } });
    fs.writeFileSync(path.join(to, 'a.txt'), 'm\n');
    const silent = run('commit', '-qam', 'silent');
    assert.equal(silent.status, 0, 'git runs no hooks while the old path is configured (that is what the warning is for)');
    run('reset', '-q', '--soft', 'HEAD~1');
    const st = aip(['git', 'hooks', 'status']);
    assert.match(st.stdout, re); assert.match(st.stdout, /enable --local/);
    const e = aip(['git', 'hooks', 'enable', '--local']);
    assert.equal(e.status, 0, e.stdout + e.stderr); assert.doesNotMatch(e.stdout, /already enabled/);
    assert.equal(run('config', '--local', '--get', 'core.hooksPath').stdout.trim(), path.join(fs.realpathSync(to), '.git', 'aipex-hooks'));
    assert.doesNotMatch(aip(['git', 'hooks', 'status']).stdout, /STOPPED|PARADOS|DETENIDOS/);
    fs.writeFileSync(path.join(to, 'a.txt'), 'n\n');
    const c = run('commit', '-qam', 'on main');
    assert.notEqual(c.status, 0, 'the branch guard blocks the commit on main again'); assert.match(c.stderr, /BLOCKED/);
    const again = aip(['git', 'hooks', 'enable', '--local']); assert.match(again.stdout + again.stderr, /already enabled|ya estaban|já estavam/, 'idempotent afterwards');
    assert.equal(aip(['git', 'hooks', 'restore']).status, 0);
    assert.equal(run('config', '--local', '--get', 'core.hooksPath').status, 1);
    assert.ok(!fs.existsSync(path.join(to, '.git', 'aipex-hooks')));
  }
});

test('git clean -xfd in the main worktree no longer takes the hooks of a linked worktree; a vanished folder is reported', () => {
  const w = world();
  prev(w);
  assert.equal(enable(w).status, 0);
  assert.doesNotMatch(w.git('status', '--porcelain').stdout, /githooks|aipex-hooks/, 'nothing untracked shows up');
  const wt = path.join(w.home, 'later');
  assert.equal(w.git('worktree', 'add', '-q', wt, '-b', 'side').status, 0);
  assert.equal(w.git('clean', '-xfdq').status, 0);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'z\n');
  assert.match((() => { const c = w.gitIn(wt, 'commit', '-qam', 'after clean'); return c.stdout + c.stderr; })(), /PREV-RAN/, 'the hooks still run in the linked worktree');
  const st = w.aipex(['git', 'hooks', 'status'], { cwd: wt });
  assert.match(st.stdout, /another worktree/);
  // restore in the linked worktree points at where to run it
  const rs = w.aipex(['git', 'hooks', 'restore'], { cwd: wt });
  assert.equal(rs.status, 0); assert.match(rs.stdout, /set up from another worktree/);
  assert.ok(fs.existsSync(path.join(w.dir, '.git', 'aipex-hooks', 'pre-commit')), 'a restore there changed nothing');
  fs.rmSync(path.join(w.dir, '.git', 'aipex-hooks'), { recursive: true });
  const gone = w.aipex(['git', 'hooks', 'status'], { cwd: wt });
  assert.match(gone.stdout, /STOPPED/); assert.doesNotMatch(gone.stdout, /local hooks: off/);
});

test('a setup from round 2 (files in the working tree) is recognised by the record and moved by enable; restore removes only what is ours', () => {
  const w = world();
  prev(w);
  assert.equal(enable(w).status, 0);
  // rebuild the round-2 layout by hand: files in <repo>/.githooks, absolute value, no layout field
  const gd = path.join(w.dir, '.git');
  const old = path.join(w.dir, '.githooks');
  fs.renameSync(path.join(gd, 'aipex-hooks'), old);
  const rec = JSON.parse(fs.readFileSync(path.join(gd, 'aipex-hooks.json'), 'utf8'));
  delete rec.layout; rec.value = old; rec.dirCreated = true;
  fs.writeFileSync(path.join(gd, 'aipex-hooks.json'), JSON.stringify(rec));
  w.git('config', '--local', 'core.hooksPath', old);
  assert.match(w.aipex(['git', 'hooks', 'status']).stdout, /old \.githooks folder/);
  assert.match(w.git('status', '--porcelain').stdout, /\.githooks/);
  const e = enable(w);
  assert.equal(e.status, 0, e.stdout + e.stderr); assert.match(e.stdout, /moves the hooks from/);
  assert.ok(!fs.existsSync(old), 'the old folder is gone'); assert.ok(fs.existsSync(path.join(gd, 'aipex-hooks', 'pre-commit')));
  assert.doesNotMatch(w.git('status', '--porcelain').stdout, /githooks/);
  fs.writeFileSync(path.join(w.dir, 'a.txt'), 'q\n');
  assert.match((() => { const c = w.git('commit', '-qam', 'x'); return c.stdout + c.stderr; })(), /PREV-RAN/);
  assert.equal(w.aipex(['git', 'hooks', 'restore']).status, 0);
  // an unrecorded user file next to a legacy record is never removed
  assert.ok(!fs.existsSync(path.join(gd, 'aipex-hooks')));
  assert.equal(w.git('config', '--local', '--get', 'core.hooksPath').status, 1);
});

test('two enables at once leave no empty folder behind after restore', async () => {
  for (let i = 0; i < 4; i++) {
    const w = world();
    const before = snap(w.dir);
    const go = () => new Promise((res) => { const c = spawn(process.execPath, [INSTALL, 'git', 'hooks', 'enable', '--local'], { cwd: w.dir, env: w.env }); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.on('close', (code) => res({ code, out })); });
    const [a, b] = await Promise.all([go(), go()]);
    assert.ok([a.code, b.code].every((c) => c === 0 || c === 3), `${a.out}${b.out}`);
    assert.equal(w.aipex(['git', 'hooks', 'restore']).status, 0);
    assert.deepEqual(snap(w.dir), before, `round ${i}`);
  }
});

test('push: where HEAD sits judges nothing; a push with nothing to update or a detached HEAD is not blocked, a protected ref still is', () => {
  const on = { state: 'ok', file: 'x', policy: { enabled: true } };
  const main = { branch: 'main', sha: 'abc', top: '/w', rebasing: false, registered: null, defaultBranch: null };
  const det = { ...main, branch: null };
  assert.equal(decide({ op: 'push', facts: main, loaded: on, pushRefs: [], refsKnown: true }).code, 0, 'no refs on stdin: nothing to judge');
  assert.equal(decide({ op: 'push', facts: main, loaded: on, pushRefs: [] }).code, 1, 'a manual `branch check --op push` with no refs still looks at HEAD');
  assert.equal(decide({ op: 'push', facts: det, loaded: on, pushRefs: ['refs/heads/feat'], refsKnown: true }).code, 0, 'detached HEAD pushing feat');
  assert.equal(decide({ op: 'push', facts: det, loaded: on, pushRefs: ['refs/heads/main'], refsKnown: true }).code, 1, 'detached HEAD pushing main');
  assert.equal(decide({ op: 'commit', facts: det, loaded: on }).code, 1, 'a commit on a detached HEAD is still blocked');
});
