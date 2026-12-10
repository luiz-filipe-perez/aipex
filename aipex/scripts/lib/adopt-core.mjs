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
  return r.stdout.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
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
    const external = list.slice(1).filter((w) => !within(w, from));
    if (external.length) repos.push({ repo: rel || '.', external, all: list.slice(1) });
  }
  return { repos, linked };
}

const configDirs = (env) => {
  const home = homeOf(env);
  try { return fs.readdirSync(home, { withFileTypes: true }).filter((n) => n.isDirectory() && n.name.startsWith('.claude')).map((n) => path.join(home, n.name)); } catch { return []; }
};

function cwdOfHistory(dir) {
  try {
    const f = fs.readdirSync(dir).find((n) => n.endsWith('.jsonl'));
    if (!f) return null;
    const fd = fs.openSync(path.join(dir, f), 'r');
    try {
      const b = Buffer.alloc(65536); const n = fs.readSync(fd, b, 0, b.length, 0);
      const m = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(b.toString('utf8', 0, n));
      return m ? JSON.parse(m[1]) : null;
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

function historyItems(from, to, env) {
  const encFrom = encodePath(from); const encTo = encodePath(to);
  const items = []; const skipped = [];
  for (const cfg of configDirs(env)) {
    const projects = path.join(cfg, 'projects');
    let names; try { names = fs.readdirSync(projects, { withFileTypes: true }).filter((n) => n.isDirectory()).map((n) => n.name); } catch { continue; }
    for (const name of names) {
      const exact = name === encFrom;
      if (!exact && !name.startsWith(`${encFrom}-`)) continue;
      if (!exact) { const cwd = cwdOfHistory(path.join(projects, name)); if (!cwd || !within(cwd, from) || cwd === from) continue; } // a sibling such as aipe-work-2 is not a subfolder
      const target = encTo + name.slice(encFrom.length);
      (lst(path.join(projects, target)) ? skipped : items).push({ projects, from: name, to: target });
    }
  }
  return { items, skipped };
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const keyMap = (obj, from, to) => Object.keys((obj && obj.projects) || {})
  .filter((k) => (k === from || k.startsWith(`${from}/`)) && !Object.hasOwn(obj.projects, to + k.slice(from.length)))
  .map((k) => ({ from: k, to: to + k.slice(from.length) }));

function claudeJsonItems(from, to, env) {
  const home = homeOf(env);
  const out = [];
  for (const file of [path.join(home, '.claude.json'), ...configDirs(env).map((d) => path.join(d, '.claude.json'))]) {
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

/** Everything `adopt` would do, read-only. Throws AdoptError for what makes a plan impossible; refusals that still allow showing the plan are in `refusals`. */
export function buildPlan({ folder, to, env = process.env, cwd = process.cwd() }) {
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
  if (isDir(destParent)) sameFs = fs.statSync(from).dev === fs.statSync(destParent).dev;
  if (isDir(destParent) && !sameFs) refusals.push({ id: 'CROSS_FS', vars: {} });
  const proc = processesIn(from);
  if (proc.list.length) refusals.push({ id: 'LIVE_PROCESS', vars: { n: proc.list.length, path: from, list: proc.list.map((p) => `${p.pid} ${p.cmd}`).join(', ') } });
  const { repos, linked } = repoItems(from, env);
  const hist = historyItems(from, target, env);
  return {
    from, to: target, sameFs, refusals, repos, linked,
    history: hist.items, historySkipped: hist.skipped,
    claudeJson: claudeJsonItems(from, target, env), references: referenceItems(from, env), processes: proc,
  };
}

// ---- applying -------------------------------------------------------------------------------------------------------

const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/Z$/, '').replace('T', '-');
export const adoptDir = (env) => userPath(env, 'adopt');
const moveRoots = (rec) => [path.dirname(rec.from), path.dirname(rec.to), rec.from, rec.to];

function repairAll(rec, env, base) {
  // `base` is where the folder is now. Repositories inside it that have external worktrees tell git where those worktrees are.
  const dirOf = (rel) => path.join(base, rel);
  const mapIn = (p) => (within(p, rec.from) ? path.join(base, path.relative(rec.from, p)) : within(p, rec.to) ? path.join(base, path.relative(rec.to, p)) : p);
  const checked = [];
  for (const r of rec.plan.repos) {
    const wts = r.all.map(mapIn).filter((w) => lst(w));
    const out = git(dirOf(r.repo), ['worktree', 'repair', ...wts], env);
    if (out.status !== 0) throw new Error(`git worktree repair failed in ${dirOf(r.repo)}: ${(out.stderr || '').trim()}`);
    for (const w of r.external.map(mapIn)) checked.push(w);
  }
  for (const l of rec.plan.linked) {
    const out = git(dirOf(l.repo), ['worktree', 'repair'], env);
    if (out.status !== 0) throw new Error(`git worktree repair failed in ${dirOf(l.repo)}: ${(out.stderr || '').trim()}`);
    checked.push(dirOf(l.repo));
  }
  for (const w of checked) {
    const s = git(w, ['status', '--porcelain'], env);
    if (s.status !== 0) throw new Error(`git status does not work in ${w}: ${(s.stderr || '').trim()}`);
  }
}

const STEPS = {
  move: {
    do(c) { renameGuarded(c.rec.from, c.rec.to, moveRoots(c.rec)); },
    undo(c) {
      const { from, to } = c.rec;
      if (lst(to) && !lst(from)) renameGuarded(to, from, moveRoots(c.rec));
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
        renameGuarded(path.join(it.projects, it.from), path.join(it.projects, it.to), [it.projects]);
        data.renamed.push(it); c.save();
      }
    },
    undo(c, data) {
      for (const it of [...(data.renamed || [])].reverse()) {
        if (lst(path.join(it.projects, it.to)) && !lst(path.join(it.projects, it.from))) renameGuarded(path.join(it.projects, it.to), path.join(it.projects, it.from), [it.projects]);
      }
    },
  },
  claudejson: {
    do(c, data) {
      data.files = [];
      let n = 0;
      for (const it of c.rec.plan.claudeJson) {
        const raw = fs.readFileSync(it.file);
        const obj = JSON.parse(raw.toString('utf8'));
        const keys = keyMap(obj, c.rec.from, c.rec.to);
        if (!keys.length) continue;
        const backup = path.join(adoptDir(c.env), `${c.rec.id}.${n++}.claude.json.bak`);
        writeGuarded(backup, raw, [adoptDir(c.env)], { mode: 0o600 });
        const entry = { file: it.file, backup, shaBefore: sha(raw), keys, shaAfter: null };
        data.files.push(entry); c.save();
        for (const k of keys) obj.projects[k.to] = JSON.parse(JSON.stringify(obj.projects[k.from]));
        const text = JSON.stringify(obj, null, raw.includes(0x0a) ? 2 : 0) + (raw[raw.length - 1] === 0x0a ? '\n' : '');
        writeGuarded(it.file, text, [path.dirname(it.file)]);
        entry.shaAfter = sha(fs.readFileSync(it.file)); c.save();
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
export const STEP_ORDER = ['move', 'link', 'worktrees', 'history', 'claudejson'];

function newContext(rec, env, file) {
  const c = { rec, env, warnings: [], file, save() { writeGuarded(file, `${JSON.stringify(rec, null, 2)}\n`, [adoptDir(env)]); } };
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
  const rec = { schema: RECORD_SCHEMA, id, createdAt: new Date().toISOString(), state: 'running', from: plan.from, to: plan.to, plan: { repos: plan.repos, linked: plan.linked, history: plan.history, claudeJson: plan.claudeJson }, steps: [] };
  const c = newContext(rec, env, file);
  c.save();
  for (const name of STEP_ORDER) {
    const entry = { name, status: 'started', data: {} };
    try {
      if (hooks.before) hooks.before(name);
      rec.steps.push(entry); c.save();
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
  return { file, record: rec };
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
    if (p.list.length) throw new AdoptError('LIVE_PROCESS', EXIT.REFUSED, { n: p.list.length, path: rec.to, list: p.list.map((x) => `${x.pid} ${x.cmd}`).join(', ') });
  }
  return { file, rec, steps: [...rec.steps].reverse().filter((s) => s.status !== 'undone').map((s) => s.name) };
}

export function applyUndo(arg, { env = process.env } = {}) {
  const { file, rec, steps } = undoPlan(arg, env);
  const c = newContext(rec, env, file);
  const failed = unwind(c, rec.steps);
  if (failed.length) { rec.state = 'undo-failed'; c.save(); throw new AdoptError('FAILED_PARTIAL', EXIT.FAILED, { what: failed.map((f) => f.step).join(', '), record: file }); }
  rec.state = 'undone'; rec.undoneAt = new Date().toISOString(); c.save();
  return { file, record: rec, steps, warnings: c.warnings };
}
