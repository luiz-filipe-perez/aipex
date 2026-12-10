// Spec 047 §hooks: `aipex git hooks enable --local | status | restore`. Writes only AIPEx-owned files under <repo>/.githooks and one
// record in the worktree's git dir, and sets only the LOCAL (or per-worktree) core.hooksPath. Never ~/.config/git, never a global hook.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inside, runtimeShell } from './paths.mjs';
import { writeGuarded, removeGuarded, removeEmptyDir, readRegularIn } from './safe-fs.mjs';
import { recordGuardPin } from './runtime-pins.mjs';
import { gitText } from './git-i18n.mjs';
import { lang } from './common-i18n.mjs';

export const HOOKS_DIR = '.githooks';
const RECORD = 'aipex-hooks.json';
const MARK = '# aipex:git-hook v1';
const CHECKED = ['pre-commit', 'pre-push'];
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
  return { executable: Boolean(st.mode & 0o111), text };
}

/** The hooks of the folder git uses today, as chain targets: { name -> expr } where expr is the shell form of the file's place. */
function planChain(info) {
  const prevLocal = gitOpt(info.top, ['config', info.scope, '--get', 'core.hooksPath']);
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
  if (prevDir === path.join(info.top, HOOKS_DIR)) throw new Refuse('FOREIGN_FILE', { file: HOOKS_DIR });
  const chain = {};
  let names = [];
  try { names = fs.readdirSync(prevDir); } catch { /* no folder: nothing to chain */ }
  for (const name of names.filter((n) => KNOWN_HOOKS.includes(n))) {
    const f = readChainFile(path.join(prevDir, name), kind === 'common' ? [info.common] : [info.top]);
    if (f && f.executable) chain[name] = kind === 'common' ? { kind, rel: `hooks/${name}` } : { kind, rel: `${rel}/${name}` };
  }
  return { prevLocal, prevDir, chain };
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

const readRecord = (info) => { try { const r = JSON.parse(fs.readFileSync(path.join(info.gitDir, RECORD), 'utf8')); return r && r.schema === 'aipex/git-hooks/1' ? r : null; } catch { return null; } };
const isOurs = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n')[1]?.startsWith(MARK); } catch { return false; } };

/** Pure plan: what enable would do. Throws Refuse. */
export function planEnable(ws) {
  const info = inspect(ws);
  const rt = version();
  const vals = hooksPathValues(info.top);
  const own = vals.filter((v) => v.scope === 'local' || v.scope === 'worktree');
  const outside = vals.find((v) => v.scope !== 'local' && v.scope !== 'worktree');
  if (outside && !own.length) throw new Refuse('GLOBAL_PATH', { scope: outside.scope });
  const rec = readRecord(info);
  const ours = HOOKS_DIR;
  if (rec) {
    if (own.length !== 1 || own[0].value !== ours) throw new Refuse('STATE_MISMATCH');
  } else if (info.worktrees > 1 && !info.perWt) throw new Refuse('SHARED_CONFIG', { n: info.worktrees });
  let previous; let chain;
  if (rec) { previous = rec.previous; chain = rec.chainPlan; }
  else {
    const p = planChain(info);
    previous = { hooksPath: p.prevLocal }; chain = p.chain;
  }
  const dir = path.join(info.top, HOOKS_DIR);
  const names = [...new Set([...CHECKED, ...Object.keys(chain)])].sort();
  const files = names.map((name) => ({ name, file: path.join(dir, name), content: hookScript(name, chain[name] || null, rt) }));
  for (const f of files) {
    let st = null; try { st = fs.lstatSync(f.file); } catch { /* new */ }
    if (st && (!st.isFile() || !isOurs(f.file))) throw new Refuse('FOREIGN_FILE', { file: `${HOOKS_DIR}/${f.name}` });
  }
  if (!rec) { // any other hook-named file in the folder would turn active the moment core.hooksPath points here
    let present = []; try { present = fs.readdirSync(dir); } catch { /* none */ }
    for (const n of present) if (KNOWN_HOOKS.includes(n) && !names.includes(n)) throw new Refuse('FOREIGN_FILE', { file: `${HOOKS_DIR}/${n}` });
  }
  return { info, rt, previous, chain, files, dirExisted: rec ? rec.dirCreated === false : fs.existsSync(dir), rec };
}

const v = (id, vars, l) => gitText(id, vars, l);
const prevText = (p, l) => (p.hooksPath === null ? v('NONE_PREV', {}, l) : p.hooksPath);

export function enable(ws, { dry = false, env = process.env, log = console.log } = {}) {
  const l = lang(env);
  let plan;
  try { plan = planEnable(ws); } catch (e) {
    if (!(e instanceof Refuse)) throw e;
    log(v(e.id, e.vars, l));
    log(v('MANUAL', {}, l)); log(`  ${manualLine(version())}`);
    return 3;
  }
  const { info, rt, previous, chain, files, rec } = plan;
  const todo = files.filter((f) => { try { return fs.readFileSync(f.file, 'utf8') !== f.content; } catch { return true; } });
  if (rec && !todo.length) { log(v('ALREADY', {}, l)); return 0; }
  const d = dry ? '[dry-run] ' : '';
  log(v('PLAN_HEAD', { dry: d, path: HOOKS_DIR }, l));
  log(v('PLAN_PREV', { prev: prevText(previous, l) }, l));
  for (const f of files) log(v('PLAN_FILE', { verb: todo.includes(f) ? 'write' : 'keep', file: `${HOOKS_DIR}/${f.name}`, what: chain[f.name] ? `chains ${chain[f.name].rel}` : 'AIPEx checks' }, l));
  if (dry) return 0;
  const record = { schema: 'aipex/git-hooks/1', previous, chainPlan: chain, dirCreated: !plan.dirExisted, scope: info.scope, files: Object.fromEntries(files.map((f) => [f.name, sha(f.content)])) };
  // Intent first: the record is written before core.hooksPath moves, so a crash in between is always recoverable by `restore`.
  writeGuarded(path.join(info.gitDir, RECORD), `${JSON.stringify(record, null, 2)}\n`, info.roots);
  for (const f of todo) writeGuarded(f.file, f.content, info.roots, { mode: 0o755 });
  try { recordGuardPin(rt, { env }); } catch { /* a pin that cannot be written never blocks the enable */ }
  git(info.top, ['config', info.scope, 'core.hooksPath', HOOKS_DIR]);
  log(v('WROTE', { path: HOOKS_DIR }, l));
  return 0;
}

export function restore(ws, { env = process.env, log = console.log } = {}) {
  const l = lang(env);
  let info;
  try { info = inspect(ws); } catch (e) { if (!(e instanceof Refuse)) throw e; log(v(e.id, e.vars, l)); return 3; }
  const rec = readRecord(info);
  if (!rec) { log(v('RESTORE_NONE', {}, l)); return 0; }
  const cur = gitOpt(info.top, ['config', rec.scope || info.scope, '--get', 'core.hooksPath']);
  const prev = rec.previous.hooksPath;
  if (cur === HOOKS_DIR) {
    if (prev === null) git(info.top, ['config', rec.scope || info.scope, '--unset', 'core.hooksPath']);
    else git(info.top, ['config', rec.scope || info.scope, 'core.hooksPath', prev]);
  } else if (cur !== prev) log(v('RESTORE_CFG_KEPT', {}, l));
  const dir = path.join(info.top, HOOKS_DIR);
  for (const [name, h] of Object.entries(rec.files)) {
    const f = path.join(dir, name);
    let body = null; try { body = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (sha(body) === h) removeGuarded(f, info.roots); else log(v('RESTORE_KEPT', { file: `${HOOKS_DIR}/${name}` }, l));
  }
  if (rec.dirCreated) removeEmptyDir(dir, info.roots);
  removeGuarded(path.join(info.gitDir, RECORD), info.roots);
  log(v('RESTORED', { prev: prevText(rec.previous, l) }, l));
  return 0;
}

export function status(ws, { env = process.env, log = console.log, json = false } = {}) {
  const l = lang(env);
  let info;
  try { info = inspect(ws); } catch (e) { if (!(e instanceof Refuse)) throw e; log(v(e.id, e.vars, l)); return 3; }
  const rec = readRecord(info);
  const cur = gitOpt(info.top, ['config', rec?.scope || info.scope, '--get', 'core.hooksPath']);
  const runner = `${runtimeShell(version())}/scripts/git.mjs`;
  const hooks = rec ? Object.entries(rec.files).map(([name, h]) => {
    let state = 'ok'; try { if (sha(fs.readFileSync(path.join(info.top, HOOKS_DIR, name), 'utf8')) !== h) state = 'edited'; } catch { state = 'missing'; }
    return { name, state, chain: rec.chainPlan[name]?.rel || null };
  }) : [];
  if (json) { log(JSON.stringify({ enabled: Boolean(rec), hooksPath: cur, previous: rec ? rec.previous.hooksPath : null, drift: Boolean(rec) && cur !== HOOKS_DIR, hooks }, null, 2)); return 0; }
  if (!rec) { log(v('ST_OFF', {}, l)); return 0; }
  log(v('ST_ON', { path: cur ?? '-', prev: prevText(rec.previous, l) }, l));
  for (const h of hooks) log(v('ST_HOOK', { name: h.name, state: v(`ST_${h.state.toUpperCase()}`, {}, l), chain: h.chain ? v('ST_CHAIN', { to: h.chain }, l) : '' }, l));
  if (cur !== HOOKS_DIR) log(v('ST_DRIFT', {}, l));
  const home = env.AIPEX_HOME || (env.HOME ? path.join(env.HOME, '.aipex') : '');
  if (home && !fs.existsSync(path.join(home, 'runtime', version(), 'scripts', 'git.mjs'))) log(v('ST_NORUN', { path: runner }, l));
  return 0;
}
