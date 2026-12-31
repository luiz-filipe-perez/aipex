// Spec 045: `aipex adopt`. Everything runs in throwaway folders and a throwaway HOME; the real home and ~/.claude* are never read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cli } from '../scripts/adopt.mjs';
import { encodePath, buildPlan } from '../scripts/lib/adopt-core.mjs';
import { sysPath, skipWin } from './_platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GITENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const PATH = sysPath();
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...a], { encoding: 'utf8', env: { PATH, ...GITENV } }); assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`); return r.stdout; };

// git prints '/' on every platform
const native = (s) => s.replaceAll('/', path.sep);

/** Hash of a tree: names, file bytes, link targets. `skip(rel)` leaves things out. */
function treeHash(dir, skip = () => false) {
  const h = crypto.createHash('sha256');
  const go = (rel) => {
    for (const n of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${n.name}` : n.name;
      if (skip(r)) continue;
      const p = path.join(dir, r);
      if (n.isSymbolicLink()) h.update(`L ${r} ${fs.readlinkSync(p)}\n`);
      else if (n.isDirectory()) { h.update(`D ${r}\n`); go(r); } else h.update(`F ${r} ${fs.readFileSync(p).toString('hex')}\n`);
    }
  };
  go('');
  return h.digest('hex');
}
const volatile = (r) => r === '.aipex' || r.startsWith('.aipex/') || /(^|\/)\.git\/index$/.test(r);

function fixture() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-adopt-')));
  const from = path.join(home, 'aipe-work');
  fs.mkdirSync(path.join(from, '.aipe', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(from, '.aipe', 'a.md'), 'policy\n');
  fs.writeFileSync(path.join(from, '.aipe', 'sub', 'b.txt'), 'b\n');
  fs.writeFileSync(path.join(from, 'README.md'), 'hello\n');
  git(home, 'init', '-q', from); git(from, 'add', '.'); git(from, 'commit', '-q', '-m', 'init');
  fs.mkdirSync(path.join(from, 'tools', 'lib'), { recursive: true });
  git(home, 'init', '-q', path.join(from, 'tools', 'lib'));
  const wt = path.join(home, 'wt-ext');
  git(from, 'worktree', 'add', '-q', wt, '-b', 'side');
  const enc = encodePath(from);
  const proj = path.join(home, '.claude-x', 'projects');
  const mk = (name, cwd) => { fs.mkdirSync(path.join(proj, name), { recursive: true }); fs.writeFileSync(path.join(proj, name, 's.jsonl'), `${JSON.stringify({ type: 'user', cwd })}\n`); };
  mk(enc, from); mk(`${enc}-tools`, path.join(from, 'tools')); mk(`${enc}-2`, `${from}-2`);
  fs.writeFileSync(path.join(home, '.claude-x', '.claude.json'), JSON.stringify({ projects: { [from]: { a: 1 }, [path.join(from, 'tools')]: { b: 2 }, '/elsewhere': { c: 3 } } }, null, 2));
  fs.writeFileSync(path.join(home, '.bashrc'), `alias w='cd ${from}'\n`);
  const env = { PATH, HOME: home, USERPROFILE: home, AIPEX_LANG: 'en', ...GITENV };
  const run = (args, hooks) => { const out = []; const errs = []; const code = cli(args, { log: (s) => out.push(s), err: (s) => errs.push(s), env, hooks }); return { code, out: out.join('\n'), err: errs.join('\n') }; };
  return { home, from, to: path.join(home, 'aipex-work'), wt, enc, proj, env, run, done: () => fs.rmSync(home, { recursive: true, force: true }) };
}

test('encodePath: slash, dot and other symbols become a dash, letters digits and dash stay', () => {
  assert.equal(encodePath('/home/u/.x/aipe-work_2'), '-home-u--x-aipe-work-2');
});

test('R2 dry run lists exactly the items and writes not one byte', () => {
  const f = fixture();
  try {
    const before = treeHash(f.home);
    const abs = f.run([f.from, '--dry-run', '--json']);
    assert.equal(abs.code, 0, abs.err + abs.out);
    const plan = JSON.parse(abs.out).data.plan;
    assert.equal(plan.to, f.to);
    assert.equal(plan.sameFs, true);
    assert.deepEqual(plan.repos.map((x) => [x.repo, x.external]), [['.', [f.wt]]]);
    assert.deepEqual(plan.linked, []);
    assert.deepEqual(plan.history.map((h) => [h.from, h.to]).sort(), [[f.enc, encodePath(f.to)], [`${f.enc}-tools`, `${encodePath(f.to)}-tools`]].sort());
    assert.ok(!plan.history.some((h) => h.from === `${f.enc}-2`), 'a sibling folder is not a subfolder');
    assert.deepEqual(plan.claudeJson.map((c) => [c.file, c.keys.map((k) => k.from)]), [[path.join(f.home, '.claude-x', '.claude.json'), [f.from, path.join(f.from, 'tools')]]]);
    assert.deepEqual(plan.references.map((x) => x.file), [path.join(f.home, '.bashrc')]);
    assert.deepEqual(plan.processes.list, []);
    const human = f.run([f.from, '--dry-run']).out;
    for (const s of [f.wt, `${f.enc} -> ${encodePath(f.to)}`, '.claude.json: 2 key(s)', '.bashrc: 1']) assert.ok(human.includes(s), s);
    assert.equal(treeHash(f.home), before, 'dry run changed a byte');
    assert.ok(!fs.existsSync(path.join(f.home, '.aipex')));
  } finally { f.done(); }
});

test('R5 apply, then R7 undo restores the original tree', () => {
  const f = fixture();
  try {
    const aipeBefore = treeHash(path.join(f.from, '.aipe'));
    const before = treeHash(f.home, volatile);
    const cj = fs.readFileSync(path.join(f.home, '.claude-x', '.claude.json'));
    const r = f.run([f.from]);
    assert.equal(r.code, 0, r.err + r.out);
    assert.ok(fs.lstatSync(f.from).isSymbolicLink() && fs.readlinkSync(f.from) === f.to);
    assert.equal(treeHash(path.join(f.to, '.aipe')), aipeBefore, '.aipe changed');
    assert.equal(git(f.wt, 'status', '--porcelain'), '');
    assert.equal(fs.realpathSync(git(f.wt, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim()), path.join(f.to, '.git'));
    assert.ok(native(git(f.to, 'worktree', 'list', '--porcelain')).includes(`worktree ${f.wt}`));
    const names = fs.readdirSync(f.proj).sort();
    assert.deepEqual(names, [`${f.enc}-2`, encodePath(f.to), `${encodePath(f.to)}-tools`].sort());
    const cur = JSON.parse(fs.readFileSync(path.join(f.home, '.claude-x', '.claude.json'), 'utf8'));
    assert.deepEqual(Object.keys(cur.projects).sort(), [f.from, path.join(f.from, 'tools'), f.to, path.join(f.to, 'tools'), '/elsewhere'].sort());
    assert.deepEqual(cur.projects[f.to], { a: 1 });
    const rec = fs.readdirSync(path.join(f.home, '.aipex', 'adopt')).filter((n) => n.endsWith('.json'));
    assert.equal(rec.length, 1);
    const recFile = path.join(f.home, '.aipex', 'adopt', rec[0]);
    assert.deepEqual(JSON.parse(fs.readFileSync(recFile, 'utf8')).steps.map((s) => [s.name, s.status]), ['move', 'worktrees', 'link', 'history', 'claudejson'].map((n) => [n, 'done']));
    const dry = f.run(['--undo', recFile, '--dry-run']);
    assert.equal(dry.code, 0);
    assert.ok(fs.lstatSync(f.from).isSymbolicLink(), 'undo dry run changed something');
    const u = f.run(['--undo', recFile]);
    assert.equal(u.code, 0, u.err + u.out);
    assert.equal(treeHash(f.home, volatile), before, 'undo did not restore the tree');
    assert.ok(fs.readFileSync(path.join(f.home, '.claude-x', '.claude.json')).equals(cj));
    assert.equal(git(f.wt, 'status', '--porcelain'), '');
    assert.equal(f.run(['--undo', recFile]).code, 12, 'a second undo is refused');
  } finally { f.done(); }
});

test('R4 refuses with a live process inside, names it, writes nothing', { skip: skipWin('no /proc: adopt cannot list processes (its plan says so); Windows itself refuses to rename a folder in use') }, async () => {
  const f = fixture();
  const child = spawn('sleep', ['60'], { cwd: path.join(f.from, 'tools'), env: { PATH }, stdio: 'ignore' });
  try {
    await new Promise((res) => setTimeout(res, 150));
    const before = treeHash(f.home);
    const r = f.run([f.from]);
    assert.equal(r.code, 12);
    assert.ok(r.err.includes(`${child.pid} sleep`), r.err);
    assert.equal(treeHash(f.home), before);
    const d = f.run([f.from, '--dry-run']);
    assert.equal(d.code, 12); assert.ok(d.out.includes(`pid ${child.pid} sleep`));
  } finally { child.kill('SIGKILL'); f.done(); }
});

test('R4 refuses: destination exists, source is a link, no aipe- prefix, missing folder', () => {
  const f = fixture();
  try {
    fs.mkdirSync(f.to);
    const before = treeHash(f.home);
    let r = f.run([f.from]);
    assert.equal(r.code, 12); assert.ok(r.err.includes(f.to));
    assert.equal(treeHash(f.home), before);
    fs.rmdirSync(f.to);
    fs.symlinkSync(f.from, path.join(f.home, 'aipe-link'));
    r = f.run([path.join(f.home, 'aipe-link')]);
    assert.equal(r.code, 12);
    fs.mkdirSync(path.join(f.home, 'plain'));
    r = f.run([path.join(f.home, 'plain')]);
    assert.equal(r.code, 2); assert.ok(r.err.includes('--to'));
    assert.equal(f.run([path.join(f.home, 'nope')]).code, 2);
    assert.equal(f.run([f.from, '--to', path.join(f.from, 'inner')]).code, 12);
    assert.equal(f.run([]).code, 2);
    assert.equal(f.run(['--undo']).code, 2);
  } finally { f.done(); }
});

test('R6 a failure in the middle undoes the steps already done', () => {
  const f = fixture();
  try {
    const before = treeHash(f.home, volatile);
    const r = f.run([f.from], { before: (s) => { if (s === 'claudejson') throw new Error('boom'); } });
    assert.equal(r.code, 1);
    assert.ok(r.err.includes('claudejson') && r.err.includes('boom'));
    assert.equal(treeHash(f.home, volatile), before);
    assert.ok(!fs.lstatSync(f.from).isSymbolicLink());
    assert.equal(git(f.wt, 'status', '--porcelain'), '');
    const rec = fs.readdirSync(path.join(f.home, '.aipex', 'adopt')).find((n) => n.endsWith('.json'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.home, '.aipex', 'adopt', rec), 'utf8')).state, 'failed');
    // and a failure right after the move
    const r2 = f.run([f.from], { before: (s) => { if (s === 'link') throw new Error('boom2'); } });
    assert.equal(r2.code, 1);
    assert.equal(treeHash(f.home, volatile), before);
  } finally { f.done(); }
});

test('R5 history: a name that already exists is skipped, never merged', () => {
  const f = fixture();
  try {
    fs.mkdirSync(path.join(f.proj, encodePath(f.to)));
    const r = f.run([f.from]);
    assert.equal(r.code, 0, r.err);
    assert.ok(fs.existsSync(path.join(f.proj, f.enc)), 'the old history stays');
    assert.deepEqual(fs.readdirSync(path.join(f.proj, encodePath(f.to))), []);
    assert.ok(fs.existsSync(path.join(f.proj, `${encodePath(f.to)}-tools`)));
  } finally { f.done(); }
});

test('R7 undo leaves a settings file that changed after the adoption', () => {
  const f = fixture();
  try {
    assert.equal(f.run([f.from]).code, 0);
    const file = path.join(f.home, '.claude-x', '.claude.json');
    const j = JSON.parse(fs.readFileSync(file, 'utf8')); j.newSetting = true; fs.writeFileSync(file, JSON.stringify(j));
    const mine = fs.readFileSync(file);
    const rec = path.join(f.home, '.aipex', 'adopt', fs.readdirSync(path.join(f.home, '.aipex', 'adopt')).find((n) => n.endsWith('.json')));
    const u = f.run(['--undo', rec]);
    assert.equal(u.code, 0);
    assert.ok(u.out.includes('changed after the adoption'));
    assert.ok(fs.readFileSync(file).equals(mine));
    assert.ok(!fs.lstatSync(f.from).isSymbolicLink());
  } finally { f.done(); }
});

test('R8 the installer prints one hint for an aipe-* workspace and none otherwise', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-adopt-inst-')));
  try {
    const env = { PATH, HOME: home, USERPROFILE: home, AIPEX_LANG: 'es', ...GITENV };
    const mkws = (n) => { const w = path.join(home, n); fs.mkdirSync(path.join(w, '.aipe'), { recursive: true }); return w; };
    const run = (w, extra = []) => { const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', w, '--harness', 'codex', ...extra], { env, encoding: 'utf8' }); return `${r.stdout}${r.stderr}`; };
    const a = mkws('aipe-demo');
    assert.equal((run(a).match(/aipex adopt/g) || []).length, 1);
    assert.ok(run(a).includes('Consejo'));
    assert.ok(!run(a, ['--dry-run']).includes('aipex adopt'));
    assert.ok(!run(mkws('aipex-demo')).includes('aipex adopt'));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('R9 the text speaks en, pt and es, and the JSON error carries all three', () => {
  const f = fixture();
  try {
    fs.mkdirSync(f.to);
    for (const [l, word] of [['en', 'Refused'], ['pt', 'Recusado'], ['es', 'Rechazado']]) assert.ok(f.run([f.from, '--lang', l]).err.includes(word), l);
    const j = JSON.parse(f.run([f.from, '--json']).out);
    assert.equal(j.errors[0].id, 'DEST_EXISTS');
    for (const k of ['message_en', 'message_pt', 'message_es']) assert.ok(j.errors[0][k]);
    assert.equal(j.command, 'adopt');
  } finally { f.done(); }
});

// ---- round 2 (QA findings) ------------------------------------------------------------------------------------------
const readRecord = (home) => { const d = path.join(home, '.aipex', 'adopt'); const n = fs.readdirSync(d).filter((x) => x.endsWith('.json')).sort().pop(); return { file: path.join(d, n), rec: JSON.parse(fs.readFileSync(path.join(d, n), 'utf8')) }; };
const gitOk = (cwd, ...a) => spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env: { PATH, ...GITENV } });
/** A folder whose only repository keeps its worktree INSIDE the folder. */
function innerFixture() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-adopt-in-')));
  const from = path.join(home, 'aipe-work'); const repo = path.join(from, 'repo-a');
  fs.mkdirSync(repo, { recursive: true });
  git(home, 'init', '-q', repo); fs.writeFileSync(path.join(repo, 'f'), 'x'); git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'i');
  for (const n of ['wt1', 'wt2']) git(repo, 'worktree', 'add', '-q', path.join(repo, '.worktrees', n), '-b', n);
  const env = { PATH, HOME: home, USERPROFILE: home, AIPEX_LANG: 'en', ...GITENV };
  const run = (args, hooks) => { const out = []; const errs = []; const code = cli(args, { log: (x) => out.push(x), err: (x) => errs.push(x), env, hooks }); return { code, out: out.join('\n'), err: errs.join('\n') }; };
  return { home, from, to: path.join(home, 'aipex-work'), repo, env, run, done: () => fs.rmSync(home, { recursive: true, force: true }) };
}

test('R5 worktrees INSIDE the folder are repaired too: they work and survive a prune once the link is gone', () => {
  const f = innerFixture();
  try {
    const plan = JSON.parse(f.run([f.from, '--dry-run', '--json']).out).data.plan;
    assert.deepEqual(plan.repos.map((r) => [r.repo, r.external, r.all.sort()]), [['repo-a', [], [path.join(f.repo, '.worktrees', 'wt1'), path.join(f.repo, '.worktrees', 'wt2')]]]);
    assert.equal(f.run([f.from]).code, 0);
    fs.unlinkSync(f.from); // the person removes the old link later: nothing may depend on it
    for (const n of ['wt1', 'wt2']) {
      const w = path.join(f.to, 'repo-a', '.worktrees', n);
      assert.equal(gitOk(w, 'status', '--porcelain').status, 0, n);
      assert.ok(native(fs.readFileSync(path.join(w, '.git'), 'utf8')).includes(f.to), n);
    }
    const pr = gitOk(path.join(f.to, 'repo-a'), 'worktree', 'prune', '-n', '-v');
    assert.equal(`${pr.stdout}${pr.stderr}`.trim(), '', 'a prune would erase worktree metadata');
  } finally { f.done(); }
});

test('R5 a nested repository with an external worktree and a worktree inside are both repaired', () => {
  const f = fixture();
  try {
    const nested = path.join(f.from, 'tools', 'lib');
    fs.writeFileSync(path.join(nested, 'n'), 'n'); git(nested, 'add', '.'); git(nested, 'commit', '-q', '-m', 'i');
    const ext = path.join(f.home, 'wt-nested'); git(nested, 'worktree', 'add', '-q', ext, '-b', 'nb');
    const inn = path.join(nested, '.wts', 'in'); git(nested, 'worktree', 'add', '-q', inn, '-b', 'nin');
    assert.equal(f.run([f.from]).code, 0);
    fs.unlinkSync(f.from);
    for (const w of [f.wt, ext, path.join(f.to, 'tools', 'lib', '.wts', 'in')]) assert.equal(gitOk(w, 'status', '--porcelain').status, 0, w);
    assert.ok(native(git(path.join(f.to, 'tools', 'lib'), 'worktree', 'list', '--porcelain')).includes(`worktree ${ext}`));
  } finally { f.done(); }
});

test('R5 a folder that is itself a linked worktree of a repository outside is repaired (real case), also after the link is gone', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-adopt-lk-')));
  try {
    const main = path.join(home, 'repo-main'); fs.mkdirSync(main);
    git(home, 'init', '-q', main); fs.writeFileSync(path.join(main, 'f'), 'x'); git(main, 'add', '.'); git(main, 'commit', '-q', '-m', 'i');
    const from = path.join(home, 'aipe-work'); fs.mkdirSync(from);
    const wt = path.join(from, 'wt1'); git(main, 'worktree', 'add', '-q', wt, '-b', 'w');
    const env = { PATH, HOME: home, USERPROFILE: home, AIPEX_LANG: 'en', ...GITENV };
    const run = (args) => { const out = []; const errs = []; const code = cli(args, { log: (x) => out.push(x), err: (x) => errs.push(x), env }); return { code, out: out.join('\n'), err: errs.join('\n') }; };
    const plan = JSON.parse(run([from, '--dry-run', '--json']).out).data.plan;
    assert.deepEqual(plan.linked, [{ repo: 'wt1', main }]);
    assert.equal(run([from]).code, 0);
    fs.unlinkSync(from);
    const to = path.join(home, 'aipex-work');
    assert.equal(gitOk(path.join(to, 'wt1'), 'status', '--porcelain').status, 0);
    assert.ok(native(git(main, 'worktree', 'list', '--porcelain')).includes(`worktree ${path.join(to, 'wt1')}\n`), 'the main repository still remembers the old path');
    assert.equal(`${gitOk(main, 'worktree', 'prune', '-n', '-v').stderr}`.trim(), '');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('R4 refuses a destination whose folder is missing and a move across file systems, both listed by the dry run', () => {
  const f = fixture();
  try {
    const miss = f.run([f.from, '--to', path.join(f.home, 'nope', 'aipex-work')]);
    assert.equal(miss.code, 12); assert.ok(miss.err.includes(path.join(f.home, 'nope')));
    assert.equal(f.run([f.from, '--to', path.join(f.home, 'nope', 'aipex-work'), '--dry-run', '--json']).code, 12);
    const plan = buildPlan({ folder: f.from, env: f.env, cwd: f.home, devOf: (p) => (p === f.from ? 1 : 2) });
    assert.equal(plan.sameFs, false);
    assert.deepEqual(plan.refusals.map((r) => r.id), ['CROSS_FS']);
  } finally { f.done(); }
});

test('R2 a history folder reached through a linked `projects` is planned once', () => {
  const f = fixture();
  try {
    const second = path.join(f.home, '.claude-y'); fs.mkdirSync(second); fs.symlinkSync(f.proj, path.join(second, 'projects'));
    const plan = JSON.parse(f.run([f.from, '--dry-run', '--json']).out).data.plan;
    assert.equal(plan.history.length, 2); assert.deepEqual(plan.historySkipped, []);
    assert.equal(f.run([f.from]).code, 0);
    assert.deepEqual(fs.readdirSync(f.proj).sort(), [`${f.enc}-2`, encodePath(f.to), `${encodePath(f.to)}-tools`].sort());
  } finally { f.done(); }
});

test('R2 a skipped history item is shown in the dry run (text and JSON) and again when applied', () => {
  const f = fixture();
  try {
    fs.mkdirSync(path.join(f.proj, encodePath(f.to)));
    const d = f.run([f.from, '--dry-run']).out;
    assert.ok(d.includes(`skipped, the new name already exists: ${f.proj}/${f.enc}`), d);
    assert.deepEqual(JSON.parse(f.run([f.from, '--dry-run', '--json']).out).data.plan.historySkipped.map((x) => x.from), [f.enc]);
    const a = f.run([f.from]);
    assert.ok(a.out.includes('not renamed') && a.out.includes(f.enc), a.out);
    const j = JSON.parse(f.run(['--undo', readRecord(f.home).file, '--json']).out); assert.equal(j.ok, true);
  } finally { f.done(); }
});

test('R2 history of a subfolder is found even when the first lines of the first file have no cwd, and what cannot be decided is listed', () => {
  const f = fixture();
  try {
    const sub = path.join(f.proj, `${f.enc}-tools`);
    fs.writeFileSync(path.join(sub, 'a.jsonl'), `${JSON.stringify({ type: 'snapshot', blob: 'y'.repeat(200000) })}\n`); // huge line, no cwd
    fs.writeFileSync(path.join(sub, 's.jsonl'), `${JSON.stringify({ type: 'snapshot', blob: 'y'.repeat(70000) })}\n${JSON.stringify({ cwd: path.join(f.from, 'tools') })}\n`);
    const empty = path.join(f.proj, `${f.enc}-tools-x`); fs.mkdirSync(empty); fs.writeFileSync(path.join(empty, 's.jsonl'), '{"type":"x"}\n');
    const plan = JSON.parse(f.run([f.from, '--dry-run', '--json']).out).data.plan;
    assert.ok(plan.history.some((h) => h.from === `${f.enc}-tools`), 'the subfolder history was lost');
    assert.deepEqual(plan.historyUndecided, [{ projects: f.proj, name: `${f.enc}-tools-x` }]);
    assert.ok(f.run([f.from, '--dry-run']).out.includes(`undecided: ${f.proj}/${f.enc}-tools-x`));
    const a = f.run([f.from]);
    assert.equal(a.code, 0); assert.ok(a.out.includes(`undecided: ${f.proj}/${f.enc}-tools-x`), a.out);
    assert.ok(fs.existsSync(empty), 'an undecided folder is never touched');
  } finally { f.done(); }
});

test('R5 the settings file is read again just before the swap: a concurrent write is merged, not lost', () => {
  const f = fixture();
  try {
    const file = path.join(f.home, '.claude-x', '.claude.json');
    const r = f.run([f.from], { beforeSwap: (fl, attempt) => { if (attempt === 1) { const j = JSON.parse(fs.readFileSync(fl, 'utf8')); j.other = 'kept'; fs.writeFileSync(fl, JSON.stringify(j, null, 2)); } } });
    assert.equal(r.code, 0, r.err);
    const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(cur.other, 'kept'); assert.deepEqual(cur.projects[f.to], { a: 1 });
    const u = f.run(['--undo', readRecord(f.home).file]);
    assert.equal(u.code, 0, u.err);
  } finally { f.done(); }
});

test('R5 a settings file that keeps changing aborts the adoption and undoes it, keeping the other session\'s writes', () => {
  const f = fixture();
  try {
    const file = path.join(f.home, '.claude-x', '.claude.json');
    const r = f.run([f.from], { beforeSwap: (fl, attempt) => { const j = JSON.parse(fs.readFileSync(fl, 'utf8')); j.n = attempt; fs.writeFileSync(fl, JSON.stringify(j, null, 2)); } });
    assert.equal(r.code, 1); assert.ok(r.err.includes('keeps changing'), r.err);
    assert.ok(fs.lstatSync(f.from).isDirectory() && !fs.lstatSync(f.from).isSymbolicLink());
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).n, 3);
    assert.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(file, 'utf8')).projects, f.to));
    assert.equal(git(f.wt, 'status', '--porcelain'), '');
  } finally { f.done(); }
});

test('R5 the record is written before each step and before each history rename', () => {
  const f = fixture();
  try {
    const seen = [];
    const snap = () => readRecord(f.home).rec;
    const r = f.run([f.from], {
      before: (step) => { const rec = snap(); seen.push([step, rec.state, rec.steps.map((s) => `${s.name}:${s.status}`).join(',')]); },
      beforeRename: (it) => { const h = snap().steps.find((s) => s.name === 'history'); seen.push(['rename', it.from, h.data.renamed.map((x) => `${x.from}:${x.state}`).join(',')]); },
    });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen[0], ['move', 'running', 'move:started']);
    assert.deepEqual(seen[1], ['worktrees', 'running', 'move:done,worktrees:started']);
    const ren = seen.filter((x) => x[0] === 'rename');
    assert.equal(ren.length, 2);
    assert.ok(ren[0][2].endsWith(`${ren[0][1]}:pending`), ren[0][2]);
  } finally { f.done(); }
});

test('R5 a crash between recording a history rename and doing it is undone cleanly', () => {
  const f = fixture();
  try {
    const before = treeHash(f.home, volatile);
    const r = f.run([f.from], { beforeRename: () => { throw new Error('crash'); } });
    assert.equal(r.code, 1);
    assert.equal(treeHash(f.home, volatile), before);
    assert.ok(r.err.includes('crash'));
  } finally { f.done(); }
});

test('R7 undo reports what it could not put back and exits non-zero (history names both taken)', () => {
  const f = fixture();
  try {
    assert.equal(f.run([f.from]).code, 0);
    fs.mkdirSync(path.join(f.proj, f.enc)); fs.writeFileSync(path.join(f.proj, f.enc, 'mine'), 'x'); // the old name was reused meanwhile
    const u = f.run(['--undo', readRecord(f.home).file]);
    assert.equal(u.code, 1);
    assert.ok(u.err.includes('NOT restored') && u.err.includes(path.join(f.proj, encodePath(f.to))), u.err);
    assert.equal(fs.readFileSync(path.join(f.proj, f.enc, 'mine'), 'utf8'), 'x', 'the person\'s folder was not touched');
    assert.equal(readRecord(f.home).rec.state, 'undo-incomplete');
    assert.ok(!fs.lstatSync(f.from).isSymbolicLink(), 'the rest was undone');
  } finally { f.done(); }
});

test('R7 undo fails (non-zero) when the folder cannot move back', () => {
  const f = fixture();
  try {
    assert.equal(f.run([f.from]).code, 0);
    const rec = readRecord(f.home).file;
    fs.unlinkSync(f.from); fs.mkdirSync(f.from); // something else took the old path
    const u = f.run(['--undo', rec]);
    assert.notEqual(u.code, 0, u.out + u.err);
    assert.ok(fs.existsSync(f.to), 'the adopted folder stays where it is');
  } finally { f.done(); }
});

test('R7 undo asks git for the worktrees again: one created after the adoption is repaired too', () => {
  const f = innerFixture();
  try {
    assert.equal(f.run([f.from]).code, 0);
    const late = path.join(f.to, 'repo-a', '.worktrees', 'late'); git(path.join(f.to, 'repo-a'), 'worktree', 'add', '-q', late, '-b', 'late');
    assert.equal(f.run(['--undo', readRecord(f.home).file]).code, 0);
    assert.equal(gitOk(path.join(f.from, 'repo-a', '.worktrees', 'late'), 'status', '--porcelain').status, 0);
    assert.equal(`${gitOk(path.join(f.from, 'repo-a'), 'worktree', 'prune', '-n', '-v').stderr}`.trim(), '');
    assert.ok(native(fs.readFileSync(path.join(f.from, 'repo-a', '.worktrees', 'late', '.git'), 'utf8')).includes(f.from));
  } finally { f.done(); }
});

test('R4 run from inside the folder, the refusal says so and asks to run it from outside', { skip: skipWin('no /proc: adopt cannot tell which shell is inside the folder') }, () => {
  const f = fixture();
  try {
    const script = path.join(ROOT, 'scripts', 'adopt.mjs');
    const r = spawnSync('sh', ['-c', `"${process.execPath}" "${script}" . --dry-run; true`], { cwd: f.from, env: f.env, encoding: 'utf8' });
    assert.ok(/outside the folder/.test(r.stdout + r.stderr), r.stdout + r.stderr);
    assert.ok(/shell/.test(r.stdout));
  } finally { f.done(); }
});

test('R4 a worktree already broken before the adoption is refused in the dry run and by apply, nothing moves', () => {
  const f = fixture();
  try {
    const repo = f.from; const gone = path.join(f.home, 'gone');
    git(repo, 'worktree', 'add', '-q', gone, '-b', 'bgone'); fs.rmSync(gone, { recursive: true });
    const plan = buildPlan({ folder: f.from, env: f.env, cwd: f.home });
    assert.deepEqual(plan.refusals.map((r) => r.id), ['WORKTREE_ALREADY_BROKEN']);
    assert.ok(plan.refusals[0].vars.list.includes('gone'));
    assert.equal(f.run([f.from, '--dry-run', '--json']).code, 12);
    const r = f.run([f.from]); assert.equal(r.code, 12); assert.ok(r.err.includes('worktree prune'));
    assert.ok(!fs.lstatSync(f.from).isSymbolicLink());
  } finally { f.done(); }
});
