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
  adjustmentsLocal: 'adjustments.local.md', manifest: 'manifest.json', personasCortex: 'personas.cortex.yaml', personas: 'personas', roles: 'roles', handoffs: 'handoffs',
  ledger: 'router/ledger.jsonl', ledgerLock: 'router/ledger.lock', learned: 'router/learned.json', cortex: 'cortex', upstream: 'upstream', nay: 'nay', reports: 'reports', gitignore: '.gitignore',
  migrate: '.migrate', lock: '.migrate.lock', gitPolicy: 'git-policy.json',
});

/** One entry per row of 015 §3.2 (user tree), relative to `~/.aipex/`. */
export const USER_ROWS = Object.freeze({
  layout: 'layout.json', config: 'config.json', accounts: 'accounts.json', policy: 'policy.json',
  catalog: 'catalog.json', plans: 'plans.json', presets: 'presets', runtime: 'runtime',
  journal: 'state/journal.jsonl', snapshots: 'state/snapshots', reviews: 'state/reviews', overrides: 'state/overrides.json',
  limits: 'state/limits.json', hints: 'state/hints.json', approvals: 'state/approvals.json',
  runtimePins: 'state/runtime-pins.json', runtimeCurrent: 'state/runtime-current.json', installed: 'state/installed.json',
  value: 'state/value.jsonl', valueLock: 'state/value.lock', terminalsLock: 'state/terminals.lock', terminals: 'state/terminals.json',
  migrations: 'state/migrations', lock: 'state/.migrate.lock', backups: 'backups', src: 'src', adopt: 'adopt',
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

/** Display forms of the legacy folders (messages only). */
export const legacyDisplay = Object.freeze({ workspace: `${AIPE}/mod/`, user: `~/${AIPE}/mod/` });
/** A top-level `roles/` in the user tree is not part of the layout (015 §3.2): `doctor` reports it, nothing reads it. */
export const strayUserRolesDir = (env = process.env) => path.join(userDir(env), 'roles');
export const strayUserRolesDisplay = `~/${AIPEX}/roles/`;
/** The folder as shown to the user: the resolved path when AIPEX_HOME moves it. */
export const strayUserRolesShown = (env = process.env) => (env.AIPEX_HOME ? `${strayUserRolesDir(env)}/` : strayUserRolesDisplay);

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
/** Display forms of one row (provenance, messages): no home or workspace path. */
export const userDisplay = (name) => `~/${AIPEX}/${row(USER_ROWS, name)}`;
export const wsDisplay = (name) => `${AIPEX}/${row(WS_ROWS, name)}`;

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

const pathFor = (platform) => (platform === 'win32' ? path.win32 : path.posix);
// The forms of `p` to check: lexical, and after realpath when the platform is the host's.
const forms = (p, platform) => {
  const P = pathFor(platform);
  const out = [P.resolve(String(p))];
  if (platform === process.platform) out.push(resolveReal(String(p)));
  return out;
};
const fail = (code, msg) => { const e = new Error(msg); e.code = code; throw e; };

/** True when `child` is `parent` or below it (case-insensitive on Windows). The one containment test. */
export function inside(child, parent, platform = process.platform) {
  const P = pathFor(platform);
  const norm = (s) => (platform === 'win32' ? P.resolve(s).toLowerCase() : P.resolve(s));
  const r = P.relative(norm(parent), norm(child));
  return r === '' || (!r.startsWith('..') && !P.isAbsolute(r));
}

/** Throws unless `p` (lexical and after realpath) is inside one of `roots` (each also taken after realpath). */
export function assertContained(p, roots, { platform = process.platform } = {}) {
  const rs = roots.filter(Boolean).flatMap((r) => forms(r, platform));
  if (!rs.length) fail('OUTSIDE_ROOTS', `no allowed root given for ${p}`);
  for (const q of forms(p, platform)) {
    if (!rs.some((r) => inside(q, r, platform))) fail('OUTSIDE_ROOTS', `refusing to write outside ${roots.join(', ')}: ${p}`);
  }
  return p;
}

/**
 * Throws when `p` has an AIPe folder segment, or is outside `roots`
 * (default: the user directory; callers that write in a workspace pass it). Returns `p`.
 */
export function assertWritable(p, { roots, platform = process.platform, env = process.env } = {}) {
  const win = platform === 'win32';
  for (const q of [String(p), ...forms(p, platform)]) {
    const segs = q.split(/[\\/]+/).map((s) => (win ? s.toLowerCase() : s));
    if (segs.includes(AIPE)) fail('AIPE_READONLY', `refusing to write inside AIPe's folder: ${p}`);
  }
  return assertContained(p, roots || [userDir(env)], { platform });
}
