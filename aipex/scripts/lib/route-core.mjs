// Spec 010 F1 router core: `route(task, effective, limits, catalog, now)`. Pure: no file, no environment, no
// clock, no network (010 §2 principle 1, §8). The shell (`scripts/route.mjs`) gathers the inputs, assigns the
// decision id and writes the ledger. Spec 023 §3.4 adds the `consult` rules. No model name lives here.
import { band, costKeys } from './limits-core.mjs';

const CLASSES = ['fast', 'standard', 'reasoning', 'frontier'];
const EFFORTS = ['low', 'medium', 'high', 'max'];
export const SIGNALS = ['silent', 'decided', 'unknownCause', 'visualOnly', 'readOnly', 'conflict', 'reversible'];
const W = { none: 0, notify: 1, ask: 2, approver: 3 };
const BILLING_ORDER = ['local', 'free', 'subscription', 'api-company-pool', 'api-personal', 'api-company'];
const CI = (c) => CLASSES.indexOf(c);
const EI = (e) => EFFORTS.indexOf(e);

// 010 §3.3 kind table: class, effort, QA by default, startsStrong, silent variant (signal and its class/effort).
const KIND = {
  'hard-bug': { cls: 'reasoning', effort: 'high', qa: true, strong: true },
  design: { cls: 'reasoning', effort: 'high', qa: true, strong: true },
  merge: { cls: 'standard', effort: 'medium', qa: true, via: 'conflict', vCls: 'reasoning', vEffort: 'medium' },
  'spec-impl': { cls: 'standard', effort: 'medium', qa: true, via: 'silent', vCls: 'reasoning', vEffort: 'medium' },
  polish: { cls: 'standard', effort: 'low', qa: false },
  mechanical: { cls: 'fast', effort: 'medium', qa: false },
  docs: { cls: 'standard', effort: 'medium', qa: false },
  sweep: { cls: 'fast', effort: 'low', qa: false },
  probe: { cls: 'fast', effort: 'medium', qa: false },
  qa: { cls: 'standard', effort: 'medium', qa: false, via: 'silent', vCls: 'reasoning', vEffort: 'medium' },
  review: { cls: 'standard', effort: 'medium', qa: false },
};
export const KINDS = Object.keys(KIND);
const READING = new Set(['sweep', 'probe', 'qa', 'review']);

const MSG = {
  LEADERSHIP_NOT_ROUTED: ['Leadership is not routed: coordinators are opened by the owner.', 'Liderança não é roteada: coordenadores são abertos pelo dono.'],
  USAGE: ['Give --kind or --signals.', 'Passe --kind ou --signals.'],
  KIND_UNKNOWN: ['Unknown kind.', 'Tipo desconhecido.'],
  SIGNAL_UNKNOWN: ['Unknown signal or size.', 'Sinal ou tamanho desconhecido.'],
  AUTHOR_REQUIRED: ['qa and review need --author-model and --author-harness.', 'qa e review precisam de --author-model e --author-harness.'],
  REASON_SHORT: ['A reason has at least 15 characters.', 'Um motivo tem pelo menos 15 caracteres.'],
  EFFECTIVE_VERSION: ['The router accepts only aipex/effective/1.', 'O roteador aceita só aipex/effective/1.'],
  CATALOG_GAP: ['No enabled harness has a rung of this class with a model: fix the catalog, never the harness default.',
    'Nenhum assistente habilitado tem um degrau desta classe com modelo: corrija o catálogo, nunca o padrão do assistente.'],
  NO_CANDIDATE: ['No candidate is left; skipped[] says why.', 'Não sobrou candidato; skipped[] diz por quê.'],
};
const fail = (exit, id, extra = {}) => ({ exit, error: { id, message_en: MSG[id][0], message_pt: MSG[id][1], ...extra } });

/** 010 §3.3: the kind, the row that matched, and whether the silent variant or startsStrong applies. */
export function classify({ kind, signals = [], size } = {}) {
  const s = new Set(signals);
  let k = kind;
  let rule;
  if (k) {
    rule = `kind:${k}`;
    if (k === 'polish' && s.has('silent')) { k = 'spec-impl'; rule = 'kind:polish silent -> spec-impl'; } // polish has no silent variant
  } else {
    const decided = s.has('decided');
    const rows = [
      [s.has('unknownCause'), 'hard-bug', 'signals#1 unknownCause'],
      [s.has('conflict'), 'merge', 'signals#2 conflict'],
      [s.has('readOnly'), 'sweep', 'signals#3 readOnly'],
      [!decided, 'design', 'signals#4 not decided'],
      [s.has('visualOnly') && !s.has('silent'), 'polish', 'signals#5 visualOnly'],
      [s.has('silent'), 'spec-impl', 'signals#6 silent'],
      [size === 'small' && s.has('reversible'), 'mechanical', 'signals#7 decided small reversible'],
      [true, 'spec-impl', 'signals#8 otherwise'],
    ];
    [, k, rule] = rows.find((r) => r[0]);
  }
  const def = KIND[k];
  const variant = !!def.via && s.has(def.via);
  const silent = variant || (s.has('silent') && !READING.has(k));
  return { kind: k, matchedRule: rule, variant, silent, startsStrong: !!def.strong || variant };
}

/** 016 gate ref: `<harness or *>:<class or bucket>`, or a rung id. */
const gateHit = (ref, rung) => {
  const i = ref.indexOf(':');
  if (i < 0) return ref === rung.id;
  const h = ref.slice(0, i);
  const t = ref.slice(i + 1);
  return (h === '*' || h === rung.harness) && (t === rung.class || t === rung.bucket);
};
const heavier = (a, b) => (W[a] >= W[b] ? a : b);

/** 010 §3.7 a and b: billing floor and permissiveness level, the heavier of both. Pure; gates come later. */
export function approvalOf({ cls, billing, pool = false, level, band: bandOf = null, paceOver = false }) {
  const top = cls === 'frontier';
  const reasoning = cls === 'reasoning';
  let floor = 'none';
  if (billing === 'subscription' && top) floor = bandOf === 'clear' && !paceOver ? 'notify' : 'ask';
  else if (billing === 'api-personal' && top) floor = 'ask';
  else if (billing === 'api-company') floor = top ? 'approver' : reasoning ? (pool ? 'notify' : 'ask') : 'none';
  const perm = level <= 0 ? 'ask' : top ? (level >= 3 ? 'notify' : 'ask') : reasoning ? (level >= 2 ? 'none' : 'ask') : 'none';
  return heavier(floor, perm);
}

/** Never-routed cells of the floor table (step 5). */
const floorRefuses = (billing, cls, silent) =>
  (billing === 'free' && (cls === 'reasoning' || cls === 'frontier' || silent)) || (billing === 'local' && silent);

const usable = (r) => r.class && CI(r.class) >= 0 && !r.retired;
const disabledHarnesses = (e) => new Set([...(e.policy.harnesses.disabled || []), ...(e.overrides.freeze.harnesses || [])]);

/** The strongest rung with a model on a harness: highest class, then capability, then id. */
export function strongestRung(catalog, harness) {
  const list = (catalog.rungs || []).filter((r) => r.harness === harness && usable(r) && r.model);
  return list.sort((a, b) => CI(b.class) - CI(a.class) || (b.capability || 0) - (a.capability || 0) || (a.id < b.id ? -1 : 1))[0] || null;
}

/**
 * 012 §8 `CATALOG_GAP`: classes used by a kind (table or `policy.kinds`) with no rung that has a model on an
 * enabled harness (one with an account, not disabled or frozen). No accounts: nothing to report.
 */
export function catalogGaps(effective, catalog) {
  const off = disabledHarnesses(effective);
  const enabled = new Set(effective.accounts.map((a) => a.harness).filter((h) => !off.has(h)));
  if (!enabled.size) return [];
  const used = new Map();
  const add = (c, k) => { if (CI(c) >= 0) used.set(c, [...new Set([...(used.get(c) || []), k])]); };
  for (const [k, d] of Object.entries(KIND)) { add(d.cls, k); if (d.vCls) add(d.vCls, k); }
  for (const [k, o] of Object.entries(effective.policy.kinds || {})) if (o && o.class) add(o.class, k);
  const has = (c) => (catalog.rungs || []).some((r) => r.class === c && usable(r) && r.model && enabled.has(r.harness));
  return CLASSES.filter((c) => used.has(c) && !has(c)).map((c) => ({ class: c, kinds: used.get(c).sort() }));
}

function sizeTask(c, effective, consult, reasons) {
  const def = KIND[c.kind];
  let cls = c.variant ? def.vCls : def.cls;
  let effort = c.variant ? def.vEffort : def.effort;
  const o = (effective.policy.kinds || {})[c.kind];
  if (o && (o.class || o.effort)) {
    if (o.class) cls = o.class;
    if (o.effort) effort = o.effort;
    reasons.push({ code: 'KIND_OVERRIDE' });
  }
  if (c.silent) {
    if (CI(cls) < CI('standard')) cls = 'standard';
    if (EI(effort) < EI('medium')) effort = 'medium';
    reasons.push({ code: 'SILENT_FLOOR' });
  }
  const profile = effective.policy.profile;
  const protectedKind = c.silent || c.startsStrong;
  if (profile === 'frugal' && !protectedKind) {
    const [c0, e0] = [cls, effort];
    cls = CLASSES[Math.max(0, CI(cls) - 1)];
    effort = EFFORTS[Math.max(0, EI(effort) - 1)];
    if (c0 !== cls || e0 !== effort) reasons.push({ code: 'PROFILE_SHIFT', detail: 'frugal' });
  } else if (profile === 'max-quality' && protectedKind && EI(effort) < EI('high')) {
    effort = EFFORTS[EI(effort) + 1];
    reasons.push({ code: 'PROFILE_SHIFT', detail: 'max-quality' });
  }
  if (consult) {
    const maxOk = profile === 'max-quality' || consult.trigger === 'T5';
    const e0 = effort;
    if (EI(effort) < EI('high')) effort = 'high';
    if (effort === 'max' && !maxOk) effort = 'high';
    if (e0 !== effort) reasons.push({ code: 'CONSULT_EFFORT' });
  }
  return { cls, effort };
}

function nearestEffort(want, list, up) {
  if (!Array.isArray(list) || !list.length || list.includes(want)) return want;
  const ranked = list.filter((e) => EI(e) >= 0).sort((a, b) => {
    const d = Math.abs(EI(a) - EI(want)) - Math.abs(EI(b) - EI(want));
    return d || (up ? EI(b) - EI(a) : EI(a) - EI(b));
  });
  return ranked[0] || want;
}

function launchOf(h, rung, effort, consult) {
  const L = h.launch;
  if (!consult && effort && rung.agents && rung.agents[effort]) return { agent: rung.agents[effort], argv: null };
  if (consult && !Array.isArray(L.readOnly)) return { agent: 'cortex', argv: null }; // agents/cortex.md, model passed explicitly
  const how = (L.effort && L.effort.how) || 'none';
  const eff = effort && L.effort && L.effort.map && L.effort.map[effort] ? L.effort.map[effort] : effort;
  const model = how === 'suffix' && effort ? L.effort.format.replace('{model}', rung.model).replace('{effort}', eff) : rung.model;
  const argv = [...L.command, ...L.model.map((x) => x.replace('{model}', model))];
  if (how === 'arg' && effort) argv.push(...L.effort.arg.map((x) => x.replace('{effort}', eff)));
  if (consult) argv.push(...L.readOnly);
  return { agent: null, argv };
}

function question(a) {
  return {
    needs: 'billing', account: a.id, harness: a.harness, label: a.label,
    question_en: `How is "${a.label}" paid? I will not send it work until you tell me.`,
    question_pt: `Como "${a.label}" é cobrada? Não mando trabalho para ela até você me dizer.`,
    options: ['subscription', 'api-company', 'api-personal', 'free', 'local', 'unknown'],
    store: `aipex account add --id ${a.id}`,
  };
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const SOURCE_RANK = (s) => (s === 'local' ? 0 : s === 'team' ? 1 : 2);

// ---- F2 (010 §5): bands, reserve, mix, caps

const BAND_RANK = { clear: 0, limit: 1, unknown: 1, stop: 2 };
const F2_EXIT_ORDER = ['CAP_PARALLEL', 'BRAKE_STOP', 'BLOCKED', 'CAP_SPEND', 'BRAKE_LIMIT'];

/** `maxFronts` of a `limit` band: the tightest of the `limit` brakes that carry one, or null. */
const maxFrontsOf = (brakes) => {
  const list = (brakes || []).filter((b) => b.action === 'limit' && typeof b.maxFronts === 'number').map((b) => b.maxFronts);
  return list.length ? Math.min(...list) : null;
};

/** Does a `downshift` brake match a window at pace `over` in this record? */
const paceOverOf = (rec, brakes) => {
  if (!rec) return false;
  const over = (rec.windows || []).filter((w) => w.pace === 'over');
  if (!over.length) return false;
  return (brakes || []).some((b) => b.action === 'downshift' && (b.window === 'any' || (b.window === 'binding' ? rec.binding && over.some((w) => w.id === rec.binding.window) : over.some((w) => w.id === b.window))));
};

/** Harnesses whose accounts hold the coordinator (010 §5.2, §4.4): `--coordinator`, else the leadership keys. */
function reservedHarnesses(task, policy, rungs) {
  if (task.coordinator) return new Set([task.coordinator]);
  const lead = policy.leadership || {};
  const entries = lead.mode === 'multimodel' ? lead.harnesses || [] : lead.harness ? [lead.harness] : [];
  return new Set(entries.map((x) => (rungs.find((r) => r.id === x) || { harness: x }).harness));
}

/**
 * `route(task, effective, limits, catalog, now, ledgerSummary) -> { exit, decision | question | error }` (010 §3.1, §5.1).
 * `task`: `{ kind, signals, size, harness, rung, authorModel, authorHarness, reason, why, consult, parallelLive, browser, coordinator }`;
 * `consult`: `{ trigger, coordinator, coordinatorRung, coordinatorEffort, away, heavierApproved }` (023 §3.4).
 * `limits`: 017 records, read only through `band` and window pace; `now`: ISO timestamp.
 * `ledgerSummary`: `aipex/ledger-summary/1` built by the shell from the ledger (mix shares, spend percent, live Cortex), or null.
 */
export function route(task, effective, limits, catalog, now, ledgerSummary = null) {
  if (!effective || effective.schema !== 'aipex/effective/1') return fail(8, 'EFFECTIVE_VERSION');
  const t = task || {};
  const signals = t.signals || [];
  if (t.kind === 'lead') return fail(2, 'LEADERSHIP_NOT_ROUTED');
  if (!t.kind && !signals.length) return fail(2, 'USAGE');
  if (t.kind && !KIND[t.kind]) return fail(2, 'KIND_UNKNOWN');
  if (signals.some((s) => !SIGNALS.includes(s)) || (t.size && !['small', 'medium', 'large'].includes(t.size))) return fail(2, 'SIGNAL_UNKNOWN');
  if (['qa', 'review'].includes(t.kind) && (!t.authorModel || !t.authorHarness)) return fail(2, 'AUTHOR_REQUIRED');
  if (t.reason !== undefined && t.reason !== null && String(t.reason).trim().length < 15) return fail(2, 'REASON_SHORT');
  const hasReason = typeof t.reason === 'string' && t.reason.trim().length >= 15;

  const at = Date.parse(now);
  const priceDate = new Date(at).toISOString().slice(0, 10);
  const policy = effective.policy;
  const c = classify({ kind: t.kind, signals, size: t.size });
  const reasons = [];
  const consult = t.consult || null;
  const { cls, effort: want } = sizeTask(c, effective, consult, reasons);
  const group = ['qa', 'review'].includes(c.kind) ? 'qa' : CI(cls) >= CI('reasoning') ? 'heavy' : 'bulk';
  const depth = policy.qa.depth;
  const def = KIND[c.kind];
  const qaRequired = !['qa', 'review'].includes(c.kind)
    && (c.silent || (depth === 'all-non-visual' && def.qa) || (depth === 'risk' && def.strong === true));

  const rungs = [...(catalog.rungs || [])].sort(byId);
  const harnesses = catalog.harnesses || {};
  const accounts = [...effective.accounts].sort(byId);
  const skipped = [];
  const seen = new Set();
  const skip = (e) => { const k = JSON.stringify(e); if (!seen.has(k)) { seen.add(k); skipped.push(e); } };
  const trace = [];
  const pairKey = (p) => `${p.rung.id}@${p.account.id}`;

  // Consult: the coordinator's rung and effort (023 §3.4).
  let coord = null;
  let coordHarness = null;
  let coordEffort = 'high';
  if (consult) {
    const lead = policy.leadership || {};
    const first = lead.mode === 'multimodel' ? (lead.harnesses || [])[0] : lead.harness;
    coord = consult.coordinatorRung ? rungs.find((r) => r.id === consult.coordinatorRung) || null
      : first ? rungs.find((r) => r.id === first) || strongestRung(catalog, first) : null;
    coordHarness = consult.coordinator || (coord && coord.harness) || null;
    coordEffort = consult.coordinatorEffort || 'high';
  }
  const heavierThan = (r, effort) => !!coord && (CI(r.class) > CI(coord.class)
    || (CI(r.class) === CI(coord.class) && (r.capability || 0) > (coord.capability || 0))
    || (r.id === coord.id && EI(effort) > EI(coordEffort)));
  const heavierByModel = (r) => heavierThan(r, 'low') && r.id !== coord.id;
  const cross = (r) => !!coordHarness && r.harness !== coordHarness && (!coord || !coord.family || r.family !== coord.family);

  // F2 readings per account: the record, its band (no record reads as `unknown`, 017 rule 5) and pace (010 §5.2).
  const brakes = policy.brakes || [];
  const recOf = new Map(accounts.map((a) => [a.id, (limits || []).find((r) => r.account === a.id) || null]));
  const bandOf = new Map(accounts.map((a) => [a.id, recOf.get(a.id) ? band(recOf.get(a.id), brakes) : 'unknown']));
  const paceOver = new Map(accounts.map((a) => [a.id, paceOverOf(recOf.get(a.id), brakes)]));
  const down = !c.silent && !c.startsStrong && CI(cls) > 0 ? CLASSES[CI(cls) - 1] : null;
  const shifted = (a) => !!down && paceOver.get(a.id);

  // Step 1: class (one step down for accounts ahead of pace, PACE_DOWNSHIFT). Step 2: profiled harness.
  const allH = [...new Set([...Object.keys(harnesses), ...rungs.map((r) => r.harness)])].sort();
  const r1 = rungs.filter((r) => usable(r) && (r.class === cls || (down && r.class === down && accounts.some((a) => a.harness === r.harness && shifted(a)))));
  for (const h of allH) if (!r1.some((r) => r.harness === h && r.class === cls)) skip({ harness: h, code: 'NO_RUNG_FOR_CLASS' });
  trace.push({ step: 1, rule: 'class', before: rungs.map((r) => r.id), after: r1.map((r) => r.id) });
  const profiled = new Set(accounts.map((a) => a.harness));
  for (const h of [...new Set(r1.map((r) => r.harness))]) if (!profiled.has(h)) skip({ harness: h, code: 'HARNESS_UNPROFILED' });
  const r2 = r1.filter((r) => profiled.has(r.harness));
  trace.push({ step: 2, rule: 'profiled', before: r1.map((r) => r.id), after: r2.map((r) => r.id) });

  let live = [];
  for (const rung of r2) {
    for (const account of accounts) if (account.harness === rung.harness && rung.class === (shifted(account) ? down : cls)) live.push({ rung, account });
  }
  for (const a of accounts) if (shifted(a) && r2.some((r) => r.harness === a.harness) && !live.some((p) => p.account === a)) skip({ harness: a.harness, account: a.id, code: 'NO_RUNG_FOR_CLASS', detail: down });
  const considered = accounts.filter((a) => live.some((p) => p.account === a));
  if (live.some((p) => p.rung.class !== cls)) reasons.push({ code: 'PACE_DOWNSHIFT', detail: `${cls} -> ${down}` });
  let pending = []; // removed only by BILLING_UNKNOWN: still checked by the later steps (010 §3.5)
  const filter = (step, rule, test, { pendingToo = true } = {}) => {
    const before = live.map(pairKey);
    live = live.filter((p) => { const s = test(p); if (s) skip(s); return !s; });
    if (pendingToo) pending = pending.filter((p) => !test(p));
    trace.push({ step, rule, before, after: live.map(pairKey) });
  };

  const off = new Set(policy.harnesses.disabled || []);
  const fz = effective.overrides.freeze;
  filter(3, 'enabled', ({ rung }) => (off.has(rung.harness) ? { harness: rung.harness, code: 'DISABLED' }
    : fz.harnesses.includes(rung.harness) ? { harness: rung.harness, code: 'FROZEN' }
      : fz.rungs.includes(rung.id) || fz.classes.includes(rung.class) ? { rung: rung.id, code: 'FROZEN' }
        : (policy.neverUse || []).some((g) => gateHit(g, rung)) ? { rung: rung.id, code: 'NEVER_USE' } : null));
  const before4 = live.map(pairKey);
  pending = live.filter((p) => p.account.billing === 'unknown');
  live = live.filter((p) => p.account.billing !== 'unknown');
  for (const p of pending) skip({ harness: p.account.harness, account: p.account.id, code: 'BILLING_UNKNOWN' });
  trace.push({ step: 4, rule: 'billing known', before: before4, after: live.map(pairKey) });
  filter(5, 'billing floor', ({ rung, account }) => (floorRefuses(account.billing, rung.class, c.silent) ? { rung: rung.id, account: account.id, code: 'BILLING_FLOOR' } : null), { pendingToo: false });
  const authorFamilies = new Set(rungs.filter((r) => t.authorModel && r.model === t.authorModel && r.family).map((r) => r.family));
  filter(6, 'different model', ({ rung }) => (['qa', 'review'].includes(c.kind)
    && (rung.model === t.authorModel || (rung.family && authorFamilies.has(rung.family))) ? { rung: rung.id, code: 'SAME_MODEL' } : null));
  filter(7, 'restricted', ({ rung }) => ((t.harness && rung.harness !== t.harness) || (t.rung && rung.id !== t.rung) ? { rung: rung.id, code: 'RESTRICTED' } : null));
  filter(8, 'model', ({ rung }) => (rung.model ? null : { rung: rung.id, code: 'MODEL_NULL' }));
  if (consult && consult.away && !consult.heavierApproved && coord) {
    filter('8c', 'consult away', ({ rung }) => (heavierByModel(rung) ? { rung: rung.id, code: 'CORTEX_HEAVIER_SKIPPED' } : null));
  }

  // Cost keys over the rungs still in play (017 costKeys: one unit, else costIndex for all).
  const inPlay = [...new Map(live.map((p) => [p.rung.id, p.rung])).values()];
  const { keys, by } = costKeys(inPlay, priceDate);
  const cost = (p) => keys.get(p.rung.id);
  if (by === 'costIndex' && inPlay.length > 1) reasons.push({ code: 'COST_BY_INDEX' });

  // Step 9: per (harness, account, bucket) the cheapest rung; ties by higher capability.
  const best = new Map();
  const sib = (a, b) => cost(a) - cost(b) || (b.rung.capability || 0) - (a.rung.capability || 0) || byId(a.rung, b.rung);
  for (const p of live) {
    const k = `${p.rung.harness}|${p.account.id}|${p.rung.bucket ?? p.rung.id}`;
    if (!best.has(k) || sib(p, best.get(k)) < 0) best.set(k, p);
  }
  filter(9, 'cheapest sibling', (p) => {
    const k = `${p.rung.harness}|${p.account.id}|${p.rung.bucket ?? p.rung.id}`;
    return best.get(k) === p ? null : { rung: p.rung.id, code: 'COSTLIER_SIBLING' };
  }, { pendingToo: false });

  if (!live.length) {
    const offH = disabledHarnesses(effective);
    const enabled = new Set(accounts.map((a) => a.harness).filter((h) => !offH.has(h)));
    const gap = enabled.size > 0 && !rungs.some((r) => usable(r) && r.class === cls && r.model && enabled.has(r.harness));
    if (gap) return fail(13, 'CATALOG_GAP', { class: cls, skipped });
    if (pending.length) return { exit: 12, question: question(pending[0].account) };
    return fail(13, 'NO_CANDIDATE', { class: cls, skipped });
  }

  // F2 (010 §5.2), after step 9 and before the order. A consult route is the caller's first live Cortex: exempt from
  // CAP_PARALLEL and LEADER_RESERVE, and its maxFronts counts only live Cortex beyond each coordinator's first (023 §3.3).
  const S = ledgerSummary || {};
  const cortexExtra = (S.cortex && S.cortex.beyondFirst) || 0;
  const fronts = consult ? cortexExtra : (t.parallelLive || 0) + cortexExtra;
  const quota = considered.map((a) => {
    const r = recOf.get(a.id);
    return {
      harness: a.harness, account: a.id, origin: r ? r.origin : 'none', freshness: r ? r.freshness : 'none', confidence: r ? r.confidence : 'none',
      ageMinutes: r ? r.ageMinutes : null, band: bandOf.get(a.id), window: r && r.binding ? r.binding.window : null,
      remainingPct: r && r.binding ? r.binding.remainingPct : null, remainingUnits: r && r.binding ? r.binding.remainingUnits : null,
    };
  });
  for (const a of considered) if (recOf.get(a.id) && recOf.get(a.id).freshness === 'stale') reasons.push({ code: 'STALE', detail: `${a.harness} ${recOf.get(a.id).ageMinutes} min` });
  const caps = policy.caps || {};
  const par = caps.parallel || {};
  const capHit = !consult && ((typeof par.max === 'number' && fronts >= par.max) || (t.browser && typeof par.withBrowser === 'number' && fronts >= par.withBrowser));
  if (capHit) filter('f2', 'parallel cap', () => ({ code: 'CAP_PARALLEL', detail: `${fronts} live` }), { pendingToo: false });
  filter('f2', 'brakes', ({ account }) => {
    const b = bandOf.get(account.id);
    const rec = recOf.get(account.id);
    if (rec && rec.blocked === true) return { harness: account.harness, account: account.id, code: 'BLOCKED' };
    if (b === 'stop') return { harness: account.harness, account: account.id, code: 'BRAKE_STOP' };
    return null;
  }, { pendingToo: false });
  const spendHit = (h) => Object.entries((caps.spend || {})[h] || {}).find(([k, cap]) => {
    const w = k.replace(/Pct$/, '');
    const pct = S.spend && S.spend[h] && S.spend[h][w] ? S.spend[h][w].pct : null;
    return typeof cap === 'number' && typeof pct === 'number' && pct >= cap;
  });
  filter('f2', 'spend caps', ({ rung }) => { const hit = spendHit(rung.harness); return hit ? { harness: rung.harness, code: 'CAP_SPEND', detail: hit[0] } : null; }, { pendingToo: false });
  const mf = maxFrontsOf(brakes);
  filter('f2', 'limit fronts', ({ account }) => (BAND_RANK[bandOf.get(account.id)] === 1 && mf !== null && fronts >= mf
    ? { harness: account.harness, account: account.id, code: 'BRAKE_LIMIT', detail: `${fronts} of ${mf}` } : null), { pendingToo: false });
  const reserved = reservedHarnesses(t, policy, rungs);
  if (consult && live.some((p) => reserved.has(p.account.harness))) reasons.push({ code: 'CONSULT_RESERVE' });
  else if (live.length) {
    const kept = live.filter((p) => !(reserved.has(p.account.harness) && bandOf.get(p.account.id) !== 'clear'));
    if (!kept.length) reasons.push({ code: 'LEADER_RESERVE_LAST' });
    else filter('f2', 'leader reserve', (p) => (kept.includes(p) ? null : { harness: p.account.harness, account: p.account.id, code: 'LEADER_RESERVE' }), { pendingToo: false });
  }
  if (!live.length) {
    if (pending.length) return { exit: 12, question: question(pending[0].account) };
    const code = F2_EXIT_ORDER.find((x) => skipped.some((s) => s.code === x)) || 'NO_CANDIDATE';
    const first = skipped.find((s) => s.code === code) || {};
    const decision = {
      schema: 'aipex/route-decision/1', id: null, at: new Date(at).toISOString(), priceDate,
      kind: c.kind, matchedRule: c.matchedRule, group, class: cls, effort: null,
      harness: null, account: null, rung: null, model: null, launch: null,
      approval: null, needsApproval: false, approverLabel: null, reasonRequired: false,
      qa: { required: qaRequired, mustDiffer: { models: [], families: [] }, suggested: null },
      reasons, skipped, preferences: [],
      effective: { fingerprint: effective.fingerprint, warnings: [...new Set((effective.warnings || []).map((w) => w.id))] },
      catalog: catalog.hash || null,
      next: null, quota, brake: { code, ...(first.detail ? { detail: first.detail } : {}), parallelLive: fronts, maxFronts: mf },
    };
    if (t.why) decision.trace = trace;
    return { exit: 11, decision };
  }
  if (live.some((p) => BAND_RANK[bandOf.get(p.account.id)] === 1)) {
    reasons.push({ code: 'BRAKE_LIMIT', detail: [...new Set(live.filter((p) => BAND_RANK[bandOf.get(p.account.id)] === 1).map((p) => p.account.harness))].join(', ') });
  }

  // Mix (010 §5.2): share of the bucket over target + tolerance, and pool accounts without a mix.
  const mixOver = (p) => {
    const m = (policy.mix || {})[p.rung.harness];
    const target = m && m.targets ? m.targets[p.rung.bucket] : undefined;
    const sh = S.mix && S.mix[p.rung.harness] && S.mix[p.rung.harness].shares ? S.mix[p.rung.harness].shares[p.rung.bucket] : undefined;
    return typeof target === 'number' && typeof sh === 'number' && sh > target + (m.tolerance || 0);
  };
  const cheapestBucket = (h) => {
    const list = rungs.filter((r) => r.harness === h && usable(r) && r.model);
    const { keys } = costKeys(list, priceDate);
    return list.sort((a, b) => keys.get(a.id) - keys.get(b.id) || byId(a, b)).map((r) => r.bucket ?? r.id)[0];
  };
  const poolNoMix = (p) => p.account.billing === 'api-company' && p.account.pool && !(policy.mix || {})[p.rung.harness]
    && (p.rung.bucket ?? p.rung.id) !== cheapestBucket(p.rung.harness);

  // Approval per candidate (010 §3.7), then the total order (§3.5).
  const approvers = effective.approvals.approvers || {};
  const gates = policy.gates || {};
  const prefer = (policy.harnesses.prefer || {})[group] || [];
  const cand = live.map((p) => {
    const level = policy.permissiveness[p.account.billing] ?? 0;
    let approval = approvalOf({
      cls: p.rung.class, billing: p.account.billing, pool: p.account.pool, level,
      band: bandOf.get(p.account.id), paceOver: (((recOf.get(p.account.id) || {}).windows) || []).some((w) => w.pace === 'over'), // 3.7 floor: any window ahead of pace
    });
    const over = mixOver(p);
    const noMix = poolNoMix(p);
    if (noMix) approval = heavier(approval, 'ask');
    if ((gates.human || []).some((g) => gateHit(g, p.rung))) approval = heavier(approval, 'ask');
    if ((gates.notify || []).some((g) => gateHit(g, p.rung))) approval = heavier(approval, 'notify');
    const reasonRequired = (gates.reason || []).some((g) => gateHit(g, p.rung));
    const who = p.account.approver ? approvers[p.account.approver] : undefined;
    if (approval === 'ask' && who && typeof who === 'object') approval = 'approver';
    else if (approval === 'approver' && (!who || who === 'self')) approval = 'ask';
    let allowance = null;
    if (approval === 'ask') {
      allowance = (effective.approvals.allowances || []).find((a) => Date.parse(a.expiresAt) > at && gateHit(a.target, p.rung)
        && (!a.kinds || !a.kinds.length || a.kinds.includes(c.kind))) || null;
      if (allowance) approval = 'notify';
    }
    const pos = prefer.indexOf(p.rung.harness);
    const bill = p.account.billing === 'api-company' && p.account.pool ? 'api-company-pool' : p.account.billing;
    return {
      ...p, approval, reasonRequired, unmet: reasonRequired && !hasReason, allowance,
      approverLabel: approval === 'approver' && who && typeof who === 'object' ? who.label : null,
      cross: consult ? cross(p.rung) : false, pos: pos < 0 ? prefer.length : pos, bill: BILLING_ORDER.indexOf(bill), cost: cost(p),
      band: BAND_RANK[bandOf.get(p.account.id)], over, noMix, level,
    };
  });
  const rest = (a, b) => a.pos - b.pos || a.bill - b.bill || a.cost - b.cost
    || (b.rung.capability || 0) - (a.rung.capability || 0) || byId(a.rung, b.rung) || byId(a.account, b.account);
  // Band first (clear before limit), then over-mix last, then 010 §3.5.
  const f2 = (a, b) => a.band - b.band || a.over - b.over;
  const order = (a, b) => f2(a, b) || W[a.approval] - W[b.approval] || a.unmet - b.unmet || (consult ? b.cross - a.cross : 0) || rest(a, b);
  cand.sort(order);
  let pick = cand[0];
  const ungated = [...cand].sort((a, b) => f2(a, b) || (consult ? b.cross - a.cross : 0) || rest(a, b))[0];
  if (ungated !== pick && (W[ungated.approval] > W[pick.approval] || ungated.unmet)) {
    reasons.push({ code: 'APPROVAL_FIRST', detail: `${ungated.rung.harness} needs ${ungated.unmet ? 'a reason' : ungated.approval}` });
  }
  if (prefer.length) reasons.push({ code: 'PREF_ORDER', detail: `${group}: ${prefer.join(', ')}` });
  if (consult && pick.cross) reasons.push({ code: 'CROSS_PROVIDER' });

  // 016 §3.4 preferences: sideways or down only, never across a gate.
  const prefs = (effective.preferences || []).filter((p) => p && p.route && Array.isArray(p.route.preferHarness) && p.route.preferHarness.length
    && (!Array.isArray(p.route.kinds) || !p.route.kinds.length || p.route.kinds.includes(c.kind)));
  const conflicted = new Set();
  for (const src of new Set(prefs.map((p) => p.source))) {
    const mine = prefs.filter((p) => p.source === src);
    if (new Set(mine.map((p) => JSON.stringify(p.route.preferHarness))).size > 1) for (const p of mine) conflicted.add(p.id);
  }
  const prefOut = [];
  const orig = pick;
  let followed = false;
  for (const p of [...prefs].sort((a, b) => SOURCE_RANK(a.source) - SOURCE_RANK(b.source) || (a.id < b.id ? -1 : 1))) {
    if (conflicted.has(p.id)) { prefOut.push(`ignored ${p.id}: PREF_CONFLICT`); continue; }
    if (followed) { prefOut.push(`ignored ${p.id}: PREF_PRECEDENCE`); continue; }
    let code = null;
    for (const h of p.route.preferHarness) {
      const x = cand.find((q) => q.rung.harness === h);
      if (!x) { code = code || 'NO_CANDIDATE'; continue; }
      if (x.band > orig.band || x.over > orig.over) { code = code || 'BRAKED'; continue; }
      if (W[x.approval] > W[orig.approval] || (x.unmet && !orig.unmet)) { code = code || 'GATED'; continue; }
      if (x.cost > orig.cost) { code = code || 'COSTLIER'; continue; }
      pick = x; followed = true; break;
    }
    prefOut.push(followed ? `followed ${p.id}` : `ignored ${p.id}: ${code}`);
  }

  if (cand.some((x) => x.over)) reasons.push({ code: 'MIX_OVER', detail: [...new Set(cand.filter((x) => x.over).map((x) => `${x.rung.harness}:${x.rung.bucket}`))].join(', ') });
  if (pick.over) {
    // Still the pick while over its mix: at least ask (levels 0-2) or notify (level 3); an ask goes to a named approver.
    let a = heavier(pick.approval, pick.level >= 3 ? 'notify' : 'ask');
    const who = pick.account.approver ? approvers[pick.account.approver] : undefined;
    if (a === 'ask' && who && typeof who === 'object') a = 'approver';
    pick = { ...pick, approval: a, approverLabel: a === 'approver' && who && typeof who === 'object' ? who.label : pick.approverLabel };
  }
  if (pick.noMix) reasons.push({ code: 'POOL_NO_MIX' });

  // Effort for the picked rung, then the launch.
  const h = harnesses[pick.rung.harness] || { launch: { command: [pick.rung.harness], model: [], effort: { how: 'none' } } };
  const how = (h.launch.effort && h.launch.effort.how) || 'none';
  let effort = nearestEffort(want, pick.rung.efforts, c.silent || c.startsStrong);
  if (effort !== want) reasons.push({ code: 'EFFORT_ADJUSTED', detail: `${want} -> ${effort}` });
  if (consult && consult.away && !consult.heavierApproved && coord && pick.rung.id === coord.id && EI(effort) > EI(coordEffort)) {
    effort = coordEffort;
    reasons.push({ code: 'CORTEX_EFFORT_CAPPED', detail: coordEffort });
  }
  if (how === 'none') { effort = null; reasons.push({ code: 'EFFORT_UNSUPPORTED' }); }
  if (consult) reasons.push({ code: 'CONSULT_READONLY' });
  if (pick.allowance) reasons.push({ code: 'ALLOWANCE', detail: pick.allowance.id });

  const decision = {
    schema: 'aipex/route-decision/1', id: null, at: new Date(at).toISOString(), priceDate,
    kind: c.kind, matchedRule: c.matchedRule, group, class: pick.rung.class, effort,
    harness: pick.rung.harness, account: pick.account.id, rung: pick.rung.id, model: pick.rung.model,
    launch: launchOf(h, pick.rung, effort, consult),
    approval: pick.approval, needsApproval: W[pick.approval] >= W.ask || pick.unmet, approverLabel: pick.approverLabel, reasonRequired: pick.reasonRequired,
    qa: { required: qaRequired, mustDiffer: { models: [pick.rung.model], families: pick.rung.family ? [pick.rung.family] : [] }, suggested: null },
    reasons, skipped, preferences: prefOut,
    effective: { fingerprint: effective.fingerprint, warnings: [...new Set((effective.warnings || []).map((w) => w.id))] },
    catalog: catalog.hash || null,
    next: null, quota, brake: null,
  };
  if (consult) decision.consult = { trigger: consult.trigger || null, heavierThanLeader: heavierThan(pick.rung, effort || 'low'), crossProvider: pick.cross };
  if (t.why) decision.trace = trace;
  return { exit: decision.needsApproval ? 10 : 0, decision };
}
