// Spec 023 (Cortex): caps, approval gates, day ceiling, rollups, nudge and report shape. Pure: the shell passes the
// role records, the live session ids, the ledger lines, the effective `cortex` object and the clock. No fs, no clock.

export const GATES = Object.freeze(['overCap', 'heavier', 'budget', 'rung', 'dayCap']);
const GATE_EXIT = { overCap: [5, 'CORTEX_OVER_CAP'], heavier: [10, 'CORTEX_HEAVIER_ASK'], budget: [10, 'CORTEX_BUDGET_ASK'], rung: [10, 'ROUTE_APPROVAL'], dayCap: [10, 'CORTEX_DAY_CAP_ASK'] };
const CLASSES = ['fast', 'standard', 'reasoning', 'frontier'];
const CR = (c) => CLASSES.indexOf(c);
const DAY = 24 * 3600000;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
/** Expected band of `consults / events` per preset (023 §3.8), provisional. */
export const NUDGE_BAND = Object.freeze({ conservative: [0.1, 0.3], moderate: [0.2, 0.5], liberal: [0.3, 0.7] });

/** `canon(id)`: the current holder of a session's place, following `replaced_by` (Spec 018 §3.3); cycle-safe. */
export function canonOf(roles) {
  return (id) => {
    let cur = id;
    const seen = new Set();
    while (cur && !seen.has(cur) && roles.get(cur) && roles.get(cur).replaced_by) { seen.add(cur); cur = roles.get(cur).replaced_by; }
    return cur;
  };
}

/** `cortex.open` lines without a `cortex.close`, first open per id. */
export function liveOpens(lines) {
  const closed = new Set(lines.filter((l) => l.t === 'cortex.close').map((l) => l.id));
  const seen = new Set();
  return lines.filter((l) => l.t === 'cortex.open' && l.id && !closed.has(l.id) && !seen.has(l.id) && seen.add(l.id));
}

/** The superior chain of `coord` (canonical ids), `coord` first; at most 16 steps. */
export const superiors = (roles, coord) => chain(roles, canonOf(roles), coord);
function chain(roles, canon, coord) {
  const out = [coord];
  let cur = coord;
  for (let i = 0; i < 16; i++) {
    const r = roles.get(cur);
    const up = r && r.superior ? canon(r.superior) : null;
    if (!up || out.includes(up)) break;
    out.push(up);
    cur = up;
  }
  return out;
}

/**
 * Where the caller stands (023 §3.3): its canonical coordinator id, role, manager (itself when it is one), the
 * arrangement (`B` only with a live superior manager; unknown liveness counts as not live), live counts.
 */
export function capState({ roles, live, lines, caller, cfg }) {
  const canon = canonOf(roles);
  const coord = canon(caller);
  const rec = roles.get(coord) || null;
  const role = rec ? rec.role : null;
  const sup = rec && rec.superior ? canon(rec.superior) : null;
  const supRec = sup ? roles.get(sup) : null;
  const superiorManager = supRec && supRec.role === 'manager' ? sup : null;
  const manager = role === 'manager' ? coord : superiorManager;
  const managerLive = !!superiorManager && !!live && live.has(superiorManager);
  const arrangement = role === 'leader' && managerLive ? 'B' : 'A';
  const warnings = role === 'leader' && superiorManager && !managerLive ? ['MANAGER_OFFLINE'] : [];
  const opens = liveOpens(lines);
  const mine = opens.filter((l) => canon(l.caller) === coord).length;
  const treeLive = manager ? opens.filter((l) => chain(roles, canon, canon(l.caller)).includes(manager)).length : null;
  const treeFull = manager !== null && treeLive >= cfg.caps.perManager;
  return { coord, role, manager, superiorManager, managerLive, arrangement, mine, treeLive, treeFull, warnings };
}

const approvalsOf = (lines, id, kind) => lines.filter((l) => l.t === 'cortex.approval' && l.id === id && l.kind === kind);

/** A user's yes for `caller`'s own session (kind in `kinds`) covering class `cls` or higher (023 §3.3, CX5). */
export const sessionAllows = (lines, caller, kinds, cls) =>
  lines.some((l) => l.t === 'cortex.approval' && l.caller === caller && kinds.includes(l.kind) && l.by === 'self' && CR(l.class) >= CR(cls));

/** Tokens of the coordinator's `cortex.close` lines in [dayStart, dayEnd), along `replaced_by`, and its ceiling. */
export function dayUse({ roles, lines, coord, cfg, dayStart, dayEnd = dayStart + DAY }) {
  const canon = canonOf(roles);
  const opens = new Map();
  for (const l of lines) if (l.t === 'cortex.open' && l.id && !opens.has(l.id)) opens.set(l.id, l);
  const inDay = (l) => { const at = Date.parse(l.at); return at >= dayStart && at < dayEnd; };
  const seen = new Set();
  let tokens = 0;
  for (const l of lines) {
    if (l.t !== 'cortex.close' || seen.has(l.id) || !inDay(l)) continue;
    const o = opens.get(l.id);
    if (!o || canon(o.caller) !== coord) continue;
    seen.add(l.id);
    tokens += num(l.tokens);
  }
  const raises = lines.filter((l) => l.t === 'cortex.approval' && l.kind === 'dayCap' && l.by === 'self' && canon(l.caller) === coord && inDay(l)).length;
  return { tokens, raises, ceiling: cfg.caps.perDayTokens * (1 + raises) };
}

/**
 * The gates of consult `id` (023 §3.3, §3.11) and whether each holds. `decision` is the route decision (its `class`,
 * `approval`, `consult.heavierThanLeader`); `band` is the band of its account; `budgetTokens` the asked budget.
 * Returns `{ refuse: { exit, code } | null, gates: [kind], open: [{ kind, exit, code }], state, day, decelerated }`.
 */
export function evaluate({ id, roles, live, lines, caller, cfg, decision, band, away = false, budgetTokens, dayStart, routeApproved = false }) {
  const state = capState({ roles, live, lines, caller, cfg });
  const day = dayUse({ roles, lines, coord: state.coord, cfg, dayStart });
  const has = (kind, by) => approvalsOf(lines, id, kind).some((l) => (by === 'manager' ? /^manager:/.test(l.by) : l.by === 'self'));
  const need = {
    overCap: state.mine >= cfg.caps.perLeader || state.treeFull,
    heavier: !!(decision.consult && decision.consult.heavierThanLeader) && cfg.approval === 'ask-first'
      && !sessionAllows(lines, caller, ['heavier'], decision.class),
    budget: budgetTokens > cfg.budget.tokens,
    rung: ['ask', 'approver'].includes(decision.approval),
    dayCap: day.tokens >= day.ceiling,
  };
  // Away at the day ceiling: no ask and no refusal; the consult opens decelerated (owner decision 2026-11-25, CX13 amended).
  const decelerated = away && need.dayCap;
  if (decelerated) need.dayCap = false;
  // Brakes bind before any approval and decelerate, never refuse: every exit 11 here is a wait (010 §3.8). Away sends no
  // ask for the cap, the day ceiling or a heavier model.
  let refuse = null;
  if (state.mine >= 1 && ['limit', 'unknown', 'minimum'].includes(band)) refuse = { exit: 11, code: 'BRAKE_LIMIT' };
  else if (away && need.overCap && (state.arrangement === 'A' || state.treeFull)) refuse = { exit: 11, code: 'CORTEX_OVER_CAP_AWAY' };
  else if (decelerated && state.mine >= 1) refuse = { exit: 11, code: 'DECELERATE_FRONTS' };
  else if (away && need.heavier) refuse = { exit: 11, code: 'CORTEX_HEAVIER_SKIPPED' };
  const holds = {
    // past the tree cap only the user's own yes opens (023 §3.3); below it, B asks the manager and A the user
    overCap: () => (state.treeFull || state.arrangement === 'A' ? has('overCap', 'self') : has('overCap', 'manager') && band === 'clear'),
    heavier: () => has('heavier', 'self'),
    budget: () => has('budget', 'self'),
    rung: () => routeApproved || has('rung', 'self') || (decision.approval === 'ask' && sessionAllows(lines, caller, ['heavier', 'rung'], decision.class)),
    dayCap: () => has('dayCap', 'self'),
  };
  const gates = GATES.filter((g) => need[g]);
  const open = gates.filter((g) => !holds[g]()).map((kind) => ({ kind, exit: GATE_EXIT[kind][0], code: GATE_EXIT[kind][1] }));
  return { refuse, gates, open, state, day, decelerated };
}

/** The first gate of a pending consult with no approval line for `id` yet (approve clears gates in order). */
export const nextGate = (gates, lines, id) => gates.find((g) => !approvalsOf(lines, id, g)
  .some((l) => (g === 'overCap' ? true : l.by === 'self'))) || null;

/** Whether `by` may clear the `overCap` gate as the caller's manager (023 §3.3 row B). */
export const managerMayApprove = (state, by, band) =>
  state.arrangement === 'B' && state.superiorManager === by && !state.treeFull && band === 'clear';

// ---- rollups and nudge (023 §3.7, §3.8)

/** Per consult, per coordinator (along `replaced_by`) and per manager tree, over the last `days` days. */
export function rollups({ roles, lines, now, days = 14 }) {
  const canon = canonOf(roles);
  const from = now - days * DAY;
  const closes = new Map();
  for (const l of lines) if (l.t === 'cortex.close' && !closes.has(l.id)) closes.set(l.id, l);
  const seen = new Set();
  const consults = [];
  for (const o of lines) {
    if (o.t !== 'cortex.open' || !o.id || seen.has(o.id)) continue;
    seen.add(o.id);
    const c = closes.get(o.id) || null;
    consults.push({ id: o.id, caller: o.caller, coordinator: canon(o.caller), manager: o.manager || null, at: o.at, live: !c,
      tokens: c ? num(c.tokens) : 0, cost: c ? num(c.cost) : 0, unit: c ? c.unit || null : null, estimated: c ? !!c.estimated : false,
      result: c ? c.result : null, inWindow: Date.parse(o.at) >= from });
  }
  const sum = (list) => ({
    live: list.filter((c) => c.live).length, consults: list.filter((c) => c.inWindow).length,
    tokens: list.filter((c) => c.inWindow).reduce((s, c) => s + c.tokens, 0),
    cost: Math.round(list.filter((c) => c.inWindow).reduce((s, c) => s + c.cost, 0) * 100) / 100,
    estimated: list.some((c) => c.inWindow && c.estimated),
  });
  const coordinators = [...new Set(consults.map((c) => c.coordinator))].sort().map((id) => ({ id, ...sum(consults.filter((c) => c.coordinator === id)) }));
  const managers = [...new Set([...roles.values()].filter((r) => r.role === 'manager' && !r.replaced_by).map((r) => r.id))].sort().map((m) => ({
    id: m, ...sum(consults.filter((c) => chain(roles, canon, c.coordinator).includes(m))),
  }));
  return { consults, coordinators, managers };
}

const TRIGGER_KINDS = new Set(['hard-bug', 'design']);

/** The anti-underuse nudge over a rolling 14 days (023 §3.8). Never an exit code. */
export function nudge({ lines, now, preset }) {
  const from = now - 14 * DAY;
  const inWin = (l) => { const at = Date.parse(l.at); return at >= from && at <= now; };
  const decisions = new Map(lines.filter((l) => l.t === 'decision' && l.id).map((l) => [l.id, l]));
  let events = lines.filter((l) => l.t === 'decision' && !l.consult && inWin(l)
    && (TRIGGER_KINDS.has(l.kind) || (l.kind === 'merge' && ((l.signals || []).includes('conflict') || /conflict/.test(l.matchedRule || ''))))).length;
  const fails = new Map(); // T5: a second retry or failed on one unit
  for (const l of lines) {
    if (l.t !== 'outcome' || !['retry', 'failed'].includes(l.result)) continue;
    const d = decisions.get(l.id);
    const unit = d && d.unit;
    if (!unit) continue;
    const n = (fails.get(unit) || { n: 0, at: null });
    fails.set(unit, { n: n.n + 1, at: n.n + 1 === 2 ? l.at : n.at });
  }
  for (const f of fails.values()) if (f.n >= 2 && inWin({ at: f.at })) events++;
  const consults = lines.filter((l) => l.t === 'cortex.open' && inWin(l)).length;
  const overBudget = lines.filter((l) => l.t === 'cortex.close' && inWin(l) && (l.warnings || []).includes('CORTEX_OVER_BUDGET')).length;
  const [lo, hi] = NUDGE_BAND[preset] || NUDGE_BAND.moderate;
  const rate = events ? Math.round((consults / events) * 100) / 100 : null;
  let code = null;
  if (events >= 3 && consults === 0) code = 'CORTEX_UNDERUSED';
  else if (events >= 5 && rate < lo) code = 'CORTEX_UNDERUSED';
  else if ((events >= 5 && rate > hi) || overBudget >= 2) code = 'CORTEX_OVERUSED';
  return { events, consults, rate, band: [lo, hi], overBudget, code };
}

// ---- report shape (023 §3.6)

export const HEADINGS = Object.freeze(['Recommendation', 'Alternatives', 'Risks', 'Confidence', 'Check next', 'Usage']);
const LIMITS = { Recommendation: ['lines', 5], Alternatives: ['items', 3], Risks: ['items', 5], 'Check next': ['items', 3] };

/** `{ ok, problems[] }`: the six headings in order, at most 60 lines, the per-section caps, a confidence level. */
export function checkReport(text) {
  const problems = [];
  const lines = String(text || '').replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  if (lines.length > 60) problems.push('more than 60 lines');
  const found = [];
  const body = {};
  let cur = null;
  for (const l of lines) {
    const m = /^#{1,3}\s+(.+?)\s*#*\s*$/.exec(l);
    const h = m && HEADINGS.find((x) => x.toLowerCase() === m[1].trim().toLowerCase());
    if (h) { found.push(h); cur = h; body[h] = []; continue; }
    if (cur && l.trim()) body[cur].push(l);
  }
  const missing = HEADINGS.filter((h) => !found.includes(h));
  if (missing.length) problems.push(`missing: ${missing.join(', ')}`);
  else if (HEADINGS.some((h, i) => found.indexOf(h) !== i) || found.length !== HEADINGS.length) problems.push('headings out of order or repeated');
  for (const [h, [what, max]] of Object.entries(LIMITS)) {
    const b = body[h] || [];
    const n = what === 'lines' ? b.length : b.filter((l) => /^\s*([-*]|\d+[.)])\s+/.test(l)).length;
    if (n > max) problems.push(`${h}: more than ${max} ${what}`);
  }
  if (body.Confidence && !/\b(low|medium|high)\b/i.test(body.Confidence.join(' '))) problems.push('Confidence: low, medium or high');
  return { ok: !problems.length, problems };
}

/** Paths whose content changed or that appeared between two snapshots (`{ path: sha }`), sorted. */
export const snapshotDiff = (before, after) => Object.keys(after).filter((p) => before[p] !== after[p]).sort();
