// Net-value ledger core (Spec 028). Pure: no fs, no env, no clock.

export const VALUE_SCHEMA = 'aipex/value-entry/1';
export const VALUE_KINDS = Object.freeze([
  'hard-bug', 'design', 'merge', 'spec-impl', 'polish', 'mechanical', 'docs', 'sweep', 'probe', 'qa', 'review',
]);
export const VALUE_GROUPS = Object.freeze(['before', 'after']);
export const VALUE_METRICS = Object.freeze(['activeMinutes', 'reruns', 'qaRejects', 'handoffRounds']);
export const VALUE_SOURCES = Object.freeze(['ledger', 'typed']);
export const MAX_VALUE_LINES = 5000;
export const MAX_VALUE_BYTES = 512;
export const CAVEAT_IDS = Object.freeze(['VL_NOT_RANDOMIZED', 'VL_TYPED_BEFORE', 'VL_NO_CAUSE', 'VL_ONE_PERSON']);

const ENTRY_KEYS = new Set([
  'schema', 'id', 'day', 'group', 'kind', 'activeMinutes', 'reruns', 'qaRejects', 'handoffRounds', 'source',
]);
const ID_RE = /^v-[0-9a-f]{8}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isIntIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** Validates one `aipex/value-entry/1` object. Returns `{ ok: true }` or `{ ok: false, field }`. */
export function validateEntry(e) {
  if (!isObj(e)) return { ok: false, field: 'entry' };
  const keys = Object.keys(e);
  if (keys.length !== ENTRY_KEYS.size || keys.some((k) => !ENTRY_KEYS.has(k))) return { ok: false, field: 'keys' };
  if (e.schema !== VALUE_SCHEMA) return { ok: false, field: 'schema' };
  if (typeof e.id !== 'string' || !ID_RE.test(e.id)) return { ok: false, field: 'id' };
  if (typeof e.day !== 'string' || !DAY_RE.test(e.day) || Number.isNaN(Date.parse(`${e.day}T00:00:00Z`))) return { ok: false, field: 'day' };
  if (!VALUE_GROUPS.includes(e.group)) return { ok: false, field: 'group' };
  if (!VALUE_KINDS.includes(e.kind)) return { ok: false, field: 'kind' };
  if (!isIntIn(e.activeMinutes, 0, 10080)) return { ok: false, field: 'activeMinutes' };
  if (!isIntIn(e.reruns, 0, 99)) return { ok: false, field: 'reruns' };
  if (!isIntIn(e.qaRejects, 0, 99)) return { ok: false, field: 'qaRejects' };
  if (!isIntIn(e.handoffRounds, 0, 99)) return { ok: false, field: 'handoffRounds' };
  if (!isObj(e.source)) return { ok: false, field: 'source' };
  const sKeys = Object.keys(e.source);
  if (sKeys.length !== VALUE_METRICS.length || VALUE_METRICS.some((m) => !VALUE_SOURCES.includes(e.source[m]))) {
    return { ok: false, field: 'source' };
  }
  return { ok: true };
}

/** Parses `state/value.jsonl`. Skips invalid/duplicate-id lines and counts them in `invalid`. */
export function parseValueLines(text) {
  const entries = [];
  const seen = new Set();
  let invalid = 0;
  let totalLines = 0;
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    totalLines++;
    let obj;
    try { obj = JSON.parse(line); } catch { invalid++; continue; }
    if (!validateEntry(obj).ok || seen.has(obj.id)) { invalid++; continue; }
    seen.add(obj.id);
    entries.push(obj);
  }
  return { entries, invalid, total: entries.length, totalLines };
}

/** Canonical JSON of an entry without `id` for human-approval binding (Spec 028 §3.4.2, V19). */
export function canonicalEntryWithoutId(e) {
  return JSON.stringify({
    schema: e.schema,
    day: e.day,
    group: e.group,
    kind: e.kind,
    activeMinutes: e.activeMinutes,
    reruns: e.reruns,
    qaRejects: e.qaRejects,
    handoffRounds: e.handoffRounds,
    source: {
      activeMinutes: e.source.activeMinutes,
      reruns: e.source.reruns,
      qaRejects: e.source.qaRejects,
      handoffRounds: e.source.handoffRounds,
    },
  });
}

/**
 * Derives `{ activeMinutes, reruns, qaRejects }` from router ledger text and `--decision` ids (Spec 028 §3.4.3, V20).
 * Follows `decision.prev` backwards and forwards; never links via `journey`.
 * Returns `null` for any metric that cannot be derived without guessing.
 */
export function deriveFromLedger(ledgerText, decisionIds) {
  const seeds = [...new Set((decisionIds || []).filter((x) => typeof x === 'string' && x))];
  if (!seeds.length) return { activeMinutes: null, reruns: null, qaRejects: null };

  const decisions = new Map();
  const children = new Map();
  const outcomes = new Map();

  for (const line of String(ledgerText || '').split('\n')) {
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    if (!isObj(rec) || typeof rec.id !== 'string') continue;
    if (rec.t === 'decision' || (rec.t === undefined && rec.prev !== undefined && !('result' in rec))) {
      decisions.set(rec.id, rec);
      if (typeof rec.prev === 'string' && rec.prev) {
        if (!children.has(rec.prev)) children.set(rec.prev, []);
        children.get(rec.prev).push(rec.id);
      }
    } else if (rec.t === 'outcome' || (rec.t === undefined && ('result' in rec || 'qa' in rec || 'minutes' in rec))) {
      if (!outcomes.has(rec.id)) outcomes.set(rec.id, rec); // duplicate outcome for one id counts once
    }
  }

  let missingDecision = false;
  let danglingPrev = false;
  const chain = new Set();
  const queue = [];
  for (const id of seeds) {
    if (!decisions.has(id)) { missingDecision = true; continue; }
    if (!chain.has(id)) { chain.add(id); queue.push(id); }
  }

  while (queue.length) {
    const cur = queue.shift();
    const d = decisions.get(cur);
    if (d && typeof d.prev === 'string' && d.prev) {
      if (!decisions.has(d.prev)) danglingPrev = true;
      else if (!chain.has(d.prev)) { chain.add(d.prev); queue.push(d.prev); }
    }
    for (const childId of children.get(cur) || []) {
      if (!chain.has(childId)) { chain.add(childId); queue.push(childId); }
    }
  }

  if (missingDecision || !chain.size) return { activeMinutes: null, reruns: null, qaRejects: null };

  const allHaveOutcome = [...chain].every((id) => outcomes.has(id));
  let activeMinutes = null;
  if (allHaveOutcome) {
    let sum = 0;
    let okMin = true;
    for (const id of chain) {
      const m = outcomes.get(id).minutes;
      if (typeof m !== 'number' || !Number.isFinite(m) || m < 0) { okMin = false; break; }
      sum += m;
    }
    if (okMin) {
      const rounded = Math.round(sum);
      if (rounded <= 10080) activeMinutes = rounded;
    }
  }

  if (danglingPrev || !allHaveOutcome) return { activeMinutes, reruns: null, qaRejects: null };

  let reruns = 0;
  let qaRejects = 0;
  for (const id of chain) {
    const d = decisions.get(id);
    const out = outcomes.get(id);
    if (out.qa === 'reject') qaRejects++;
    if (d.prev && chain.has(d.prev)) {
      const prevOut = outcomes.get(d.prev);
      if (prevOut && (prevOut.result === 'retry' || prevOut.result === 'failed' || prevOut.qa === 'reject')) reruns++;
    }
  }

  return {
    activeMinutes,
    reruns: reruns <= 99 ? reruns : null,
    qaRejects: qaRejects <= 99 ? qaRejects : null,
  };
}

/** Median of a non-empty numeric array; even counts average the two middle values rounded to 1 decimal. */
export function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  if (s.length % 2 === 1) return s[mid];
  return Math.round(((s[mid - 1] + s[mid]) / 2) * 10) / 10;
}

/** Pure comparison per kind and metric (Spec 028 §3.5). */
export function compare(entries, { minSample = 10, kind = null, derivedOnly = false } = {}) {
  const list = kind ? entries.filter((e) => e.kind === kind) : entries;
  const kinds = VALUE_KINDS.filter((k) => list.some((e) => e.kind === k));
  const rows = [];
  for (const k of kinds) {
    const ofKind = list.filter((e) => e.kind === k);
    for (const metric of VALUE_METRICS) {
      const pool = derivedOnly ? ofKind.filter((e) => e.source && e.source[metric] === 'ledger') : ofKind;
      const before = pool.filter((e) => e.group === 'before').map((e) => e[metric]);
      const after = pool.filter((e) => e.group === 'after').map((e) => e[metric]);
      const bMed = before.length >= minSample ? median(before) : null;
      const aMed = after.length >= minSample ? median(after) : null;
      const delta = bMed !== null && aMed !== null ? Math.round((aMed - bMed) * 10) / 10 : null;
      rows.push({
        kind: k,
        metric,
        before: { n: before.length, median: bMed },
        after: { n: after.length, median: aMed },
        delta,
        state: bMed !== null && aMed !== null ? 'ok' : 'insufficient sample',
      });
    }
  }
  return { rows, derivedOnly: Boolean(derivedOnly), minSample };
}

/** Counts summary for `aipex value status` (Spec 028 §3.6). */
export function summarizeStatus(entries, invalid, enabled) {
  const perGroup = { before: 0, after: 0 };
  const perKind = {};
  for (const e of entries) {
    perGroup[e.group] = (perGroup[e.group] || 0) + 1;
    perKind[e.kind] = (perKind[e.kind] || 0) + 1;
  }
  return { enabled: Boolean(enabled), entries: entries.length, invalid, perGroup, perKind };
}
