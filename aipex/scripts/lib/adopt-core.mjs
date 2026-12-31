// Spec 045: `aipex adopt`, rename an `aipe-*` work folder to `aipex-*` without breaking paths or assistant history.
// plan (read-only) -> apply (ordered steps, each recorded before the next) -> undo (reverse order). The folder's own `.aipe/` is never touched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { userPath } from './paths.mjs';
import { writeGuarded, renameGuarded, symlinkGuarded, removeLinkGuarded } from './safe-fs.mjs';

export const RECORD_SCHEMA = 'aipex/adopt/1';
export class AdoptError extends Error {
  constructor(id, exit, vars = {}) { super(id); this.id = id; this.exit = exit; this.vars = vars; }
}
export const EXIT = { USAGE: 2, REFUSED: 12, FAILED: 1 };

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const lst = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const homeOf = (env) => (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
const within = (child, parent) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const GIT_ENV = (env) => ({ ...env, GIT_TERMINAL_PROMPT: '0' });
const git = (cwd, args, env) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV(env), timeout: 60000 });

/** How the assistant names a project's history folder: every character that is not a letter, digit or `-` becomes `-`. */
export const encodePath = (p) => p.replace(/[^A-Za-z0-9-]/g, '-');

/** `aipe-work` -> `aipex-work`; any other name needs --to. */
export function defaultDestination(from) {
  const base = path.basename(from);
  if (!base.startsWith('aipe-')) throw new AdoptError('NO_PREFIX', EXIT.USAGE);
  return path.join(path.dirname(from), `aipex-${base.slice(5)}`);
}

// ---- reading (never writes) -----------------------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', '__pycache__']);
/** Folders (relative) that hold a `.git` (a folder or, for a linked worktree, a file), at most `maxDepth` levels down. */
export function findRepos(root, maxDepth = 4, cap = 20000) {
  const out = []; let seen = 0;
  const go = (rel, depth) => {
    if (seen++ > cap) return;
    const abs = path.join(root, rel);
    let names;
    try { names = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    if (names.some((n) => n.name === '.git')) out.push(rel);
    if (depth >= maxDepth) return;
    for (const n of names) if (n.isDirectory() && !SKIP_DIRS.has(n.name)) go(path.join(rel, n.name), depth + 1);
  };
  go('', 0);
  return out.sort();
}

/** `git worktree list --porcelain` as paths, main worktree first; null when git cannot read it. */
export function worktreesOf(repo, env) {
  const r = git(repo, ['worktree', 'list', '--porcelain'], env);
  if (r.status !== 0) return null;
  return r.stdout.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => path.resolve(l.slice(9))); // git prints '/' on Windows too
}

function repoItems(from, env) {
  const repos = []; const linked = [];
  for (const rel of findRepos(from)) {
    const dir = path.join(from, rel);
    const list = worktreesOf(dir, env);
    if (!list) continue;
    const dotGit = lst(path.join(dir, '.git'));
    if (dotGit && dotGit.isFile()) {
      // a linked worktree: its main repository (the first one listed) may live outside the folder and remember this path
      if (list[0] && !within(list[0], from)) linked.push({ repo: rel || '.', main: list[0] });
      continue;
    }
    // every repository with more than its own worktree is repaired: a worktree INSIDE the folder (`repo/.worktrees/w1`) also
    // remembers the old path in the repository's metadata, and `git worktree prune` would erase that metadata
    if (list.length > 1) repos.push({ repo: rel || '.', external: list.slice(1).filter((w) => !within(w, from)), all: list.slice(1) });
  }
  return { repos, linked };
}

const configDirs = (env) => {
  const home = homeOf(env);
  try { return fs.readdirSync(home, { withFileTypes: true }).filter((n) => n.isDirectory() && n.name.startsWith('.claude')).map((n) => path.join(home, n.name)); } catch { return []; }
};

/** The working folder a history file names: read line by line (lines can be huge), never trusting a fixed prefix. */
function cwdInFile(file, maxBytes = 64 * 1024 * 1024) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024); let pos = 0; let rest = '';
    const look = (line) => { const m = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(line); if (!m) return null; try { return JSON.parse(m[1]); } catch { return null; } };
    while (pos < maxBytes) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos); if (n <= 0) break; pos += n;
      const parts = (rest + buf.toString('utf8', 0, n)).split('\n'); rest = parts.pop();
      for (const line of parts) { const c = look(line); if (c) return c; }
    }
    return look(rest);
  } finally { fs.closeSync(fd); }
}
/** `{ cwd }` when any .jsonl of the folder names one, `null` when none does (the caller reports that, it never guesses). */
function cwdOfHistory(dir) {
  let files; try { files = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')).sort(); } catch { return null; }
  for (const f of files.slice(0, 50)) { try { const c = cwdInFile(path.join(dir, f)); if (c) return c; } catch { /* next file */ } }
  return null;
}
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };

function historyItems(from, to, env) {
  const encFrom = encodePath(from); const encTo = encodePath(to);
  const items = []; const skipped = []; const undecided = []; const seen = new Set();
  for (const cfg of configDirs(env)) {
    const projects = path.join(cfg, 'projects');
    const key = real(projects); // `projects` may be a link to another config dir's: one folder, one plan entry
    if (seen.has(key)) continue;
    let names; try { names = fs.readdirSync(projects, { withFileTypes: true }).filter((n) => n.isDirectory()).map((n) => n.name); } catch { continue; }
    seen.add(key);
    for (const name of names) {
      const exact = name === encFrom;
      if (!exact && !name.startsWith(`${encFrom}-`)) continue;
      if (!exact) {
        const cwd = cwdOfHistory(path.join(projects, name));
        if (!cwd) { undecided.push({ projects, name }); continue; }
        if (!within(cwd, from) || cwd === from) continue; // a sibling such as aipe-work-2 is not a subfolder
      }
      const target = encTo + name.slice(encFrom.length);
      (lst(path.join(projects, target)) ? skipped : items).push({ projects, from: name, to: target });
    }
  }
  return { items, skipped, undecided };
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// A settings file may hold a Windows path with either separator: compare with '/', and write the new key in the old key's style.
const slashed = (p) => (process.platform === 'win32' ? p.replaceAll('\\', '/') : p);
const moved = (k, from, to) => { const next = to + k.slice(from.length); return process.platform === 'win32' && !k.includes('\\') ? slashed(next) : next; };
const keyMap = (obj, from, to) => Object.keys((obj && obj.projects) || {})
  .filter((k) => (slashed(k) === slashed(from) || slashed(k).startsWith(`${slashed(from)}/`)) && !Object.hasOwn(obj.projects, moved(k, from, to)))
  .map((k) => ({ from: k, to: moved(k, from, to) }));

function claudeJsonItems(from, to, env) {
  const home = homeOf(env);
  const out = [];
  const seen = new Set();
  for (const file of [path.join(home, '.claude.json'), ...configDirs(env).map((d) => path.join(d, '.claude.json'))]) {
    if (seen.has(real(file))) continue; seen.add(real(file));
    const keys = keyMap(readJson(file), from, to);
    if (keys.length) out.push({ file, keys });
  }
  return out;
}

const RC = ['.bashrc', '.zshrc', '.profile', '.bash_profile', '.zprofile', '.zshenv'];
function countIn(text, needle) { let n = 0; for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) n++; return n; }
export function referenceItems(from, env, { maxBytes = 262144, maxFiles = 3000 } = {}) {
  const home = homeOf(env); const out = []; const files = RC.map((n) => path.join(home, n));
  let seen = 0;
  const go = (dir, depth) => {
    let names; try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const n of names) {
      if (seen >= maxFiles) return;
      const p = path.join(dir, n.name);
      if (n.isDirectory()) { if (depth < 4 && !/^(node_modules|\.git|cache|Cache|CachedData|GPUCache)$/.test(n.name)) go(p, depth + 1); }
      else if (n.isFile() && /\.(json|toml|ya?ml)$/.test(n.name)) { seen++; files.push(p); }
    }
  };
  go(path.join(home, '.config'), 0);
  for (const f of files) {
    try { const st = fs.statSync(f); if (!st.isFile() || st.size > maxBytes) continue; const n = countIn(fs.readFileSync(f, 'utf8'), from); if (n) out.push({ file: f, count: n }); } catch { /* unreadable: not listed */ }
  }
  const c = spawnSync('crontab', ['-l'], { encoding: 'utf8', env: GIT_ENV(env), timeout: 5000 });
  if (c.status === 0) { const n = countIn(c.stdout, from); if (n) out.push({ file: 'crontab', count: n }); }
  return out;
}

/** Live processes whose working folder is inside `dir` (Linux `/proc`); `checked: false` where there is no `/proc`. */
export function processesIn(dir) {
  if (process.platform !== 'linux' || !isDir('/proc/self')) return { checked: false, list: [] };
  const list = [];
  for (const pid of fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
    if (Number(pid) === process.pid) continue;
    try {
      const cwd = fs.readlinkSync(`/proc/${pid}/cwd`).replace(/ \(deleted\)$/, '');
      if (within(cwd, dir)) { let cmd = ''; try { cmd = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch {} list.push({ pid: Number(pid), cmd }); }
    } catch { /* gone or not ours to read */ }
  }
  return { checked: true, list };
}

/** Parent chain of this process (Linux): the shell that launched `aipex adopt` is one of the "processes inside" when run as `aipex adopt .`. */
function ancestors() {
  const out = new Set();
  for (let pid = process.ppid, n = 0; pid > 1 && n < 16; n++) {
    out.add(pid);
    try { const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); pid = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1]); } catch { break; }
  }
  return out;
}
const procVars = (list, dir) => ({ n: list.length, path: dir, list: list.map((p) => `${p.pid} ${p.cmd}`).join(', ') });
function procRefusal(proc, dir) {
  if (!proc.list.length) return null;
  const up = ancestors(); const own = proc.list.filter((p) => up.has(p.pid));
  return { id: own.length ? 'LIVE_PROCESS_SHELL' : 'LIVE_PROCESS', vars: procVars(proc.list, dir) };
}

/** Everything `adopt` would do, read-only. Throws AdoptError for what makes a plan impossible; refusals that still allow showing the plan are in `refusals`. */
export function buildPlan({ folder, to, env = process.env, cwd = process.cwd(), devOf = (p) => fs.statSync(p).dev }) {
  const given = path.resolve(cwd, folder);
  const st = lst(given);
  if (!st) throw new AdoptError('SOURCE_MISSING', EXIT.USAGE, { path: given });
  if (st.isSymbolicLink()) throw new AdoptError('SOURCE_IS_LINK', EXIT.REFUSED, { path: given });
  if (!st.isDirectory()) throw new AdoptError('SOURCE_MISSING', EXIT.USAGE, { path: given });
  const from = path.join(fs.realpathSync(path.dirname(given)), path.basename(given));
  const dest = to ? path.resolve(cwd, to) : defaultDestination(from);
  const destParent = path.dirname(dest);
  const target = isDir(destParent) ? path.join(fs.realpathSync(destParent), path.basename(dest)) : dest;
  const refusals = [];
  if (!isDir(destParent)) refusals.push({ id: 'DEST_PARENT_MISSING', vars: { path: destParent } });
  if (lst(target)) refusals.push({ id: 'DEST_EXISTS', vars: { path: target } });
  if (within(target, from) || within(from, target)) refusals.push({ id: 'DEST_INSIDE', vars: {} });
  let sameFs = false;
  if (isDir(destParent)) sameFs = devOf(from) === devOf(destParent);
  if (isDir(destParent) && !sameFs) refusals.push({ id: 'CROSS_FS', vars: {} });
  const proc = processesIn(from);
  const pr = procRefusal(proc, from); if (pr) refusals.push(pr);
  const { repos, linked } = repoItems(from, env);
  const hist = historyItems(from, target, env);
  // a worktree already broken before the adoption (its folder deleted by hand) would make the check after the repair fail: say it now
  for (const r of repos) {
    const dir = path.join(from, r.repo); const pr = git(dir, ['worktree', 'prune', '-n', '-v'], env);
    const lines = (pr.stdout + pr.stderr).trim();
    if (lines) refusals.push({ id: 'WORKTREE_ALREADY_BROKEN', vars: { repo: dir, list: lines.split('\n').join('; ') } });
  }
  return {
    from, to: target, sameFs, refusals, repos, linked,
    history: hist.items, historySkipped: hist.skipped,
    historyUndecided: hist.undecided, claudeJson: claudeJsonItems(from, target, env), references: referenceItems(from, env), processes: proc,
  };
}

// ---- applying -------------------------------------------------------------------------------------------------------

const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/Z$/, '').replace('T', '-');
export const adoptDir = (env) => userPath(env, 'adopt');
const moveRoots = (rec) => [path.dirname(rec.from), path.dirname(rec.to), rec.from, rec.to];

function repairAll(rec, env, base) {
  // `base` is where the folder is now. Every repository inside it that has other worktrees is asked, from its real place, where they are.
  // The list of worktrees is read from git again now (an undo, or a worktree added in between, must not rely on the recorded list).
  const dirOf = (rel) => path.join(base, rel);
  const mapIn = (p) => (within(p, rec.from) ? path.join(base, path.relative(rec.from, p)) : within(p, rec.to) ? path.join(base, path.relative(rec.to, p)) : p);
  const fail = (what, dir, out) => { throw new Error(`${what} in ${dir}: ${(out.stderr || out.stdout || '').trim()}`); };
  const checked = [];
  for (const r of rec.plan.repos) {
    const live = (worktreesOf(dirOf(r.repo), env) || []).slice(1);
    const wts = [...new Set([...live, ...r.all].map(mapIn))].filter((w) => lst(w));
    const out = git(dirOf(r.repo), ['worktree', 'repair', ...wts], env);
    if (out.status !== 0) fail('git worktree repair failed', dirOf(r.repo), out);
    for (const w of wts) checked.push({ w, main: dirOf(r.repo) });
  }
  for (const l of rec.plan.linked) {
    const out = git(dirOf(l.repo), ['worktree', 'repair'], env);
    if (out.status !== 0) fail('git worktree repair failed', dirOf(l.repo), out);
    checked.push({ w: dirOf(l.repo), main: null });
  }
  // Each worktree must work by itself: git finds its repository, and nothing it keeps points through the old (link) path.
  for (const { w, main } of checked) {
    const gd = git(w, ['rev-parse', '--git-dir'], env); const top = git(w, ['rev-parse', '--show-toplevel'], env);
    if (gd.status !== 0 || top.status !== 0) fail('git cannot use the worktree', w, gd.status !== 0 ? gd : top);
    const dotGit = path.join(w, '.git'); const st = lst(dotGit);
    const refs = []; // the pointers the worktree and its repository keep about each other
    if (st && st.isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      if (m) { const gdir = m[1].trim(); refs.push(gdir); try { refs.push(fs.readFileSync(path.join(gdir, 'gitdir'), 'utf8').trim()); } catch { /* checked below */ } }
    }
    if (base !== rec.from) for (const ref of refs) if (within(ref, rec.from)) throw new Error(`worktree ${w} still points through the old path: ${ref}`);
    if (main) { const pr = git(main, ['worktree', 'prune', '-n', '-v'], env); if ((pr.stdout + pr.stderr).trim()) fail('git worktree prune would remove metadata', main, pr); }
  }
}

const STEPS = {
  move: {
    do(c) { renameGuarded(c.rec.from, c.rec.to, moveRoots(c.rec)); },
    undo(c) {
      const { from, to } = c.rec;
      if (lst(to) && !lst(from)) renameGuarded(to, from, moveRoots(c.rec));
      else if (!(lst(from) && !lst(from).isSymbolicLink() && !lst(to))) throw new Error(`cannot move ${to} back to ${from}: ${lst(to) ? 'the old path is taken' : 'the folder is gone'}`); // already back is fine
    },
  },
  link: {
    do(c) { symlinkGuarded(c.rec.to, c.rec.from, moveRoots(c.rec)); },
    undo(c) { const l = lst(c.rec.from); if (l && l.isSymbolicLink()) removeLinkGuarded(c.rec.from, moveRoots(c.rec)); },
  },
  worktrees: {
    do(c) { repairAll(c.rec, c.env, c.rec.to); },
    undo() { /* runs after the move is back, see `after` */ },
    after(c) { if (lst(c.rec.from) && !lst(c.rec.from).isSymbolicLink()) repairAll(c.rec, c.env, c.rec.from); },
  },
  history: {
    do(c, data) {
      data.renamed = []; data.skipped = [];
      for (const it of c.rec.plan.history) {
        if (lst(path.join(it.projects, it.to))) { data.skipped.push(it); continue; }
        const e = { ...it, state: 'pending' };
        data.renamed.push(e); c.save(); // on the record BEFORE the rename: a crash in between leaves a trace to undo from
        if (c.hooks.beforeRename) c.hooks.beforeRename(it);
        renameGuarded(path.join(it.projects, it.from), path.join(it.projects, it.to), [it.projects]);
        e.state = 'renamed'; c.save();
      }
    },
    undo(c, data) {
      for (const it of [...(data.renamed || [])].reverse()) {
        const a = path.join(it.projects, it.to); const b = path.join(it.projects, it.from);
        if (lst(a) && !lst(b)) renameGuarded(a, b, [it.projects]);
        else if (lst(b) && !lst(a)) continue; // already back, or a pending item whose rename never ran
        else { c.warnings.push({ id: 'UNDO_HIST_SKIPPED', vars: { dir: it.projects, from: it.to } }); c.notRestored.push(path.join(it.projects, it.to)); }
      }
    },
  },
  claudejson: {
    do(c, data) {
      data.files = [];
      let n = 0;
      for (const it of c.rec.plan.claudeJson) {
        // Another assistant session outside the folder may write this same file at any time: read, merge, and look again just
        // before the swap; if it changed in between, merge again from the new content (3 tries), else give up and let the caller undo.
        let entry = null;
        for (let attempt = 1; ; attempt++) {
          const raw = fs.readFileSync(it.file);
          const obj = JSON.parse(raw.toString('utf8'));
          const keys = keyMap(obj, c.rec.from, c.rec.to);
          if (!keys.length) break;
          if (!entry) { entry = { file: it.file, backup: path.join(adoptDir(c.env), `${c.rec.id}.${n++}.claude.json.bak`), shaBefore: null, keys, shaAfter: null }; data.files.push(entry); }
          writeGuarded(entry.backup, raw, [adoptDir(c.env)], { mode: 0o600 });
          entry.shaBefore = sha(raw); entry.keys = keys; c.save();
          for (const k of keys) obj.projects[k.to] = JSON.parse(JSON.stringify(obj.projects[k.from]));
          const text = JSON.stringify(obj, null, raw.includes(0x0a) ? 2 : 0) + (raw[raw.length - 1] === 0x0a ? '\n' : '');
          if (c.hooks && c.hooks.beforeSwap) c.hooks.beforeSwap(it.file, attempt);
          if (sha(fs.readFileSync(it.file)) === entry.shaBefore) { writeGuarded(it.file, text, [path.dirname(it.file)]); entry.shaAfter = sha(fs.readFileSync(it.file)); c.save(); break; }
          if (attempt >= 3) throw new Error(`${it.file} keeps changing while it is being updated (another session is writing it)`);
        }
      }
    },
    undo(c, data) {
      for (const e of [...(data.files || [])].reverse()) {
        if (!e.shaAfter) continue; // the write never happened
        let now = null; try { now = sha(fs.readFileSync(e.file)); } catch {}
        if (now === e.shaAfter) writeGuarded(e.file, fs.readFileSync(e.backup), [path.dirname(e.file)]);
        else c.warnings.push({ id: 'UNDO_CJSON_CHANGED', vars: { file: e.file } });
      }
    },
  },
};
export const STEP_ORDER = ['move', 'worktrees', 'link', 'history', 'claudejson']; // repair BEFORE the link: while the old path still resolves git thinks nothing is broken and keeps the old pointers

function newContext(rec, env, file, hooks = {}) {
  const c = { rec, env, hooks, warnings: [], notRestored: [], file, save() { writeGuarded(file, `${JSON.stringify(rec, null, 2)}\n`, [adoptDir(env)]); } };
  return c;
}

/** Runs the undo of the given record entries, newest first; returns the steps that failed. */
function unwind(c, entries) {
  const failed = [];
  for (const e of [...entries].reverse()) {
    if (e.status === 'undone') continue;
    try { STEPS[e.name].undo(c, e.data || {}); e.status = 'undone'; } catch (x) { failed.push({ step: e.name, reason: x.message }); e.status = 'undo-failed'; }
    try { c.save(); } catch { /* the folder state matters more than the record */ }
  }
  for (const e of entries) if (e.name === 'worktrees' && STEPS.worktrees.after) {
    try { STEPS.worktrees.after(c); } catch (x) { failed.push({ step: 'worktrees', reason: x.message }); }
  }
  return failed;
}

/** Applies a plan. `hooks.before(step)` runs before each step (tests use it to fail one). Returns the record; throws AdoptError when refused or when a step failed and was unwound. */
export function applyPlan(plan, { env = process.env, hooks = {} } = {}) {
  if (plan.refusals.length) { const r = plan.refusals[0]; throw new AdoptError(r.id, EXIT.REFUSED, r.vars); }
  const id = stamp(new Date());
  const file = path.join(adoptDir(env), `${id}.json`);
  const rec = { schema: RECORD_SCHEMA, id, createdAt: new Date().toISOString(), state: 'running', from: plan.from, to: plan.to, plan: { repos: plan.repos, linked: plan.linked, history: plan.history, historySkipped: plan.historySkipped || [], historyUndecided: plan.historyUndecided || [], claudeJson: plan.claudeJson }, steps: [] };
  const c = newContext(rec, env, file, hooks);
  c.save();
  for (const name of STEP_ORDER) {
    const entry = { name, status: 'started', data: {} };
    try {
      rec.steps.push(entry); c.save(); // the step is on the record before it runs
      if (hooks.before) hooks.before(name);
      STEPS[name].do(c, entry.data);
      entry.status = 'done'; c.save();
    } catch (x) {
      if (!rec.steps.includes(entry)) rec.steps.push(entry);
      const failed = unwind(c, rec.steps);
      rec.state = failed.length ? 'failed-partial' : 'failed'; rec.error = { step: name, reason: x.message }; rec.unwindFailed = failed;
      try { c.save(); } catch {}
      const e = new AdoptError(failed.length ? 'FAILED_PARTIAL' : 'FAILED', EXIT.FAILED, { step: name, reason: x.message, what: failed.map((f) => f.step).join(', '), record: file });
      e.record = rec; e.file = file; throw e;
    }
  }
  rec.state = 'done'; c.save();
  const hist = rec.steps.find((x) => x.name === 'history');
  const notes = [
    ...[...(plan.historySkipped || []), ...((hist && hist.data.skipped) || [])].map((it) => ({ id: 'HIST_SKIPPED_NOW', vars: { dir: it.projects, from: it.from, to: it.to } })),
    ...(plan.historyUndecided || []).map((u) => ({ id: 'HIST_UNDECIDED', vars: { dir: u.projects, from: u.name } })),
  ];
  return { file, record: rec, notes };
}

// ---- undo -----------------------------------------------------------------------------------------------------------

export function loadRecord(arg, env = process.env) {
  const file = fs.existsSync(arg) ? path.resolve(arg) : path.join(adoptDir(env), arg.endsWith('.json') ? arg : `${arg}.json`);
  const rec = readJson(file);
  if (!rec || rec.schema !== RECORD_SCHEMA || !Array.isArray(rec.steps)) throw new AdoptError('UNDO_BAD_RECORD', EXIT.USAGE, { path: file });
  return { file, rec };
}

/** Checks an undo can run and lists its steps; with `dry` stops there. */
export function undoPlan(arg, env = process.env) {
  const { file, rec } = loadRecord(arg, env);
  if (rec.state === 'undone') throw new AdoptError('UNDO_ALREADY', EXIT.REFUSED);
  const moved = rec.steps.some((s) => s.name === 'move' && s.status !== 'undone');
  if (moved) {
    const l = lst(rec.from);
    const linkOk = rec.steps.some((s) => s.name === 'link' && s.status === 'done');
    if (linkOk && !(l && l.isSymbolicLink())) throw new AdoptError('UNDO_NOT_LINK', EXIT.REFUSED, { path: rec.from });
    if (!lst(rec.to)) throw new AdoptError('UNDO_DEST_MISSING', EXIT.REFUSED, { path: rec.to });
    const p = processesIn(rec.to);
    const pr = procRefusal(p, rec.to); if (pr) throw new AdoptError(pr.id, EXIT.REFUSED, pr.vars);
  }
  return { file, rec, steps: [...rec.steps].reverse().filter((s) => s.status !== 'undone').map((s) => s.name) };
}

export function applyUndo(arg, { env = process.env } = {}) {
  const { file, rec, steps } = undoPlan(arg, env);
  const c = newContext(rec, env, file);
  const failed = unwind(c, rec.steps);
  if (!failed.length && c.notRestored.length) {
    rec.state = 'undo-incomplete'; c.save();
    const e = new AdoptError('UNDO_INCOMPLETE', EXIT.FAILED, { what: c.notRestored.join('; '), record: file }); e.warnings = c.warnings; throw e;
  }
  if (failed.length) { rec.state = 'undo-failed'; c.save(); throw new AdoptError('FAILED_PARTIAL', EXIT.FAILED, { what: failed.map((f) => f.step).join(', '), record: file }); }
  rec.state = 'undone'; rec.undoneAt = new Date().toISOString(); c.save();
  return { file, record: rec, steps, warnings: c.warnings };
}
