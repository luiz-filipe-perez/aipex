// Spec 046 F5: one read-only report of how each harness (claude, codex, gemini) is wired to AIPEx here. `doctor --integration` and
// `status` both print THIS object, so they cannot disagree. No network, no login, no model run; the only process started is
// `<cli> --version` with a short timeout. It never prints an env value, a token, a URL, a server name or an absolute path:
// MCP and plugin inventories are COUNTS, paths are `~` or workspace-relative.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { MD_BEGIN, MD_END } from './blocks.mjs';
import { aipeDir } from './paths.mjs';
import { ADAPTERS, firedLive } from './harness-adapters.mjs';
import { hookItems, hookFile, folderTrust, readText, ABSENT, UNREADABLE, HOOK_HARNESSES } from './native-hooks.mjs';
import { jsonItemState, ownsUnder, folderUsers } from './adapter-files.mjs';
import { redact } from './report-core.mjs';
import { trustNotice } from './native-hook-core.mjs';
import { status as gitHooksStatus } from './git-hooks.mjs';
import { commandFor, findWinCommand } from './win-cmd.mjs';

export const HARNESSES = Object.freeze(['claude', 'codex', 'gemini']);
/** Exit codes of `doctor --integration` (Spec 046 §Diagnostics): 0 all fine or only advisories, 5 something AIPEx installs is missing or malformed. */
export const EXIT = Object.freeze({ OK: 0, MISSING: 5 });
const MAX_TEXT = 1024 * 1024;
/** The one time limit of each `<cli> --version` call, for doctor and status alike (they must read a slow CLI the same way). */
export const VERSION_TIMEOUT_MS = 3000;
/** `AIPEX_VERSION_TIMEOUT_MS` (a whole number of milliseconds) can only RAISE the limit, never lower it; anything else is ignored. */
export const versionTimeout = (base, env = process.env) => {
  const n = Number(env?.AIPEX_VERSION_TIMEOUT_MS);
  return Number.isInteger(n) && n > base ? Math.min(n, 60000) : base;
};

const AGENT_DIR = { codex: ['.codex/agents', '.toml'], gemini: ['.gemini/agents', '.md'] };
const SKILL_DIR = '.agents/skills';

const homeOf = (env) => env.HOME || env.USERPROFILE || os.homedir();
const text = (f) => { const t = readText(f); return typeof t === 'string' && t.length <= MAX_TEXT ? t : (t === ABSENT ? ABSENT : UNREADABLE); };
const json = (f) => { const t = text(f); if (typeof t !== 'string') return t; try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? v : UNREADABLE; } catch { return UNREADABLE; } };
const isRegular = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };

/** A path for display: workspace-relative, `~/...` under the home, otherwise a fixed word. Never an absolute path. */
export function displayPath(p, ws, home) {
  if (typeof p !== 'string' || !p) return null;
  const abs = path.resolve(ws || '.', p);
  const under = (root) => root && (abs === path.resolve(root) || abs.startsWith(path.resolve(root) + path.sep));
  const rel = (root) => path.relative(root, abs).split(path.sep).join('/'); // shown with '/' on every platform
  if (under(ws)) return rel(ws) || '.';
  if (under(home)) return `~/${rel(home)}`.replace(/\/$/, '');
  return '<outside>';
}

/** Whether `bin` is an executable file on PATH (no process started). */
function onPath(bin, env) {
  if (process.platform === 'win32') return Boolean(findWinCommand(bin, env));
  for (const d of String(env.PATH || '').split(path.delimiter)) {
    if (!d) continue;
    const f = path.join(d, bin);
    try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return true; } } catch { /* next */ }
  }
  return false;
}

// Terminal escape sequences (CSI, OSC, others), then every remaining control character.
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|.)?/g;
const CONTROLS = /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** A version line safe to print: no escapes or control characters, no secret, e-mail, path or account name; at most 60 characters. */
export function cleanVersion(raw, env = {}) {
  const home = env.HOME || env.USERPROFILE || '';
  let line = String(raw || '').split('\n').map((x) => x.replace(ESCAPES, '').replace(CONTROLS, ' ').trim()).find(Boolean) || '';
  if (home) line = line.split(home).join('~');
  line = redact(line).replace(/\b(Authorization|token|user|username|login|password|passwd|pwd|secret)(\s*[:=]\s*)(?!<)\S+/gi, '$1$2<secret>').replace(/\S*[/\\]\S*/g, '<path>').replace(/\S+@\S+/g, '<user>');
  for (const name of [env.USER, env.USERNAME, env.LOGNAME, home && path.basename(home)]) {
    if (name && name.length >= 3) line = line.replace(new RegExp(`(?<![A-Za-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'gi'), '<user>');
  }
  return line.slice(0, 60);
}

/** `{ state: 'absent' | 'ok' | 'unknown', version }`. */
function cliVersion(h, env, timeoutMs) {
  const bin = ADAPTERS[h].detect.bin;
  if (!onPath(bin, env)) return { state: 'absent', version: null };
  try {
    const c = commandFor(bin, ['--version'], env);
    const win = process.platform === 'win32' ? { USERPROFILE: env.USERPROFILE, SystemRoot: env.SystemRoot || process.env.SystemRoot } : {};
    const r = spawnSync(c.file, c.args, { shell: c.shell, windowsHide: true, encoding: 'utf8', timeout: timeoutMs, env: { PATH: env.PATH, HOME: env.HOME, LANG: 'C', ...win }, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024, killSignal: 'SIGKILL' });
    if (r.error || r.status !== 0) return { state: 'unknown', version: null };
    const line = cleanVersion(r.stdout, env);
    return line ? { state: 'ok', version: line } : { state: 'unknown', version: null };
  } catch { return { state: 'unknown', version: null }; }
}

/** The managed block of `file` in the workspace: 'present', 'missing' or 'malformed' (one marker without the other, or out of order). */
function instruction(ws, file) {
  const f = path.join(ws, file);
  const t = text(f);
  if (t === ABSENT) return 'missing';
  if (t === UNREADABLE) return 'malformed';
  const a = t.indexOf(MD_BEGIN), b = t.indexOf(MD_END);
  if (a < 0 && b < 0) return 'missing';
  return a >= 0 && b > a && t.indexOf(MD_BEGIN, a + 1) < 0 ? 'present' : 'malformed';
}

const ownedFiles = (dir, ext) => { // regular `aipex-*` files only (never a link); a missing folder is just empty
  try { return fs.readdirSync(dir).filter((n) => n.startsWith('aipex-') && n.endsWith(ext) && (() => { try { return fs.lstatSync(path.join(dir, n)).isFile(); } catch { return false; } })()).sort(); } catch { return []; }
};

function agentModels(h, ws) {
  const [rel, ext] = AGENT_DIR[h];
  const dir = path.join(ws, rel);
  const files = ownedFiles(dir, ext);
  const models = new Set();
  for (const n of files) {
    const t = text(path.join(dir, n));
    if (typeof t !== 'string') continue;
    const m = h === 'codex' ? /^\s*model\s*=\s*["']([^"']{1,64})["']/m.exec(t) : /^model:\s*["']?([^\s"']{1,64})/m.exec(t);
    if (m && /^[\w.:\/-]+$/.test(m[1])) models.add(m[1]);
  }
  return { count: files.length, models: [...models].sort().slice(0, 8) };
}

const skillCount = (ws) => {
  const dir = path.join(ws, SKILL_DIR);
  try { return fs.readdirSync(dir).filter((n) => n.startsWith('aipex-') && isRegular(path.join(dir, n, 'SKILL.md'))).length; } catch { return 0; }
};

/** Counts only: how many MCP servers and plugins the harness's own config files declare. Values, names and URLs are never read out. */
function inventory(h, ws, home) {
  let mcp = 0, plugins = null, aipexPlugin = false, unreadable = false;
  const obj = (f) => { const v = json(f); if (v === UNREADABLE) { unreadable = true; return null; } return v === ABSENT ? null : v; };
  // Without a workspace only the person's own files are read: never the current folder or a temporary one.
  const both = (dir, file) => [path.join(home, dir, file), ...(ws ? [path.join(ws, dir, file)] : [])];
  if (h === 'claude') {
    if (ws) mcp += Object.keys(obj(path.join(ws, '.mcp.json'))?.mcpServers || {}).length;
    plugins = 0;
    for (const f of both('.claude', 'settings.json')) {
      const ep = obj(f)?.enabledPlugins;
      if (ep && typeof ep === 'object') for (const [k, v] of Object.entries(ep)) if (v) { plugins += 1; if (/^aipex[@-]|^aipex$/i.test(k)) aipexPlugin = true; }
    }
  } else if (h === 'gemini') {
    for (const f of both('.gemini', 'settings.json')) mcp += Object.keys(obj(f)?.mcpServers || {}).length;
  } else {
    const names = new Set();
    for (const f of both('.codex', 'config.toml')) {
      const t = text(f);
      if (t === UNREADABLE) unreadable = true;
      if (typeof t !== 'string') continue;
      for (const m of t.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|'([^']+)'|([^.\]\s]+))\]/gm)) names.add(`${f}\0${m[1] ?? m[2] ?? m[3]}`);
    }
    mcp = names.size;
  }
  return { mcpServers: mcp, plugins, aipexPlugin, unreadable };
}

/** True when the Claude Code plugin aipex@aipex is enabled in the person's or the workspace's settings.json (the one reading the report uses). */
export function claudePluginEnabled(ws, env = process.env) {
  try { return inventory('claude', ws, homeOf(env)).aipexPlugin === true; } catch { return false; }
}

/** Git hook state shared by all harnesses (Spec 047 `aipex git hooks status`), as a small object with a display-safe path. */
function gitState(ws, env, home) {
  let out = '';
  let code;
  try { code = gitHooksStatus(ws, { env, log: (s) => { out += `${s}\n`; }, json: true }); } catch { return { state: 'unknown', hooksPath: null }; }
  let j; try { j = JSON.parse(out); } catch { return { state: 'no-repository', hooksPath: null }; }
  if (code !== 0 || !j || typeof j !== 'object') return { state: 'unknown', hooksPath: null };
  const state = !j.enabled ? 'off' : j.stopped ? 'stopped' : j.drift ? 'drift' : 'on';
  return { state, hooksPath: j.hooksPath ? displayPath(j.hooksPath, ws, home) : null, hooks: Array.isArray(j.hooks) ? j.hooks.length : 0 };
}

/** Whether AIPEx recorded something of `h`'s own here: an entry under its folder, or its name among the users of the shared skills.
 *  A record that cannot be read is NOT "nothing recorded": it is AIPEx's own file and it is broken, so it counts (the report then says malformed). */
function recorded(h, ws) {
  try { return ownsUnder(ws, ADAPTERS[h].detect.dir) || (folderUsers(ws, SKILL_DIR) || []).includes(h); } catch { return true; }
}

/**
 * The native hooks as they are ON DISK: `state` installed | missing | malformed. `cause` says why when the manifest is part of it:
 * 'removed' (AIPEx wrote the items, they are gone), 'edited' (changed by hand), 'manifest' (the ownership record is unreadable).
 * `owned` is true when the manifest holds any item, so a plain reinstall would be refused.
 */
function hooksOnDisk(h, ws) {
  const rel = hookFile(h);
  const f = text(path.join(ws, rel));
  let broken = f === UNREADABLE;
  if (typeof f === 'string') { try { JSON.parse(f); } catch { broken = true; } }
  let states;
  try { states = hookItems(h, '').map((it) => jsonItemState(ws, rel, it.id)); } catch (e) {
    return { state: 'malformed', cause: 'manifest', owned: false, file: typeof e?.file === 'string' && e.file ? e.file.split(path.sep).join('/') : rel };
  }
  const owned = states.some((x) => x !== 'unowned');
  if (broken || states.includes('unreadable')) return { state: 'malformed', cause: null, owned, file: rel };
  if (states.includes('edited')) return { state: 'missing', cause: 'edited', owned, file: rel };
  if (states.includes('removed')) return { state: 'missing', cause: 'removed', owned, file: rel };
  return { state: states.every((x) => x === 'present') ? 'installed' : 'missing', cause: null, owned, file: rel };
}

/** The next step(s) for a harness that is not complete. Every command here exists and, run in the workspace, repairs the case it is given for. */
function remedies({ h, state, cli, bad, missing, hooks, instrFile, own, evidence }) {
  const install = `aipex --harness ${h}`;
  // --keep-shared: the first step must not take the `aipex` command, the runtime or the pre-commit guard with it, or the second step could not run.
  const reinstall = [`aipex --uninstall --harness ${h} --keep-shared`, install];
  if (state === 'absent') return cli.state === 'absent' ? [] : [{ id: 'INSTALL', cmd: install }];
  if (bad.length) {
    // A broken record alone must not suggest installing a harness the person never chose: the install step needs some other sign of it.
    if (hooks?.cause === 'manifest') return [{ id: 'MANIFEST', manual: true, files: [hooks.file], cmds: evidence ? [install] : [] }];
    // The shared AGENTS.md block may be cursor's, copilot's or kimi's: with nothing of Codex recorded, the step must not install Codex.
    if (h === 'codex' && !own && bad.length === 1 && bad[0] === 'instruction') return [{ id: 'FILE', manual: true, files: [instrFile], cmds: [] }];
    const files = [...(bad.includes('instruction') ? [instrFile] : []), ...(bad.includes('hooks') ? [hooks.file] : [])];
    // With hook items recorded, the installer refuses to add back what is gone: it has to forget them first.
    const again = Boolean(hooks?.owned && (bad.includes('hooks') || hooks.cause));
    return [{ id: 'REPAIR', manual: true, files, cmds: again ? reinstall : [install] }];
  }
  if (!missing.length) return [];
  if (hooks?.cause === 'edited') return [{ id: 'EDITED', manual: true, files: [hooks.file], cmds: reinstall }];
  if (hooks?.cause === 'removed') return [{ id: 'REINSTALL', files: [hooks.file], cmds: reinstall }];
  return [{ id: 'INSTALL', cmd: install }];
}

function checkOne(h, ws, env, home, opts) {
  const ad = ADAPTERS[h];
  const cli = cliVersion(h, env, opts.timeoutMs);
  const native = HOOK_HARNESSES.includes(h);
  const instrFile = ad.install.kind === 'markdown' ? ad.install.file : 'AGENTS.md';
  const instrState = ws ? (h === 'claude' ? [instruction(ws, 'CLAUDE.md'), instruction(ws, 'AGENTS.md')].find((s) => s !== 'missing') || 'missing' : instruction(ws, instrFile)) : 'missing';
  const inv = inventory(h, ws, home);
  const roles = native && ws ? { ...agentModels(h, ws), skills: skillCount(ws) } : { count: null, models: [], skills: null };
  const disk = native && ws && hookFile(h) ? hooksOnDisk(h, ws) : null;
  const hooks = disk
    ? { state: disk.state, cause: disk.cause, trust: folderTrust(h, ws, home), sessionStart: firedLive(h, 'sessionStart') ? 'live' : 'not-proven', preTool: firedLive(h, 'preTool') ? 'live' : 'not-proven' }
    : { state: 'not-applicable', cause: null, trust: null, sessionStart: null, preTool: null };
  const aipeWs = Boolean(ws && isDir(aipeDir(ws)));
  // The AGENTS.md block is shared (codex, cursor, copilot, kimi write the same one), so alone it never proves Codex was installed.
  // GEMINI.md is Gemini's alone.
  const own = native && ws ? (roles.count > 0 || recorded(h, ws) || disk?.cause === 'manifest' || (h === 'gemini' && instrState === 'present')) : false;

  // What AIPEx installs for this harness and what is missing of it. Roles and skills are advisory (a catalog gap or a plain folder legitimately has none).
  const have = [];
  const missing = [];
  const bad = [];
  if (h === 'claude') {
    (inv.aipexPlugin ? have : missing).push('plugin');
    // The shared AGENTS.md block is Codex's too, so for Claude it is reported but never decides the state.
  } else {
    if (instrState === 'malformed') bad.push('instruction');
    else if (instrState === 'present' && own) have.push('instruction');
    else if (instrState === 'missing') missing.push('instruction');
    // Hook problems count only where AIPEx has something of this harness: a person's own broken file is not an AIPEx problem.
    if (aipeWs && disk && (own || have.length || bad.length)) (hooks.state === 'installed' ? have : hooks.state === 'malformed' ? bad : missing).push('hooks');
    if (own && !have.length) have.push('files');
  }
  const touched = have.length > 0 || bad.length > 0;
  let state;
  if (!touched) state = 'absent';
  else if (bad.length) state = 'malformed';
  else if (h === 'claude') state = have.includes('plugin') ? 'complete' : 'partial';
  else state = missing.length ? 'partial' : 'complete';

  const evidence = native && ws ? (roles.count > 0 || (h === 'gemini' && instrState === 'present') || (h === 'codex' && instrState === 'present')) : false;
  const next = remedies({ h, state, cli, bad, missing, hooks: disk, instrFile, own, evidence });
  if (hooks.state === 'installed' && hooks.trust === 'not-trusted') next.push({ id: 'TRUST', manual: true, harness: h });
  return {
    harness: h, state, cli, instruction: { file: h === 'claude' ? 'CLAUDE.md/AGENTS.md' : instrFile, state: instrState },
    plugin: h === 'claude' ? { enabled: inv.aipexPlugin } : null,
    hooks, agents: { count: roles.count, models: roles.models }, skills: roles.skills,
    inventory: { mcpServers: inv.mcpServers, plugins: inv.plugins, unreadable: inv.unreadable },
    missing, malformed: bad, next,
  };
}

/**
 * The integration report. `ws` may be null (no workspace). `timeoutMs` bounds each `--version` call.
 * `summary.state`: 'ok' (every touched harness complete, absent ones are fine), 'attention' (something AIPEx installs is missing or malformed).
 */
export function integrationCheck({ ws = null, env = process.env, timeoutMs = VERSION_TIMEOUT_MS, git = true } = {}) {
  const home = homeOf(env);
  const harnesses = {};
  timeoutMs = versionTimeout(timeoutMs, env);
  for (const h of HARNESSES) harnesses[h] = checkOne(h, ws, env, home, { timeoutMs });
  const gitInfo = git && ws ? gitState(ws, env, home) : { state: 'unknown', hooksPath: null };
  const problems = HARNESSES.filter((h) => ['partial', 'malformed'].includes(harnesses[h].state));
  return { schema: 'aipex/integration/1', workspace: Boolean(ws), harnesses, git: gitInfo, summary: { state: problems.length ? 'attention' : 'ok', problems, exit: problems.length ? EXIT.MISSING : EXIT.OK } };
}

export { trustNotice };
