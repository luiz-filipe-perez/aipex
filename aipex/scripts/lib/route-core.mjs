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

export const FAILURES = ['qa-reject', 'self-report-stuck', 'tests-red-after-fix', 'wrong-scope', 'rate-limited'];
const MSG = {
  LEADERSHIP_NOT_ROUTED: ['Leadership is not routed: coordinators are opened by the owner.', 'Liderança não é roteada: coordenadores são abertos pelo dono.'],
  USAGE: ['Give --kind or --signals.', 'Passe --kind ou --signals.'],
  KIND_UNKNOWN: [`Unknown kind. Valid kinds: ${KINDS.join(', ')}.`, `Tipo desconhecido. Tipos válidos: ${KINDS.join(', ')}.`],
  SIGNAL_UNKNOWN: [`Unknown signal or size. Valid signals: ${SIGNALS.join(', ')}. Sizes: small, medium, large.`, `Sinal ou tamanho desconhecido. Sinais válidos: ${SIGNALS.join(', ')}. Tamanhos: small, medium, large.`],
  AUTHOR_REQUIRED: ['qa and review need --author-model and --author-harness.', 'qa e review precisam de --author-model e --author-harness.'],
  REASON_SHORT: ['A reason has at least 15 characters.', 'Um motivo tem pelo menos 15 caracteres.'],
  EFFECTIVE_VERSION: ['The router accepts only aipex/effective/1.', 'O roteador aceita só aipex/effective/1.'],
  CATALOG_GAP: ['No enabled harness has a rung of this class with a model: fix the catalog, never the harness default.',
    'Nenhum assistente habilitado tem um degrau desta classe com modelo: corrija o catálogo, nunca o padrão do assistente.'],
  CATALOG_GAP_NOARG: ['No enabled harness takes a model argument (expected for cursor, copilot, kimi): route through one that does (claude, codex, gemini).',
    'Nenhum assistente habilitado recebe argumento de modelo (esperado para cursor, copilot, kimi): roteie por um que receba (claude, codex, gemini).'],
  NO_CANDIDATE: ['No candidate is left; skipped[] says why.', 'Não sobrou candidato; skipped[] diz por quê.'],
  QA_NO_OTHER_MODEL: ['No candidate runs on another model or family than the author: QA never runs on the same model.',
    'Nenhum candidato roda em outro modelo ou família que não o do autor: o QA nunca roda no mesmo modelo.'],
  FAILURE_UNKNOWN: [`Unknown --last-failure. Valid values: ${FAILURES.join(', ')}.`, `--last-failure desconhecido. Valores válidos: ${FAILURES.join(', ')}.`],
  ATTEMPT_INVALID: ['--attempt is a whole number from 1.', '--attempt é um número inteiro a partir de 1.'],
  PREV_NOT_DISPATCHED: ['The previous decision dispatched nothing, so there is no step to climb from.', 'A decisão anterior não despachou nada, então não há degrau de onde subir.'],
  OWNER_PAUSE: ['You paused AIPEx (policy.pause): nothing new opens until you lift it.', 'Você pausou o AIPEx (policy.pause): nada novo abre até você liberar.'],
};
const MSG_ES = {
  LEADERSHIP_NOT_ROUTED: 'El liderazgo no se enruta: los coordinadores los abre el dueño.',
  USAGE: 'Pasa --kind o --signals.',
  KIND_UNKNOWN: `Tipo desconocido. Tipos válidos: ${KINDS.join(', ')}.`,
  SIGNAL_UNKNOWN: `Señal o tamaño desconocido. Señales válidas: ${SIGNALS.join(', ')}. Tamaños: small, medium, large.`,
  AUTHOR_REQUIRED: 'qa y review necesitan --author-model y --author-harness.',
  REASON_SHORT: 'Un motivo tiene al menos 15 caracteres.',
  EFFECTIVE_VERSION: 'El enrutador acepta solo aipex/effective/1.',
  CATALOG_GAP: 'Ningún asistente habilitado tiene un peldaño de esta clase con modelo: corrige el catálogo, nunca el valor por defecto del asistente.',
  CATALOG_GAP_NOARG: 'Ningún asistente habilitado recibe argumento de modelo (esperado para cursor, copilot, kimi): enruta por uno que sí lo reciba (claude, codex, gemini).',
  NO_CANDIDATE: 'No quedó ningún candidato; skipped[] dice por qué.',
  QA_NO_OTHER_MODEL: 'Ningún candidato corre en otro modelo o familia distinta a la del autor: el QA nunca corre en el mismo modelo.',
  FAILURE_UNKNOWN: `--last-failure desconocido. Valores válidos: ${FAILURES.join(', ')}.`,
  ATTEMPT_INVALID: '--attempt es un número entero desde 1.',
  PREV_NOT_DISPATCHED: 'La decisión anterior no despachó nada, así que no hay peldaño desde el cual subir.',
  OWNER_PAUSE: 'Pausaste AIPEx (policy.pause): no se abre nada nuevo hasta que lo liberes.',
};
for (const k of Object.keys(MSG)) MSG[k] = [MSG[k][0], MSG[k][1], MSG_ES[k] ?? MSG[k][0]];
// 010 §6.1 and skills/dispatch section 6: what an exhausted ladder hands to the owner.
const RULE = ['Two attempts, then deliver as is and the owner decides.', 'Duas tentativas, depois entregue como está e o dono decide.', 'Dos intentos, luego entrega como está y el dueño decide.'];
const fail = (exit, id, extra = {}, msg = id) => ({ exit, error: { id, message_en: MSG[msg][0], message_pt: MSG[msg][1], message_es: MSG[msg][2], ...extra } });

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

/**
 * A13: true when a gap can be filled by the user: some enabled harness has a model argument (Spec 020 §3.2), so a catalog
 * row (user catalog, ~/.aipex/catalog.json) can name its model. A gap behind harnesses with no model argument is expected.
 * Same answer for every gap: the class does not change who can fill it.
 */
export function catalogGapFixable(effective, catalog) {
  if (!catalogGaps(effective, catalog).length) return false;
  return enabledTakeModel(effective, catalog);
}
const enabledTakeModel = (effective, catalog) => {
  const off = disabledHarnesses(effective);
  const hasFlag = (h) => { const L = ((catalog.harnesses || {})[h] || {}).launch; return !!(L && Array.isArray(L.model) && L.model.length); };
  return effective.accounts.some((a) => !off.has(a.harness) && hasFlag(a.harness));
};

/** The kind's static floor class after `policy.kinds` and the silent floor, before any profile shift (030 §3.3); `owner` when `policy.kinds` sets it. */
export function staticFloorOf(kind, silent, effective) {
  const e = { ...effective, policy: { ...effective.policy, profile: 'custom' } };
  const c = classify({ kind, signals: silent ? ['silent'] : [] });
  const o = (effective.policy.kinds || {})[kind];
  return { class: sizeTask(c, e, null, []).cls, owner: !!(o && (o.class || o.effort)) };
}

const familyOfRung = (catalog, id) => { const r = id && ((catalog && catalog.rungs) || []).find((x) => x.id === id); return r ? (r.family || r.model || null) : null; };

function sizeTask(c, effective, consult, reasons, learned = null, family = null) {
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
  if (learned && !consult) { // 030 §3.3: one step above the static floor, never frontier; the owner's kind override wins
    const lf = learned.find((f) => f.status === 'active' && f.kind === c.kind && f.variant === (c.silent ? 'silent' : 'plain') && f.fromClass === cls
      && (!family || !f.familyKey || f.familyKey === family)); // family known only when the caller fixed a rung
    if (lf && o && (o.class || o.effort)) reasons.push({ code: 'OWNER_OVERRIDE' });
    else if (lf && CI(cls) < CI('reasoning')) {
      cls = CLASSES[CI(cls) + 1];
      reasons.push({ code: 'LEARNED_FLOOR', detail: `${lf.fromClass} -> ${cls} n=${lf.counts.n} failed=${lf.counts.failed} days=${lf.counts.days}` });
    }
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

function nearestEffort(want, list, up, never = false) {
  if (!Array.isArray(list) || !list.length || list.includes(want)) return want;
  if (never) { const below = list.filter((e) => EI(e) >= 0 && EI(e) <= EI(want)).sort((a, b) => EI(b) - EI(a)); if (below.length) return below[0]; }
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
    question_es: `¿Cómo se paga "${a.label}"? No le envío trabajo hasta que me lo digas.`,
    options: ['subscription', 'api-company', 'api-personal', 'free', 'local', 'unknown'],
    store: `aipex account add --id ${a.id}`,
  };
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const SOURCE_RANK = (s) => (s === 'local' ? 0 : s === 'team' ? 1 : 2);

// ---- F2 (010 §5): bands, reserve, mix, caps

// AIPEx decelerates near a ceiling and never stops on its own (owner decision 2026-11-25): `minimum` keeps the account at
// the minimum shape, `blocked` (the provider's fact) and a full front ceiling make the unit wait (exit 11); only the
// owner's orders (`policy.pause`, `caps.spend`) stop it (exit 14).
const BAND_RANK = { clear: 0, limit: 1, unknown: 1, minimum: 2, blocked: 3 };
const WAIT_ORDER = ['CAP_PARALLEL', 'BLOCKED', 'DECELERATE_FRONTS', 'BRAKE_LIMIT'];
const QUOTA_WAIT = new Set(['BLOCKED', 'DECELERATE_FRONTS', 'BRAKE_LIMIT']);
const MINIMUM = new Set(['minimum', 'stopNew']); // `stopNew` is the old name of `minimum`

/** `maxFronts` of a brake action: the tightest of those brakes that carry one (floor 1: a brake never closes the last front). */
const maxFrontsOf = (brakes, isAction = (a) => a === 'limit', dflt = null) => {
  const list = (brakes || []).filter((b) => isAction(b.action) && typeof b.maxFronts === 'number').map((b) => Math.max(1, b.maxFronts));
  return list.length ? Math.min(...list) : dflt;
};

/** When an account's quota frees: the binding window's `resetAt`, else its earliest window reset, else null. */
const resetOf = (rec) => {
  if (!rec) return null;
  const ws = (rec.windows || []).filter((w) => w.resetAt && Number.isFinite(Date.parse(w.resetAt)));
  const bw = rec.binding ? ws.find((w) => w.id === rec.binding.window) : null;
  if (bw) return bw.resetAt;
  return ws.length ? ws.reduce((a, b) => (Date.parse(b.resetAt) < Date.parse(a.resetAt) ? b : a)).resetAt : null;
};
const earliest = (list) => list.filter(Boolean).reduce((a, b) => (a === null || Date.parse(b) < Date.parse(a) ? b : a), null);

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
// Section 3 + F2 for one task. F3 (`route` below) calls it with internal fields: `_pair` `{ rung?, cls, effort }` routes
// one exact class and effort (and rung), `_exclude` removes one harness (`rate-limited`), `_effortDown` never raises the
// effort. Every filter, brake and gate still runs on them.
function routeBase(task, effective, limits, catalog, now, ledgerSummary = null, learned = null) {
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
  if (effective.policy.pause === true) return fail(14, 'OWNER_PAUSE'); // the owner's explicit stop (010 §5.2)

  const at = Date.parse(now);
  const priceDate = new Date(at).toISOString().slice(0, 10);
  const policy = effective.policy;
  const c = classify({ kind: t.kind, signals, size: t.size });
  const reasons = [];
  const consult = t.consult || null;
  let { cls, effort: want } = sizeTask(c, effective, consult, reasons, learned, familyOfRung(catalog, t.rung));
  const pair = t._pair || null;
  if (pair) { cls = pair.cls; want = pair.effort || want; }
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
  const lower = !pair && CI(cls) > 0 ? CLASSES[CI(cls) - 1] : null; // a ladder pair never shifts down
  const down = lower && !c.silent && !c.startsStrong ? lower : null; // PACE_DOWNSHIFT
  const dnMin = lower && !(c.silent && CI(lower) < CI('standard')) ? lower : null; // minimum shape, above the silent floor
  // The minimum shape (010 §5.2): band `minimum`, or the caller's `decelerate` (023 §3.3 away-mode day ceiling).
  const minOf = (a) => !!t.decelerate || bandOf.get(a.id) === 'minimum';
  const minShift = (a) => !!dnMin && minOf(a) && rungs.some((r) => r.harness === a.harness && usable(r) && r.model && r.class === dnMin);
  const shifted = (a) => minShift(a) || (!!down && paceOver.get(a.id));

  // Step 1: class (one step down for accounts ahead of pace, PACE_DOWNSHIFT). Step 2: profiled harness.
  const allH = [...new Set([...Object.keys(harnesses), ...rungs.map((r) => r.harness)])].sort();
  const r1 = rungs.filter((r) => usable(r) && (r.class === cls || (lower && r.class === lower && accounts.some((a) => a.harness === r.harness && shifted(a)))));
  for (const h of allH) if (!r1.some((r) => r.harness === h && r.class === cls)) skip({ harness: h, code: 'NO_RUNG_FOR_CLASS' });
  trace.push({ step: 1, rule: 'class', before: rungs.map((r) => r.id), after: r1.map((r) => r.id) });
  const profiled = new Set(accounts.map((a) => a.harness));
  for (const h of [...new Set(r1.map((r) => r.harness))]) if (!profiled.has(h)) skip({ harness: h, code: 'HARNESS_UNPROFILED' });
  const r2 = r1.filter((r) => profiled.has(r.harness));
  trace.push({ step: 2, rule: 'profiled', before: r1.map((r) => r.id), after: r2.map((r) => r.id) });

  let live = [];
  for (const rung of r2) {
    for (const account of accounts) if (account.harness === rung.harness && rung.class === (shifted(account) ? lower : cls)) live.push({ rung, account });
  }
  for (const a of accounts) if (shifted(a) && r2.some((r) => r.harness === a.harness) && !live.some((p) => p.account === a)) skip({ harness: a.harness, account: a.id, code: 'NO_RUNG_FOR_CLASS', detail: lower });
  const considered = accounts.filter((a) => live.some((p) => p.account === a));
  if (live.some((p) => p.rung.class !== cls && !minShift(p.account))) reasons.push({ code: 'PACE_DOWNSHIFT', detail: `${cls} -> ${lower}` });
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
  const qaKind = ['qa', 'review'].includes(c.kind);
  const authorFamilies = new Set(rungs.filter((r) => t.authorModel && r.model === t.authorModel && r.family).map((r) => r.family));
  const before6 = live.length + pending.length;
  filter(6, 'different model', ({ rung }) => (qaKind
    && (rung.model === t.authorModel || (rung.family && authorFamilies.has(rung.family))) ? { rung: rung.id, code: 'SAME_MODEL' } : null));
  const sameModelEmptied = qaKind && before6 > 0 && live.length + pending.length === 0;
  filter(7, 'restricted', ({ rung }) => ((t.harness && rung.harness !== t.harness) || (t.rung && rung.id !== t.rung) ? { rung: rung.id, code: 'RESTRICTED' } : null));
  if (pair && pair.rung) filter(7, 'ladder pair', ({ rung }) => (rung.id !== pair.rung ? { rung: rung.id, code: 'LADDER' } : null));
  if (t._exclude) filter(7, 'rate limited', ({ rung }) => (rung.harness === t._exclude ? { harness: rung.harness, code: 'RATE_LIMITED' } : null));
  if (t._effortDown) {
    const noEffort = (r) => (((harnesses[r.harness] || {}).launch || {}).effort || {}).how === 'none' || !harnesses[r.harness];
    filter(7, 'effort never up', ({ rung }) => (!noEffort(rung) && Array.isArray(rung.efforts) && rung.efforts.length && !rung.efforts.some((x) => EI(x) >= 0 && EI(x) <= EI(want))
      ? { rung: rung.id, code: 'EFFORT_ABOVE' } : null));
  }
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
    if (gap) return fail(13, 'CATALOG_GAP', { class: cls, skipped }, enabledTakeModel(effective, catalog) ? 'CATALOG_GAP' : 'CATALOG_GAP_NOARG');
    if (sameModelEmptied) return fail(13, 'QA_NO_OTHER_MODEL', { class: cls, skipped });
    if (pending.length) return { exit: 12, question: question(pending[0].account) };
    return fail(13, 'NO_CANDIDATE', { class: cls, skipped });
  }

  // F2 (010 §5.2), after step 9 and before the order. A consult route is the caller's first live Cortex: exempt from
  // CAP_PARALLEL and LEADER_RESERVE, and its maxFronts counts only live Cortex beyond each coordinator's first (023 §3.3).
  // A further Cortex of the same coordinator (`consult.further`) counts like a worker (CX14).
  const S = ledgerSummary || {};
  const cortexExtra = (S.cortex && S.cortex.beyondFirst) || 0;
  const further = !!(consult && consult.further);
  const fronts = consult && !further ? cortexExtra : (t.parallelLive || 0) + cortexExtra;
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
  const capHit = (!consult || further) && ((typeof par.max === 'number' && fronts >= par.max) || (t.browser && typeof par.withBrowser === 'number' && fronts >= par.withBrowser));
  if (capHit) filter('f2', 'parallel cap', () => ({ code: 'CAP_PARALLEL', detail: `${fronts} live` }), { pendingToo: false });
  // A provider block cannot be overridden on that account (017 §3.7 rule 1); no automatic brake removes a candidate.
  filter('f2', 'blocked', ({ account }) => (bandOf.get(account.id) === 'blocked' ? { harness: account.harness, account: account.id, code: 'BLOCKED' } : null), { pendingToo: false });
  const spendHit = (h) => Object.entries((caps.spend || {})[h] || {}).find(([k, cap]) => {
    const w = k.replace(/Pct$/, '');
    const pct = S.spend && S.spend[h] && S.spend[h][w] ? S.spend[h][w].pct : null;
    return typeof cap === 'number' && typeof pct === 'number' && pct >= cap;
  });
  filter('f2', 'spend caps', ({ rung, account }) => {
    const hit = spendHit(rung.harness);
    if (hit) return { harness: rung.harness, code: 'CAP_SPEND', detail: hit[0] };
    const hl = account.hardLimit;
    const acctSpend = hl && ['day', 'month'].includes(hl.per) && S.spend && S.spend[rung.harness] && S.spend[rung.harness][hl.per]
      && S.spend[rung.harness][hl.per].accounts ? S.spend[rung.harness][hl.per].accounts[account.id] : null;
    if (acctSpend && typeof acctSpend.pct === 'number' && acctSpend.pct >= 100) {
      return { harness: rung.harness, account: account.id, code: 'CAP_SPEND', detail: hl.per };
    }
    return null;
  }, { pendingToo: false });
  const mf = maxFrontsOf(brakes);
  filter('f2', 'limit fronts', ({ account }) => (BAND_RANK[bandOf.get(account.id)] === 1 && !minOf(account) && mf !== null && fronts >= mf
    ? { harness: account.harness, account: account.id, code: 'BRAKE_LIMIT', detail: `${fronts} of ${mf}` } : null), { pendingToo: false });
  const mfMin = maxFrontsOf(brakes, (x) => MINIMUM.has(x), 1);
  filter('f2', 'minimum fronts', ({ account }) => (minOf(account) && fronts >= mfMin
    ? { harness: account.harness, account: account.id, code: 'DECELERATE_FRONTS', detail: `${fronts} of ${mfMin}` } : null), { pendingToo: false });
  const reserved = reservedHarnesses(t, policy, rungs);
  if (consult && !further && live.some((p) => reserved.has(p.account.harness))) reasons.push({ code: 'CONSULT_RESERVE' });
  else if (live.length) {
    const kept = live.filter((p) => !(reserved.has(p.account.harness) && bandOf.get(p.account.id) !== 'clear'));
    if (!kept.length) reasons.push({ code: 'LEADER_RESERVE_LAST' });
    else filter('f2', 'leader reserve', (p) => (kept.includes(p) ? null : { harness: p.account.harness, account: p.account.id, code: 'LEADER_RESERVE' }), { pendingToo: false });
  }
  if (!live.length) {
    if (pending.length) return { exit: 12, question: question(pending[0].account) };
    // 11 wait when the unit can resume by itself (a front frees, a window resets); 14 only for the owner's spend cap.
    const waitCode = WAIT_ORDER.find((x) => skipped.some((s) => s.code === x));
    const code = waitCode || (skipped.some((s) => s.code === 'CAP_SPEND') ? 'CAP_SPEND' : 'NO_CANDIDATE');
    const first = skipped.find((s) => s.code === code) || {};
    const until = earliest(skipped.filter((s) => QUOTA_WAIT.has(s.code) && s.account).map((s) => resetOf(recOf.get(s.account))));
    const decision = {
      schema: 'aipex/route-decision/1', id: null, at: new Date(at).toISOString(), priceDate,
      kind: c.kind, matchedRule: c.matchedRule, group, class: cls, effort: null,
      harness: null, account: null, rung: null, model: null, launch: null,
      approval: null, needsApproval: false, approverLabel: null, reasonRequired: false,
      qa: { required: qaRequired, mustDiffer: { models: [], families: [] }, suggested: null },
      reasons, skipped, preferences: [],
      effective: { fingerprint: effective.fingerprint, warnings: [...new Set((effective.warnings || []).map((w) => w.id))] },
      catalog: catalog.hash || null,
      next: null, quota, brake: { code, ...(first.detail ? { detail: first.detail } : {}), parallelLive: fronts, maxFronts: code === 'DECELERATE_FRONTS' ? mfMin : mf, until },
      decelerate: null,
    };
    if (t.why) decision.trace = trace;
    return { exit: code === 'CAP_SPEND' ? 14 : 11, decision };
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
    const hl = p.account.hardLimit;
    const acctSpend = hl && ['day', 'month'].includes(hl.per) && S.spend && S.spend[p.rung.harness] && S.spend[p.rung.harness][hl.per]
      && S.spend[p.rung.harness][hl.per].accounts ? S.spend[p.rung.harness][hl.per].accounts[p.account.id] : null;
    let spendAlert = null;
    if (acctSpend && typeof acctSpend.pct === 'number') {
      const levels = Array.isArray(hl.alertPct) && hl.alertPct.length ? hl.alertPct : [50, 80];
      const crossed = levels.filter((n) => acctSpend.pct >= n);
      if (crossed.length) {
        const pct = Math.max(...crossed);
        spendAlert = { code: 'SPEND_ALERT', pct, window: hl.per, currency: acctSpend.currency, detail: `${acctSpend.pct}% of ${acctSpend.currency} ${hl.per}` };
        if (pct >= 80) approval = heavier(approval, 'notify');
      }
    }
    const useIt = !!(policy.economics && policy.economics.useItOrLoseIt && p.account.billing === 'subscription'
      && S.idle && S.idle[p.account.id] && S.idle[p.account.id].useIt);
    return {
      ...p, approval, reasonRequired, unmet: reasonRequired && !hasReason, allowance, spendAlert, useIt,
      approverLabel: approval === 'approver' && who && typeof who === 'object' ? who.label : null,
      cross: consult ? cross(p.rung) : false, pos: pos < 0 ? prefer.length : pos, bill: BILLING_ORDER.indexOf(bill), cost: cost(p),
      band: BAND_RANK[bandOf.get(p.account.id)], over, noMix, level,
      room: ((recOf.get(p.account.id) || {}).binding || {}).remainingUnits ?? 0,
      authorLast: qaKind && policy.qa.preferDifferentHarness !== false && p.rung.harness === t.authorHarness ? 1 : 0,
    };
  });
  const rest = (a, b) => a.pos - b.pos || a.bill - b.bill || a.cost - b.cost
    || (b.rung.capability || 0) - (a.rung.capability || 0) || byId(a.rung, b.rung) || byId(a.account, b.account);
  // Band first (clear, limit, minimum), the least tight `minimum` account first, then over-mix last, then 010 §3.5;
  // `qa.preferDifferentHarness` after the gates (§6.2).
  const f2 = (a, b) => a.band - b.band || (a.band === BAND_RANK.minimum ? b.room - a.room : 0) || a.over - b.over;
  const useItFirst = policy.economics && policy.economics.useItOrLoseIt;
  const order = (a, b) => f2(a, b) || W[a.approval] - W[b.approval] || a.unmet - b.unmet || a.authorLast - b.authorLast
    || (consult ? b.cross - a.cross : 0) || (useItFirst ? (b.useIt ? 1 : 0) - (a.useIt ? 1 : 0) : 0) || rest(a, b);
  cand.sort(order);
  let pick = cand[0];
  if (pick.spendAlert) reasons.push(pick.spendAlert);
  if (useItFirst && pick.useIt && cand.some((x) => !x.useIt)) reasons.push({ code: 'IDLE_FIRST', detail: pick.account.id });
  if (cand.some((x) => x.authorLast) && cand.some((x) => !x.authorLast)) reasons.push({ code: 'QA_OTHER_HARNESS', detail: t.authorHarness });
  const ungated = [...cand].sort((a, b) => f2(a, b) || a.authorLast - b.authorLast || (consult ? b.cross - a.cross : 0) || rest(a, b))[0];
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
  let effort = nearestEffort(want, pick.rung.efforts, c.silent || c.startsStrong, !!t._effortDown);
  if (effort !== want) reasons.push({ code: 'EFFORT_ADJUSTED', detail: `${want} -> ${effort}` });
  if (consult && consult.away && !consult.heavierApproved && coord && pick.rung.id === coord.id && EI(effort) > EI(coordEffort)) {
    effort = coordEffort;
    reasons.push({ code: 'CORTEX_EFFORT_CAPPED', detail: coordEffort });
  }
  if (how === 'none') { effort = null; reasons.push({ code: 'EFFORT_UNSUPPORTED' }); }
  if (consult) reasons.push({ code: 'CONSULT_READONLY' });
  if (pick.allowance) reasons.push({ code: 'ALLOWANCE', detail: pick.allowance.id });
  let decelerate = null;
  if (minOf(pick.account)) {
    if (pick.rung.class !== cls && minShift(pick.account)) reasons.push({ code: 'DECELERATE_CLASS', detail: `${cls} -> ${pick.rung.class}` });
    const until = resetOf(recOf.get(pick.account.id));
    const n = mfMin;
    decelerate = {
      maxFronts: n, class: pick.rung.class, until,
      message_en: `decelerating: ${n} front${n === 1 ? '' : 's'}, class ${pick.rung.class}, until ${until || 'the next reset'}`,
      message_pt: `desacelerando: ${n} frente${n === 1 ? '' : 's'}, classe ${pick.rung.class}, até ${until || 'o próximo reinício'}`,
      message_es: `desacelerando: ${n} frente${n === 1 ? '' : 's'}, clase ${pick.rung.class}, hasta ${until || 'el próximo reinicio'}`,
    };
    reasons.push({ code: 'DECELERATE', detail: decelerate.message_en.slice('decelerating: '.length) });
  }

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
    next: null, quota, brake: null, decelerate,
  };
  if (consult) decision.consult = { trigger: consult.trigger || null, heavierThanLeader: heavierThan(pick.rung, effort || 'low'), crossProvider: pick.cross };
  if (t.why) decision.trace = trace;
  return { exit: decision.needsApproval ? 10 : 0, decision };
}

// ---- F3 (010 §6): escalation ladder and QA on another model

const rungOf = (catalog, id) => (catalog.rungs || []).find((r) => r.id === id) || null;
/** Ladder key of a (rung, effort) pair: class, then capability, then effort (010 §6.1). */
const ladderKey = (catalog, p) => {
  const r = rungOf(catalog, p.rung);
  return [CI(r ? r.class : p.class), r ? r.capability || 0 : 0, p.effort ? EI(p.effort) : -1];
};
const cmpKey = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** The ladder of a harness: its usable rungs with a model, each with its efforts (one pair for `effort.how: none`), ascending. */
function ladder(catalog, harness) {
  const h = (catalog.harnesses || {})[harness];
  const how = (h && h.launch && h.launch.effort && h.launch.effort.how) || 'none';
  const out = [];
  for (const r of catalog.rungs || []) {
    if (r.harness !== harness || !usable(r) || !r.model) continue;
    const efforts = how === 'none' ? [null] : (Array.isArray(r.efforts) && r.efforts.length ? r.efforts : EFFORTS).filter((e) => EI(e) >= 0);
    for (const effort of efforts) out.push({ rung: r.id, harness, class: r.class, effort });
  }
  return out.sort((a, b) => cmpKey(ladderKey(catalog, a), ladderKey(catalog, b)) || (a.rung < b.rung ? -1 : a.rung > b.rung ? 1 : 0));
}

const dispatched = (r) => [0, 10].includes(r.exit) && !!r.decision && !!r.decision.rung;
const summary = (d) => ({ harness: d.harness, rung: d.rung, model: d.model, class: d.class, effort: d.effort, approval: d.approval });
const pairOf = (d) => ({ rung: d.rung, harness: d.harness, class: d.class, effort: d.effort });

/**
 * `route(task, effective, limits, catalog, now, ledgerSummary) -> { exit, decision | question | error }` (010 §3.1, §5.1, §6).
 * `task`: `{ kind, signals, size, harness, rung, authorModel, authorHarness, reason, why, consult, parallelLive, browser, coordinator,
 * attempt, lastFailure, previous }`; `previous` is the decision line the shell read for `--prev`
 * (`{ id, kind, rung, harness, class, effort, step, attempt }`). `consult`: `{ trigger, coordinator, coordinatorRung,
 * coordinatorEffort, away, heavierApproved }` (023 §3.4). `limits`: 017 records, read only through `band` and window pace;
 * `now`: ISO timestamp. `ledgerSummary`: `aipex/ledger-summary/1` built by the shell from the ledger, or null.
 */
export function route(task, effective, limits, catalog, now, ledgerSummary = null, learnedFloors = null) {
  const { attempt, lastFailure, previous, ...plain } = task || {};
  const esc = (attempt !== undefined && attempt !== null) || (lastFailure !== undefined && lastFailure !== null) || !!previous;
  const tt = lastFailure === 'tests-red-after-fix' ? { ...plain, signals: [...new Set([...(plain.signals || []), 'silent'])] } : plain;
  const go = (x) => routeBase(x, effective, limits, catalog, now, ledgerSummary, learnedFloors);
  const base = go(tt);
  if ([2, 3, 8].includes(base.exit) || (base.exit === 14 && base.error)) return base;
  if (lastFailure !== undefined && lastFailure !== null && !FAILURES.includes(lastFailure)) return fail(2, 'FAILURE_UNKNOWN');
  if (attempt !== undefined && attempt !== null && !(Number.isInteger(attempt) && attempt >= 1)) return fail(2, 'ATTEMPT_INVALID');
  if (previous && (!previous.rung || !previous.harness)) return fail(2, 'PREV_NOT_DISPATCHED');

  const policy = effective.policy;
  const E = policy.escalation || {};
  const after = E.afterFailures ?? 2;
  const maxUp = E.maxStepsUp ?? 2;
  const c = classify({ kind: tt.kind, signals: tt.signals || [], size: tt.size });
  const qaKind = ['qa', 'review'].includes(c.kind);
  const floor = sizeTask(c, effective, null, [], learnedFloors, familyOfRung(catalog, tt.rung));
  const atLeast = (q) => CI(q.class) > CI(floor.cls) || (CI(q.class) === CI(floor.cls) && (!q.effort || EI(q.effort) >= EI(floor.effort)));
  const groupOf = (cls) => (qaKind ? 'qa' : CI(cls) >= CI('reasoning') ? 'heavy' : 'bulk');
  const at = (p) => go({ ...tt, _pair: { rung: p.rung, cls: p.class, effort: p.effort } });

  /** One step up from pair `P`: the first pair above it (and at least the floor) that routes; a filtered pair is passed over,
   *  a gated one is taken (exit 10), a brake or the billing question is returned. A clear preferred harness goes first. */
  const stepFrom = (P) => {
    const pk = ladderKey(catalog, P);
    const on = (h) => {
      for (const q of ladder(catalog, h)) {
        if (cmpKey(ladderKey(catalog, q), pk) <= 0 || !atLeast(q)) continue;
        const x = at(q);
        if (x.exit !== 13) return x;
      }
      return null;
    };
    if (E.preferCrossHarness) {
      for (const h of ((policy.harnesses.prefer || {})[groupOf(P.class)] || [])) {
        if (h === P.harness) continue;
        const x = on(h);
        const d = x && dispatched(x) ? x.decision : null;
        if (d && ((d.quota || []).find((q) => q.account === d.account) || {}).band === 'clear') return { r: x, cross: true };
      }
    }
    const x = on(P.harness);
    return x ? { r: x, cross: false } : null;
  };

  const suggest = (d) => {
    const s = go({ kind: 'qa', signals: c.silent ? ['silent'] : [], authorModel: d.model, authorHarness: d.harness,
      parallelLive: tt.parallelLive, browser: tt.browser, coordinator: tt.coordinator });
    if (dispatched(s)) return { exit: s.exit, ...summary(s.decision) };
    return { exit: s.exit, code: s.error ? s.error.id : s.decision && s.decision.brake ? s.decision.brake.code : 'BILLING_QUESTION' };
  };
  const escOf = (step, ev, extra) => ({
    attempt: attempt ?? 1, lastFailure: lastFailure ?? null, event: ev, previous: previous ? previous.id ?? null : null,
    step, maxStepsUp: maxUp, floor: { class: floor.cls, effort: floor.effort }, ...extra,
  });
  /** Adds the F3 reasons and fields; `next` is the step an up event would take, `qa.suggested` the QA for this model. */
  const finish = (r, step, ev, reasons = [], extra = {}) => {
    if (!r.decision) return r;
    const d = r.decision;
    d.reasons.push(...reasons);
    if (esc) d.escalation = escOf(step, ev, extra);
    if (!dispatched(r)) return r;
    if (!extra.exhausted && step < maxUp) { const s = stepFrom(pairOf(d)); d.next = s && dispatched(s.r) ? summary(s.r.decision) : null; }
    if (d.qa.required && !qaKind) d.qa.suggested = suggest(d);
    return r;
  };

  if (!esc) return finish(base, 0, null);
  let P = null;
  if (previous) { const r = rungOf(catalog, previous.rung); P = { rung: previous.rung, harness: previous.harness, class: r ? r.class : previous.class, effort: previous.effort ?? null }; }
  else if (dispatched(base)) P = pairOf(base.decision);
  else return finish(base, 0, null); // no start to climb from: section 3 answers
  const s = previous ? previous.step || 0 : 0;
  const ev = lastFailure ?? ((attempt ?? 1) >= after + 1 ? 'attempts' : null);

  if (ev === null) return finish(at(P), s, null, [{ code: 'SAME_STEP' }]);
  if (ev === 'wrong-scope') {
    if (['mechanical', 'sweep'].includes(c.kind)) return finish(base, 0, ev, [{ code: 'REWRITE_BRIEF' }, { code: 'BACK_TO_FLOOR' }]);
    return finish(at(P), s, ev, [{ code: 'REWRITE_BRIEF' }]);
  }
  if (ev === 'rate-limited') {
    return finish(go({ ...tt, _pair: { cls: P.class, effort: P.effort }, _exclude: P.harness, _effortDown: true }), s, ev, [{ code: 'RATE_LIMITED', detail: P.harness }]);
  }

  // One step up: qa-reject, self-report-stuck, tests-red-after-fix, or attempts past afterFailures.
  const st = stepFrom(P);
  const cross = st && st.cross ? [{ code: 'CROSS_HARNESS_STEP', detail: st.r.decision.harness }] : [];
  if (s < maxUp && st) return finish(st.r, s + 1, ev, [{ code: 'ESCALATED', detail: ev }, ...cross]);

  // Exhausted (maxStepsUp reached, or nothing above): exit 10, the owner decides; the proposed step needs approval.
  const extra = { exhausted: true, rule_en: RULE[0], rule_pt: RULE[1], rule_es: RULE[2] };
  const why = { code: 'ESCALATION_EXHAUSTED', detail: st ? `${s} of ${maxUp} steps up` : 'top of the ladder' };
  if (st && dispatched(st.r)) {
    const d = st.r.decision;
    const acct = effective.accounts.find((a) => a.id === d.account) || {};
    const who = acct.approver ? (effective.approvals.approvers || {})[acct.approver] : undefined;
    let a = heavier(d.approval, 'ask');
    if (a === 'ask' && who && typeof who === 'object') a = 'approver';
    Object.assign(d, { approval: a, needsApproval: true, approverLabel: a === 'approver' && who && typeof who === 'object' ? who.label : d.approverLabel, next: summary(d) });
    return { exit: 10, decision: finish(st.r, s + 1, ev, [why, ...cross], extra).decision };
  }
  if (st) return finish(st.r, s + 1, ev, [why], extra); // a brake or the billing question stops the proposal
  const when = new Date(Date.parse(now)).toISOString();
  const decision = {
    schema: 'aipex/route-decision/1', id: null, at: when, priceDate: when.slice(0, 10),
    kind: c.kind, matchedRule: c.matchedRule, group: groupOf(P.class), class: P.class, effort: null,
    harness: null, account: null, rung: null, model: null, launch: null,
    approval: null, needsApproval: true, approverLabel: null, reasonRequired: false,
    qa: { required: base.decision ? base.decision.qa.required : false, mustDiffer: { models: [], families: [] }, suggested: null },
    reasons: [why], skipped: [], preferences: [],
    effective: { fingerprint: effective.fingerprint, warnings: [...new Set((effective.warnings || []).map((w) => w.id))] },
    catalog: catalog.hash || null, next: null, quota: [], brake: null, decelerate: null, escalation: escOf(s, ev, extra),
  };
  if (tt.why) decision.trace = [];
  return { exit: 10, decision };
}

/**
 * Pure router status projection (Spec 024 §3.2, 010 §5): reuses `band`, `maxFrontsOf`, `paceOverOf` and `ledgerSummary`.
 * Reads no files, environment, clock or network.
 */
export function routerStatus({ effective, limits = [], ledgerSummary = null, liveFronts = 0, now = 0 }) {
  const policy = (effective && effective.policy) || {};
  const accounts = (effective && effective.accounts) || [];
  const brakesCfg = policy.brakes || [];
  const recOf = new Map((limits || []).map((r) => [r.account, r]));
  const lf = typeof liveFronts === 'object' && liveFronts !== null
    ? { count: Number(liveFronts.count) || 0, basis: liveFronts.basis || 'registry' }
    : { count: Number(liveFronts) || 0, basis: 'registry' };
  const cortexExtra = (ledgerSummary && ledgerSummary.cortex && ledgerSummary.cortex.beyondFirst) || 0;
  const fronts = lf.count + cortexExtra;
  const capsCfg = policy.caps || {};
  const parMax = capsCfg.parallel && typeof capsCfg.parallel.max === 'number' ? capsCfg.parallel.max : null;
  const caps = { parallel: { max: parMax, used: fronts, hit: parMax !== null && fronts >= parMax } };

  const brakes = [];
  if (policy.pause) brakes.push({ code: 'OWNER_PAUSE', harness: null, account: null, label: null, window: null, until: null });
  const mf = maxFrontsOf(brakesCfg);
  const mfMin = maxFrontsOf(brakesCfg, (x) => MINIMUM.has(x), 1);
  for (const a of accounts) {
    const rec = recOf.get(a.id);
    const b = rec ? band(rec, brakesCfg) : 'unknown';
    const win = rec && rec.binding ? rec.binding.window : null;
    const until = rec && rec.binding ? (rec.binding.resetAt ?? null) : null;
    if (b === 'blocked') brakes.push({ code: 'BLOCKED', harness: a.harness, account: a.id, label: a.label, window: win, until });
    else if (b === 'minimum') brakes.push({ code: 'DECELERATE_FRONTS', harness: a.harness, account: a.id, label: a.label, window: win, until, maxFronts: mfMin });
    else if (b === 'limit') brakes.push({ code: 'BRAKE_LIMIT', harness: a.harness, account: a.id, label: a.label, window: win, until, maxFronts: mf });
    else if (paceOverOf(rec, brakesCfg)) brakes.push({ code: 'PACE_OVER', harness: a.harness, account: a.id, label: a.label, window: win, until });
  }
  for (const [h, spendCaps] of Object.entries(capsCfg.spend || {})) {
    for (const [k, cap] of Object.entries(spendCaps || {})) {
      const w = k.replace(/Pct$/, '');
      const pct = ledgerSummary && ledgerSummary.spend && ledgerSummary.spend[h] && ledgerSummary.spend[h][w]
        ? ledgerSummary.spend[h][w].pct : null;
      if (typeof cap === 'number' && typeof pct === 'number' && pct >= cap) {
        brakes.push({ code: 'CAP_SPEND', harness: h, account: null, label: null, window: w, until: null });
      }
    }
  }

  let mix = null;
  if (ledgerSummary) {
    mix = {};
    for (const [h, m] of Object.entries(policy.mix || {})) {
      const sh = (ledgerSummary.mix && ledgerSummary.mix[h]) || { window: m.window, measure: m.measure || 'cost', total: 0, shares: {} };
      const over = Object.entries(m.targets || {})
        .filter(([b, target]) => typeof sh.shares?.[b] === 'number' && sh.shares[b] > target + (m.tolerance || 0))
        .map(([b]) => b);
      mix[h] = { window: m.window, measure: sh.measure, total: sh.total, targets: m.targets || {}, tolerance: m.tolerance || 0, shares: sh.shares || {}, over };
    }
  }

  return {
    at: new Date(now).toISOString(),
    liveFronts: lf,
    caps,
    brakes,
    mix,
    spend: ledgerSummary ? ledgerSummary.spend : null,
    warnings: ledgerSummary ? (ledgerSummary.caveats || ['LEDGER_BLIND_SPOT']) : [],
  };
}
