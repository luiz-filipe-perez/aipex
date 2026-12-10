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
import { ADAPTERS } from './harness-adapters.mjs';
import { hookStatus, hookFile, folderTrust, readText, ABSENT, UNREADABLE, HOOK_HARNESSES } from './native-hooks.mjs';
import { trustNotice } from './native-hook-core.mjs';
import { status as gitHooksStatus } from './git-hooks.mjs';

export const HARNESSES = Object.freeze(['claude', 'codex', 'gemini']);
/** Exit codes of `doctor --integration` (Spec 046 §Diagnostics): 0 all fine or only advisories, 5 something AIPEx installs is missing or malformed. */
export const EXIT = Object.freeze({ OK: 0, MISSING: 5 });
const MAX_TEXT = 1024 * 1024;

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
  const under = (root) => root && (abs === root || abs.startsWith(root + path.sep));
  if (under(ws)) return path.relative(ws, abs) || '.';
  if (under(home)) return `~/${path.relative(home, abs)}`.replace(/\/$/, '');
  return '<outside>';
}

/** Whether `bin` is an executable file on PATH (no process started). */
function onPath(bin, env) {
  for (const d of String(env.PATH || '').split(path.delimiter)) {
    if (!d) continue;
    const f = path.join(d, bin);
    try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return true; } } catch { /* next */ }
  }
  return false;
}

/** `{ state: 'absent' | 'ok' | 'unknown', version }`. The version line is cut, and any home path in it is replaced. */
function cliVersion(h, env, home, timeoutMs) {
  const bin = ADAPTERS[h].detect.bin;
  if (!onPath(bin, env)) return { state: 'absent', version: null };
  try {
    const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: timeoutMs, env: { PATH: env.PATH, HOME: env.HOME, LANG: 'C' }, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024, killSignal: 'SIGKILL' });
    if (r.error || r.status !== 0) return { state: 'unknown', version: null };
    let line = String(r.stdout || '').split('\n').map((x) => x.trim()).find(Boolean) || '';
    if (home) line = line.split(home).join('~');
    line = line.replace(/\S*[/\\]\S*/g, '<path>').slice(0, 60);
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
  if (h === 'claude') {
    mcp += Object.keys(obj(path.join(ws, '.mcp.json'))?.mcpServers || {}).length;
    plugins = 0;
    for (const f of [path.join(home, '.claude', 'settings.json'), path.join(ws, '.claude', 'settings.json')]) {
      const ep = obj(f)?.enabledPlugins;
      if (ep && typeof ep === 'object') for (const [k, v] of Object.entries(ep)) if (v) { plugins += 1; if (/^aipex[@-]|^aipex$/i.test(k)) aipexPlugin = true; }
    }
  } else if (h === 'gemini') {
    for (const f of [path.join(home, '.gemini', 'settings.json'), path.join(ws, '.gemini', 'settings.json')]) mcp += Object.keys(obj(f)?.mcpServers || {}).length;
  } else {
    const names = new Set();
    for (const f of [path.join(home, '.codex', 'config.toml'), path.join(ws, '.codex', 'config.toml')]) {
      const t = text(f);
      if (t === UNREADABLE) unreadable = true;
      if (typeof t !== 'string') continue;
      for (const m of t.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|'([^']+)'|([^.\]\s]+))\]/gm)) names.add(`${f}\0${m[1] ?? m[2] ?? m[3]}`);
    }
    mcp = names.size;
  }
  return { mcpServers: mcp, plugins, aipexPlugin, unreadable };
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

function checkOne(h, ws, env, home, opts) {
  const ad = ADAPTERS[h];
  const cli = cliVersion(h, env, home, opts.timeoutMs);
  const native = HOOK_HARNESSES.includes(h);
  const instrFile = ad.install.kind === 'markdown' ? ad.install.file : 'AGENTS.md';
  const instrState = ws ? (h === 'claude' ? [instruction(ws, 'CLAUDE.md'), instruction(ws, 'AGENTS.md')].find((s) => s !== 'missing') || 'missing' : instruction(ws, instrFile)) : 'missing';
  const inv = inventory(h, ws || os.tmpdir(), home);
  const hookEntry = native && ws ? hookStatus(ws, env).find((e) => e.harness === h) : null;
  let hooks = { state: 'not-applicable', trust: null, sessionStart: null, preTool: null };
  if (native && ws) {
    const rel = hookFile(h);
    const f = rel ? text(path.join(ws, rel)) : ABSENT;
    let hookState = hookEntry ? 'installed' : 'missing';
    // A hooks file that is not JSON is malformed even when the manifest says AIPEx wrote an item there.
    if (f === UNREADABLE) hookState = 'malformed';
    else if (typeof f === 'string') { try { JSON.parse(f); } catch { hookState = 'malformed'; } }
    hooks = { state: rel ? hookState : 'not-applicable', trust: rel ? folderTrust(h, ws, home) : null, sessionStart: hookEntry?.sessionStart ?? null, preTool: hookEntry?.preTool ?? null };
  }
  const roles = native && ws ? { ...agentModels(h, ws), skills: skillCount(ws) } : { count: null, models: [], skills: null };
  const aipeWs = Boolean(ws && isDir(aipeDir(ws)));

  // What AIPEx installs for this harness and what is missing of it. Roles and skills are advisory (a catalog gap or a plain folder legitimately has none).
  const have = [];
  const missing = [];
  const bad = [];
  if (h === 'claude') {
    (inv.aipexPlugin ? have : missing).push('plugin');
    // The shared AGENTS.md block is Codex's too, so for Claude it is reported but never decides the state.
  } else {
    (instrState === 'present' ? have : instrState === 'malformed' ? bad : missing).push('instruction');
    if (aipeWs && hooks.state !== 'not-applicable') (hooks.state === 'installed' ? have : hooks.state === 'malformed' ? bad : missing).push('hooks');
  }
  const touched = have.length > 0 || bad.length > 0;
  let state;
  if (!touched) state = 'absent';
  else if (bad.length) state = 'malformed';
  else if (h === 'claude') state = have.includes('plugin') ? 'complete' : 'partial';
  else state = missing.length ? 'partial' : 'complete';

  const next = [];
  const install = `aipex install --harness ${h}`;
  if (state === 'absent') { if (cli.state !== 'absent') next.push({ id: 'INSTALL', cmd: install }); }
  else if (missing.length || bad.length) next.push({ id: bad.length ? 'REPAIR' : 'INSTALL', cmd: install });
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
export function integrationCheck({ ws = null, env = process.env, timeoutMs = 3000, git = true } = {}) {
  const home = homeOf(env);
  const harnesses = {};
  for (const h of HARNESSES) harnesses[h] = checkOne(h, ws, env, home, { timeoutMs });
  const gitInfo = git && ws ? gitState(ws, env, home) : { state: 'unknown', hooksPath: null };
  const problems = HARNESSES.filter((h) => ['partial', 'malformed'].includes(harnesses[h].state));
  return { schema: 'aipex/integration/1', harnesses, git: gitInfo, summary: { state: problems.length ? 'attention' : 'ok', problems, exit: problems.length ? EXIT.MISSING : EXIT.OK } };
}

export { trustNotice };
