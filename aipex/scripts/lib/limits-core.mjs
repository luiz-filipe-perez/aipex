// Usage limits core (Spec 017). Pure: no fs, no env, no clock; every date comes in as an argument.
// `band` is the one shared helper the router imports later (017 §3.7); keep it pure.

const DAY = 86400000;
const round = (x) => Math.round(x * 1e9) / 1e9;
const BAND_OF = { limit: 'limit', stopNew: 'stop', excludeHarness: 'stop' };
const RANK = { clear: 0, limit: 1, stop: 2 };

/** thresholdPct = min(99, 100 - 100 x reserveUnits / scale), scale = max(units, 1) (017 §3.7). */
export const thresholdPct = (reserveUnits, units) => Math.min(99, round(100 - (100 * reserveUnits) / Math.max(units || 1, 1)));

const reserveOf = (b) => (typeof b.reserveUnits === 'number' ? b.reserveUnits : typeof b.atPct === 'number' ? (100 - b.atPct) / 100 : null);
const limited = (r) => r.windows.filter((w) => w.kind !== 'none' && typeof w.usedPct === 'number');

/** The window with the lowest remaining percentage (the "binding" one), or null. */
export function bindingWindow(windows) {
  let best = null;
  for (const w of windows) if (w.kind !== 'none' && typeof w.usedPct === 'number' && (!best || w.usedPct > best.usedPct)) best = w;
  return best;
}

/** `band(record, brakes) -> clear | limit | stop | unknown` (017 §3.7). */
export function band(record, brakes) {
  if (record.blocked === true) return 'stop';
  const ws = record.windows || [];
  if (ws.length && ws.every((w) => w.kind === 'none')) return 'clear';
  const live = limited({ windows: ws });
  if (record.origin === 'none' || !live.length) return 'unknown';
  const binding = bindingWindow(ws);
  const units = record.capacity ? record.capacity.units : 1;
  let out = 'clear';
  for (const b of brakes || []) {
    const to = BAND_OF[b.action];
    const reserve = reserveOf(b);
    if (!to || reserve === null || typeof b.window !== 'string') continue;
    const cand = b.window === 'binding' ? [binding] : b.window === 'any' ? live : live.filter((w) => w.id === b.window);
    const limit = thresholdPct(reserve, units);
    if (cand.some((w) => w.usedPct >= limit) && RANK[to] > RANK[out]) out = to;
  }
  if (record.freshness === 'stale') out = out === 'clear' ? 'limit' : 'stop';
  return out;
}

const spanMs = (iso) => {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(iso || '');
  return m && iso !== 'P' ? ((+m[1] || 0) * 24 + (+m[2] || 0)) * 3600000 + (+m[3] || 0) * 60000 : null;
};

/** Pace of one window against the clock (017 §3.6). `now` in ms. */
export function paceOf(w, now, tolerancePct) {
  const span = spanMs(w.span);
  const reset = Date.parse(w.resetAt);
  if (typeof w.usedPct !== 'number' || !span || !Number.isFinite(reset)) return 'unknown';
  const delta = w.usedPct - (100 * (now - (reset - span))) / span;
  return delta > tolerancePct ? 'over' : delta < -tolerancePct ? 'under' : 'on';
}

// ---- dated prices (017 §3.8)

const day = (d) => (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10));
const addDays = (d, n) => day(Date.parse(`${day(d)}T00:00:00Z`) + n * DAY);

/** The price row valid on `date` (`from <= date < until`; the latest `from` wins), or null. */
export function priceAt(rung, date) {
  const d = day(date);
  const rows = (rung.price || []).filter((r) => r.from <= d && (!r.until || d < r.until));
  return rows.length ? rows.reduce((a, b) => (b.from > a.from ? b : a)) : null;
}

const blend = (r) => (3 * r.in + r.out) / 4;

/**
 * Cheapest first, for one date. By price when every rung has a row at the date in one unit; otherwise every rung
 * is compared by `costIndex` (no costIndex sorts last), so the order stays transitive. Never stored.
 */
export function costOrder(rungs, date) {
  const rows = rungs.map((r) => priceAt(r, date));
  const priced = rows.every(Boolean) && new Set(rows.map((r) => r.unit)).size <= 1;
  const key = (r, i) => (priced ? blend(rows[i]) : typeof r.costIndex === 'number' ? r.costIndex : Infinity);
  const order = rungs.map((r, i) => ({ id: r.id, k: key(r, i) })).sort((a, b) => a.k - b.k || (a.id < b.id ? -1 : 1)).map((x) => x.id);
  return { order, by: priced ? 'price' : 'costIndex' };
}

/** Pairs of rungs of one class whose price order reverses within `horizonDays` of `today` (`PRICE_INVERSION_AHEAD`). */
export function priceInversions(rungs, today, horizonDays = 14) {
  const t = day(today);
  const end = addDays(t, horizonDays);
  const live = rungs.filter((r) => r.class && !r.retired && Array.isArray(r.price));
  const dates = [...new Set(live.flatMap((r) => r.price.flatMap((p) => [p.from, p.until])))].filter((d) => d && d > t && d <= end).sort();
  const out = [];
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const [a, b] = [live[i], live[j]];
    if (a.class !== b.class) continue;
    const cmp = (d) => {
      const [pa, pb] = [priceAt(a, d), priceAt(b, d)];
      return pa && pb && pa.unit === pb.unit ? Math.sign(blend(pa) - blend(pb)) : 0;
    };
    const now = cmp(t);
    const date = dates.find((d) => now !== 0 && cmp(d) !== 0 && cmp(d) !== now);
    if (date) out.push({ a: a.id, b: b.id, class: a.class, date });
  }
  return out;
}
