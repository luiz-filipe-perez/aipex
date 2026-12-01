// F4 learning, pure core (Spec 030). No fs, env or clock: ledger lines, catalog and `now` (ms) in, proposals out.
// Raise only, one step, never frontier; below the sample minimums the answer is `insufficient sample`, never a rate.
// Output holds ids, enums, counts, rates and dates; never `reason`, quote, label, path or prompt text (030 §3.8).
import crypto from 'node:crypto';
import { classify } from './route-core.mjs';
import { nudge, NUDGE_BAND } from './cortex-core.mjs';

const DAY = 86400000;
const CLASSES = ['fast', 'standard', 'reasoning', 'frontier'];
export const LEARNED_SCHEMA = 'aipex/learned-floors/1';
export const CAUSES = Object.freeze(['blocked', 'rate-limited', 'other']);
const EXCLUDED = new Set(['blocked', 'rate-limited']);

/** Provisional thresholds (030 §3.3, §3.7); §8 says the owner replaces them by amendment after real data. */
export const LEARN_DEFAULTS = Object.freeze({
  windowDays: 28, minN: 20, minDays: 5, minRate: 0.35, minWilson: 0.2, upN: 10, upDrop: 0.15, staleDays: 60,
  bandMinEvents: 5, bandMinWindows: 6, bandMinWeeks: 6, bandMinTotal: 40, bandMaxMove: 0.2, cvMax: 0.5, dirN: 10, dirDrop: 0.1,
});

const r4 = (x) => Math.round(x * 10000) / 10000;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const iso = (ms) => new Date(ms).toISOString();

/** Wilson 95% lower bound of `k` failures in `n` units. */
export function wilsonLower(k, n) {
  if (!n) return 0;
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  return Math.max(0, (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d);
}

/** The `cause` of an outcome line: the enum value, or `other` when absent or unknown. */
export const causeOf = (o) => (o && EXCLUDED.has(o.cause) ? o.cause : 'other');

const familyOf = (catalog, d) => {
  const r = ((catalog && catalog.rungs) || []).find((x) => x.id === d.rung);
  return (r && (r.family || r.model)) || d.model || d.rung || null;
};

/**
 * One observation per dispatched decision that has an outcome (030 §3.2). Failed: outcome failed, retry or qa reject, or a later
 * decision continued the chain from it (`prev`). Excluded: its outcome (or the next attempt's `lastFailure`) names a provider
 * block or rate limit. An outcome with no decision is an orphan.
 */
export function unitsOf(lines, catalog) {
  const decisions = new Map();
  const outcomes = new Map();
  for (const l of lines) {
    if (!l || !l.id) continue;
    if (l.t === 'decision' && !decisions.has(l.id)) decisions.set(l.id, l);
    else if (l.t === 'outcome' && !outcomes.has(l.id)) outcomes.set(l.id, l);
  }
  const next = new Map();
  for (const d of [...decisions.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) if (typeof d.prev === 'string' && d.prev) next.set(d.prev, d);
  const orphans = [...outcomes.keys()].filter((id) => !decisions.has(id)).length;
  const units = [];
  for (const [id, d] of decisions) {
    const o = outcomes.get(id);
    const at = Date.parse(d.at);
    if (!o || !d.rung || !Number.isFinite(at) || !CLASSES.includes(d.class)) continue;
    const succ = next.get(id);
    const failed = !!succ || o.result === 'failed' || o.result === 'retry' || o.qa === 'reject';
    const excluded = EXCLUDED.has(causeOf(o)) || (!!succ && succ.lastFailure === 'rate-limited');
    const variant = classify({ kind: d.kind, signals: Array.isArray(d.signals) ? d.signals : [] }).silent ? 'silent' : 'plain';
    units.push({ id, at, kind: d.kind, variant, familyKey: familyOf(catalog, d), class: d.class, failed, excluded, consulted: !!d.consult });
  }
  units.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { units, orphans };
}

const tally = (us) => {
  const n = us.length;
  const failed = us.filter((u) => u.failed).length;
  return { n, failed, days: new Set(us.map((u) => day(u.at))).size, rate: n ? r4(failed / n) : 0, wilson: r4(wilsonLower(failed, n)) };
};
const hashOf = (catalog) => `sha256:${crypto.createHash('sha256').update(JSON.stringify(((catalog && catalog.rungs) || []).map((r) => [r.id, r.family || null, r.model || null, r.class]))).digest('hex').slice(0, 16)}`;

/**
 * Learned floors (030 §3.3). `floorOf(kind, variant)` returns `{ class, owner }`: the static floor after `policy.kinds` and the
 * silent floor, and whether the owner set the kind; or null for an unknown kind. Returns `{ floors, cells, skipped, excluded, orphans }`.
 */
export function proposeFloors({ lines, catalog, now, floorOf, windowDays, thresholds = {} }) {
  const T = { ...LEARN_DEFAULTS, ...thresholds };
  const from = now - (windowDays || T.windowDays) * DAY;
  const { units: all, orphans } = unitsOf(lines, catalog);
  const inWin = all.filter((u) => u.at >= from && u.at <= now);
  const excluded = inWin.filter((u) => u.excluded).length;
  const us = inWin.filter((u) => !u.excluded);
  const groups = new Map();
  for (const u of us) {
    const k = `${u.kind}|${u.variant}|${u.familyKey}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(u);
  }
  const floors = [];
  const cells = [];
  const skipped = [];
  const ownerSeen = new Set();
  for (const k of [...groups.keys()].sort()) {
    const g = groups.get(k);
    const { kind, variant, familyKey } = g[0];
    const F = floorOf(kind, variant);
    if (!F) continue;
    if (F.owner) {
      if (!ownerSeen.has(`${kind}|${variant}`)) { ownerSeen.add(`${kind}|${variant}`); skipped.push({ code: 'OWNER_OVERRIDE', kind, variant }); }
      continue;
    }
    const at = tally(g.filter((u) => u.class === F.class));
    if (!at.n) continue;
    const row = { kind, variant, familyKey, class: F.class, ...at, verdict: null };
    cells.push(row);
    const up = CLASSES[CLASSES.indexOf(F.class) + 1];
    if (at.n < T.minN || at.days < T.minDays || at.wilson < T.minWilson) row.verdict = 'insufficient sample';
    else if (at.rate < T.minRate) row.verdict = 'below threshold';
    else if (!up || up === 'frontier') row.verdict = 'AT_CEILING';
    else {
      const upT = tally(us.filter((u) => u.kind === kind && u.variant === variant && u.class === up));
      row.next = { class: up, n: upT.n, rate: upT.rate };
      if (upT.n < T.upN || at.rate - upT.rate < T.upDrop - 1e-9) row.verdict = 'NO_EVIDENCE_NEXT';
      else {
        row.verdict = 'raise';
        floors.push({
          id: `lf-${crypto.createHash('sha256').update(`${kind}|${variant}|${familyKey}|${F.class}`).digest('hex').slice(0, 8)}`,
          kind, variant, familyKey, fromClass: F.class, toClass: up,
          counts: { n: at.n, failed: at.failed, days: at.days },
          computedAt: iso(now), ledgerRange: { from: day(from), to: day(now) }, catalog: hashOf(catalog), status: 'proposed',
        });
      }
    }
  }
  floors.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { floors, cells, skipped, excluded, orphans };
}

/** Applies the lapse rules to stored floors (030 §3.3 Release, A8, A9); returns copies. `lines` enables the reverse test. */
export function reconcileFloors(floors, { catalog, now, lines = null, thresholds = {} }) {
  const T = { ...LEARN_DEFAULTS, ...thresholds };
  const rungs = (catalog && catalog.rungs) || [];
  const all = lines ? unitsOf(lines, catalog).units.filter((u) => !u.excluded) : null;
  return (floors || []).map((f) => {
    const out = { ...f };
    if (f.status === 'lapsed') return out;
    const lapse = (code) => { out.status = 'lapsed'; out.lapse = code; return out; };
    if (!rungs.some((r) => (r.family || r.model) === f.familyKey && r.class === f.fromClass)) return lapse('FAMILY_CHANGED');
    const since = Date.parse(f.confirmedAt || f.computedAt);
    if (Number.isFinite(since) && now - since > T.staleDays * DAY) return lapse('STALE_60D');
    if (all && f.status === 'active') {
      const base = all.filter((u) => u.kind === f.kind && u.variant === f.variant && u.at > Date.parse(f.computedAt));
      const hi = tally(base.filter((u) => u.class === f.toClass));
      const lo = tally(base.filter((u) => u.class === f.fromClass && u.familyKey === f.familyKey));
      if (hi.n >= T.minN && lo.n >= T.upN && lo.rate < T.minRate) return lapse('REVERSE_TEST');
    }
    return out;
  });
}

// ---- Cortex bands (030 §3.7)

const pct = (xs, q) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
};
const to5 = (x) => Math.round((x * 100) / 5) * 5 / 100;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Rolling 14-day windows stepped by 7 days over the ledger range, a band proposal as a diff, and the direction check. */
export function cortexReport({ lines, now, preset = 'moderate', thresholds = {}, catalog = null }) {
  const T = { ...LEARN_DEFAULTS, ...thresholds };
  const stamps = lines.filter((l) => ['decision', 'outcome', 'cortex.open', 'cortex.close'].includes(l.t)).map((l) => Date.parse(l.at)).filter(Number.isFinite);
  const first = stamps.length ? Math.min(...stamps) : now;
  const windows = [];
  for (let end = now; end - 14 * DAY >= first - 1; end -= 7 * DAY) {
    const n = nudge({ lines, now: end, preset });
    windows.push({ end: iso(end), events: n.events, consults: n.consults, rate: n.rate });
  }
  const presetBand = NUDGE_BAND[preset] || NUDGE_BAND.moderate;
  const q = windows.filter((w) => w.events >= T.bandMinEvents && w.rate !== null);
  const total = windows.filter((_, i) => i % 2 === 0).reduce((s, w) => s + w.events, 0); // non-overlapping windows only
  const weeks = q.length ? Math.round((Date.parse(q[0].end) - (Date.parse(q.at(-1).end) - 14 * DAY)) / (7 * DAY)) : 0;
  const enough = q.length >= T.bandMinWindows && weeks >= T.bandMinWeeks && total >= T.bandMinTotal;
  const band = { preset: [...presetBand], status: enough ? 'proposed' : 'insufficient sample', counts: { windows: q.length, weeks, events: total }, proposal: null, eventMin: null, noIncrease: false };
  // Direction check: units with a consult against units of the same (kind, class, variant) with none, in non-overlapping 14-day blocks.
  const { units } = unitsOf(lines, catalog);
  const sums = { w: { n: 0, f: 0 }, wo: { n: 0, f: 0 } };
  for (let end = now, i = 0; end - 14 * DAY >= first - 1 && i < 100; end -= 14 * DAY, i++) {
    const inB = units.filter((u) => u.at > end - 14 * DAY && u.at <= end && !u.excluded);
    const cellsOf = new Map();
    for (const u of inB) {
      const k = `${u.kind}|${u.class}|${u.variant}`;
      if (!cellsOf.has(k)) cellsOf.set(k, { w: [], wo: [] });
      cellsOf.get(k)[u.consulted ? 'w' : 'wo'].push(u);
    }
    for (const c of cellsOf.values()) {
      if (!c.w.length || !c.wo.length) continue;
      for (const s of ['w', 'wo']) { sums[s].n += c[s].length; sums[s].f += c[s].filter((u) => u.failed).length; }
    }
  }
  const direction = { withConsult: { n: sums.w.n, rate: sums.w.n ? r4(sums.w.f / sums.w.n) : null }, without: { n: sums.wo.n, rate: sums.wo.n ? r4(sums.wo.f / sums.wo.n) : null }, verdict: 'insufficient sample' };
  if (sums.w.n >= T.dirN && sums.wo.n >= T.dirN) direction.verdict = direction.without.rate - direction.withConsult.rate >= T.dirDrop - 1e-9 ? 'BENEFIT_SEEN' : 'NO_BENEFIT_SEEN';
  if (enough) {
    const rates = q.map((w) => w.rate);
    const move = (v, p) => clamp(clamp(to5(v), 0, 0.9), p - T.bandMaxMove, p + T.bandMaxMove);
    let lo = move(pct(rates, 0.25), presetBand[0]);
    let hi = move(pct(rates, 0.75), presetBand[1]);
    if (direction.verdict === 'NO_BENEFIT_SEEN') { band.noIncrease = true; lo = Math.min(lo, presetBand[0]); hi = Math.min(hi, presetBand[1]); }
    band.proposal = [r4(Math.min(lo, hi)), r4(Math.max(lo, hi))];
    const evs = [...new Set(q.map((w) => w.events))].sort((a, b) => a - b);
    for (const m of evs) {
      const rs = windows.filter((w) => w.events >= m && w.rate !== null).map((w) => w.rate);
      if (rs.length < 3) continue;
      const mean = rs.reduce((s, x) => s + x, 0) / rs.length;
      const sd = Math.sqrt(rs.reduce((s, x) => s + (x - mean) ** 2, 0) / rs.length);
      if (mean > 0 && sd / mean <= T.cvMax) { band.eventMin = m; break; }
    }
    band.diff = [{ item: 'band', preset, from: band.preset, to: band.proposal }, ...(band.eventMin !== null ? [{ item: 'eventMin', from: 5, to: band.eventMin }] : [])];
  }
  return { windows, band, direction };
}
