// Usage limits core (Spec 017). Pure: no fs, no env, no clock; every date comes in as an argument.
// `band` is the one shared helper the router imports later (017 §3.7); keep it pure.
import { limitsMessage } from './limits-i18n.mjs';

const DAY = 86400000;
const round = (x) => Math.round(x * 1e9) / 1e9;
// AIPEx decelerates near a ceiling and never stops on its own (owner decision 2026-11-25): the tightest brake band is
// `minimum`; `blocked` is the provider's fact, not a brake. `stopNew` is the old name of `minimum`.
const BAND_OF = { limit: 'limit', minimum: 'minimum', stopNew: 'minimum', excludeHarness: 'minimum' };
const RANK = { clear: 0, limit: 1, minimum: 2 };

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

/** `band(record, brakes) -> clear | limit | minimum | blocked | unknown` (017 §3.7). */
export function band(record, brakes) {
  if (record.blocked === true) return 'blocked';
  const ws = record.windows || [];
  if (ws.length && ws.every((w) => w.kind === 'none')) return 'clear';
  const live = limited({ windows: ws });
  if (record.origin === 'none' || !live.length) return 'unknown';
  const spent = live.some((w) => w.usedPct >= 100);
  if (spent && record.origin !== 'ledger') return 'blocked'; // reported: nothing left until a window resets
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
  if (record.freshness === 'stale') out = out === 'clear' ? 'limit' : 'minimum'; // age alone never blocks
  if (record.origin === 'ledger' && out === 'clear') out = 'limit'; // LEDGER_BLIND_SPOT: a ledger-only reading is never clear (leader decision 2026-11-24)
  if (spent) out = 'minimum'; // a ledger estimate at 100 percent decelerates, it never blocks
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
  const { keys, by } = costKeys(rungs, date);
  const order = rungs.map((r) => ({ id: r.id, k: keys.get(r.id) })).sort((a, b) => a.k - b.k || (a.id < b.id ? -1 : 1)).map((x) => x.id);
  return { order, by };
}

/** The numbers `costOrder` sorts by: `keys` maps rung id to its cost at `date` (the router ranks with them). */
export function costKeys(rungs, date) {
  const rows = rungs.map((r) => priceAt(r, date));
  const priced = rows.every(Boolean) && new Set(rows.map((r) => r.unit)).size <= 1;
  const keys = new Map(rungs.map((r, i) => [r.id, priced ? blend(rows[i]) : typeof r.costIndex === 'number' ? r.costIndex : Infinity]));
  return { keys, by: priced ? 'price' : 'costIndex' };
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

// ---- selectLimit (017 §3.3-3.5)

export const ORIGINS = Object.freeze(['agentistics', 'cli', 'manual', 'ledger']); // the fixed precedence, best first
const rankOf = (o) => ORIGINS.indexOf(o.origin) * 2 + (o.confidence === 'derived' ? 1 : 0); // cli reported beats cli counted
const r2 = (x) => Math.round(x * 1e6) / 1e6;

// One observed window as a record window: `derived` windows take usedPct from the person's manual cap.
function recordWindow(w, o, account, caps, now, tol) {
  const cap = o.confidence === 'derived' ? ((caps[account.id] || caps[account.label] || {})[w.id] ?? null) : (w.cap ?? null);
  const used = typeof w.used === 'number' ? w.used : null;
  let usedPct = typeof w.usedPct === 'number' ? w.usedPct : null;
  if (o.confidence === 'derived') usedPct = used !== null && typeof cap === 'number' && cap > 0 ? r2((100 * used) / cap) : null;
  const out = {
    id: w.id, kind: w.kind, span: w.span ?? null, unit: w.unit, used, cap, usedPct,
    remainingPct: usedPct === null ? null : r2(100 - usedPct),
    remaining: usedPct === null ? null : (typeof cap === 'number' && o.confidence === 'derived' ? cap - used : r2(100 - usedPct)),
    resetAt: w.resetAt ?? null, pace: ['over', 'on', 'under'].includes(w.pace) ? w.pace : 'unknown',
  };
  if (out.pace === 'unknown') out.pace = paceOf(out, now, tol);
  return out;
}

function recordOf(account, win, drops, now) {
  const base = {
    schema: 'aipex/usage-limit/1', harness: account.harness, account: account.id, billing: account.billing,
    capacity: { units: account.capacity.units, source: account.capacity.source, plan: account.plan ?? null },
  };
  const caveats = [];
  if (account.billing === 'unknown') caveats.push('BILLING_UNKNOWN');
  if (account.capacity.source === 'none' && account.billing === 'subscription') caveats.push('CAPACITY_UNKNOWN');
  const fallbackFrom = drops.map(({ origin, code }) => ({ origin, code }));
  if (!win) {
    const code = drops.length ? drops[0].code : 'SOURCE_ABSENT';
    const origin = drops.length ? drops[0].origin : null;
    return { ...base, origin: 'none', confidence: 'none', observedAt: null, ageMinutes: null, freshness: 'none', windows: [], binding: null,
      blocked: null, failure: { code, origin, ...limitsMessage(code) }, fallbackFrom, caveats };
  }
  const { o, windows, fresh, expired } = win;
  const bw = bindingWindow(windows);
  if (!fresh) caveats.push('STALE');
  if (o.origin === 'ledger') caveats.push('LEDGER_BLIND_SPOT');
  if (expired) caveats.push('EXPIRED');
  if (windows.some((w) => w.kind !== 'none' && w.usedPct === null)) caveats.push('NO_CAP');
  if (Array.isArray(o.caveats)) for (const c of o.caveats) if (!caveats.includes(c)) caveats.push(c);
  return {
    ...base, origin: o.origin, confidence: o.origin === 'ledger' ? 'estimated' : o.confidence || 'none', observedAt: o.observedAt,
    ageMinutes: Math.max(0, Math.floor((now - Date.parse(o.observedAt)) / 60000)), freshness: fresh ? 'fresh' : 'stale', windows,
    binding: bw ? { window: bw.id, remainingPct: bw.remainingPct, remainingUnits: r2((bw.remainingPct / 100) * account.capacity.units) } : null,
    blocked: o.blocked === true, failure: null, fallbackFrom, caveats,
  };
}

/**
 * `selectLimit({ observations, accounts, limits, now }) -> UsageLimit[]`, one record per account (017 §3.3).
 * `accounts` are the effective accounts (billing and capacity are copied from them, never from an observation),
 * `limits` has `sources`, `ttlMinutes`, `paceTolerancePct`, `manualCaps`; `now` is ms. Pure; nothing is changed.
 */
export function selectLimit({ observations, accounts, limits, now }) {
  const caps = limits.manualCaps || {};
  return accounts.map((account) => {
    const mine = observations.filter((o) => o.accountRef === account.id && o.harness === account.harness && ORIGINS.includes(o.origin));
    const drops = [];
    const valid = [];
    for (const o of mine) {
      const drop = (code) => drops.push({ origin: o.origin, code, rank: rankOf(o) });
      if (!limits.sources.includes(o.origin)) { drop('NOT_CONFIGURED'); continue; }
      if (o.failure) { drop(o.failure.code); continue; }
      const all = (o.windows || []).map((w) => recordWindow(w, o, account, caps, now, limits.paceTolerancePct));
      const live = all.filter((w) => !(w.resetAt && Date.parse(w.resetAt) <= now));
      if (!live.length) { drop('EXPIRED'); continue; }
      const ttl = limits.ttlMinutes[o.origin];
      const fresh = o.origin === 'ledger' || (!o.sourceStale && (ttl === undefined || (now - Date.parse(o.observedAt)) / 60000 <= ttl));
      valid.push({ o, windows: live, fresh, expired: live.length < all.length, rank: rankOf(o) });
    }
    valid.sort((a, b) => a.rank - b.rank);
    const win = valid.find((v) => v.fresh)
      || [...valid].sort((a, b) => Date.parse(b.o.observedAt) - Date.parse(a.o.observedAt) || a.rank - b.rank)[0] || null;
    for (const v of valid) if (v !== win && (!win || v.rank < win.rank)) drops.push({ origin: v.o.origin, code: 'STALE', rank: v.rank });
    const above = drops.filter((d) => !win || d.rank < win.rank).sort((a, b) => a.rank - b.rank);
    return recordOf(account, win, above, now);
  });
}
