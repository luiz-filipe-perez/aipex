// Every AIPEx path (Spec 015 §3). No other file spells the folder names below.
// AIPe's folder is read-only for AIPEx: every write helper calls assertWritable first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const AIPE = '.aipe';
const AIPEX = '.aipex';

/** One entry per row of 015 §3.1 (workspace tree), relative to `<ws>/.aipex/`. `lock` is the migrate lock of §4.3. */
export const WS_ROWS = Object.freeze({
  layout: 'layout.json', config: 'config.json', workspace: 'workspace.json', policy: 'policy.json',
  presets: 'presets', journal: 'journal.jsonl', adjustments: 'adjustments.md',
  adjustmentsLocal: 'adjustments.local.md', manifest: 'manifest.json', roles: 'roles', handoffs: 'handoffs',
  ledger: 'router/ledger.jsonl', upstream: 'upstream', nay: 'nay', gitignore: '.gitignore',
  migrate: '.migrate', lock: '.migrate.lock',
});

/** One entry per row of 015 §3.2 (user tree), relative to `~/.aipex/`. */
export const USER_ROWS = Object.freeze({
  layout: 'layout.json', config: 'config.json', accounts: 'accounts.json', policy: 'policy.json',
  catalog: 'catalog.json', plans: 'plans.json', presets: 'presets', runtime: 'runtime',
  journal: 'state/journal.jsonl', snapshots: 'state/snapshots', overrides: 'state/overrides.json',
  limits: 'state/limits.json', hints: 'state/hints.json', approvals: 'state/approvals.json',
  migrations: 'state/migrations', lock: 'state/.migrate.lock',
});

const homeOf = (env) => (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
const row = (rows, name) => {
  if (!Object.hasOwn(rows, name)) throw new Error(`unknown path row: ${name}`);
  return rows[name];
};

/** AIPe's workspace folder: the marker, read-only. */
export const aipeDir = (ws) => path.join(ws, AIPE);
/** AIPe's user folder: never read or written, except the legacy subfolder by `aipex migrate`. */
export const aipeHomeDir = (env = process.env) => path.join(homeOf(env), AIPE);
/** Legacy AIPEx state left by old designs inside AIPe's folders (read by `aipex migrate` only). */
export const legacyWsDir = (ws) => path.join(aipeDir(ws), 'mod');
export const legacyUserDir = (env = process.env) => path.join(aipeHomeDir(env), 'mod');

/** Workspace state directory. */
export const stateDir = (ws) => path.join(ws, AIPEX);
/** User directory; AIPEX_HOME overrides it (Windows: %USERPROFILE%). */
export const userDir = (env = process.env) => (env.AIPEX_HOME ? path.resolve(env.AIPEX_HOME) : path.join(homeOf(env), AIPEX));

export const wsPath = (ws, name) => path.join(stateDir(ws), row(WS_ROWS, name));
export const userPath = (env, name) => path.join(userDir(env), row(USER_ROWS, name));
export const upstreamDir = (ws) => wsPath(ws, 'upstream');
export const runtimeDir = (env, version) => path.join(userPath(env, 'runtime'), version);

/** Forms written into Markdown, shell hooks and messages. */
export const runtimeDisplay = (version) => `~/${AIPEX}/runtime/${version}`;
export const runtimeShell = (version) => `\${AIPEX_HOME:-$HOME/${AIPEX}}/runtime/${version}`;
export const userConfigDisplay = `~/${AIPEX}/config.json`;

// realpath of the nearest existing ancestor, plus the rest of the path.
function resolveReal(p) {
  let cur = path.resolve(p);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...rest.reverse()); } catch {}
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    rest.push(path.basename(cur));
    cur = up;
  }
}

/** Throws when `p` (as given or after realpath) has an AIPe folder segment. Returns `p`. */
export function assertWritable(p, { platform = process.platform } = {}) {
  const win = platform === 'win32';
  for (const q of [String(p), resolveReal(String(p))]) {
    const segs = q.split(/[\\/]+/).map((s) => (win ? s.toLowerCase() : s));
    if (segs.includes(AIPE)) {
      const e = new Error(`refusing to write inside AIPe's folder: ${p}`);
      e.code = 'AIPE_READONLY';
      throw e;
    }
  }
  return p;
}
