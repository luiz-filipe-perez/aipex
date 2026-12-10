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
import { encodePath } from '../scripts/lib/adopt-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GITENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const PATH = '/usr/local/bin:/usr/bin:/bin';
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...a], { encoding: 'utf8', env: { PATH, ...GITENV } }); assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`); return r.stdout; };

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
    assert.match(git(f.to, 'worktree', 'list', '--porcelain'), new RegExp(`worktree ${f.wt}`));
    const names = fs.readdirSync(f.proj).sort();
    assert.deepEqual(names, [`${f.enc}-2`, encodePath(f.to), `${encodePath(f.to)}-tools`].sort());
    const cur = JSON.parse(fs.readFileSync(path.join(f.home, '.claude-x', '.claude.json'), 'utf8'));
    assert.deepEqual(Object.keys(cur.projects).sort(), [f.from, path.join(f.from, 'tools'), f.to, path.join(f.to, 'tools'), '/elsewhere'].sort());
    assert.deepEqual(cur.projects[f.to], { a: 1 });
    const rec = fs.readdirSync(path.join(f.home, '.aipex', 'adopt')).filter((n) => n.endsWith('.json'));
    assert.equal(rec.length, 1);
    const recFile = path.join(f.home, '.aipex', 'adopt', rec[0]);
    assert.deepEqual(JSON.parse(fs.readFileSync(recFile, 'utf8')).steps.map((s) => [s.name, s.status]), ['move', 'link', 'worktrees', 'history', 'claudejson'].map((n) => [n, 'done']));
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

test('R4 refuses with a live process inside, names it, writes nothing', async () => {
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
