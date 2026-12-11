// Spec 012 library: reads the configuration layers and builds the Spec 016 effective object.
// Pure apart from reading the layer files that Spec 015 locates. No network, no subprocess.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { userDir, userPath, wsPath, userDisplay, wsDisplay } from './paths.mjs';
import { writeGuarded } from './safe-fs.mjs';
import { messages } from './config-i18n.mjs';
import { mergePlans } from './catalog.mjs';
import { KEY_DOCS } from './config-keys.mjs';
import { loadPreferences } from './adjust-io.mjs';

export const SCHEMA = 'aipex/effective/1';
export const PRESETS = ['conservative', 'moderate', 'liberal'];
/** Spec 023 §3.1: the Cortex role id; every script imports it. Labels live in the message catalog (`term.cortex`). */
export const CORTEX_ROLE = 'cortex';
export const BILLINGS = ['subscription', 'api-personal', 'api-company', 'free', 'local'];
const CLASSES = ['fast', 'standard', 'reasoning', 'frontier'];
const EFFORTS = ['low', 'medium', 'high', 'max'];
const QA_DEPTHS = ['all-non-visual', 'risk', 'silent'];
const ACTIONS = ['limit', 'minimum', 'downshift', 'excludeHarness'];
const RENAMED_ACTIONS = { stopNew: 'minimum' }; // read forever, never written (owner decision 2026-11-25)
const ALL = ['user', 'workspace', 'session'];
const PERSONAL = ['user', 'session'];
const GATE_RE = /^(?:(?:\*|[A-Za-z0-9][\w.-]*):)?[A-Za-z0-9][\w.-]*$/;

// One row per key: type, allowed layers (012 §1.1), tighten-only comparator (012 §1.2), union arrays (§1.3).
// A `tighten` list is ordered tightest first; 'lower'/'higher' say which number is tighter.
const KEYS = [
  ['policy.preset', { t: 'enum', values: PRESETS, tighten: PRESETS }],
  ['policy.profile', { t: 'enum', values: ['frugal', 'balanced', 'max-quality', 'custom'], tighten: ['frugal', 'balanced', 'max-quality', 'custom'] }],
  ['policy.permissiveness.*', { t: 'int', min: 0, max: 3, wild: BILLINGS, tighten: 'lower' }],
  ['policy.kinds.*.class', { t: 'enum', values: CLASSES, tighten: CLASSES }],
  ['policy.kinds.*.effort', { t: 'enum', values: EFFORTS, tighten: EFFORTS }],
  ['policy.harnesses.prefer.*', { t: 'arr' }],
  ['policy.harnesses.disabled', { t: 'arr', union: true }],
  ['policy.gates.human', { t: 'arr', gate: true, union: true }],
  ['policy.gates.reason', { t: 'arr', gate: true, union: true }],
  ['policy.gates.notify', { t: 'arr', gate: true }],
  ['policy.neverUse', { t: 'arr', gate: true, union: true }],
  ['policy.mix.*.targets.*', { t: 'num', min: 0, max: 100 }],
  ['policy.mix.*.tolerance', { t: 'num', min: 0, max: 100 }],
  ['policy.mix.*.window', { t: 'str' }],
  ['policy.mix.*.measure', { t: 'enum', values: ['cost', 'tokens'] }],
  ['policy.caps.parallel.max', { t: 'int', min: 1, tighten: 'lower' }],
  ['policy.caps.parallel.withBrowser', { t: 'int', min: 0, tighten: 'lower' }],
  ['policy.caps.spend.*.*', { t: 'num', min: 0, tighten: 'lower' }],
  ['policy.brakes', { t: 'brakes' }],
  ['policy.pause', { t: 'bool', layers: ['user'] }], // the owner's stop switch (010 §5.2, 012 §4.3)
  ['policy.escalation.afterFailures', { t: 'int', min: 1 }],
  ['policy.escalation.maxStepsUp', { t: 'int', min: 0 }],
  ['policy.escalation.preferCrossHarness', { t: 'bool' }],
  ['policy.qa.differentModel', { t: 'bool' }],
  ['policy.qa.preferDifferentHarness', { t: 'bool' }],
  ['policy.qa.depth', { t: 'enum', values: QA_DEPTHS, tighten: QA_DEPTHS }],
  ['policy.learning.enabled', { t: 'bool', tighten: [false, true] }], // 030 §3.6: a workspace may only keep it or set false
  ['policy.learning.window', { t: 'str' }],
  ['policy.learning.apply', { t: 'enum', values: ['propose', 'apply-notify'], tighten: ['propose', 'apply-notify'] }],
  ['policy.economics.useItOrLoseIt', { t: 'bool' }],
  ['policy.leadership.mode', { t: 'enum', values: ['strongest', 'multimodel'], layers: PERSONAL }],
  ['policy.leadership.harness', { t: 'str', layers: PERSONAL }],
  ['policy.leadership.harnesses', { t: 'arr', layers: PERSONAL }],
  ['limits.sources', { t: 'arr', values: ['agentistics', 'cli', 'manual', 'ledger'], tighten: 'subset' }],
  ['limits.ttlMinutes.*', { t: 'num', min: 1, wild: ['agentistics', 'cli', 'manual'], tighten: 'lower' }],
  ['limits.paceTolerancePct', { t: 'num', min: 0, max: 100, tighten: 'lower' }],
  ['limits.readers.*.enabled', { t: 'bool', layers: ['user'] }],
  ['agentistics.mode', { t: 'enum', values: ['auto', 'on', 'off'], tighten: 'off', layers: ['user', 'workspace'] }],
  ['agentistics.keepTerminals', { t: 'bool', tighten: [false, true], layers: ['user', 'workspace'] }], // 048: a workspace may only keep it or set false
  ['hints.agentistics', { t: 'bool', layers: ['user'] }],
  ['hints.periodDays', { t: 'int', min: 7, max: 365, layers: ['user'] }],
  ['cortex.approval', { t: 'enum', values: ['ask-first', 'leader-choice'], tighten: ['ask-first', 'leader-choice'] }],
  ['cortex.caps.perLeader', { t: 'int', min: 1, max: 3, tighten: 'lower' }],
  ['cortex.caps.perManager', { t: 'int', min: 1, max: 16, tighten: 'lower' }],
  ['cortex.caps.perDayTokens', { t: 'int', min: 10000, tighten: 'lower' }],
  ['cortex.budget.tokens', { t: 'int', min: 1, max: 1200000, tighten: 'lower' }],
  ['cortex.budget.cost', { t: 'num', min: 0, layers: ['user'] }],
  ['reports.enabled', { t: 'bool' }],
  ['value.enabled', { t: 'bool', layers: ['user'] }],
  ['value.minSample', { t: 'int', min: 10, layers: ['user'] }],
].map(([key, s]) => ({ key, segs: key.split('.'), layers: ALL, ...s }));

/** The row of a concrete dotted key, or undefined when it is not a setting. */
export const keySpec = (key) => specOf(key.split('.'));
/** Every key pattern (`*` stands for a name). */
export const KEY_PATTERNS = () => KEYS.map((k) => k.key);
/** The row of a key pattern as written (`policy.caps.spend.*.*`). */
export const keyRow = (pattern) => KEYS.find((k) => k.key === pattern);
export const GATE = GATE_RE;

const segMatch = (k, s, wild) => s === k || (k === '*' && (!wild || wild.includes(s)));
const specOf = (segs) => KEYS.find((k) => k.segs.length === segs.length && k.segs.every((x, i) => segMatch(x, segs[i], k.wild)));
const isPrefix = (segs) => KEYS.some((k) => k.segs.length > segs.length && segs.every((s, i) => segMatch(k.segs[i], s, k.wild)));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** True when `a` is looser than `b` under comparator `c`. */
function looser(c, a, b) {
  if (Array.isArray(c)) return c.indexOf(a) > c.indexOf(b);
  if (c === 'lower') return a > b;
  if (c === 'higher') return a < b;
  if (c === 'off') return a !== 'off';
  if (c === 'subset') return a.some((x) => !b.includes(x));
  return false;
}

// ---- presets (Spec 010 §3.6): the default layer

const PRESET_TABLE = {
  conservative: { profile: 'frugal', perm: [1, 1, 0], max: 2, brakes: [0.4, 0.25, 1], depth: 'silent', esc: [2, 1], cortex: 150000 },
  moderate: { profile: 'balanced', perm: [2, 1, 1], max: 3, brakes: [0.3, 0.15, 2], depth: 'risk', esc: [2, 2], cortex: 300000 },
  liberal: { profile: 'max-quality', perm: [3, 2, 1], max: 4, brakes: [0.2, 0.08, 3], depth: 'all-non-visual', esc: [1, 2], cortex: 600000 },
};

function defaults(preset) {
  const p = PRESET_TABLE[preset];
  const [own, personal, company] = p.perm;
  return {
    policy: {
      preset, profile: p.profile,
      permissiveness: { subscription: own, 'api-personal': personal, 'api-company': company, free: own, local: own },
      kinds: {}, harnesses: { prefer: {}, disabled: [] }, gates: { human: [], reason: [], notify: [] }, neverUse: [], mix: {},
      caps: { parallel: { max: p.max }, spend: {} }, pause: false,
      brakes: [
        { window: 'binding', reserveUnits: p.brakes[0], action: 'limit', maxFronts: p.brakes[2] },
        { window: 'binding', reserveUnits: p.brakes[1], action: 'minimum', maxFronts: 1 },
        { window: 'any', pace: 'over', action: 'downshift' },
        { blocked: true, action: 'excludeHarness' },
      ],
      escalation: { afterFailures: p.esc[0], maxStepsUp: p.esc[1], preferCrossHarness: true },
      qa: { differentModel: true, preferDifferentHarness: true, depth: p.depth },
      learning: { enabled: false, window: '28d', apply: 'propose' },
      economics: { useItOrLoseIt: false },
      leadership: { mode: 'strongest', harness: null, harnesses: [] },
    },
    limits: { sources: ['agentistics', 'cli', 'manual', 'ledger'], ttlMinutes: { agentistics: 15, cli: 15, manual: 60 }, paceTolerancePct: 10 },
    agentistics: { mode: 'auto', keepTerminals: true },
    hints: { agentistics: true, periodDays: 7 },
    reports: { enabled: true },
    // Spec 023 §3.3, §3.7: the day ceiling is four times the per-consult budget.
    cortex: { approval: 'ask-first', caps: { perLeader: 1, perManager: 8, perDayTokens: 4 * p.cortex }, budget: { tokens: p.cortex, cost: null } },
  };
}

// ---- reading and normalizing one layer

/** Ctx collects errors, warnings and unknown keys for one build. */
function newCtx(overlay) {
  const ctx = { errors: [], warnings: [], unknown: {}, overlay };
  ctx.err = (id, key) => { ctx.errors.push({ id, key, ...messages(id, key) }); }; // returns undefined: "no value"
  ctx.warn = (id, key) => { if (!ctx.warnings.some((w) => w.id === id && w.key === key)) ctx.warnings.push({ id, key }); };
  return ctx;
}

/** Reads a JSON layer file: `{}` when absent; null after an error. Strips `schema` and `version`. */
function readLayer(file, display, ctx) {
  let text = ctx.overlay?.[file]; // a proposed content (dry run), null meaning "no file"
  if (text === null) return {};
  if (text === undefined) try { text = fs.readFileSync(file, 'utf8'); } catch { return {}; }
  let j;
  try { j = JSON.parse(text); } catch { ctx.err('VAL_JSON', display); return null; }
  if (!isObj(j)) { ctx.err('VAL_JSON', display); return null; }
  const m = typeof j.schema === 'string' && /\/(\d+)$/.exec(j.schema);
  if ((m && Number(m[1]) > 1) || (j.version !== undefined && j.version !== 1)) { ctx.err('SCHEMA_NEWER', display); return null; }
  const { schema, version, ...rest } = j;
  return rest;
}

/** 017 §3.7: validates one brake list and converts `atPct` to `reserveUnits`. */
const BRAKE_FIELDS = ['action', 'window', 'blocked', 'atPct', 'reserveUnits', 'maxFronts', 'pace'];
function normBrakes(v, key, ctx) {
  if (!Array.isArray(v)) return ctx.err('VAL_TYPE', key);
  const out = [];
  for (let [i, b] of v.entries()) {
    const k = `${key}[${i}]`;
    if (isObj(b) && RENAMED_ACTIONS[b.action]) { ctx.warn('BRAKE_ACTION_RENAMED', `${k}.action`); b = { ...b, action: RENAMED_ACTIONS[b.action] }; }
    if (!isObj(b) || !ACTIONS.includes(b.action)) return ctx.err('VAL_ENUM', `${k}.action`);
    if (b.blocked !== true && typeof b.window !== 'string') return ctx.err('VAL_TYPE', `${k}.window`);
    if ('atPct' in b && 'reserveUnits' in b) return ctx.err('VAL_ONEOF', k);
    if (Object.keys(b).some((x) => !BRAKE_FIELDS.includes(x))) return ctx.err('UNKNOWN_KEY', `${k}.${Object.keys(b).find((x) => !BRAKE_FIELDS.includes(x))}`);
    const n = { ...b };
    if ('atPct' in n) {
      if (typeof n.atPct !== 'number' || n.atPct < 0 || n.atPct > 100) return ctx.err('VAL_RANGE', `${k}.atPct`);
      n.reserveUnits = Math.round((100 - n.atPct) * 1e6) / 1e8;
      delete n.atPct;
    }
    if ('reserveUnits' in n && (typeof n.reserveUnits !== 'number' || n.reserveUnits < 0)) return ctx.err('VAL_RANGE', `${k}.reserveUnits`);
    if ('maxFronts' in n && (!Number.isInteger(n.maxFronts) || n.maxFronts < 0)) return ctx.err('VAL_RANGE', `${k}.maxFronts`);
    out.push(n);
  }
  return out;
}

/** Checks one leaf against its key row; returns the (normalized) value or undefined after an error. */
function check(spec, v, key, ctx) {
  const { t } = spec;
  if (t === 'brakes') return normBrakes(v, key, ctx);
  if (t === 'arr') {
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) return ctx.err('VAL_TYPE', key);
    if (spec.values && v.some((x) => !spec.values.includes(x))) return ctx.err('VAL_ENUM', key);
    if (spec.gate && v.some((x) => !GATE_RE.test(x))) return ctx.err('GATE_SYNTAX', key);
    return [...new Set(v)];
  }
  if (t === 'enum') return spec.values.includes(v) ? v : ctx.err('VAL_ENUM', key);
  if (t === 'bool') return typeof v === 'boolean' ? v : ctx.err('VAL_TYPE', key);
  if (t === 'str' && key === 'policy.learning.window') { // 030 §3.6: whole days, 14d to 90d
    const m = typeof v === 'string' ? /^(\d+)d$/.exec(v) : null;
    if (!m) return ctx.err('VAL_TYPE', key);
    return Number(m[1]) >= 14 && Number(m[1]) <= 90 ? v : ctx.err('VAL_RANGE', key);
  }
  if (t === 'str') return typeof v === 'string' && v ? v : ctx.err('VAL_TYPE', key);
  if (typeof v !== 'number' || !Number.isFinite(v) || (t === 'int' && !Number.isInteger(v))) return ctx.err('VAL_TYPE', key);
  if ((spec.min !== undefined && v < spec.min) || (spec.max !== undefined && v > spec.max)) return ctx.err('VAL_RANGE', key);
  return v;
}

/** Flattens a namespaced layer object into `key -> value` leaves; unknown keys warn and go to `x-unknown`. */
function flatten(obj, ctx, out = new Map(), prefix = [], keepNull = false) {
  for (let [k, v] of Object.entries(obj)) {
    const segs = [...prefix, k];
    const key = segs.join('.');
    if (v === null && !keepNull) continue; // explicit unset: the lower layer shows through
    if (key === 'policy.permissiveness' && !isObj(v)) v = Object.fromEntries(BILLINGS.map((b) => [b, v]));
    const spec = specOf(segs);
    if (spec) {
      if (v === null) { out.set(key, null); continue; }
      const n = check(spec, v, key, ctx);
      if (n !== undefined) out.set(key, n);
    } else if (isObj(v) && isPrefix(segs)) flatten(v, ctx, out, segs, keepNull);
    else { ctx.warn('UNKNOWN_KEY', key); ctx.unknown[key] = clone(v); }
  }
  return out;
}

const CONFIG_SKIP = ['language', 'lang', 'editor', 'color', 'telemetry', 'pairs', 'liveSessionsCommand'];

/** Workspace files travel by git: accounts, approvers, manual caps and commands fail the load (012 §1.2). */
function forbidShared(obj, ctx, prefix = '') {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (['accounts', 'approvers'].includes(k) || key === 'limits.manualCaps' || key === 'value.enabled' || key === 'value') ctx.err('LAYER_FORBIDDEN', key);
    else if (/command/i.test(k) || key === 'limits.cli') ctx.err('EXEC_FORBIDDEN', key);
    else if (isObj(v)) forbidShared(v, ctx, key);
  }
}

/** Reads the policy and config files of one layer into a namespaced object, or null after an error. */
function fileLayer(name, policyFile, configFile, display, ctx) {
  const policy = readLayer(policyFile, display('policy'), ctx);
  const config = readLayer(configFile, display('config'), ctx);
  if (!policy || !config) return null;
  const n = ctx.errors.length;
  if (name === 'workspace') { forbidShared(policy, ctx, 'policy'); forbidShared(config, ctx); }
  if (ctx.errors.length > n) return null;
  const cfg = clone(config);
  for (const k of CONFIG_SKIP) delete cfg[k];
  if (isObj(cfg.limits)) { delete cfg.limits.cli; delete cfg.limits.manualCaps; }
  for (const k of ['accounts', 'approvers']) delete cfg[k];
  return { ...cfg, policy };
}

// ---- merge (012 §1.3) with tighten-only (012 §1.2)

const brakeId = (b) => `${b.blocked === true ? 'blocked' : b.window}|${b.action}`;

/** +1 raises, -1 lowers, 0 neutral. Fails closed: a direction nobody can tell counts as raising. One rule for the gate and the loader. */
export function directionOf(key, spec, risk, from, to) {
  if (!spec || risk === 'neutral') return 0;
  if (Array.isArray(to) || Array.isArray(from)) {
    const a = from || []; const b = to || [];
    if (key === 'policy.brakes') {
      const loose = a.some((x) => { const y = b.find((z) => brakeId(z) === brakeId(x)); return !y || y.reserveUnits < x.reserveUnits || y.maxFronts > x.maxFronts || ('maxFronts' in x && !('maxFronts' in y)); });
      return loose ? 1 : -1;
    }
    const added = b.some((x) => !a.includes(x)); const removed = a.some((x) => !b.includes(x));
    if (spec.union || key === 'policy.harnesses.disabled') return removed ? 1 : -1;
    if (key === 'limits.sources') return added ? 1 : -1;
    return 1;
  }
  if (key.startsWith('policy.caps.')) return to === undefined || (from !== undefined && to > from) ? 1 : -1;
  if (spec.tighten && key !== 'policy.qa.depth' && from !== undefined && to !== undefined && from !== null && to !== null) {
    const t = spec.tighten;
    if (Array.isArray(t)) return t.indexOf(to) > t.indexOf(from) ? 1 : -1;
    if (t === 'lower') return to > from ? 1 : -1;
    if (t === 'off') return to === 'off' ? -1 : 1;
  }
  return 1;
}
const BRAKE_TIGHTEN = { reserveUnits: 'higher', maxFronts: 'lower' };

function merger(ctx) {
  const values = new Map(); // key -> { value, layer, file, env, overrideId }
  const overrode = new Map(); // key -> [{ layer, value }], most recent first
  const ignored = new Map(); // key -> [{ layer, value }]
  let base = null; // the values of the file layers, before any override: what an override is judged against
  const floor = new Map(); // the workspace layer's own values: session values without a human yes never loosen them
  const loose = (layer, key, value) => {
    ctx.warn('WORKSPACE_LOOSENS', key);
    if (!ignored.has(key)) ignored.set(key, []);
    ignored.get(key).push({ layer, value: clone(value) });
  };
  const set = (key, value, meta) => {
    const cur = values.get(key);
    if (cur) {
      if (!overrode.has(key)) overrode.set(key, []);
      overrode.get(key).unshift({ layer: cur.layer, value: clone(cur.value) });
    }
    values.set(key, { value, ...meta });
  };

  function mergeBrakes(cur, add, layer, bound, meta) {
    const out = (cur || []).map((b) => ({ ...b }));
    const ref = bound === 'workspace' ? out : bound === 'session' ? floor.get('policy.brakes') || [] : [];
    for (const b of add) {
      const id = brakeId(b);
      const r = ref.find((x) => brakeId(x) === id);
      const next = { ...b };
      if (r) for (const [f, c] of Object.entries(BRAKE_TIGHTEN)) {
        if (f in next && f in r && looser(c, next[f], r[f])) { loose(layer, `policy.brakes[${id}].${f}`, next[f]); delete next[f]; }
      }
      const i = out.findIndex((x) => brakeId(x) === id);
      if (i < 0) out.push(next); else out[i] = { ...out[i], ...next };
    }
    set('policy.brakes', out, meta);
  }

  function apply(layer) {
    const { name, flat, human = false } = layer;
    const meta = { layer: name, file: layer.file || null, env: layer.env || null, overrideId: layer.overrideId || null };
    const bound = name === 'workspace' ? 'workspace' : name === 'session' && !human ? 'session' : null;
    for (const [key, v] of flat) {
      const spec = specOf(key.split('.'));
      if (name !== 'default' && !spec.layers.includes(name)) {
        if (name === 'workspace') loose(name, key, v); else ctx.err('LAYER_FORBIDDEN', key);
        continue;
      }
      const cur = values.get(key);
      if (key === 'policy.brakes') { mergeBrakes(cur && cur.value, v, name, bound, meta); continue; }
      const ref = bound === 'workspace' ? cur && cur.value : bound === 'session' ? floor.get(key) : undefined;
      if (spec.tighten && ref !== undefined && ref !== null && looser(spec.tighten, v, ref)) { loose(name, key, v); continue; }
      if (cur && spec.union && same(cur.value, [...new Set([...cur.value, ...v])])) continue;
      set(key, spec.union && cur ? [...new Set([...cur.value, ...v])] : v, meta);
    }
    if (name === 'workspace') for (const [k, v] of flat) floor.set(k, v);
  }

  /** Would `flat` raise spend or permission over the file layers? The same rule as the gate (`directionOf`); earlier overrides never shield a later one. */
  function raises(flat) {
    const ref = base || values;
    for (const [key, v] of flat) {
      const spec = specOf(key.split('.'));
      const cur = ref.get(key);
      if (!spec) continue;
      if (key === 'policy.brakes') {
        for (const b of v) {
          const r = cur && cur.value.find((x) => brakeId(x) === brakeId(b));
          if (r && Object.entries(BRAKE_TIGHTEN).some(([f, c]) => f in b && f in r && looser(c, b[f], r[f]))) return true;
        }
      } else if (directionOf(key, spec, KEY_DOCS[spec.key]?.[0], cur ? cur.value : undefined, v) > 0 && !(cur && same(cur.value, v))) return true;
    }
    return false;
  }
  const freezeBase = () => { base = new Map([...values].map(([k, x]) => [k, { ...x, value: clone(x.value) }])); };

  return { apply, raises, freezeBase, values, overrode, ignored };
}

function setPath(obj, segs, v) {
  let o = obj;
  for (const s of segs.slice(0, -1)) o = isObj(o[s]) ? o[s] : (o[s] = {});
  o[segs.at(-1)] = v;
}

// ---- accounts (016 §3.3) and capacity (017 §3.7, 010 §4.1)

const ACCOUNT_FIELDS = ['id', 'identifier', 'harness', 'label', 'billing', 'plan', 'pool', 'windows', 'hardLimit', 'approver', 'answeredAt', 'answeredBy', 'payer'];
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function capacityOf(a, billing, plans, key, ctx) {
  const offers = (isObj(plans.harnesses) && isObj(plans.harnesses[a.harness]) && plans.harnesses[a.harness].offers) || [];
  const offer = a.plan && Array.isArray(offers) ? offers.find((o) => isObj(o) && o.id === a.plan) : null;
  if (offer && typeof offer.capacityUnits === 'number' && offer.capacityUnits > 0) return { units: offer.capacityUnits, source: 'plan' };
  if (isObj(a.hardLimit) && a.hardLimit.amount != null) return { units: 1, source: a.hardLimit.per === 'credit' ? 'credit' : 'spendCap' };
  if (billing === 'subscription') ctx.warn('CAPACITY_UNKNOWN', key);
  return { units: 1, source: 'none' };
}

function buildAccounts(file, plans, ctx) {
  const approvers = {};
  if (file.approvers !== undefined && !isObj(file.approvers)) ctx.err('VAL_TYPE', 'approvers');
  for (const [k, v] of Object.entries(isObj(file.approvers) ? file.approvers : {})) {
    approvers[k] = v === 'self' ? 'self' : { label: isObj(v) && typeof v.label === 'string' ? v.label : k }; // contacts never enter
  }
  const list = file.accounts ?? [];
  if (!Array.isArray(list)) { ctx.err('VAL_TYPE', 'accounts'); return { accounts: [], approvers }; }
  const accounts = [];
  list.forEach((a, i) => {
    const key = `accounts[${i}]`;
    if (!isObj(a)) return ctx.err('VAL_TYPE', key);
    for (const f of Object.keys(a)) if (!ACCOUNT_FIELDS.includes(f)) ctx.err('UNKNOWN_KEY', `${key}.${f}`);
    if (typeof a.harness !== 'string' || !a.harness) return ctx.err('VAL_TYPE', `${key}.harness`);
    if (a.plan != null && typeof a.plan !== 'string') return ctx.err('VAL_TYPE', `${key}.plan`);
    // The loader never derives billing: it copies a human answer or says unknown (016 §3.3, D7).
    let billing = BILLINGS.includes(a.billing) ? a.billing : 'unknown';
    if (billing !== 'unknown' && a.answeredBy !== 'human') { billing = 'unknown'; ctx.warn('BILLING_NOT_HUMAN', `${key}.billing`); }
    if (billing === 'unknown') ctx.warn('BILLING_UNKNOWN', `${key}.billing`);
    const pool = a.pool === true;
    if (pool && billing !== 'api-company') ctx.err('POOL_BILLING', `${key}.pool`);
    const approver = a.approver ?? null;
    if (approver !== null && !Object.hasOwn(approvers, approver)) ctx.err('VAL_ENUM', `${key}.approver`);
    const id = typeof a.id === 'string' && a.id ? a.id : `sha256:${sha(`${a.harness}:${a.identifier || 'default'}`)}`;
    if (accounts.some((x) => x.id === id)) ctx.err('ACCOUNT_DUPLICATE', `${key}.id`);
    let hardLimit = null;
    if (a.hardLimit != null) {
      if (!isObj(a.hardLimit)) ctx.err('VAL_TYPE', `${key}.hardLimit`);
      else {
        if (!['day', 'month', 'credit'].includes(a.hardLimit.per)) ctx.err('VAL_ENUM', `${key}.hardLimit.per`);
        if (typeof a.hardLimit.amount !== 'number' || !Number.isFinite(a.hardLimit.amount) || a.hardLimit.amount <= 0) ctx.err('VAL_RANGE', `${key}.hardLimit.amount`);
        if (a.hardLimit.currency === undefined) ctx.warn('HARDLIMIT_NO_CURRENCY', `${key}.hardLimit.currency`);
        else if (typeof a.hardLimit.currency !== 'string' || !a.hardLimit.currency) ctx.err('VAL_TYPE', `${key}.hardLimit.currency`);
        if (a.hardLimit.per === 'credit') ctx.warn('HARDLIMIT_CREDIT_NOT_ENFORCED', `${key}.hardLimit.per`);
        if (a.hardLimit.alertPct !== undefined) {
          if (!Array.isArray(a.hardLimit.alertPct) || a.hardLimit.alertPct.some((n) => !Number.isInteger(n) || n < 1 || n > 99)) ctx.err('VAL_RANGE', `${key}.hardLimit.alertPct`);
        }
        hardLimit = clone(a.hardLimit);
        if (Array.isArray(hardLimit.alertPct)) hardLimit.alertPct = [...new Set(hardLimit.alertPct)].sort((x, y) => x - y);
      }
    }
    accounts.push({
      id, harness: a.harness, label: typeof a.label === 'string' ? a.label : a.harness, billing, plan: a.plan ?? null,
      capacity: capacityOf(a, billing, plans, key, ctx), pool,
      windows: Array.isArray(a.windows) ? a.windows.filter((w) => typeof w === 'string') : [],
      hardLimit, approver,
      answeredAt: a.answeredAt ?? null, answeredBy: a.answeredBy ?? null,
    });
  });
  return { accounts, approvers };
}

// ---- session layer: temporary overrides (012 §5) and env (012 §1)

const RESERVED_ENV = ['AIPEX_HOME', 'AIPEX_NOW', 'AIPEX_WORKSPACE', 'AIPEX_LANG', 'AIPEX_HUMAN_APPROVAL'];
const envName = (key) => `AIPEX_${key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/\./g, '_').toUpperCase()}`;
const ENV_KEYS = new Map();
for (const k of KEYS) {
  for (let n = 1; n <= k.segs.length; n++) {
    const segs = k.segs.slice(0, n);
    if (!segs.includes('*')) ENV_KEYS.set(envName(segs.join('.')), segs.join('.'));
  }
}

function nested(entries) {
  const o = {};
  for (const [k, v] of entries) setPath(o, k.split('.'), v);
  return o;
}

function envLayer(env, ctx) {
  const entries = [];
  for (const name of Object.keys(env).filter((n) => n.startsWith('AIPEX_')).sort()) {
    if (RESERVED_ENV.includes(name) || name.startsWith('AIPEX_TEST_')) continue;
    if (/^AIPEX_(ACCOUNTS|APPROVALS|APPROVERS)(_|$)/.test(name)) { ctx.err('LAYER_FORBIDDEN', name); continue; }
    const key = ENV_KEYS.get(name);
    if (!key) continue;
    let v = env[name];
    try { v = JSON.parse(v); } catch {}
    entries.push([key, v, name]);
  }
  return entries.map(([key, v, name]) => ({ name: 'session', env: name, flat: flatten(nested([[key, v]]), ctx) }));
}

function readOverrides(env, display, ctx) {
  const j = readLayer(userPath(env, 'overrides'), display, ctx);
  if (!j) return [];
  const list = Array.isArray(j.overrides) ? j.overrides : [];
  return list.filter(isObj);
}

// ---- build

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

function deepFreeze(o) {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}

/** `AIPEX_NOW` only exists under the test runner (like approvals.mjs); in production the clock is the real one (N16, N17). */
export const nowMs = (now, env) => {
  const v = now ?? (env.NODE_TEST_CONTEXT || process.env.NODE_TEST_CONTEXT ? env.AIPEX_NOW : undefined);
  const t = v === undefined ? Date.now() : v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? t : Date.now();
};

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/**
 * Where an override lives (B6, B7): a workspace's real path, nothing else. The `id` of `.aipe/workspace.json` is
 * returned for display only: anyone can write that file, so it never decides a scope. Gate and loader share this.
 */
export function scopeOf(workspace) {
  let id = null;
  const dir = workspace ? real(workspace) : null;
  if (dir) try { const w = JSON.parse(fs.readFileSync(wsPath(dir, 'workspace'), 'utf8')); if (typeof w.id === 'string') id = w.id; } catch {}
  return { id, dir, name: dir, has: (w) => w == null || (dir !== null && typeof w === 'string' && w === dir && real(w) === w) }; // literal path; a record whose path now resolves elsewhere (swapped for a symlink) is an orphan (B8)
}

function build(preset, { workspace, env, at, live = at, includeUser = true, includeSession = true, overlay }) {
  const ctx = newCtx(overlay);
  const m = merger(ctx);
  m.apply({ name: 'default', flat: flatten(defaults(preset), ctx, new Map(), [], true) });
  const user = includeUser ? fileLayer('user', userPath(env, 'policy'), userPath(env, 'config'), userDisplay, ctx) : {};
  const ws = workspace ? fileLayer('workspace', wsPath(workspace, 'policy'), wsPath(workspace, 'config'), wsDisplay, ctx) : {};
  if (!user || !ws) return { ctx };
  // Each layer is normalized on its own before the merge (016 §3.1 step 1); one apply per file for provenance.
  for (const [name, obj, display] of [...(includeUser ? [['user', user, userDisplay]] : []), ...(workspace ? [['workspace', ws, wsDisplay]] : [])]) {
    const byFile = new Map();
    for (const [k, v] of flatten(obj, ctx)) {
      const f = display(k.startsWith('policy.') ? 'policy' : 'config');
      if (!byFile.has(f)) byFile.set(f, new Map());
      byFile.get(f).set(k, v);
    }
    for (const [file, flat] of byFile) m.apply({ name, flat, file });
  }

  const scope = scopeOf(workspace);
  const workspaceId = scope.id;

  const accountsFile = includeSession ? (readLayer(userPath(env, 'accounts'), userDisplay('accounts'), ctx) || {}) : {};
  const plans = includeSession ? mergePlans(readLayer(userPath(env, 'plans'), userDisplay('plans'), ctx)) : { harnesses: {} }; // shipped offers, user wins per harness
  const { accounts, approvers } = includeSession ? buildAccounts(accountsFile, plans, ctx) : { accounts: [], approvers: {} };

  // Session: active overrides of this workspace (lazy expiry, nothing written), then env.
  const active = [];
  const freeze = { rungs: [], classes: [], harnesses: [] };
  const allowances = [];
  if (includeSession) {
    m.freezeBase();
    for (const o of readOverrides(env, userDisplay('overrides'), ctx)) {
      if (!scope.has(o.workspace)) continue;
      if (!(Date.parse(o.expiresAt) > live)) continue;
      const set = isObj(o.set) ? Object.entries(o.set) : [];
      if (set.some(([k]) => /^(accounts|approvals|approvers)(\.|\[|$)/.test(k))) { ctx.err('LAYER_FORBIDDEN', `${o.id}.set`); continue; }
      const flat = flatten(nested(set), ctx);
      const allow = isObj(o.allow) ? o.allow : null;
      if (allow && (typeof allow.target !== 'string' || !GATE_RE.test(allow.target))) { ctx.err('GATE_SYNTAX', `${o.id}.allow.target`); continue; }
      const raises = !!allow || m.raises(flat);
      const human = o.approvedBy === 'human';
      if (raises && !human) { ctx.err('OVERRIDE_UNAPPROVED', String(o.id)); continue; }
      m.apply({ name: 'session', flat, overrideId: String(o.id), human });
      if (isObj(o.freeze)) for (const f of Object.keys(freeze)) {
        if (Array.isArray(o.freeze[f])) freeze[f] = [...new Set([...freeze[f], ...o.freeze[f].filter((x) => typeof x === 'string')])];
      }
      if (allow) allowances.push({ id: String(o.id), target: allow.target, kinds: Array.isArray(allow.kinds) ? allow.kinds : [], expiresAt: o.expiresAt });
      active.push({ id: String(o.id), keys: set.map(([k]) => k), expiresAt: o.expiresAt, raises });
    }
    for (const l of envLayer(env, ctx)) m.apply(l);
  }

  // Assemble.
  const out = { policy: { kinds: {}, harnesses: { prefer: {} }, mix: {}, caps: { spend: {} } } }; // maps with no leaves
  for (const [k, { value }] of m.values) setPath(out, k.split('.'), clone(value));
  const policy = out.policy;
  const finalPreset = policy.preset;
  delete policy.preset;
  if (policy.qa.differentModel === false) ctx.err('QA_SAME_MODEL', 'policy.qa.differentModel');
  for (const [h, mix] of Object.entries(policy.mix)) {
    const sum = Object.values(mix.targets || {}).reduce((a, b) => a + b, 0);
    if (mix.targets && Math.abs(sum - 100) > 1e-9) ctx.err('MIX_SUM', `policy.mix.${h}.targets`);
  }
  if (policy.leadership.mode === 'multimodel' && !policy.leadership.harnesses.length) {
    policy.leadership.mode = 'strongest';
    ctx.warn('LEADERSHIP_EMPTY', 'policy.leadership.harnesses');
  }

  const provenance = {};
  for (const [k, cur] of m.values) {
    if (cur.layer === 'default' && !m.ignored.has(k)) continue;
    provenance[k] = {
      layer: cur.layer, file: cur.file, line: null, env: cur.env, overrideId: cur.overrideId,
      overrode: m.overrode.get(k) || [], ignored: m.ignored.get(k) || [],
    };
  }

  const effective = {
    schema: SCHEMA, builtAt: new Date(at).toISOString(), fingerprint: '', workspaceId, preset: finalPreset,
    policy, limits: out.limits, agentistics: out.agentistics, hints: out.hints, reports: out.reports, cortex: out.cortex,
    ...(out.value ? { value: out.value } : {}),
    accounts,
    approvals: { approvers, allowances: allowances.sort((a, b) => (a.id < b.id ? -1 : 1)) },
    overrides: { active: active.sort((a, b) => (a.id < b.id ? -1 : 1)), freeze },
    preferences: loadPreferences(workspace, nowMs(undefined, env), env), // 016 §3.4: from the 013 parser
    ...(Object.keys(ctx.unknown).length ? { 'x-unknown': ctx.unknown } : {}),
    provenance, warnings: ctx.warnings,
  };
  const { builtAt, fingerprint, provenance: _p, warnings: _w, ...stable } = effective;
  effective.fingerprint = `sha256:${sha(canonical(stable))}`;
  return { ctx, effective };
}

/** 012 §5 visibility: one entry per override of this workspace that is still active. Reads only. */
export function activeOverrides({ workspace = null, env = process.env, now } = {}) {
  const at = nowMs(now, {}); // AIPEX_NOW never reaches the loader (N22)
  const scope = scopeOf(workspace);
  return readOverrides(env, userDisplay('overrides'), newCtx()).filter((o) => scope.has(o.workspace) && Date.parse(o.expiresAt) > at);
}

/**
 * 012 §5: called by the next write command, never by a read. Writes one `expiry` journal entry per expired
 * override (journal first, 012 §3), then the file without them. Returns the removed ids.
 */
export function pruneExpiredOverrides({ env = process.env, now } = {}) {
  const at = nowMs(now, {}); // the real clock: AIPEX_NOW never expires anything early (N26)
  const file = userPath(env, 'overrides');
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
  if (!isObj(j) || !Array.isArray(j.overrides)) return [];
  const expired = j.overrides.filter((o) => isObj(o) && !(Date.parse(o.expiresAt) > at));
  if (!expired.length) return [];
  const roots = [userDir(env)];
  const iso = new Date(at).toISOString();
  for (const o of expired) {
    const entry = {
      schema: 'aipex/journal/1', id: `ch-expiry-${o.id}`, at: iso, layer: 'session', key: `overrides.${o.id}`,
      from: o.set ?? null, to: null, actor: { kind: 'expiry', label: 'cli' }, why: 'override expired', via: 'cli',
      approvedBy: 'none-needed', raisesSpend: false, raisesPermissiveness: false, expiresAt: o.expiresAt ?? null, revertOf: null,
    };
    writeGuarded(userPath(env, 'journal'), JSON.stringify(entry) + '\n', roots, { append: true });
  }
  writeGuarded(file, JSON.stringify({ ...j, overrides: j.overrides.filter((o) => !expired.includes(o)) }, null, 2) + '\n', roots);
  return expired.map((o) => o.id);
}

/**
 * Spec 016 §3.1: `loadEffectiveConfig({ workspace, env, now, lang }) -> { ok, effective, errors[], warnings[] }`.
 * Rebuilt on every call, never cached or written; the object is deep-frozen; with any error there is no object.
 */
export function loadEffectiveConfig({ workspace = null, env = process.env, now, overlay } = {}) {
  const at = nowMs(now, env);
  const live = nowMs(now, {}); // expiry reads the real clock: AIPEX_NOW never revives an expired override (N22)
  let r = build('moderate', { workspace, env, at, live, overlay });
  if (!r.ctx.errors.length && r.effective.preset !== 'moderate') r = build(r.effective.preset, { workspace, env, at, live, overlay });
  const { ctx, effective } = r;
  if (ctx.errors.length) return { ok: false, errors: ctx.errors, warnings: ctx.warnings };
  return { ok: true, effective: deepFreeze(effective), errors: [], warnings: ctx.warnings };
}

/**
 * Spec 026 §3.2: proposal-config builder (default + workspace policy layers; user policy only when `includeUser`;
 * never session overrides, env, accounts, or approvers).
 */
export function loadProposalConfig({ workspace = null, env = process.env, includeUser = false } = {}) {
  let r = build('moderate', { workspace, env, at: 0, includeUser, includeSession: false });
  if (!r.ctx.errors.length && r.effective.preset !== 'moderate') {
    r = build(r.effective.preset, { workspace, env, at: 0, includeUser, includeSession: false });
  }
  const { ctx, effective } = r;
  if (ctx.errors.length) return { ok: false, errors: ctx.errors, warnings: ctx.warnings };
  return { ok: true, proposal: deepFreeze(effective), errors: [], warnings: ctx.warnings };
}
