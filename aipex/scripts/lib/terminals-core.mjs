// Spec 048: keep managed sessions on a terminal. `aipex agentistics terminals [--fix] [--json] [--background]`.
// After a machine restart the Agentistics resumes live conversations without a screen. The fix that works is
// `agentop session attach <id>`, which creates the tmux session `agentop-<id>` with the same conversation resumed.
// Binaries (048 §3, amends 019 §3.2 and 018 §4): `agentop session ls --json` and `tmux has-session|display-message` read only;
// `agentop session attach <id>` only with --fix. Never through a shell; stdin ignored; every call has a timeout.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lang as envLang } from './common-i18n.mjs';
import { aipeDir, userPath, userDir } from './paths.mjs';
import { acquireLock, writeGuarded } from './safe-fs.mjs';
import { probeAgentop, liveFromSessions } from './agentistics-core.mjs';

const AGENTISTICS = fileURLToPath(new URL('../agentistics.mjs', import.meta.url));
export const RECENT_MS = 10 * 60 * 1000; // the same id is not attached again inside this window (no loop)
const STAMP_KEEP_MS = 24 * 60 * 60 * 1000;
const ATTACH_TIMEOUT_MS = 30000;
const TMUX_TIMEOUT_MS = 5000;
const DEFAULT_DELAY_MS = 8000;
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const num = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== '' ? Number(v) : d);

/** The workspace (a folder holding `.aipe/`) at or above `cwd`, or null. Any AIPEx project, not only the current one. */
export function workspaceOf(cwd) {
  if (typeof cwd !== 'string' || !cwd) return null;
  let dir = path.resolve(cwd);
  for (;;) {
    if (isDir(aipeDir(dir))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

// Exact tmux target (`=` stops tmux matching by prefix) and the same id rule as scripts/agentistics.mjs, checked before any use.
export const validId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) && !id.startsWith('-');
const tmuxName = (id) => `=agentop-${id}`;
const run = (file, args, env, timeout) => spawnSync(file, args, { env, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

// Agentistics keeps its sessions on the tmux socket `agentop`, which plain `tmux` only reaches from inside one of them ($TMUX).
// The default socket is asked first, then that one.
function tmux(args, env) {
  const r = run('tmux', args, env, TMUX_TIMEOUT_MS);
  return r.error || r.status === 0 ? r : run('tmux', ['-L', 'agentop', ...args], env, TMUX_TIMEOUT_MS);
}

/** True when the tmux session `agentop-<id>` exists; null when tmux itself is missing (nothing can be told). */
export function hasTerminal(id, env) {
  if (!validId(id)) return null;
  const r = tmux(['has-session', '-t', tmuxName(id)], env);
  if (r.error && r.error.code === 'ENOENT') return null;
  return r.status === 0;
}

const homeOf = (env) => (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();

/** The Claude config folders that exist on this machine: `$CLAUDE_CONFIG_DIR`, `~/.claude` and `~/.claude-*` (folders only). */
export function configDirCandidates(env) {
  const home = homeOf(env);
  const out = [];
  if (env.CLAUDE_CONFIG_DIR) out.push(path.resolve(env.CLAUDE_CONFIG_DIR));
  out.push(path.join(home, '.claude'));
  try {
    for (const n of fs.readdirSync(home).sort()) if (n.startsWith('.claude-') && isDir(path.join(home, n))) out.push(path.join(home, n));
  } catch { /* no home listing */ }
  return [...new Set(out)].filter(isDir);
}

/** The config folder whose `projects/*` holds `<conversationId>.jsonl`: the account that conversation belongs to. null when none. */
export function expectedConfigDir(conversationId, env) {
  if (typeof conversationId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(conversationId)) return null;
  for (const dir of configDirCandidates(env)) {
    try {
      for (const p of fs.readdirSync(path.join(dir, 'projects'))) {
        if (fs.existsSync(path.join(dir, 'projects', p, `${conversationId}.jsonl`))) return dir;
      }
    } catch { /* no projects folder here */ }
  }
  return null;
}

const readEnviron = (procRoot, pid) => {
  try {
    const env = {};
    for (const kv of fs.readFileSync(path.join(procRoot, String(pid), 'environ'), 'utf8').split('\0')) {
      const i = kv.indexOf('=');
      if (i > 0) env[kv.slice(0, i)] = kv.slice(i + 1);
    }
    return env;
  } catch { return null; }
};
const childrenOf = (procRoot, pid) => {
  const out = [];
  try {
    for (const t of fs.readdirSync(path.join(procRoot, String(pid), 'task'))) {
      try { out.push(...fs.readFileSync(path.join(procRoot, String(pid), 'task', t, 'children'), 'utf8').split(/\s+/).filter(Boolean)); } catch { /* gone */ }
    }
  } catch { /* gone */ }
  return out;
};

/**
 * The CLAUDE_CONFIG_DIR a terminal's process tree actually runs with (absent = `~/.claude`). Linux only: the pane process and its
 * descendants are read from `<procRoot>/<pid>/environ`; the deepest process that sets the variable wins. null = could not be read.
 */
export function paneConfigDir(id, env, procRoot = env.AIPEX_PROC_ROOT || '/proc') {
  if (!validId(id)) return null;
  if (process.platform === 'win32' || !isDir(procRoot)) return null;
  const r = tmux(['display-message', '-p', '-t', tmuxName(id), '#{pane_pid}'], env);
  const pid = String(r.stdout || '').trim();
  if (r.status !== 0 || !/^\d+$/.test(pid) || pid === '0') return null;
  const root = readEnviron(procRoot, pid);
  if (!root) return null;
  let found = root.CLAUDE_CONFIG_DIR;
  let level = [pid];
  for (let depth = 0; depth < 4 && level.length; depth++) {
    const next = [];
    for (const p of level) for (const c of childrenOf(procRoot, p)) next.push(c);
    for (const c of next.slice(0, 40)) { const e = readEnviron(procRoot, c); if (e && e.CLAUDE_CONFIG_DIR) found = e.CLAUDE_CONFIG_DIR; }
    level = next.slice(0, 40);
  }
  return path.resolve(found || path.join(homeOf(env), '.claude'));
}

const stampFile = (env) => userPath(env, 'terminals');
function readStamps(env) {
  try { const j = JSON.parse(fs.readFileSync(stampFile(env), 'utf8')); return j && typeof j.stamps === 'object' && j.stamps ? j.stamps : {}; } catch { return {}; }
}
function writeStamps(env, stamps, now) {
  const keep = Object.fromEntries(Object.entries(stamps).filter(([, t]) => now - Date.parse(t) < STAMP_KEEP_MS));
  writeGuarded(stampFile(env), `${JSON.stringify({ schema: 'aipex/terminals/1', stamps: keep }, null, 2)}\n`, [userDir(env)]);
}

/** Live sessions of any AIPEx project, with whether each has its terminal. `terminal` is null for all when tmux is missing. */
export function scanSessions(env, sessions) {
  const out = [];
  for (const s of sessions) {
    if (!liveFromSessions([s]).has(s.id)) continue;
    const ws = workspaceOf(s.cwd);
    if (!ws) continue;
    if (!validId(s.id)) { out.push({ id: String(s.id), label: s.label ?? null, harness: s.harness ?? null, cwd: s.cwd, conversationId: null, terminal: null, invalid: true, result: 'skipped', reason: 'invalid id' }); continue; }
    out.push({ id: s.id, label: s.label ?? null, harness: s.harness ?? null, cwd: s.cwd, conversationId: s.conversationId || s.resumeId || null, terminal: hasTerminal(s.id, env) });
  }
  return out;
}

const T = {
  HEAD: ['{n} live session(s) in AIPEx projects, {m} without a terminal.', '{n} sessão(ões) viva(s) em projetos AIPEx, {m} sem terminal.', '{n} sesión(es) viva(s) en proyectos AIPEx, {m} sin terminal.'],
  NONE: ['No live session of an AIPEx project.', 'Nenhuma sessão viva de projeto AIPEx.', 'Ninguna sesión viva de un proyecto AIPEx.'],
  HINT: ['To reattach them: aipex agentistics terminals --fix', 'Para religá-las: aipex agentistics terminals --fix', 'Para reconectarlas: aipex agentistics terminals --fix'],
  OK: ['has a terminal', 'tem terminal', 'tiene terminal'],
  NO: ['no terminal', 'sem terminal', 'sin terminal'],
  attached: ['reattached to a terminal', 'religada a um terminal', 'reconectada a una terminal'],
  failed: ['could not attach a terminal', 'não conseguiu abrir o terminal', 'no pudo abrir la terminal'],
  skipped: ['skipped', 'ignorada', 'omitida'],
  BUSY: ['Another terminals run holds the lock; nothing was attached.', 'Outra execução de terminals está com a trava; nada foi religado.', 'Otra ejecución de terminals tiene el bloqueo; no se reconectó nada.'],
  MISMATCH: ['Session {id}: the terminal runs with {actual} but its conversation lives in {expected}.', 'Sessão {id}: o terminal roda com {actual}, mas a conversa está em {expected}.', 'Sesión {id}: la terminal corre con {actual} pero su conversación está en {expected}.'],
  NOTMUX: ['tmux was not found; terminals cannot be told.', 'O tmux não foi encontrado; não dá para saber dos terminais.', 'No se encontró tmux; no se pueden conocer las terminales.'],
  NOTMUXWIN: ['Terminal reattach needs tmux, which does not run on Windows: this feature is not available here.', 'Religar terminais precisa do tmux, que não roda no Windows: este recurso não está disponível aqui.', 'Reconectar terminales necesita tmux, que no funciona en Windows: esta función no está disponible aquí.'],
  ABSENT: ['Agentistics not detected (agentop session ls failed); nothing to do.', 'Agentistics não detectado (agentop session ls falhou); nada a fazer.', 'Agentistics no detectado (agentop session ls falló); nada que hacer.'],
};
const idx = (l) => (l === 'pt' ? 1 : l === 'es' ? 2 : 0);
const t = (key, l, vars = {}) => T[key][idx(l)].replace(/\{(n|m|id|actual|expected)\}/g, (_, k) => vars[k] ?? '');
export const terminalsText = (key, l, vars) => t(key, l, vars);

const warn = (id, l, key, extra = {}) => ({ id, message: t(key, l, { ...extra, id: extra.session }), ...extra });

/** Attaches one session and checks the tmux session appeared. Returns { result, reason? }. */
function attachOne(id, env, wait = () => {}) {
  if (!validId(id)) return { result: 'skipped', reason: 'invalid id' };
  const r = run('agentop', ['session', 'attach', id], env, ATTACH_TIMEOUT_MS);
  if (r.error) return { result: 'failed', reason: `agentop: ${r.error.code || r.error.message}` };
  if (r.status !== 0) return { result: 'failed', reason: `agentop session attach exit ${r.status}${r.stderr ? `: ${String(r.stderr).trim().slice(0, 120)}` : ''}` };
  for (let i = 0; i < 5; i++) {
    if (hasTerminal(id, env) === true) return { result: 'attached' };
    wait(200);
  }
  return { result: 'failed', reason: 'attach returned but the terminal did not appear' };
}
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** The whole check (and, with `fix`, the repair). Pure over `env`; returns the envelope data, warnings and the exit code. */
export function runTerminals({ fix = false, env = process.env } = {}) {
  const l = envLang(env);
  const warnings = [];
  const sessions = probeAgentop(env);
  if (sessions === null) return { data: { fix, sessions: [], counts: { live: 0, withoutTerminal: 0 } }, warnings: [warn('AGENTISTICS_ABSENT', l, 'ABSENT')], exit: 0 };
  const now = Date.parse(env.AIPEX_NOW || '') || Date.now();
  let scanned = scanSessions(env, sessions);
  if (scanned.some((s) => !s.invalid) && scanned.filter((s) => !s.invalid).every((s) => s.terminal === null)) {
    return { data: { fix, sessions: scanned.map((s) => ({ ...s, terminal: null })), counts: { live: scanned.length, withoutTerminal: 0 } }, warnings: [warn('TMUX_ABSENT', l, process.platform === 'win32' ? 'NOTMUXWIN' : 'NOTMUX')], exit: 0 };
  }
  let release = null;
  if (fix && scanned.some((s) => s.terminal === false)) {
    release = acquireLock(userPath(env, 'terminalsLock'), [userDir(env)], { tries: num(env.AIPEX_TERMINALS_LOCK_TRIES, 5), waitMs: 40 });
    if (!release) return { data: { fix, sessions: scanned, counts: { live: scanned.length, withoutTerminal: scanned.filter((s) => s.terminal === false).length } }, warnings: [warn('TERMINALS_BUSY', l, 'BUSY')], exit: 0 };
    scanned = scanSessions(env, sessions); // re-read under the lock: a previous runner may have just attached some
  }
  try {
    let failed = false;
    if (fix) {
      const stamps = readStamps(env);
      for (const s of scanned) {
        if (s.invalid) continue;
        if (s.terminal !== false) { s.result = 'skipped'; s.reason = 'terminal'; continue; }
        if (stamps[s.id] && now - Date.parse(stamps[s.id]) < RECENT_MS) { s.result = 'skipped'; s.reason = 'recent'; continue; }
        stamps[s.id] = new Date(now).toISOString();
        try { writeStamps(env, stamps, now); } catch { /* a stamp that cannot be saved must not stop the repair */ }
        Object.assign(s, attachOne(s.id, env, sleep));
        if (s.result === 'attached') {
          s.terminal = true;
          const expected = /claude/i.test(s.harness || '') ? expectedConfigDir(s.conversationId, env) : null;
          const actual = expected ? paneConfigDir(s.id, env) : null;
          s.account = !expected || !actual ? 'unknown' : expected === actual ? 'match' : 'mismatch';
          if (s.account === 'mismatch') warnings.push(warn('TERMINAL_ACCOUNT_MISMATCH', l, 'MISMATCH', { session: s.id, expected, actual }));
        } else failed = true;
      }
    }
    const without = scanned.filter((s) => s.terminal === false).length;
    const data = { fix, sessions: scanned.map(({ conversationId, ...s }) => s), counts: { live: scanned.length, withoutTerminal: without } };
    return { data, warnings, exit: failed || warnings.some((w) => w.id === 'TERMINAL_ACCOUNT_MISMATCH') ? 4 : 0 };
  } finally { if (release) release(); }
}

/** Starts the fix detached (own process group, no stdio) and returns at once. The child waits `delayMs` first. */
export function startBackground(env, delayMs) {
  const child = spawn(process.execPath, [AGENTISTICS, 'terminals', '--fix', '--after-ms', String(delayMs)], { env, detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}
export const backgroundDelay = (env) => Math.max(0, num(env.AIPEX_TERMINALS_DELAY_MS, DEFAULT_DELAY_MS));
export const waitMs = sleep;

/** Human text of a result, in the user's language. */
export function renderText(data, warnings, l) {
  const lines = [];
  if (!data.sessions.length) lines.push(t('NONE', l));
  else lines.push(t('HEAD', l, { n: data.counts.live, m: data.counts.withoutTerminal }));
  for (const s of data.sessions) {
    const state = s.result ? `${t(s.result, l)}${s.reason ? ` (${s.reason})` : ''}` : s.terminal === false ? t('NO', l) : t('OK', l);
    lines.push(`  ${s.id}${s.label ? ` (${s.label})` : ''}: ${state}`);
  }
  if (!data.fix && data.counts.withoutTerminal) lines.push(t('HINT', l));
  for (const w of warnings) lines.push(`${w.id}: ${w.message}`);
  return lines.join('\n');
}
