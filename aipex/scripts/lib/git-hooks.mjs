// Spec 047 §hooks: `aipex git hooks enable --local | status | restore`. Writes only AIPEx-owned files under <git-dir>/aipex-hooks and one
// record in the worktree's git dir, and sets only the LOCAL (or per-worktree) core.hooksPath. Never ~/.config/git, never a global hook.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inside, runtimeShell, runtimeDir } from './paths.mjs';
import { writeGuarded, removeGuarded, removeEmptyDir, readRegularIn, acquireLock } from './safe-fs.mjs';
import { SH_BEGIN } from './blocks.mjs';
import { recordGuardPin } from './runtime-pins.mjs';
import { gitText } from './git-i18n.mjs';
import { lang } from './common-i18n.mjs';

export const HOOKS_DIR = 'aipex-hooks'; // inside the git dir, so `git clean` and `git add -A` never see it
const LEGACY_DIR = '.githooks'; // where round 2 put it (inside the working tree); `enable` moves it
const SKIP_MARK = 'installer-skipped';
const RECORD = 'aipex-hooks.json';
const MARK = '# aipex:git-hook v1';
const CHECKED = ['pre-commit', 'commit-msg', 'pre-push'];
export const KNOWN_HOOKS = ['applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-auto-gc', 'post-rewrite', 'sendemail-validate', 'fsmonitor-watchman', 'post-index-change', 'reference-transaction', 'push-to-checkout', 'proc-receive', 'pre-receive', 'update', 'post-receive', 'post-update'];
const SAFE_REL = /^[A-Za-z0-9._\/-]+$/;
const MAX_HOOK = 1 << 20;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const here = path.dirname(fileURLToPath(import.meta.url));
const version = () => JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'package.json'), 'utf8')).version;

class Refuse extends Error { constructor(id, vars = {}) { super(id); this.id = id; this.vars = vars; } }

function git(cwd, args, { ok = false } = {}) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r?\n$/, ''); } catch (e) { if (ok) return null; throw e; }
}
const gitOpt = (cwd, args) => git(cwd, args, { ok: true });

/** Everything enable/status/restore need to know about the repository. */
function inspect(ws) {
  const top = gitOpt(ws, ['rev-parse', '--show-toplevel']);
  if (top === null) throw new Refuse('NOT_GIT');
  const gitDir = path.resolve(top, git(top, ['rev-parse', '--git-dir']));
  const common = path.resolve(top, git(top, ['rev-parse', '--git-common-dir']));
  const wtLines = (gitOpt(top, ['worktree', 'list', '--porcelain']) || '').split('\n').filter((x) => x.startsWith('worktree '));
  const perWt = gitOpt(top, ['config', '--local', '--bool', '--get', 'extensions.worktreeConfig']) === 'true';
  return { top, gitDir, common, worktrees: Math.max(1, wtLines.length), perWt, scope: perWt ? '--worktree' : '--local', roots: [top, gitDir, common] };
}

function hooksPathValues(top) {
  const out = gitOpt(top, ['config', '--show-scope', '--get-regexp', '^core\\.hookspath$']) || '';
  return out.split('\n').filter(Boolean).map((l) => { const m = /^(\w+)\s+\S+\s+(.*)$/.exec(l); return m ? { scope: m[1], value: m[2] } : null; }).filter(Boolean);
}

/** What core.hooksPath is set to. Per-worktree config keeps the short relative path; the shared config uses the absolute path so a worktree added later still finds the hooks. */
/** The folder core.hooksPath points at: always absolute. Shared config: <common git dir>/aipex-hooks; per-worktree config: <this worktree's git dir>/aipex-hooks, so worktrees with different previous hooks never share files. */
const muxDir = (info) => path.join(info.perWt ? info.gitDir : info.common, HOOKS_DIR);
const ownValue = muxDir;
const legacyDir = (info) => path.join(info.top, LEGACY_DIR);
const recDir = (info, rec) => (rec && rec.layout === 2 ? muxDir(info) : legacyDir(info));
const hooksLock = (info) => path.join(info.common, `${HOOKS_DIR}.lock`);

/** Runs fn under the hooks lock of this repository (two enables at once never interleave); null when the lock stays taken. */
function underLock(info, fn) {
  let release = null;
  try { release = acquireLock(hooksLock(info), info.roots); } catch { release = null; }
  if (!release) return null;
  try { return fn(); } finally { release(); }
}
const lockFile = (info) => (info.perWt ? path.join(info.gitDir, 'config.worktree.lock') : path.join(info.common, 'config.lock'));

const manualLine = (rt) => `node "${runtimeShell(rt)}/scripts/git.mjs" hook pre-commit || exit $?`;

/** Safe-read check of one existing hook; returns {name, rel|'githooks', content} or throws a Refuse. */
function readChainFile(file, roots) {
  let st;
  try { st = fs.lstatSync(file); } catch { return null; }
  if (!st.isFile() || st.size > MAX_HOOK) throw new Refuse('CHAIN_UNREADABLE', { file: path.basename(file) });
  let raw;
  try {
    const real = fs.realpathSync(file);
    if (!roots.some((r) => inside(real, fs.realpathSync(r)))) throw new Error('outside');
    raw = readRegularIn(file, path.dirname(file), { maxBytes: MAX_HOOK, raw: true });
  } catch { throw new Refuse('CHAIN_UNREADABLE', { file: path.basename(file) }); }
  const text = raw.toString('utf8');
  if (raw.includes(0)) throw new Refuse('CHAIN_AMBIGUOUS', { file: path.basename(file) });
  const m = /^#!\s*(\/\S+)(?:\s+(\S+))?/.exec(text);
  if (!m) throw new Refuse('CHAIN_AMBIGUOUS', { file: path.basename(file) });
  // Windows has no exec bit and git runs every hook file there, so each one is chained.
  return { executable: process.platform === 'win32' || Boolean(st.mode & 0o111), text };
}

/** The hooks of the folder git uses today, as chain targets: { name -> expr } where expr is the shell form of the file's place. */
function planChain(info) {
  // the EFFECTIVE value of the repository's own scopes (worktree overrides local), and the scope it came from
  const own = hooksPathValues(info.top).filter((x) => x.scope === 'local' || x.scope === 'worktree').pop();
  const prevLocal = own ? own.value : null;
  const prevScope = own ? own.scope : null;
  let prevDir; let kind; let rel = null;
  if (prevLocal === null) { prevDir = path.join(info.common, 'hooks'); kind = 'common'; }
  else {
    if (!prevLocal || prevLocal.startsWith('~')) throw new Refuse('EXTERNAL_PATH', { dir: prevLocal });
    prevDir = path.resolve(info.top, prevLocal);
    const real = (() => { try { return fs.realpathSync(prevDir); } catch { return prevDir; } })();
    if (!inside(prevDir, info.top) || !inside(real, fs.realpathSync(info.top))) throw new Refuse('EXTERNAL_PATH', { dir: prevDir });
    rel = path.relative(info.top, prevDir).split(path.sep).join('/');
    if (!SAFE_REL.test(rel)) throw new Refuse('BAD_PATH', { file: rel });
    kind = 'repo';
  }
  if (prevDir === legacyDir(info) || prevDir === muxDir(info)) throw new Refuse('FOREIGN_FILE', { file: path.basename(prevDir) });
  const chain = {};
  let names = [];
  try { names = fs.readdirSync(prevDir); } catch { /* no folder: nothing to chain */ }
  for (const name of names.filter((n) => KNOWN_HOOKS.includes(n))) {
    const f = readChainFile(path.join(prevDir, name), kind === 'common' ? [info.common] : [info.top]);
    if (f && f.executable) chain[name] = kind === 'common' ? { kind, rel: `hooks/${name}` } : { kind, rel: `${rel}/${name}` };
  }
  return { prevLocal, prevScope, prevDir, chain };
}

const expr = (c) => (c.kind === 'common'
  ? `"$(cd "$(git rev-parse --git-common-dir)" && pwd)/${c.rel}"`
  : `"$(git rev-parse --show-toplevel)/${c.rel}"`);

/** The text of one AIPEx-owned hook. Checked hooks run the AIPEx runner first, then the previous hook. */
export function hookScript(name, chain, rt) {
  const L = ['#!/bin/sh', `${MARK} ${name} (owned by AIPEx; \`aipex git hooks restore\` removes it)`];
  const run = chain ? `p=${expr(chain)}` : null;
  if (CHECKED.includes(name)) {
    const stdin = name === 'pre-push';
    if (stdin) L.push('t=$(mktemp) || exit 1', 'trap \'rm -f "$t"\' EXIT', 'cat > "$t"');
    L.push(`g="${runtimeShell(rt)}/scripts/git.mjs"`,
      `if [ -f "$g" ]; then node "$g" hook ${name} "$@"${stdin ? ' < "$t"' : ''} || exit $?; else echo "aipex: git hook runner not found, checks skipped" >&2; fi`);
    if (run) L.push(run, `if [ -f "$p" ] && [ -x "$p" ]; then "$p" "$@"${stdin ? ' < "$t"' : ''} || exit $?; fi`);
    L.push('exit 0');
  } else {
    L.push(run, 'if [ -f "$p" ] && [ -x "$p" ]; then exec "$p" "$@"; fi', 'exit 0');
  }
  return `${L.join('\n')}\n`;
}

/**
 * The folder core.hooksPath points at when it is an AIPEx-owned multiplexer (its pre-commit carries the AIPEx mark), else null.
 * The installer uses this to skip its own pre-commit block: the multiplexer already runs the pair guard first (spec 047 R11).
 */
export function aipexHooksActive(ws) {
  try {
    const top = gitOpt(ws, ['rev-parse', '--show-toplevel']);
    if (top === null) return null;
    const own = hooksPathValues(top).filter((x) => x.scope === 'local' || x.scope === 'worktree').pop();
    if (!own) return null;
    const dir = path.resolve(top, own.value);
    return isOurs(path.join(dir, 'pre-commit')) ? dir : null;
  } catch { return null; }
}

/**
 * For the installer: true (after saying so in one line) when the AIPEx multiplexer already runs the pair guard, so no block is written into its hook.
 * Unless `dry`, it leaves a marker next to the multiplexer so `restore` knows the guard now needs the installer's block again.
 */
export function muxCoversInstaller(ws, log = console.log, env = process.env, dry = false) {
  const dir = aipexHooksActive(ws);
  if (!dir) return false;
  log(v('INSTALL_SKIP', { dir: path.relative(ws, dir) || dir }, lang(env)));
  if (!dry) { try { writeGuarded(path.join(dir, SKIP_MARK), 'the installer skipped its pre-commit block because this multiplexer runs the pair guard\n', inspect(ws).roots); } catch { /* the marker only improves the restore warning */ } }
  return true;
}

/** For `aipex --uninstall`: the user took AIPEx out on purpose, so the "installer skipped its block" marker goes away and `restore` has nothing to warn about. */
export function clearInstallerSkip(ws) {
  const dir = aipexHooksActive(ws);
  if (!dir) return;
  try { removeGuarded(path.join(dir, SKIP_MARK), inspect(ws).roots); } catch { /* none */ }
}

const readRecord = (info) => { try { const r = JSON.parse(fs.readFileSync(path.join(info.gitDir, RECORD), 'utf8')); return r && r.schema === 'aipex/git-hooks/1' ? r : null; } catch { return null; } };
const isOurs = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n')[1]?.startsWith(MARK); } catch { return false; } };

/** Pure plan: what enable would do. Throws Refuse. */
export function planEnable(ws, info = inspect(ws)) {
  const rt = version();
  const vals = hooksPathValues(info.top);
  const own = vals.filter((x) => x.scope === 'local' || x.scope === 'worktree');
  const outside = vals.find((x) => x.scope !== 'local' && x.scope !== 'worktree');
  if (outside && !own.length) throw new Refuse('GLOBAL_PATH', { scope: outside.scope });
  const rec = readRecord(info);
  const want = ownValue(info);
  const recValue = rec ? (rec.value || LEGACY_DIR) : null;
  // a setup from round 2 (files in the working tree) or one whose repository was moved (absolute value of the old place) is moved to where it belongs now
  const migrate = Boolean(rec) && (rec.layout !== 2 || recValue !== want);
  if (rec) {
    if (!own.length || own[own.length - 1].value !== recValue) throw new Refuse('STATE_MISMATCH');
  } else if (info.worktrees > 1 && !info.perWt) throw new Refuse('SHARED_CONFIG', { n: info.worktrees });
  let previous; let chain;
  if (rec) { previous = rec.previous; chain = rec.chainPlan; }
  else {
    const p = planChain(info);
    previous = { hooksPath: p.prevLocal, scope: p.prevScope }; chain = p.chain;
  }
  const dir = muxDir(info);
  let dst = null; try { dst = fs.lstatSync(dir); } catch { /* new */ }
  if (dst && !dst.isDirectory()) throw new Refuse('FOREIGN_FILE', { file: HOOKS_DIR }); // a file or a symlink: nothing may be written through it
  if (!rec || migrate) {
    let locked = false; try { fs.lstatSync(lockFile(info)); locked = true; } catch { /* free */ }
    if (locked) throw new Refuse('CONFIG_LOCKED');
  }
  const names = [...new Set([...CHECKED, ...Object.keys(chain)])].sort();
  const files = names.map((name) => ({ name, file: path.join(dir, name), content: hookScript(name, chain[name] || null, rt) }));
  for (const f of files) {
    let st = null; try { st = fs.lstatSync(f.file); } catch { /* new */ }
    if (st && (!st.isFile() || !isOurs(f.file))) throw new Refuse('FOREIGN_FILE', { file: `${HOOKS_DIR}/${f.name}` });
  }
  if (!rec || migrate) { // any other hook-named file in the folder would turn active the moment core.hooksPath points here
    let present = []; try { present = fs.readdirSync(dir); } catch { /* none */ }
    for (const n of present) if (KNOWN_HOOKS.includes(n) && !names.includes(n)) throw new Refuse('FOREIGN_FILE', { file: `${HOOKS_DIR}/${n}` });
  }
  const from = !migrate ? null : (rec.layout === 2 ? { value: recValue } : { value: recValue, dir: LEGACY_DIR, dirCreated: rec.dirCreated, files: rec.files });
  return { info, rt, previous, chain, files, wtCfgExisted: fs.existsSync(path.join(info.gitDir, 'config.worktree')), dirExisted: rec && rec.layout === 2 ? rec.dirCreated === false : fs.existsSync(dir), rec, migrate, from, want };
}

const v = (id, vars, l) => gitText(id, vars, l);
const prevText = (p, l) => (p.hooksPath === null ? v('NONE_PREV', {}, l) : p.hooksPath);

/** Removes the files AIPEx wrote into `dir` (those still byte-equal to what it wrote) and the marker; the folder goes too when AIPEx made it and it is empty. */
function cleanDir(info, dir, files, created, log, l) {
  for (const [name, h] of Object.entries(files || {})) {
    const f = path.join(dir, name);
    let body = null; try { body = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (sha(body) === h) removeGuarded(f, info.roots); else log(v('RESTORE_KEPT', { file: `${path.basename(dir)}/${name}` }, l));
  }
  try { removeGuarded(path.join(dir, SKIP_MARK), info.roots); } catch { /* none */ }
  if (created) removeEmptyDir(dir, info.roots);
}

export function enable(ws, { dry = false, env = process.env, log = console.log } = {}) {
  const l = lang(env);
  let info;
  try { info = inspect(ws); } catch (e) { if (!(e instanceof Refuse)) throw e; log(v(e.id, e.vars, l)); return 3; }
  if (dry) return enableIn(ws, info, { dry, env, log });
  const code = underLock(info, () => enableIn(ws, info, { dry, env, log }));
  if (code === null) { log(v('HOOKS_BUSY', {}, l)); return 3; }
  return code;
}

function enableIn(ws, info0, { dry, env, log }) {
  const l = lang(env);
  let plan;
  try { plan = planEnable(ws, info0); } catch (e) {
    if (!(e instanceof Refuse)) throw e;
    log(v(e.id, e.vars, l));
    log(v('MANUAL', {}, l)); log(`  ${manualLine(version())}`);
    return 3;
  }
  const { info, rt, previous, chain, files, rec, migrate, from, want } = plan;
  const value = want;
  const todo = files.filter((f) => { try { return fs.readFileSync(f.file, 'utf8') !== f.content; } catch { return true; } });
  if (rec && !migrate && !todo.length) { log(v('ALREADY', {}, l)); return 0; }
  const d = dry ? '[dry-run] ' : '';
  log(v('PLAN_HEAD', { dry: d, path: value }, l));
  log(v('PLAN_PREV', { prev: prevText(previous, l) }, l));
  if (migrate) log(v('PLAN_MOVE', { from: from.value, to: value }, l));
  for (const f of files) log(v('PLAN_FILE', { verb: todo.includes(f) ? 'write' : 'keep', file: `${HOOKS_DIR}/${f.name}`, what: chain[f.name] ? `chains ${chain[f.name].rel}` : 'AIPEx checks' }, l));
  if (dry) return 0;
  const record = { schema: 'aipex/git-hooks/1', layout: 2, previous, chainPlan: chain, dirCreated: !plan.dirExisted, scope: rec ? (rec.scope || info.scope) : info.scope, value, wtConfigCreated: rec ? Boolean(rec.wtConfigCreated) : info.perWt && !plan.wtCfgExisted, files: Object.fromEntries(files.map((f) => [f.name, sha(f.content)])) };
  if (migrate) record.from = from; // what the move still has to clean up; a crash in the middle stays recoverable by `restore` or by enabling again
  // Intent first: the record is written before core.hooksPath moves, so a crash in between is always recoverable by `restore`.
  try {
    writeGuarded(path.join(info.gitDir, RECORD), `${JSON.stringify(record, null, 2)}\n`, info.roots);
    for (const f of todo) writeGuarded(f.file, f.content, info.roots, { mode: 0o755 });
    try { recordGuardPin(rt, { env }); } catch { /* a pin that cannot be written never blocks the enable */ }
    git(info.top, ['config', record.scope, 'core.hooksPath', value]);
    if (migrate) {
      try { if (fs.lstatSync(path.join(legacyDir(info), SKIP_MARK)).isFile()) writeGuarded(path.join(muxDir(info), SKIP_MARK), 'moved\n', info.roots); } catch { /* no marker */ }
      if (from.files) cleanDir(info, legacyDir(info), from.files, from.dirCreated, log, l);
      delete record.from;
      writeGuarded(path.join(info.gitDir, RECORD), `${JSON.stringify(record, null, 2)}\n`, info.roots);
    }
  } catch {
    if (!rec) restoreIn(ws, info, { env, log: () => {} }); // undo whatever the failed run already wrote
    log(v(rec ? 'MOVE_FAILED' : 'WRITE_FAILED', {}, l));
    return 3;
  }
  log(v(migrate ? 'MOVED' : 'WROTE', { path: value }, l));
  return 0;
}

export function restore(ws, { env = process.env, log = console.log } = {}) {
  const l = lang(env);
  let info;
  try { info = inspect(ws); } catch (e) { if (!(e instanceof Refuse)) throw e; log(v(e.id, e.vars, l)); return 3; }
  const code = underLock(info, () => restoreIn(ws, info, { env, log }));
  if (code === null) { log(v('HOOKS_BUSY', {}, l)); return 3; }
  return code;
}

function restoreIn(ws, info, { env, log }) {
  const l = lang(env);
  const rec = readRecord(info);
  if (!rec) {
    const eff = aipexHooksActive(info.top);
    log(v(eff ? 'RESTORE_ELSEWHERE' : 'RESTORE_NONE', { dir: eff || '' }, l));
    return 0;
  }
  const sc = rec.scope || info.scope;
  const value = rec.value || LEGACY_DIR;
  const mine = [value, rec.from && rec.from.value].filter((x) => x !== undefined && x !== null);
  const cur = gitOpt(info.top, ['config', sc, '--get', 'core.hooksPath']);
  const prev = rec.previous.hooksPath;
  // the previous value goes back only when it lived in the scope AIPEx wrote to; a value from the other scope (local under --worktree) is simply uncovered again
  const sameScope = prev !== null && (rec.previous.scope === undefined || rec.previous.scope === (sc === '--worktree' ? 'worktree' : 'local'));
  if (mine.includes(cur)) {
    if (sameScope) git(info.top, ['config', sc, 'core.hooksPath', prev]);
    else git(info.top, ['config', sc, '--unset', 'core.hooksPath']);
  } else if (cur !== (sameScope ? prev : null)) log(v('RESTORE_CFG_KEPT', {}, l));
  if (rec.wtConfigCreated) { const cw = path.join(info.gitDir, 'config.worktree'); try { if (fs.readFileSync(cw, 'utf8').trim() === '') removeGuarded(cw, info.roots); } catch { /* gone or not ours */ } }
  // the marker the installer left says it skipped its pre-commit block because this multiplexer covered the pair guard
  const skipped = [recDir(info, rec), legacyDir(info), muxDir(info)].some((d) => { try { return fs.lstatSync(path.join(d, SKIP_MARK)).isFile(); } catch { return false; } });
  cleanDir(info, recDir(info, rec), rec.files, rec.dirCreated, log, l);
  if (rec.from && rec.from.files) cleanDir(info, legacyDir(info), rec.from.files, rec.from.dirCreated, log, l);
  removeGuarded(path.join(info.gitDir, RECORD), info.roots);
  log(v('RESTORED', { prev: prevText(rec.previous, l) }, l));
  if (skipped) {
    const back = rec.previous.hooksPath === null ? path.join(info.common, 'hooks') : path.resolve(info.top, rec.previous.hooksPath);
    let text = ''; try { text = fs.readFileSync(path.join(back, 'pre-commit'), 'utf8'); } catch { /* none */ }
    if (!text.includes(SH_BEGIN)) { log(v('GUARD_LOST', { dir: info.top }, l)); return 4; }
  }
  return 0;
}

export function status(ws, { env = process.env, log = console.log, json = false } = {}) {
  const l = lang(env);
  let info;
  try { info = inspect(ws); } catch (e) { if (!(e instanceof Refuse)) throw e; log(v(e.id, e.vars, l)); return 3; }
  const rec = readRecord(info);
  const cur = gitOpt(info.top, ['config', rec?.scope || info.scope, '--get', 'core.hooksPath']);
  const value = rec ? (rec.value || LEGACY_DIR) : LEGACY_DIR;
  const runner = `${runtimeShell(version())}/scripts/git.mjs`;
  const dir = recDir(info, rec);
  const hooks = rec ? Object.entries(rec.files).map(([name, h]) => {
    let state = 'ok'; try { if (sha(fs.readFileSync(path.join(dir, name), 'utf8')) !== h) state = 'edited'; } catch { state = 'missing'; }
    return { name, state, chain: rec.chainPlan[name]?.rel || null };
  }) : [];
  // STOPPED: git is told to read hooks from a place that is not where AIPEx keeps them now (the repository was moved), or from a folder that is gone
  const stopped = Boolean(rec) && (!fs.existsSync(path.join(path.resolve(info.top, cur ?? value), 'pre-commit')) || (rec.layout === 2 && cur === rec.value && rec.value !== muxDir(info)));
  const unrecorded = rec ? CHECKED.filter((n) => !Object.prototype.hasOwnProperty.call(rec.files, n)) : [];
  if (json) { log(JSON.stringify({ enabled: Boolean(rec), hooksPath: cur, previous: rec ? rec.previous.hooksPath : null, drift: Boolean(rec) && cur !== value, stopped, hooks, ...(unrecorded.length ? { unrecorded } : {}) }, null, 2)); return 0; }
  if (!rec) {
    const eff = aipexHooksActive(info.top);
    if (eff) { log(v('ST_SHARED', { dir: eff }, l)); return 0; }
    const own = hooksPathValues(info.top).filter((x) => x.scope === 'local' || x.scope === 'worktree').pop();
    if (own && [HOOKS_DIR, LEGACY_DIR].includes(path.basename(own.value)) && !fs.existsSync(path.resolve(info.top, own.value))) { log(v('ST_NOHOOKS', { dir: own.value }, l)); return 0; }
    log(v('ST_OFF', {}, l)); return 0;
  }
  log(v('ST_ON', { path: cur ?? '-', prev: prevText(rec.previous, l) }, l));
  for (const h of hooks) log(v('ST_HOOK', { name: h.name, state: v(`ST_${h.state.toUpperCase()}`, {}, l), chain: h.chain ? v('ST_CHAIN', { to: h.chain }, l) : '' }, l));
  for (const name of unrecorded) log(v('ST_HOOK_UNRECORDED', { name }, l));
  if (cur !== value) log(v('ST_DRIFT', {}, l));
  if (stopped) log(v('ST_NOHOOKS', { dir: cur ?? value }, l));
  else if (rec.layout !== 2) log(v('ST_LEGACY', {}, l));
  if (!fs.existsSync(path.join(runtimeDir(env, version()), 'scripts', 'git.mjs'))) log(v('ST_NORUN', { path: runner }, l));
  return 0;
}
