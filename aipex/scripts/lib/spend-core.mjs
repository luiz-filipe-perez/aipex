// Spec 011 economics core: referenceCost, leverage, spend view, idleTokens pacing, and hardLimit ceilings.
// Pure: no fs, no env, no clock; every date and catalog/ledger input comes in as an argument.
import { priceAt } from './limits-core.mjs';

const DAY = 86400000;
const windowStartUtc = (w, now) => {
  const d = new Date(now);
  if (w === 'day') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  if (w === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  return null;
};
const UNIT_RE = /^([a-z]{3})\/Mtok$/;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const round4 = (x) => Math.round(x * 1e4) / 1e4;
const round2 = (x) => Math.round(x * 100) / 100;
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export function localDayOf(ms, timeZone = 'UTC', dtf = null) {
  if (!timeZone || timeZone === 'UTC') return utcDay(ms);
  try {
    const fmt = dtf || new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return fmt.format(new Date(ms));
  } catch {
    return utcDay(ms);
  }
}

export function mondayOf(dayStr) {
  const [y, m, d] = dayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const back = (dt.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(y, m - 1, d - back)).toISOString().slice(0, 10);
}

/** Dated `referenceCost` `{ amount, currency } | null` from separate input/output tokens and `priceAt` / `listPrice`. */
export function referenceCostOf(entry, rung, date) {
  const inTok = num(entry && entry.inputTokens);
  const outTok = num(entry && entry.outputTokens);
  if (inTok === null || outTok === null || !rung) return null;
  const rows = Array.isArray(rung.listPrice) && rung.listPrice.length ? rung.listPrice : rung.price;
  if (!Array.isArray(rows) || !rows.length) return null;
  const row = priceAt({ price: rows }, date);
  if (!row || typeof row.in !== 'number' || typeof row.out !== 'number') return null;
  const m = UNIT_RE.exec(row.unit || '');
  if (!m) return null;
  return { amount: round6((inTok * row.in + outTok * row.out) / 1e6), currency: m[1].toUpperCase() };
}

const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const daysInYear = (y) => (Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / DAY;

/** Prorates dated `offer.fee[]` rows across `[fromDay, untilDay]` inclusive, grouped by currency. */
export function proratedFee(offer, fromDay, untilDay) {
  const byCurrency = {};
  const fees = (offer && Array.isArray(offer.fee) ? offer.fee : []).filter((f) => f && typeof f.amount === 'number' && f.from);
  if (!fees.length || !fromDay || !untilDay || fromDay > untilDay) return byCurrency;
  let cur = Date.parse(`${fromDay}T00:00:00Z`);
  const end = Date.parse(`${untilDay}T00:00:00Z`);
  while (cur <= end) {
    const d = utcDay(cur);
    const matching = fees.filter((f) => f.from <= d && (!f.until || d < f.until));
    if (matching.length) {
      const row = matching.reduce((a, b) => (b.from > a.from ? b : a));
      const c = String(row.currency || '').toUpperCase();
      if (/^[A-Z]{3}$/.test(c)) {
        const [y, m] = d.split('-').map(Number);
        const daily = row.period === 'day' ? row.amount
          : row.period === 'week' ? row.amount / 7
            : row.period === 'year' ? row.amount / daysInYear(y)
              : row.amount / daysInMonth(y, m);
        byCurrency[c] = (byCurrency[c] || 0) + daily;
      }
    }
    cur += DAY;
  }
  for (const k of Object.keys(byCurrency)) byCurrency[k] = round6(byCurrency[k]);
  return byCurrency;
}

/** Leverage = `referenceCost(C) / fee(C)` only when both exist in the same single currency. */
export function leverageOf(refByCurrency, feeByCurrency) {
  const feeCurrencies = Object.keys(feeByCurrency || {}).filter((c) => feeByCurrency[c] > 0);
  if (feeCurrencies.length !== 1) return { value: null, currency: null, unpriced: true };
  const c = feeCurrencies[0];
  const ref = refByCurrency && refByCurrency[c];
  if (typeof ref !== 'number') return { value: null, currency: c, unpriced: true };
  return { value: round4(ref / feeByCurrency[c]), currency: c, unpriced: false };
}

/** Extracts deduplicated routed outcome + cortex.close entries joined to their decision/open lines. */
export function spendEntries(lines) {
  const decisions = new Map();
  const opens = new Map();
  for (let i = 0; i < (lines ? lines.length : 0); i++) {
    const l = lines[i];
    if (l.t === 'decision' && l.id && !decisions.has(l.id)) decisions.set(l.id, l);
    else if (l.t === 'cortex.open' && l.id && !opens.has(l.id)) opens.set(l.id, l);
  }
  const seenOut = new Set();
  const seenClose = new Set();
  const atCache = new Map();
  const out = [];
  for (let i = 0; i < (lines ? lines.length : 0); i++) {
    const l = lines[i];
    let src = null;
    if (l.t === 'outcome') {
      src = decisions.get(l.id);
      if (!src || seenOut.has(l.id)) continue;
      seenOut.add(l.id);
    } else if (l.t === 'cortex.close') {
      src = opens.get(l.id);
      if (!src || seenClose.has(l.id)) continue;
      seenClose.add(l.id);
    } else continue;
    let at = atCache.get(l.at);
    if (at === undefined) {
      at = Date.parse(l.at);
      atCache.set(l.at, at);
    }
    if (!Number.isFinite(at)) continue;
    out.push({
      id: l.id,
      type: l.t,
      at,
      harness: src.harness || null,
      account: src.account || null,
      rung: src.rung || null,
      cls: src.class || null,
      unit: src.unit || null,
      journey: src.journey || null,
      retry: !!(src.prev || src.previous),
      tokens: num(l.tokens) ?? 0,
      tokensGiven: num(l.tokens) !== null,
      inputTokens: num(l.inputTokens),
      outputTokens: num(l.outputTokens),
      minutes: num(l.minutes) ?? 0,
      cost: num(l.cost),
      currency: typeof l.currency === 'string' && l.currency ? l.currency.toUpperCase() : null,
      estimated: l.estimated === true,
    });
  }
  return out;
}

/** Spec 011 §3.2 spend view over parsed ledger lines. */
export function spendView(lines, { effective, catalog, by = 'front', front = 'unit', since = null, until = null, timeZone = 'UTC', now = 0 } = {}) {
  const rungMap = new Map(((catalog && catalog.rungs) || []).map((r) => [r.id, r]));
  const acctMap = new Map(((effective && effective.accounts) || []).map((a) => [a.id, a]));
  const entries = spendEntries(lines);
  let dtf = null;
  const isUtc = !timeZone || timeZone === 'UTC';
  if (!isUtc) {
    try { dtf = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); } catch {}
  }
  const dayCache = new Map();
  const fastUtcDay = (ms) => {
    const k = Math.floor(ms / DAY);
    let s = dayCache.get(k);
    if (!s) { s = utcDay(ms); dayCache.set(k, s); }
    return s;
  };
  const priceCache = new Map();
  const rows = new Map();
  let totalTokens = 0;
  let totalMinutes = 0;
  let totalTasks = 0;
  let totalRetries = 0;
  let totalUnpriced = 0;
  let totalEstimated = false;
  const totalRef = {};

  for (const e of entries) {
    const uDay = fastUtcDay(e.at);
    const lDay = isUtc ? uDay : localDayOf(e.at, timeZone, dtf);
    if (since && lDay < since) continue;
    if (until && lDay > until) continue;
    const key = by === 'front' ? (front === 'journey' ? (e.journey || '(none)') : (e.unit || '(none)'))
      : by === 'day' ? lDay
        : by === 'week' ? mondayOf(lDay)
          : by === 'account' ? (e.account || '(none)')
            : by === 'harness' ? (e.harness || '(none)')
              : (e.cls || '(none)');
    const rung = rungMap.get(e.rung);
    let ref = null;
    if (e.inputTokens !== null && e.outputTokens !== null && rung) {
      let byDay = priceCache.get(rung.id);
      if (!byDay) { byDay = new Map(); priceCache.set(rung.id, byDay); }
      let pr = byDay.get(uDay);
      if (pr === undefined) {
        const prIn = referenceCostOf({ inputTokens: 1e6, outputTokens: 0 }, rung, uDay);
        const prOut = referenceCostOf({ inputTokens: 0, outputTokens: 1e6 }, rung, uDay);
        pr = prIn && prOut ? { inRate: prIn.amount, outRate: prOut.amount, currency: prIn.currency } : null;
        byDay.set(uDay, pr);
      }
      if (pr) ref = { amount: (e.inputTokens * pr.inRate + e.outputTokens * pr.outRate) / 1e6, currency: pr.currency };
    }
    const acct = acctMap.get(e.account);
    const tag = acct && (acct.billing === 'free' || acct.billing === 'local') ? acct.billing : null;
    if (!rows.has(key)) {
      rows.set(key, { key, tokens: 0, referenceCostByCurrency: {}, minutes: 0, tasks: 0, retries: 0, estimated: false, unpriced: 0, tags: tag ? [tag] : [] });
    }
    const row = rows.get(key);
    if (tag && !row.tags.includes(tag)) row.tags.push(tag);
    row.tokens += e.tokens;
    row.minutes += e.minutes;
    row.tasks += 1;
    if (e.retry) { row.retries += 1; totalRetries += 1; }
    if (ref) {
      row.referenceCostByCurrency[ref.currency] = (row.referenceCostByCurrency[ref.currency] || 0) + ref.amount;
      totalRef[ref.currency] = (totalRef[ref.currency] || 0) + ref.amount;
      row.estimated = true;
      totalEstimated = true;
    } else {
      row.unpriced += 1;
      totalUnpriced += 1;
      if (e.estimated) { row.estimated = true; totalEstimated = true; }
    }
    totalTokens += e.tokens;
    totalMinutes += e.minutes;
    totalTasks += 1;
  }

  for (const row of rows.values()) {
    for (const c of Object.keys(row.referenceCostByCurrency)) row.referenceCostByCurrency[c] = round6(row.referenceCostByCurrency[c]);
  }
  for (const c of Object.keys(totalRef)) totalRef[c] = round6(totalRef[c]);

  const list = [...rows.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const caveats = ['LEDGER_BLIND_SPOT'];
  if (totalUnpriced > 0) caveats.push('UNPRICED');
  if (totalTasks === 0) caveats.push('NO_OUTCOME');

  return {
    schema: 'aipex/spend/1',
    generatedAt: new Date(now).toISOString(),
    priceDate: utcDay(now),
    by,
    ...(by === 'front' ? { front } : {}),
    rows: list,
    totals: { tokens: totalTokens, referenceCostByCurrency: totalRef, minutes: round2(totalMinutes), tasks: totalTasks, retries: totalRetries, estimated: totalEstimated, unpriced: totalUnpriced },
    caveats,
  };
}

/** Spec 011 §3.7: the week digest. Two grouped views plus the reported/estimated split of the same window. Key order is part of the contract. */
export function weekDigest(lines, { skippedLines = 0, ...opts } = {}) {
  const { since, until, timeZone = 'UTC', now = 0 } = opts;
  const byClass = spendView(lines, { ...opts, by: 'class' });
  const byHarness = spendView(lines, { ...opts, by: 'harness' });
  const reported = { tasks: 0, tokens: 0 };
  const estimated = { tasks: 0, tokens: 0 };
  let dtf = null;
  if (timeZone && timeZone !== 'UTC') {
    try { dtf = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); } catch {}
  }
  for (const e of spendEntries(lines)) {
    const d = localDayOf(e.at, timeZone, dtf);
    if (d < since || d > until) continue;
    if (!e.tokensGiven) continue; // no `--tokens`: counted in `tasks`, in neither split (Spec 011 §3.7)
    const g = e.estimated ? estimated : reported;
    g.tasks += 1;
    g.tokens += e.tokens;
  }
  const top = (v) => [...v.rows].sort((a, b) => b.tokens - a.tokens || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).slice(0, 10);
  const t = byClass.totals;
  return {
    schema: 'aipex/spend-week/1',
    since,
    until,
    generatedAt: byClass.generatedAt,
    priceDate: byClass.priceDate,
    tasks: t.tasks,
    tokens: t.tokens,
    reported,
    estimated,
    referenceCostByCurrency: t.referenceCostByCurrency,
    unpriced: t.unpriced,
    skippedLines,
    byClass: top(byClass),
    byHarness: top(byHarness),
    caveats: byClass.caveats,
  };
}

/** Spec 011 §3.3: idleTokens before reset for a fresh `rolling`/`fixed` window with >= 3 complete UTC ledger days. */
export function idleTokensOf(account, record, usageEntries, manualCaps = {}, now = 0) {
  if (!record || record.freshness !== 'fresh') return { idleTokens: null, capTokens: null, window: null, resetAt: null, useIt: false };
  const caps = (manualCaps && (manualCaps[account.id] || manualCaps[account.label])) || {};
  const dNow = new Date(now);
  const todayStart = Date.UTC(dNow.getUTCFullYear(), dNow.getUTCMonth(), dNow.getUTCDate());
  const from14 = todayStart - 14 * DAY;
  const mine = (usageEntries || []).filter((u) => u.account === account.id && u.at >= from14 && u.at < todayStart);
  const distinctDays = new Set(mine.map((u) => utcDay(u.at)));
  const candidates = (record.windows || []).filter((w) => ['rolling', 'fixed'].includes(w.kind)
    && w.resetAt && Number.isFinite(Date.parse(w.resetAt)) && Date.parse(w.resetAt) > now
    && typeof w.remainingPct === 'number' && typeof caps[w.id] === 'number' && caps[w.id] > 0);
  if (distinctDays.size < 3 || !candidates.length) return { idleTokens: null, capTokens: null, window: null, resetAt: null, useIt: false };

  const meanDaily = mine.reduce((s, u) => s + u.tokens, 0) / distinctDays.size;
  let best = null;
  for (const w of candidates) {
    const capTokens = caps[w.id];
    const remainingTokens = (capTokens * w.remainingPct) / 100;
    const expectedUse = meanDaily * ((Date.parse(w.resetAt) - now) / DAY);
    const idleTokens = Math.max(0, Math.round(remainingTokens - expectedUse));
    const useIt = idleTokens >= 0.25 * capTokens && record.band === 'clear';
    if (!best || idleTokens > best.idleTokens) best = { idleTokens, capTokens, window: w.id, resetAt: w.resetAt, useIt };
  }
  return best;
}

export const normAlertPct = (list) => {
  if (!Array.isArray(list)) return [50, 80];
  const clean = [...new Set(list.filter((n) => Number.isInteger(n) && n >= 1 && n <= 99))].sort((a, b) => a - b);
  return clean.length ? clean : [50, 80];
};

/** Spec 011 §3.4: per-account hardLimit spend in `day` or `month` for exact currency. */
export function hardLimitSpend(account, entries, catalog, now) {
  const hl = account && account.hardLimit;
  if (!hl || !['day', 'month'].includes(hl.per) || typeof hl.amount !== 'number' || hl.amount <= 0 || !hl.currency) return null;
  const cur = String(hl.currency).toUpperCase();
  const from = windowStartUtc(hl.per, now);
  if (from === null) return null;
  const rungMap = new Map(((catalog && catalog.rungs) || []).map((r) => [r.id, r]));
  let cost = 0;
  for (const e of entries || []) {
    if (e.account !== account.id || e.at < from || e.at > now) continue;
    if (e.cost !== null && e.currency === cur) cost += e.cost;
    else if (e.cost === null) {
      const ref = referenceCostOf(e, rungMap.get(e.rung), utcDay(e.at));
      if (ref && ref.currency === cur) cost += ref.amount;
    }
  }
  return { currency: cur, cost: round6(cost), pct: round2((100 * cost) / hl.amount), alertPct: normAlertPct(hl.alertPct) };
}
