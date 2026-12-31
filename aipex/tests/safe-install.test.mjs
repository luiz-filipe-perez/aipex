// Spec 044 slice F2 (R8-R13): the installer's own safety. Version shown, a dated backup before an install over an existing one,
// a runtime folder never overwritten in place, `--rollback`, and install by release tag. Everything runs in a throwaway HOME and
// workspace, with a PATH that holds only a link to node. "Old" is a copy of this tree with one script changed: no network, no tag needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sysPath } from './_platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEW = path.join(ROOT, 'install.mjs');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

function walk(dir, skip = () => false) {
  const out = {};
  const go = (d) => {
    if (!fs.existsSync(d)) return;
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, n.name);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (skip(rel)) continue;
      if (n.isDirectory()) go(p); else if (n.isFile()) out[rel] = sha(p);
    }
  };
  go(dir);
  return out;
}

/** A throwaway world: HOME, a git workspace with `.aipe/`, and a PATH that holds a link to node only. */
function world() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-safe-')));
  const home = path.join(tmp, 'home');
  const ws = path.join(tmp, 'ws');
  const bin = path.join(tmp, 'bin');
  for (const d of [home, bin, path.join(ws, '.aipe')]) fs.mkdirSync(d, { recursive: true });
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, AIPEX_HOME: '', AIPEX_LANG: 'en', XDG_CONFIG_HOME: path.join(tmp, 'xdg'),
    GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', PATH: [bin, sysPath('/usr/bin:/bin')].join(path.delimiter) };
  delete env.AGENTOP_MANAGED_ID; delete env.AIPEX_WORKSPACE; delete env.AIPEX_REEXEC; delete env.AIPEX_REPO_URL;
  const run = (script, args = [], extra = {}) => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: ws, env: { ...env, ...extra }, encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: ws, env }).status, 0);
  const user = path.join(home, '.aipex');
  const all = () => ({ home: walk(home), ws: walk(ws, (r) => r.startsWith('.git/')) });
  return { tmp, home, ws, env, run, user, all, done: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

/** This tree with one script changed: same version, different content. */
function oldBuild(tmp) {
  const dir = path.join(tmp, 'old');
  fs.cpSync(ROOT, dir, { recursive: true, filter: (s) => !/[\\/](tests|qa-reports|node_modules|\.git)([\\/]|$)/.test(path.relative(ROOT, s)) });
  fs.appendFileSync(path.join(dir, 'scripts', 'hints.mjs'), '\n// older build\n');
  return path.join(dir, 'install.mjs');
}

const INSTALL = ['--harness', 'codex'];
/** What the person's state is: the user folder minus runtime/backups/src/locks, and the workspace `.aipex/`. */
const stateSkip = (rel) => /^(runtime|backups|src)(\/|$)/.test(rel) || /\.lock$/.test(rel) || rel.startsWith('state/runtime-current') || rel.startsWith('state/migrations/');
function stateOf(w) { return { user: walk(w.user, stateSkip), ws: walk(path.join(w.ws, '.aipex'), (r) => /\.lock$/.test(r)) }; }

/** Installs the "old" build and builds some state with it. */
function withOldState(w) {
  const OLD = oldBuild(w.tmp);
  let r = w.run(OLD, ['--workspace', w.ws, ...INSTALL]);
  assert.equal(r.code, 0, r.out);
  for (const [k, v] of [['hints.agentistics', 'false'], ['reports.enabled', 'false']]) {
    r = w.run(OLD, ['config', 'set', k, v, '--layer', 'user']);
    assert.equal(r.code, 0, r.out);
  }
  r = w.run(OLD, ['adjust', 'add', 'concise', '--kind', 'tone', '--why', 'safe install test']);
  assert.equal(r.code, 0, r.out);
  fs.mkdirSync(path.join(w.user, 'state'), { recursive: true });
  fs.writeFileSync(path.join(w.user, 'state', 'hints.json'), `${JSON.stringify({ schema: 'aipex/hints/1', agentistics: { lastShownAt: '2026-11-01T00:00:00.000Z', lastTextId: null, count: 2 } }, null, 2)}\n`);
  return OLD;
}

test('R8 --version names the version and where it came from; status shows it (and --json has `version`)', () => {
  const w = world();
  try {
    let r = w.run(NEW, ['--version']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`aipex ${VERSION.replaceAll('.', '\\.')} \\((checkout|release)`));
    assert.match(r.out, /runtime: not installed yet/);
    assert.equal(w.run(NEW, ['version']).out, r.out);
    r = w.run(NEW, ['--version', '--json']);
    const d = JSON.parse(r.out).data;
    assert.equal(d.version, VERSION);
    assert.ok(['checkout', 'tag', 'unknown'].includes(d.source));
    assert.equal(w.run(NEW, [...INSTALL, '--workspace', w.ws]).code, 0);
    assert.match(w.run(NEW, ['--version']).out, new RegExp(`runtime in use: ~/\\.aipex/runtime/${VERSION.replaceAll('.', '\\.')}`));
    for (const [lang, word] of [['en', 'Version'], ['pt', 'Versão'], ['es', 'Versión']]) {
      r = w.run(NEW, ['status', '--no-probe', '--lang', lang]);
      assert.match(r.out, new RegExp(`${word}: ${VERSION.replaceAll('.', '\\.')} \\(`), `${lang}: ${r.out}`);
    }
    const j = JSON.parse(w.run(NEW, ['status', '--no-probe', '--json']).out).data;
    assert.equal(j.version, VERSION);
    assert.ok(j.versionFrom && 'source' in j.versionFrom);
  } finally { w.done(); }
});

test('R10 a backup with a manifest of hashes is made before installing over an existing install; a new install makes none', () => {
  const w = world();
  try {
    const OLD = withOldState(w);
    assert.ok(!fs.existsSync(path.join(w.user, 'backups')), 'a first install (no state yet) must not back up');
    const before = stateOf(w);
    const r = w.run(NEW, ['--workspace', w.ws, ...INSTALL]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /backup of your state \(\d+ files\):/);
    const dirs = fs.readdirSync(path.join(w.user, 'backups'));
    assert.equal(dirs.length, 1);
    assert.match(dirs[0], new RegExp(`^\\d{8}-\\d{6}\\.\\d{3}-from-${VERSION.replaceAll('.', '\\.')}$`));
    const b = path.join(w.user, 'backups', dirs[0]);
    const m = JSON.parse(fs.readFileSync(path.join(b, 'manifest.json'), 'utf8'));
    assert.equal(m.schema, 'aipex/backup/1');
    const listed = { user: {}, ws: {} };
    for (const f of m.files) {
      assert.equal(sha(path.join(b, f.root, f.path)), f.sha256, `${f.path}: the copy differs from its manifest hash`);
      listed[f.root === 'user' ? 'user' : 'ws'][f.path] = f.sha256;
    }
    // every state file the old install had is in the backup with the hash it had BEFORE the update; the runtime is not
    for (const side of ['user', 'ws']) for (const [rel, h] of Object.entries(before[side])) assert.equal(listed[side][rel], h, `${side}/${rel} is not in the backup with its old hash`);
    assert.ok(!m.files.some((f) => f.path.startsWith('runtime/')));
    assert.ok(Object.keys(before.user).includes('config.json') && Object.keys(before.user).includes('state/hints.json'));
    // an older state file that cannot be copied aborts: covered in the next test
    assert.ok(OLD);
  } finally { w.done(); }
});

test('R10 a failing backup aborts the install before anything is written', () => {
  const w = world();
  try {
    withOldState(w);
    fs.writeFileSync(path.join(w.user, 'backups'), 'not a folder'); // the backup folder cannot be made
    const snap = w.all();
    const r = w.run(NEW, ['--workspace', w.ws, ...INSTALL]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /could not back up your state; nothing was installed/);
    assert.deepEqual(w.all(), snap, 'the failed backup still changed files');
  } finally { w.done(); }
});

test('R10 a second install with nothing new changes no file and makes no new backup', () => {
  const w = world();
  try {
    withOldState(w);
    assert.equal(w.run(NEW, ['--workspace', w.ws, ...INSTALL]).code, 0);
    const once = w.all();
    const r = w.run(NEW, ['--workspace', w.ws, ...INSTALL]);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(w.all(), once);
    assert.equal(fs.readdirSync(path.join(w.user, 'backups')).length, 1);
  } finally { w.done(); }
});

test('R10 only the 3 newest backups are kept (and it is the newest ones that stay)', () => {
  const w = world();
  try {
    const OLD = withOldState(w);
    const dirs = () => new Set(fs.existsSync(path.join(w.user, 'backups')) ? fs.readdirSync(path.join(w.user, 'backups')) : []);
    const made = [];
    // flip the runtime between the two builds, changing the state each time, so every install has something to protect
    for (let i = 0; i < 5; i++) {
      assert.equal(w.run(i % 2 ? NEW : OLD, ['config', 'set', 'hints.agentistics', i % 2 ? 'true' : 'false', '--layer', 'user']).code, 0);
      const was = dirs();
      assert.equal(w.run(i % 2 ? OLD : NEW, ['--workspace', w.ws, ...INSTALL]).code, 0);
      const fresh = [...dirs()].filter((n) => !was.has(n));
      assert.equal(fresh.length, 1, `install ${i} made ${fresh.length} backups`);
      made.push(fresh[0]);
    }
    assert.deepEqual([...dirs()].sort(), made.slice(-3).sort(), 'the kept backups are not the 3 newest ones (the one just made must be among them)');
  } finally { w.done(); }
});

test('R10 backups made in the same second keep their order: the newest stays, the oldest goes', async () => {
  const { makeBackup, listBackups } = await import('../scripts/lib/install-safety.mjs');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-bk-')));
  const env = { ...process.env, HOME: tmp, USERPROFILE: tmp, AIPEX_HOME: '' };
  const real = Date.prototype.toISOString;
  try {
    fs.mkdirSync(path.join(tmp, '.aipex'), { recursive: true });
    Date.prototype.toISOString = () => '2026-12-09T10:00:00.000Z'; // every backup gets the same time: only the counter tells them apart
    for (let i = 1; i <= 5; i++) {
      fs.writeFileSync(path.join(tmp, '.aipex', 'config.json'), `{"n":${i}}\n`);
      assert.ok(makeBackup({ env, fromVersion: '1.0.0' }).dir);
      assert.equal(JSON.parse(fs.readFileSync(path.join(listBackups(env)[0].dir, 'user', 'config.json'), 'utf8')).n, i, `after backup ${i} the newest listed is not the one just made`);
    }
    const kept = listBackups(env).map((b) => JSON.parse(fs.readFileSync(path.join(b.dir, 'user', 'config.json'), 'utf8')).n);
    assert.deepEqual(kept, [5, 4, 3]);
  } finally { Date.prototype.toISOString = real; fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('R10 an install that only adds a harness still backs up the state first (N3); an install that writes nothing makes no backup', () => {
  const w = world();
  try {
    assert.equal(w.run(NEW, ['--workspace', w.ws, ...INSTALL]).code, 0); // first install: no state yet, no backup
    assert.ok(!fs.existsSync(path.join(w.user, 'backups')));
    const before = stateOf(w);
    const r = w.run(NEW, ['--workspace', w.ws, '--harness', 'codex,gemini']);
    assert.equal(r.code, 0, r.out);
    const after = stateOf(w);
    assert.notDeepEqual(after, before, 'adding a harness was expected to write to the workspace state');
    const names = fs.readdirSync(path.join(w.user, 'backups'));
    assert.equal(names.length, 1, names.join(','));
    const m = JSON.parse(fs.readFileSync(path.join(w.user, 'backups', names[0], 'manifest.json'), 'utf8'));
    const listed = { user: {}, ws: {} };
    for (const f of m.files) listed[f.root === 'user' ? 'user' : 'ws'][f.path] = f.sha256;
    for (const side of ['user', 'ws']) for (const [rel, h] of Object.entries(before[side])) assert.equal(listed[side][rel], h, `${side}/${rel}: the backup does not hold the state from before`);
    // the same command again writes nothing and so leaves no new backup
    const snap = w.all();
    assert.equal(w.run(NEW, ['--workspace', w.ws, '--harness', 'codex,gemini']).code, 0);
    assert.deepEqual(w.all(), snap);
    assert.equal(fs.readdirSync(path.join(w.user, 'backups')).length, 1);
  } finally { w.done(); }
});

test('R11 a runtime folder is never overwritten in place: the old content is kept as <version>-prev.<hash>', () => {
  const w = world();
  try {
    const OLD = withOldState(w);
    const rt = path.join(w.user, 'runtime');
    const oldHints = sha(path.join(rt, VERSION, 'scripts', 'hints.mjs'));
    assert.equal(w.run(NEW, ['--workspace', w.ws, ...INSTALL]).code, 0);
    const names = fs.readdirSync(rt).sort();
    const prev = names.filter((n) => n.startsWith(`${VERSION}-prev.`));
    assert.equal(prev.length, 1, names.join(','));
    assert.equal(sha(path.join(rt, prev[0], 'scripts', 'hints.mjs')), oldHints, 'the old runtime was not kept intact');
    assert.equal(sha(path.join(rt, VERSION, 'scripts', 'hints.mjs')), sha(path.join(ROOT, 'scripts', 'hints.mjs')), 'the new runtime is not the new code');
    assert.ok(fs.existsSync(path.join(rt, prev[0], 'manifest.json')));
    assert.ok(!names.some((n) => n.startsWith('.staging')), 'a staging folder was left behind');
    // going back and forth never loses a build: the old one is found again under the same name
    assert.equal(w.run(OLD, ['--workspace', w.ws, ...INSTALL]).code, 0);
    assert.equal(w.run(NEW, ['--workspace', w.ws, ...INSTALL]).code, 0);
    assert.equal(fs.readdirSync(rt).filter((n) => n.startsWith(`${VERSION}-prev.`)).length, 2, 'each distinct build is kept exactly once');
    // runtime-gc keeps what it cannot place and never removes the folder in use
    const gc = w.run(NEW, ['runtime', 'gc', '--json']);
    assert.equal(gc.code, 0, gc.out);
    assert.ok(fs.existsSync(path.join(rt, VERSION, 'manifest.json')));
  } finally { w.done(); }
});

test('R12 --rollback --dry-run writes nothing; --rollback points guard, pin and pointer at the earlier runtime; status and doctor still work', () => {
  const w = world();
  try {
    withOldState(w);
    assert.equal(w.run(NEW, ['--workspace', w.ws, ...INSTALL]).code, 0);
    const rt = path.join(w.user, 'runtime');
    const prev = fs.readdirSync(rt).find((n) => n.startsWith(`${VERSION}-prev.`));
    const hook = path.join(w.ws, '.git', 'hooks', 'pre-commit');
    assert.ok(fs.readFileSync(hook, 'utf8').includes(`/runtime/${VERSION}/scripts/pair-guard.mjs`));
    const snap = w.all();
    let r = w.run(NEW, ['--rollback', '--dry-run', '--workspace', w.ws]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`would roll back runtime ${VERSION.replaceAll('.', '\\.')} -> ${prev.replaceAll('.', '\\.')}`));
    assert.deepEqual(w.all(), snap, 'the dry run wrote something');

    const state = stateOf(w);
    r = w.run(NEW, ['--rollback', '--workspace', w.ws]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /state left as it is; to restore the backup too, add --with-state/);
    const h = fs.readFileSync(hook, 'utf8');
    assert.ok(h.includes(`/runtime/${prev}/scripts/pair-guard.mjs`) && !h.includes(`/runtime/${VERSION}/scripts/pair-guard.mjs`), h);
    const ptr = JSON.parse(fs.readFileSync(path.join(w.user, 'state', 'runtime-current.json'), 'utf8'));
    assert.deepEqual(ptr, { schema: 'aipex/runtime-current/1', current: prev, previous: VERSION });
    const pins = JSON.parse(fs.readFileSync(path.join(w.user, 'state', 'runtime-pins.json'), 'utf8')).pins;
    assert.ok(pins[prev] && pins[prev].includes(w.ws), JSON.stringify(pins));
    assert.ok(!(pins[VERSION] || []).includes(w.ws));
    assert.deepEqual(stateOf(w).user.hasOwnProperty('config.json') ? { c: stateOf(w).user['config.json'] } : null, { c: state.user['config.json'] }, 'config changed');
    assert.match(fs.readFileSync(path.join(w.ws, 'AGENTS.md'), 'utf8'), new RegExp(`runtime/${prev.replaceAll('.', '\\.')}`));
    // the guard of the rolled-back runtime really runs
    const g = spawnSync(process.execPath, [path.join(rt, prev, 'scripts', 'pair-guard.mjs')], { cwd: w.ws, env: w.env, encoding: 'utf8' });
    assert.ok([0, 1].includes(g.status), g.stderr);
    for (const args of [['status', '--no-probe'], ['doctor'], ['--version']]) {
      r = w.run(NEW, args);
      assert.ok(r.code === 0 || (args[0] === 'doctor' && r.code === 4), `${args} -> ${r.code}: ${r.out}`);
    }
    // and forward again: rolling back twice returns to the newer one
    assert.equal(w.run(NEW, ['--rollback', '--workspace', w.ws]).code, 0);
    assert.ok(fs.readFileSync(hook, 'utf8').includes(`/runtime/${VERSION}/scripts/pair-guard.mjs`));
  } finally { w.done(); }
});

test('R12 --rollback --with-state restores the backed-up state byte for byte (and saves the current one first)', () => {
  const w = world();
  try {
    withOldState(w);
    const before = stateOf(w);
    assert.equal(w.run(NEW, ['--workspace', w.ws, ...INSTALL]).code, 0);
    assert.equal(w.run(NEW, ['config', 'set', 'hints.agentistics', 'true', '--layer', 'user']).code, 0); // changed after the update
    fs.appendFileSync(path.join(w.ws, '.aipex', 'adjustments.md'), '\nlater edit\n');
    const changed = stateOf(w);
    assert.notDeepEqual(changed, before);
    const r = w.run(NEW, ['--rollback', '--with-state', '--workspace', w.ws]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /state saved before restoring: /);
    assert.match(r.out, /state restored from .* \(\d+ files\)/);
    const after = stateOf(w);
    // (runtime-pins.json is the one file the rollback itself rewrites: it re-pins this workspace to the earlier runtime)
    for (const side of ['user', 'ws']) for (const [rel, h] of Object.entries(before[side])) if (rel !== 'state/runtime-pins.json') assert.equal(after[side][rel], h, `${side}/${rel} is not what the backup held`);
    // the state as it was right before the restore is saved too
    const dirs = fs.readdirSync(path.join(w.user, 'backups'));
    assert.ok(dirs.some((n) => /-rollback-from-/.test(n)), dirs.join(','));
  } finally { w.done(); }
});

test('R12 --rollback with nothing earlier says so, ends with a usage exit and writes nothing', () => {
  const w = world();
  try {
    assert.equal(w.run(NEW, ['--workspace', w.ws, ...INSTALL]).code, 0);
    const snap = w.all();
    for (const extra of [[], ['--with-state'], ['--dry-run']]) {
      const r = w.run(NEW, ['--rollback', ...extra, '--workspace', w.ws]);
      assert.equal(r.code, 2, r.out);
      assert.match(r.out, /nothing to roll back to/);
    }
    assert.deepEqual(w.all(), snap);
    // flags that make no sense together
    assert.equal(w.run(NEW, ['--with-state', '--workspace', w.ws]).code, 2);
    assert.equal(w.run(NEW, ['--rollback', '--uninstall', '--workspace', w.ws]).code, 2);
  } finally { w.done(); }
});

test('R12 messages come in pt and es', () => {
  const w = world();
  try {
    for (const [lang, re] of [['pt', /nada para voltar/], ['es', /nada a lo que volver/]]) {
      const r = w.run(NEW, ['--rollback', '--workspace', w.ws, '--lang', lang]);
      assert.equal(r.code, 2);
      assert.match(r.out, re);
    }
  } finally { w.done(); }
});

// ---- install by release tag ---------------------------------------------------------------------------------------------

/** A local repository shaped like the real one (an `aipex/` folder) with the given tags, served over file://. */
function fakeRepo(tmp, tags) {
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  fs.cpSync(ROOT, path.join(repo, 'aipex'), { recursive: true, filter: (s) => !/[\\/](qa-reports|node_modules|\.git)([\\/]|$)/.test(path.relative(ROOT, s)) });
  const g = (...a) => { const r = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  g('init', '-q'); g('add', '-A'); g('commit', '-q', '-m', 'one');
  for (const t of tags) g('tag', t);
  return `file://${repo}`;
}

test('R13 --ref <tag> fetches that release once, runs its installer, and records where the runtime came from', () => {
  const w = world();
  try {
    const url = fakeRepo(w.tmp, ['aipex-v9.9.8', 'aipex-v9.9.9', 'not-a-release']);
    const extra = { AIPEX_REPO_URL: url };
    let r = w.run(NEW, ['--ref', 'aipex-v9.9.9', '--dry-run', '--workspace', w.ws, ...INSTALL], extra);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /would fetch file:\/\/.* at aipex-v9\.9\.9 into .*[\\/]src[\\/]aipex-v9\.9\.9/);
    assert.deepEqual(fs.readdirSync(w.home), [], 'the dry run wrote something');

    r = w.run(NEW, ['--ref', 'aipex-v9.9.9', '--workspace', w.ws, ...INSTALL], extra);
    assert.equal(r.code, 0, r.out);
    const src = path.join(w.user, 'src', 'aipex-v9.9.9', 'aipex', 'install.mjs');
    assert.ok(fs.existsSync(src));
    const m = JSON.parse(fs.readFileSync(path.join(w.user, 'runtime', VERSION, 'manifest.json'), 'utf8'));
    assert.equal(m.origin.source, 'tag');
    assert.equal(m.origin.ref, 'aipex-v9.9.9');
    assert.equal(m.origin.installer, 'src/aipex-v9.9.9/aipex/install.mjs');
    const v = w.run(src, ['--version']);
    assert.match(v.out, /release aipex-v9\.9\.9/);
    assert.match(v.out, /runtime in use:/);

    // `latest` picks the newest release tag; an installed tag is not fetched again; the same install changes nothing
    const snap = w.all();
    r = w.run(NEW, ['--ref', 'latest', '--workspace', w.ws, ...INSTALL], { AIPEX_REPO_URL: 'file:///nowhere/at/all' });
    assert.equal(r.code, 1, `latest from a repository that does not exist must fail: ${r.out}`);
    assert.deepEqual(w.all(), snap);
    r = w.run(NEW, ['--ref', 'latest', '--workspace', w.ws, ...INSTALL], extra);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(w.all(), snap, 'installing the same tag again changed something');
  } finally { w.done(); }
});

test('R13 --ref rejects what is not a release tag and a tag that is not there; nothing is written', () => {
  const w = world();
  try {
    const url = fakeRepo(w.tmp, ['aipex-v9.9.9']);
    const snap = w.all();
    for (const bad of ['main', 'v1.0.0', 'aipex-v1', '../x']) {
      const r = w.run(NEW, ['--ref', bad, '--workspace', w.ws, ...INSTALL], { AIPEX_REPO_URL: url });
      assert.equal(r.code, 2, `${bad}: ${r.out}`);
      assert.match(r.out, /--ref takes a release tag/);
    }
    const r = w.run(NEW, ['--ref', 'aipex-v8.8.8', '--workspace', w.ws, ...INSTALL], { AIPEX_REPO_URL: url });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /could not fetch aipex-v8\.8\.8; nothing was installed/);
    assert.deepEqual(w.all(), snap);
    assert.equal(w.run(NEW, ['--ref', 'aipex-v9.9.9', '--rollback', '--workspace', w.ws]).code, 2);
  } finally { w.done(); }
});

test('R12 --rollback --with-state: a current state file of a newer schema stops everything before the first write (A1)', () => {
  const w = world();
  try {
    withOldState(w);
    assert.equal(w.run(NEW, ['--workspace', w.ws, ...INSTALL]).code, 0);
    assert.equal(w.run(NEW, ['config', 'set', 'hints.agentistics', 'true', '--layer', 'user']).code, 0); // config.json now differs from the backup
    fs.appendFileSync(path.join(w.ws, '.aipex', 'adjustments.md'), '\nlater edit\n');
    fs.writeFileSync(path.join(w.user, 'state', 'hints.json'), `${JSON.stringify({ schema: 'aipex/hints/2', agentistics: { count: 9 } })}\n`); // written by a newer AIPEx
    const snap = w.all();
    const r = w.run(NEW, ['--rollback', '--with-state', '--workspace', w.ws]);
    assert.equal(r.code, 3, r.out);
    assert.match(r.out, /hints\.json.*newer AIPEx/s);
    assert.doesNotMatch(r.out, /rolled back runtime/, 'a success line was printed before the refusal');
    assert.deepEqual(w.all(), snap, 'the refused rollback changed a byte (the tree must be identical)');
  } finally { w.done(); }
});

test('R12 --rollback --with-state: a backup that holds a newer-schema file is refused whole too', () => {
  const w = world();
  try {
    withOldState(w);
    fs.writeFileSync(path.join(w.user, 'state', 'hints.json'), `${JSON.stringify({ schema: 'aipex/hints/2', agentistics: { count: 9 } })}\n`);
    assert.equal(w.run(NEW, ['--workspace', w.ws, ...INSTALL]).code, 0); // the backup copies it as it is
    assert.equal(w.run(NEW, ['config', 'set', 'hints.agentistics', 'true', '--layer', 'user']).code, 0);
    fs.writeFileSync(path.join(w.user, 'state', 'hints.json'), `${JSON.stringify({ schema: 'aipex/hints/1', agentistics: { count: 1 } })}\n`);
    const snap = w.all();
    const r = w.run(NEW, ['--rollback', '--with-state', '--workspace', w.ws]);
    assert.equal(r.code, 3, r.out);
    assert.doesNotMatch(r.out, /rolled back runtime/);
    assert.deepEqual(w.all(), snap);
  } finally { w.done(); }
});

test('R13 --ref when ~/.aipex/src/<tag> exists without the installer: a clear message in 3 languages, no stack trace, no temp folder left (N4)', () => {
  const w = world();
  try {
    const url = fakeRepo(w.tmp, ['aipex-v9.9.9']);
    const dir = path.join(w.user, 'src', 'aipex-v9.9.9');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'stray.txt'), 'x');
    for (const [lang, re] of [['en', /already exists but does not hold the installer of aipex-v9\.9\.9/], ['pt', /ja existe mas nao tem o instalador de aipex-v9\.9\.9/], ['es', /ya existe pero no tiene el instalador de aipex-v9\.9\.9/]]) {
      const r = w.run(NEW, ['--ref', 'aipex-v9.9.9', '--workspace', w.ws, ...INSTALL], { AIPEX_REPO_URL: url, AIPEX_LANG: lang });
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, re);
      assert.doesNotMatch(r.out, /ENOTEMPTY|\n\s+at /);
      assert.deepEqual(fs.readdirSync(path.join(w.user, 'src')), ['aipex-v9.9.9'], 'a temp folder was left behind');
      assert.ok(fs.existsSync(path.join(dir, 'stray.txt')), 'the folder that was there was touched');
    }
  } finally { w.done(); }
});
