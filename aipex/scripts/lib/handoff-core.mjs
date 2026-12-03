// Handoff step engine of the Agentistics adapter (Spec 018 §3.5-3.8, Spec 019 §3.3). Pure: no files, no processes.
// Progress lives in the successor's role record as `inherited.steps: { <id>: { status, code, attempts, at } }`.

import { assertRole } from './role-assert-core.mjs';

const RESOLVED = new Set(['done', 'tolerated', 'skipped']);
const OK_CODES = new Set(['ok', 'already']);
export const CODE_RE = /^[a-z_]{1,32}$/;

export class StepError extends Error {
  constructor(id, message, exit = 2) { super(message); this.id = id; this.exit = exit; }
}

/** The plan of 018 §3.5 for a pair, in its fixed order; `subs` is [{ id }]. */
export function planSteps({ from, to, role, task, subs }) {
  const ids = subs.map((s) => s.id);
  return [
    { id: 'announce', kind: 'message', after: [] },
    { id: 'clear', kind: 'check', after: ['announce'] },
    { id: 'role', kind: 'adapter', op: 'session.setRole', args: { session: to, role }, after: ['announce'], tolerate: ['already'] },
    { id: 'link', kind: 'adapter', op: 'task.linkSession', args: { task: task || { ledBy: from }, session: to, role }, after: ['role'], tolerate: ['already'] },
    { id: 'group', kind: 'adapter', op: 'group.join', args: { session: to, like: from }, after: ['link'], tolerate: ['already', 'no_group'] },
    ...ids.map((c) => ({ id: `adopt:${c}`, kind: 'adapter', op: 'session.adopt', args: { child: c, parent: to }, after: ['group'], tolerate: ['already', 'not_live', 'unsupported'] })),
    ...ids.map((c) => ({ id: `notify:${c}`, kind: 'message', after: [`adopt:${c}`] })),
    // retire also waits for every adopt by name: while degraded a notify may pass its adopt, retire never does.
    { id: 'retire', kind: 'adapter', op: 'session.setRole', args: { session: to, role, retirePredecessor: from }, after: ['link', 'clear', ...ids.map((c) => `adopt:${c}`), ...ids.map((c) => `notify:${c}`)], tolerate: ['already', 'not_live'] },
    { id: 'close', kind: 'close', after: ['retire'], tolerate: ['killed'], args: { session: from, successor: to } },
  ];
}

/**
 * Plan with statuses. `subs` are the current subordinates [{ id, live }]; ids that only appear in `stored`
 * keep their steps (steps never disappear once recorded). A subordinate with live === false starts `skipped`.
 */
export function buildPlan({ from, to, role, task, subs, stored = {} }) {
  const all = [...subs];
  for (const k of Object.keys(stored)) {
    const m = /^adopt:(.+)$/.exec(k);
    if (m && !all.some((s) => s.id === m[1])) all.push({ id: m[1], live: null });
  }
  const dead = new Set(all.filter((s) => s.live === false).map((s) => s.id));
  const steps = planSteps({ from, to, role, task, subs: all }).map((s) => {
    const sub = /^(adopt|notify):(.+)$/.exec(s.id);
    const init = { status: sub && dead.has(sub[2]) ? 'skipped' : 'pending', code: null, attempts: 0, at: null };
    return { ...s, ...init, ...stored[s.id] };
  });
  settle(steps);
  return steps;
}

const byId = (steps, id) => steps.find((s) => s.id === id);

// F4: a predecessor that is not live leaves nothing to close.
function settle(steps) {
  const retire = byId(steps, 'retire');
  const close = byId(steps, 'close');
  if (retire.status === 'tolerated' && retire.code === 'not_live' && close.status === 'pending') {
    Object.assign(close, { status: 'tolerated', code: 'not_live', at: retire.at });
  }
}

/** True while some adapter step is pending after an `unavailable` answer (018 §3.7). */
export const degraded = (steps) => steps.some((s) => s.kind === 'adapter' && s.status === 'pending' && s.code === 'unavailable');

// While degraded, the method's own acts (message, check) do not wait for pending adapter steps.
function ready(step, steps) {
  const relax = degraded(steps) && (step.kind === 'message' || step.kind === 'check');
  return step.after.every((id) => {
    const p = byId(steps, id);
    return RESOLVED.has(p.status) || (relax && p.kind === 'adapter' && p.status === 'pending');
  });
}

export const nextStep = (steps) => {
  const s = steps.find((x) => x.status === 'pending' && ready(x, steps));
  return s ? s.id : null;
};
export const isComplete = (steps) => !steps.some((s) => s.status === 'pending' || s.status === 'failed');

/** 018 §3.7: the normal rule, or the method's rule while degraded. */
export function closeAllowed(steps) {
  const done = (id) => byId(steps, id).status === 'done';
  if (!done('announce') || !done('clear')) return false;
  const notifies = steps.filter((s) => s.id.startsWith('notify:'));
  if (degraded(steps)) return notifies.every((n) => n.status === 'done' || n.status === 'skipped');
  return notifies.every((n) => {
    const adopt = byId(steps, `adopt:${n.id.slice(7)}`);
    if (adopt.status === 'skipped') return true;
    return (adopt.status === 'done' || adopt.status === 'tolerated') && n.status === 'done';
  });
}

/** Warnings and the stuck approval derived from the plan. */
export function report(steps) {
  const warnings = [];
  if (degraded(steps)) {
    const open = steps.filter((s) => s.kind === 'adapter' && s.status === 'pending' && s.code === 'unavailable').map((s) => s.id);
    warnings.push({ id: 'ADAPTER_PENDING', message: `Agentistics unavailable for ${open.join(', ')}; follow method/leadership-handoff.md and rerun later` });
  }
  for (const s of steps) {
    if (s.id.startsWith('adopt:') && s.status === 'tolerated' && s.code === 'unsupported') {
      warnings.push({ id: 'WORKER_PARENT_STALE', message: `${s.args.child} keeps its old parent in Agentistics; notify it to hand back to ${s.args.parent}` });
    }
  }
  const stuck = steps.find((s) => s.status === 'failed' && s.retried);
  const needsApproval = stuck ? { id: 'HANDOFF_STUCK', summary: `BLOCKED handoff: ${stuck.id} ${stuck.code} | tried: 2 | need: a decision`, raisesSpend: false, raisesPermissiveness: false } : null;
  return { warnings, needsApproval };
}

const stamp = (s, now, patch) => Object.assign(s, patch, { at: now });

const CLOSED_STATUSES = new Set(['stopped', 'killed', 'exited', 'dead', 'closed']);
function predecessorClosed(fromId, readback, newId) {
  if (!readback || typeof readback !== 'object') return { ok: false, code: 'CLOSE_UNVERIFIED' };
  const list = Array.isArray(readback) ? readback : Array.isArray(readback.sessions) ? readback.sessions : null;
  if (list) {
    // A real list is never empty and always shows the successor itself alive; [] or a list without it proves nothing.
    if (newId && !list.some((x) => x && x.id === newId)) return { ok: false, code: 'CLOSE_UNVERIFIED' };
    const entry = list.find((x) => x && x.id === fromId);
    if (!entry) return { ok: true, code: null };
    if (entry.alive === false || entry.live === false || CLOSED_STATUSES.has(entry.status)) return { ok: true, code: null };
    return { ok: false, code: 'PREDECESSOR_ALIVE' };
  }
  if (readback.alive === false || readback.live === false || CLOSED_STATUSES.has(readback.status)) return { ok: true, code: null };
  if (readback.alive === true || readback.live === true || readback.status === 'running') return { ok: false, code: 'PREDECESSOR_ALIVE' };
  return { ok: false, code: 'CLOSE_UNVERIFIED' };
}

/** Records one result (`--ack`). Mutates `steps`; returns warnings. Throws StepError for unknown or out-of-order steps. */
export function ack(steps, id, result, code, now, readback) {
  const s = byId(steps, id);
  if (!s) throw new StepError('UNKNOWN_STEP', `unknown step: ${id}`);
  if (s.status !== 'pending') return [{ id: 'STEP_NOT_PENDING', message: `${id} is already ${s.status}; nothing recorded` }];
  if (!ready(s, steps)) throw new StepError('OUT_OF_ORDER', `${id} waits for ${s.after.filter((a) => !RESOLVED.has(byId(steps, a).status)).join(', ')}`);
  if (result === 'ok' && code && !OK_CODES.has(code)) throw new StepError('USAGE', `--result ok takes --code ok or already, not ${code}`); // before the role check: misuse costs no attempt
  const attempts = s.attempts + 1;
  // Spec 033: `role` only resolves after a verified read-back; the prompt or the setter's answer is never proof.
  if (id === 'role' && (result === 'ok' || (s.tolerate || []).includes(code))) {
    const v = assertRole(s.args.role, readback);
    if (!v.ok) {
      stamp(s, now, { status: 'failed', code: v.code, attempts });
      return [{ id: v.code, message: `role step failed: wanted ${s.args.role}, read back ${v.got ?? 'nothing'}; --retry role once, a second failure is HANDOFF_STUCK` }];
    }
  }
  if (id === 'close' && result === 'ok') {
    const v = predecessorClosed(s.args.session, readback, s.args.successor);
    if (!v.ok) {
      stamp(s, now, { status: 'failed', code: v.code, attempts });
      return [{ id: v.code, message: `close step failed: ${s.args.session} ${v.code === 'PREDECESSOR_ALIVE' ? 'is still running (stop/kill it or wait)' : 'liveness unverified; pass --readback'}; --retry close once` }];
    }
  }
  if (result === 'ok') {
    stamp(s, now, { status: 'done', code: code || 'ok', attempts });
  } else if (code === 'unavailable') {
    stamp(s, now, { code, attempts });
  } else if ((s.tolerate || []).includes(code)) {
    stamp(s, now, { status: 'tolerated', code, attempts });
  } else if (id === 'link' && code === 'leader_only') { // F1
    stamp(s, now, { code, attempts });
    stamp(byId(steps, 'role'), now, { status: 'pending' });
  } else if (id === 'retire' && code === 'no_task') { // F2
    stamp(s, now, { code, attempts });
    stamp(byId(steps, 'link'), now, { status: 'pending' });
  } else {
    stamp(s, now, { status: 'failed', code: code || 'error', attempts });
  }
  settle(steps);
  return [];
}

/** `--retry`: a failed step back to pending, once. A second retry needs a person (HANDOFF_STUCK). */
export function retry(steps, id, now) {
  const s = byId(steps, id);
  if (!s) throw new StepError('UNKNOWN_STEP', `unknown step: ${id}`);
  if (s.status !== 'failed') return [{ id: 'STEP_NOT_FAILED', message: `${id} is ${s.status}; nothing to retry` }];
  if (s.retried) throw new StepError('HANDOFF_STUCK', `${id} failed twice`, 5);
  stamp(s, now, { status: 'pending', retried: true });
  return [];
}

/** What is stored in the record: status, code, attempts, at (and retried once used). */
export const storeOf = (steps) => Object.fromEntries(steps.map((s) => {
  const v = { status: s.status, code: s.code, attempts: s.attempts, at: s.at };
  if (s.retried) v.retried = true;
  return [s.id, v];
}));

/** 018 §3.8: the SessionStart line inputs, or null when the adapter handoff is complete or absent. */
export function openSummary(record) {
  const inh = record && record.inherited;
  if (!inh || inh.transport !== 'agentistics' || !inh.steps || typeof inh.steps !== 'object') return null;
  const steps = buildPlan({ from: inh.from, to: record.id, role: record.role, task: record.task, subs: [], stored: inh.steps });
  if (isComplete(steps)) return null;
  const open = steps.filter((s) => s.status === 'pending' || s.status === 'failed');
  return { from: inh.from, open: open.length, next: nextStep(steps) || open[0].id };
}
