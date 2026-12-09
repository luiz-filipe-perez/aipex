// Agentistics adapter core (Spec 019). Pure functions plus the one read-only probe; no MCP, no network, no writes.
import { pick } from './common-i18n.mjs';
// The model (through skills/agentistics) calls the MCP tools and feeds their results to these functions.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const iso = (ms) => new Date(ms).toISOString();

/**
 * The only adapter binary AIPEx starts: `agentop session ls --json`, read-only, no shell, 5 s (019 §3.2, 018 §4).
 * Returns the `sessions[]` array, or null on any failure (missing binary, timeout, exit != 0, bad JSON).
 */
export function probeAgentop(env = process.env, { cwd, timeoutMs = 5000 } = {}) {
  try {
    const out = execFileSync('agentop', ['session', 'ls', '--json'], {
      cwd, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    });
    const j = JSON.parse(out);
    const list = Array.isArray(j) ? j : j && Array.isArray(j.sessions) ? j.sessions : null;
    return list ? list.filter((s) => s && typeof s.id === 'string') : null;
  } catch { return null; }
}

/** Live ids of a probe answer: sessions whose status is "running". */
export const liveFromSessions = (sessions) => new Set(sessions.filter((s) => s.status === 'running').map((s) => s.id));

/**
 * Detection (019 §3.1). `mode` is the effective `agentistics.mode`; `s3` says the agentistics_* tools are visible
 * (only the model can know). S2 is probed only when S1 is absent, so a managed session starts no process.
 * `cli` gates the handoff step engine; `active` is any capability.
 */
export function detect({ mode = 'auto', env = process.env, s3 = false, probe = () => probeAgentop(env) } = {}) {
  if (mode === 'off') return { mode, active: false, cli: false, s1: false, s2: false, s3: false, warnings: [] };
  const s1 = typeof env.AGENTOP_MANAGED_ID === 'string' && env.AGENTOP_MANAGED_ID !== '';
  const s2 = s1 ? null : probe() !== null;
  const cli = s1 || s2 === true;
  const active = cli || !!s3;
  const warnings = mode === 'on' && !active ? [{ id: 'AGENTISTICS_UNAVAILABLE', message: 'agentistics.mode is "on" but no Agentistics signal was found; running without it' }] : [];
  return { mode, active, cli, s1, s2, s3: !!s3, warnings };
}

// Codes each operation may return besides ok, already, unavailable and error (018 §3.5).
const OP_CODES = {
  'session.setRole': ['no_task', 'not_live', 'denied'],
  'task.linkSession': ['leader_only', 'no_such_task', 'denied'],
  'group.join': ['no_group'],
  'session.adopt': ['not_live', 'unsupported'],
  'session.switchAccount': ['not_live', 'no_account', 'denied', 'unsupported'],
};
export const OPERATIONS = Object.freeze(Object.keys(OP_CODES));
const UNAVAILABLE = new Set(['unavailable', 'tool_missing', 'timeout', 'ETIMEDOUT', 'ECONNREFUSED']);
const DENIED = new Set(['denied', 'forbidden', 'permission_denied']);
const ALIAS = { not_found: 'not_live', no_such_session: 'not_live' };

/**
 * Result normalizer (019 §3.3): what an Agentistics tool answered -> one code of 018 §3.5.
 * `raw` null/undefined = tool missing. Error: `{ error: "<code>" }` or `{ error: { code, status } }`.
 * Success: `already: true` or `changed: false` -> already; `group: null` on group.join -> no_group; else ok.
 */
export function normalizeResult(op, raw) {
  const codes = OP_CODES[op];
  if (!codes) throw new Error(`unknown operation: ${op}`);
  if (raw == null) return 'unavailable';
  if (raw.error) {
    const e = raw.error;
    const code = ALIAS[typeof e === 'string' ? e : e.code] || (typeof e === 'string' ? e : e.code);
    const status = typeof e === 'object' ? e.status : raw.status;
    if (UNAVAILABLE.has(code)) return 'unavailable';
    if (status === 403 || DENIED.has(code)) return codes.includes('denied') ? 'denied' : 'error';
    return codes.includes(code) ? code : 'error';
  }
  if (op === 'group.join' && raw.group === null) return 'no_group';
  if (raw.already === true || raw.changed === false) return 'already';
  return 'ok';
}

/** The `--ack` arguments for a normalized code. */
export const ackFor = (code) => ({ result: code === 'ok' || code === 'already' ? 'ok' : 'failed', code });

const pct = (v) => Math.min(100, Math.max(0, Number(v)));
const when = (v) => {
  if (v == null || v === '') return null;
  const ms = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
};
const PACE = new Set(['over', 'on', 'under']);

/**
 * Plan-limits mapper (019 §3.4): `agentistics_plan_limits` JSON -> Spec 017 observations and failures.
 * Plan labels, notes and `recommendation` are discarded (billing and capacity are declared, advice is not a limit).
 * Accepts `{ budgets: [...] }` (the tool's answer) or a bare array; `weekResetsAt`/`weekResetAt` and epoch ms or ISO.
 */
export function mapPlanLimits(input, { accounts = [], ttlMinutes = 30, now = Date.now() } = {}) {
  const list = Array.isArray(input) ? input : input && Array.isArray(input.budgets) ? input.budgets : [];
  const ids = new Set(accounts.map((a) => a.id));
  const observations = [];
  const failures = [];
  for (const b of list) {
    if (!b || typeof b.harness !== 'string') continue;
    const harness = b.harness;
    const accountRef = `sha256:${sha(`${harness}:${b.account ?? b.accountId ?? 'default'}`)}`;
    const fail = (code, message) => failures.push({ origin: 'agentistics', harness, accountRef, code, message });
    if (!ids.has(accountRef)) { fail('ACCOUNT_UNMAPPED', 'no declared account matches this Agentistics account'); continue; }
    if (b.fiveHourPct == null) { fail('NO_READING', 'Agentistics has no 5-hour reading for this harness'); continue; }
    const pace = PACE.has(b.paceStatus) ? b.paceStatus : 'unknown';
    const win = (id, kind, span, used, reset) => ({
      id, kind, span, unit: 'pct', used: pct(used), cap: 100, usedPct: pct(used), remainingPct: 100 - pct(used),
      remaining: 100 - pct(used), resetAt: reset == null ? null : iso(reset), pace,
    });
    const windows = [win('5h', 'rolling', 'PT5H', b.fiveHourPct, when(b.fiveHourResetAt ?? b.fiveHourResetsAt))];
    if (b.weekPct != null) windows.push(win('week', 'fixed', 'P7D', b.weekPct, when(b.weekResetAt ?? b.weekResetsAt)));
    // The tool's own `stale` flag is kept as `sourceStale`: no TTL, however high, turns it fresh (017 §3.5).
    observations.push({ origin: 'agentistics', harness, accountRef, observedAt: iso(when(b.updatedAt) ?? now), windows,
      blocked: b.status === 'hold', confidence: 'measured', ...(b.stale === true ? { sourceStale: true } : {}) });
  }
  return { observations, failures };
}

/**
 * Nay roster builder (019 §3.5, schema aipex/nay-roster/1). Pure; the writer is slice 10.
 * `live` is a Set of live ids or null (unknown: every unreplaced record counts).
 */
export function buildNayRoster({ records, live = null, workspaceId = null, now = Date.now() }) {
  const cur = records.filter((r) => !r.replaced_by && (!live || live.has(r.id)));
  const mgr = cur.find((r) => r.role === 'manager');
  const fronts = cur.filter((r) => r.role === 'leader').map((l) => ({
    product: l.product || '', front: l.front || '', leader: l.id, task: l.task || null, handoffDoc: l.handoffDoc || null,
    workers: cur.filter((w) => w.role === 'worker' && w.superior === l.id).map((w) => w.id),
  }));
  return { schema: 'aipex/nay-roster/1', updatedAt: iso(now), workspaceId, arrangement: mgr ? 'B' : 'A',
    manager: mgr ? mgr.id : null, fronts };
}

// Spec 012 §7.2 catalog.
const HINTS = {
  HINT_AGENTISTICS_1: ['Tip: Agentistics adds live session liveness to AIPEx. Turn this tip off: aipex hints off',
    'Dica: o Agentistics acrescenta ao AIPEx a checagem de sessões vivas. Para desligar esta dica: aipex hints off'],
  HINT_AGENTISTICS_2: ['Tip: Agentistics adds task rollups to AIPEx. Turn this tip off: aipex hints off',
    'Dica: o Agentistics acrescenta ao AIPEx o resumo de tarefas. Para desligar esta dica: aipex hints off'],
  HINT_AGENTISTICS_3: ['Tip: Agentistics adds quota meters to AIPEx. Turn this tip off: aipex hints off',
    'Dica: o Agentistics acrescenta ao AIPEx os medidores de cota. Para desligar esta dica: aipex hints off'],
};
const HINTS_ES = {
  HINT_AGENTISTICS_1: 'Consejo: Agentistics añade a AIPEx la comprobación de sesiones vivas. Para apagar este consejo: aipex hints off',
  HINT_AGENTISTICS_2: 'Consejo: Agentistics añade a AIPEx el resumen de tareas. Para apagar este consejo: aipex hints off',
  HINT_AGENTISTICS_3: 'Consejo: Agentistics añade a AIPEx los medidores de cuota. Para apagar este consejo: aipex hints off',
};
for (const k of Object.keys(HINTS)) HINTS[k] = [HINTS[k][0], HINTS[k][1], HINTS_ES[k] ?? HINTS[k][0]];
export const HINT_IDS = Object.freeze(Object.keys(HINTS));
export const hintText = (id, lang = 'en') => pick(HINTS[id], lang);

/**
 * Hint gate (019 §3.6). Pure; printing in `aipex status|limits|doctor` is slice 10.
 * Returns { show: false } or { show: true, textId, state } where `state` is the new aipex/hints/1 document.
 */
export function hintDecision({ hints = {}, mode = 'auto', detected = false, tty = false, json = false, quiet = false, state = null, now = Date.now() }) {
  if (hints.agentistics === false || mode === 'off' || detected || !tty || json || quiet) return { show: false };
  const days = Math.max(7, Number.isInteger(hints.periodDays) ? hints.periodDays : 7);
  const prev = (state && state.agentistics) || {};
  const last = when(prev.lastShownAt);
  if (last !== null && now - last < days * 86400000) return { show: false };
  const textId = HINT_IDS[(HINT_IDS.indexOf(prev.lastTextId) + 1) % HINT_IDS.length];
  return { show: true, textId,
    state: { schema: 'aipex/hints/1', agentistics: { lastShownAt: iso(now), lastTextId: textId, count: (Number.isInteger(prev.count) ? prev.count : 0) + 1 } } };
}
