// Router ledger readings (Spec 010 §3.9, §5.1; Spec 017 §3.2 `ledger` origin; Spec 023 §3.3, §3.7). Pure: the shell
// reads the file and passes its text or lines and `now` (ms). Usage comes only from `outcome` lines (joined to their
// `decision`) and `cortex.close` lines (joined to their `cortex.open`); a second line for one id counts once.
// Windows are in UTC: `day`, ISO `week` (Monday), `month`, or rolling `<n>h` / `<n>d`.
import { band } from './limits-core.mjs';
import { spendEntries, hardLimitSpend, idleTokensOf } from './spend-core.mjs';

const HOUR = 3600000;
const r2 = (x) => Math.round(x * 100) / 100;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** Ledger text to its JSON object lines; anything else is dropped. */
export function parseLedger(text) {
  return String(text || '').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((l) => l && typeof l === 'object' && !Array.isArray(l) && typeof l.t === 'string');
}

/** Start (ms) of window `w` that contains `now`, or null for an unknown window name. */
export function windowStart(w, now) {
  const d = new Date(now);
  if (w === 'day') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  if (w === 'week') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (w === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const m = /^(\d+)([hd])$/.exec(w || '');
  return m ? now - Number(m[1]) * (m[2] === 'h' ? HOUR : 24 * HOUR) : null;
}
const SPAN = (w) => {
  const m = /^(\d+)([hd])$/.exec(w);
  if (m) return m[2] === 'h' ? `PT${m[1]}H` : `P${m[1]}D`;
  return w === 'day' ? 'P1D' : w === 'week' ? 'P7D' : null;
};

/** Usage entries `{ at, harness, account, rung, tokens, cost }`, one per routed piece of work that reported back. */
export function usageOf(lines) {
  const decisions = new Map();
  const opens = new Map();
  for (const l of lines) {
    if (l.t === 'decision' && l.id && !decisions.has(l.id)) decisions.set(l.id, l);
    if (l.t === 'cortex.open' && l.id && !opens.has(l.id)) opens.set(l.id, l);
  }
  const seen = new Set();
  const out = [];
  for (const l of lines) {
    const src = l.t === 'outcome' ? decisions.get(l.id) : l.t === 'cortex.close' ? opens.get(l.id) : null;
    const key = `${l.t}|${l.id}`;
    if (!src || seen.has(key)) continue;
    seen.add(key);
    const at = Date.parse(l.at);
    if (!Number.isFinite(at)) continue;
    out.push({ at, harness: src.harness || null, account: src.account || null, rung: src.rung || null, tokens: num(l.tokens), cost: num(l.cost) });
  }
  return out;
}

/** Live Cortex: `cortex.open` without `cortex.close`; `beyondFirst` sums each caller's live consults past its first (023 §3.3);
 *  `callerOf` maps a caller to its current holder along `replaced_by` (the shell knows the role records). */
function liveCortex(lines, callerOf = (c) => c) {
  const closed = new Set(lines.filter((l) => l.t === 'cortex.close').map((l) => l.id));
  const per = new Map();
  for (const l of lines) {
    if (l.t !== 'cortex.open' || closed.has(l.id)) continue;
    per.set(l.id, callerOf(l.caller || l.id));
  }
  const counts = new Map();
  for (const caller of per.values()) counts.set(caller, (counts.get(caller) || 0) + 1);
  return { live: per.size, beyondFirst: [...counts.values()].reduce((s, n) => s + Math.max(0, n - 1), 0) };
}

const capsOf = (manualCaps, a) => (manualCaps && (manualCaps[a.id] || manualCaps[a.label])) || {};

/**
 * `aipex/ledger-summary/1` (010 §5.1): per (harness, bucket) share of `policy.mix.<h>.window` by `measure`; per harness
 * spend in each `policy.caps.spend.<h>.<w>Pct` window with its percent of the declared denominator (`limits.manualCaps`
 * tokens per window, or the account's `hardLimit` per day or month; none: `pct: null`); live Cortex.
 */
export function ledgerSummary(lines, { effective, catalog, manualCaps = {}, now, callerOf, limits = [] }) {
  const harnessOf = new Map([...(catalog.rungs || []).map((r) => [r.id, r.harness])]);
  const acctH = new Map(effective.accounts.map((a) => [a.id, a.harness]));
  const use = usageOf(lines).map((u) => ({ ...u, harness: u.harness || harnessOf.get(u.rung) || acctH.get(u.account) || null }));
  const entries = spendEntries(lines);
  const policy = effective.policy;
  const bucketOf = new Map((catalog.rungs || []).map((r) => [r.id, r.bucket ?? r.id]));
  const mix = {};
  for (const [h, m] of Object.entries(policy.mix || {})) {
    const from = windowStart(m.window, now);
    const measure = m.measure === 'tokens' ? 'tokens' : 'cost';
    const mine = use.filter((u) => u.harness === h && u.rung && (from === null || u.at >= from) && u.at <= now);
    const total = mine.reduce((s, u) => s + u[measure], 0);
    const shares = {};
    if (total > 0) for (const u of mine) { const b = bucketOf.get(u.rung) ?? u.rung; shares[b] = (shares[b] || 0) + u[measure]; }
    for (const b of Object.keys(shares)) shares[b] = r2((100 * shares[b]) / total);
    mix[h] = { window: m.window, measure, total, shares };
  }
  const spend = {};
  for (const [h, caps] of Object.entries((policy.caps && policy.caps.spend) || {})) {
    spend[h] = {};
    const accts = effective.accounts.filter((a) => a.harness === h);
    for (const k of Object.keys(caps || {})) {
      const w = k.replace(/Pct$/, '');
      const from = windowStart(w, now);
      if (from === null) continue;
      const mine = use.filter((u) => u.harness === h && u.at >= from && u.at <= now);
      const tokens = mine.reduce((s, u) => s + u.tokens, 0);
      const cost = mine.reduce((s, u) => s + u.cost, 0);
      const pcts = accts.map((a) => {
        const used = mine.filter((u) => u.account === a.id);
        const tokCap = capsOf(manualCaps, a)[w];
        if (typeof tokCap === 'number' && tokCap > 0) return (100 * used.reduce((s, u) => s + u.tokens, 0)) / tokCap;
        const hl = a.hardLimit;
        if (hl && hl.per === w && typeof hl.amount === 'number' && hl.amount > 0) return (100 * used.reduce((s, u) => s + u.cost, 0)) / hl.amount;
        return null;
      }).filter((x) => x !== null);
      spend[h][w] = { tokens, cost: r2(cost), pct: pcts.length ? r2(Math.max(...pcts)) : null };
    }
  }
  for (const a of effective.accounts) {
    const hs = hardLimitSpend(a, entries, catalog, now);
    if (!hs) continue;
    const w = a.hardLimit.per;
    if (!spend[a.harness]) spend[a.harness] = {};
    if (!spend[a.harness][w]) spend[a.harness][w] = { tokens: 0, cost: 0, pct: null };
    if (!spend[a.harness][w].accounts) spend[a.harness][w].accounts = {};
    spend[a.harness][w].accounts[a.id] = { currency: hs.currency, cost: hs.cost, pct: hs.pct };
  }
  const idle = {};
  for (const a of effective.accounts) {
    if (a.billing !== 'subscription') continue;
    const rec = (limits || []).find((r) => r.account === a.id);
    if (!rec) continue;
    const it = idleTokensOf(a, { ...rec, band: rec.band || band(rec, policy.brakes) }, use, manualCaps, now);
    if (it.idleTokens !== null) idle[a.id] = it;
  }
  return {
    schema: 'aipex/ledger-summary/1',
    mix,
    spend,
    ...(Object.keys(idle).length ? { idle } : {}),
    cortex: liveCortex(lines, callerOf),
    caveats: ['LEDGER_BLIND_SPOT'],
  };
}

/**
 * Spec 017 `ledger` observations, one per account: each declared window (`accounts[].windows`, plus `limits.manualCaps`
 * keys) counts tokens against the manual cap; a `hardLimit` per day or month is a `budget` window in cost. No usage
 * line at all, or nothing to measure against: failure `NO_READING`. `confidence: estimated`; the record adds
 * `LEDGER_BLIND_SPOT` (the ledger sees only work routed in this workspace).
 */
export function ledgerObservations(lines, { accounts, manualCaps = {}, now }) {
  const use = usageOf(lines);
  const at = new Date(now).toISOString();
  return accounts.map((a) => {
    const base = { origin: 'ledger', harness: a.harness, accountRef: a.id, observedAt: at };
    const mine = use.filter((u) => u.account === a.id && u.at <= now);
    const caps = capsOf(manualCaps, a);
    const ids = [...new Set([...(Array.isArray(a.windows) ? a.windows : []), ...Object.keys(caps)])].filter((w) => windowStart(w, now) !== null);
    const windows = ids.map((w) => {
      const used = mine.filter((u) => u.at >= windowStart(w, now)).reduce((s, u) => s + u.tokens, 0);
      const cap = typeof caps[w] === 'number' && caps[w] > 0 ? caps[w] : null;
      const usedPct = cap ? Math.min(100, r2((100 * used) / cap)) : null;
      return { id: w, kind: /^\d+[hd]$/.test(w) ? 'rolling' : 'fixed', span: SPAN(w), unit: 'tokens', used, cap, usedPct, resetAt: null, pace: 'unknown' };
    });
    const hl = a.hardLimit;
    if (hl && ['day', 'month'].includes(hl.per) && typeof hl.amount === 'number' && hl.amount > 0) {
      const used = r2(mine.filter((u) => u.at >= windowStart(hl.per, now)).reduce((s, u) => s + u.cost, 0));
      windows.push({ id: hl.per, kind: 'budget', span: SPAN(hl.per), unit: 'usd', used, cap: hl.amount, usedPct: Math.min(100, r2((100 * used) / hl.amount)), resetAt: null, pace: 'unknown' });
    }
    if (!mine.length || !windows.length) return { ...base, failure: { code: 'NO_READING' } }; // an account needs a usage line of its own
    return { ...base, windows, blocked: false, confidence: 'estimated' };
  });
}
