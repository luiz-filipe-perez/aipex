// Spec 047 §hooks/branch: local hook multiplexer and branch/worktree guard. Every git call runs with a throwaway HOME and global config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { GIT_MESSAGES, GIT_IDS, gitText } from '../scripts/lib/git-i18n.mjs';
import { decide, protectedBranches } from '../scripts/lib/git-policy.mjs';
import { wsPath } from '../scripts/lib/paths.mjs';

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
      const rel = path.relative(dir, f);
      if (rel === path.join('.git', 'objects')) continue;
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
  assert.equal(w.git('config', '--local', '--get', 'core.hooksPath').stdout.trim(), '.githooks');
  assert.ok(fs.existsSync(path.join(w.dir, '.githooks', 'pre-commit')));
  assert.ok(fs.statSync(path.join(w.dir, '.githooks', 'pre-commit')).mode & 0o100);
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
  w.put('.githooks/pre-push', '#!/bin/sh\n# aipex:git-hook v1 pre-push (edited by hand)\nexit 0\n', 0o755);
  assert.match(w.aipex(['git', 'hooks', 'status']).stdout, /pre-push: EDITED/);
  const r = w.aipex(['git', 'hooks', 'restore']);
  assert.match(r.stdout, /kept \.githooks\/pre-push/);
  assert.equal(w.git('config', '--local', '--get', 'core.hooksPath').stdout.trim(), '.husky/_');
  assert.ok(!fs.existsSync(path.join(w.dir, '.githooks', 'pre-commit')));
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
  fs.appendFileSync(w.env.GIT_CONFIG_GLOBAL, `[core]\n\thooksPath = ${path.join(w.home, 'global-hooks')}\n`);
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
  assert.ok(!fs.existsSync(path.join(w.dir, '.githooks')));
});

test('a previous hook is chained: shell and non-shell run, order is pair guard then previous hook', () => {
  const w = world();
  const log = path.join(w.home, 'chain.log');
  w.put('.git/hooks/pre-commit', `#!/bin/sh\necho pre-commit-shell >> "${log}"\n`, 0o755);
  w.put('.git/hooks/commit-msg', `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(log)}, 'commit-msg-node ' + process.argv.length + '\\n');\n`, 0o755);
  w.put('.git/hooks/pre-push', `#!/bin/sh\necho prev-pre-push >> "${log}"\n`, 0o755);
  assert.equal(enable(w).status, 0);
  assert.ok(fs.existsSync(path.join(w.dir, '.githooks', 'commit-msg')));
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
  hooks.put('.githooks/pre-commit', '#!/bin/sh\nexit 0\n', 0o755);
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
  assert.equal(w.git('config', '--worktree', '--get', 'core.hooksPath').stdout.trim(), '.githooks');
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
  assert.match(c.stderr, /branch:\s+main/); assert.match(c.stderr, /HEAD:\s+[0-9a-f]{7}/); assert.match(c.stderr, new RegExp(`worktree:\\s+${w.dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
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
