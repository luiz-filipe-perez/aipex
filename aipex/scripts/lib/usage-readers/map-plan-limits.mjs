// Pure parser for the plan-limits JSON format (Spec 027 §3.3, §7 Q1; Spec 019 §3.4).
// Accepts `{ budgets: [...] }`, `[...]` or a single budget object `{ ... }`.
// No fs, no env, no clock (uses `now` only if needed; returns `updatedAt` ms when present).

const when = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string') { const ms = Date.parse(v); return Number.isFinite(ms) ? ms : NaN; }
  return NaN;
};
const PACE = new Set(['over', 'on', 'under']);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isValidPct = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

function parseWindow(id, kind, span, pctVal, resetVal, pace) {
  if (!isValidPct(pctVal)) return null;
  let resetAt = null;
  if (resetVal !== undefined && resetVal !== null && resetVal !== '') {
    const ms = when(resetVal);
    if (!Number.isFinite(ms)) return null;
    resetAt = new Date(ms).toISOString();
  }
  const used = Math.round(pctVal * 1e6) / 1e6;
  return {
    id, kind, span, unit: 'pct', used, cap: 100, usedPct: used,
    remainingPct: Math.round((100 - used) * 1e6) / 1e6,
    remaining: Math.round((100 - used) * 1e6) / 1e6,
    resetAt, pace,
  };
}

function pickRecord(json, harness, own) {
  if (Array.isArray(json)) {
    if (!json.length) return { noReading: true };
    const matched = harness ? json.filter((b) => isObj(b) && b.harness === harness) : json;
    if (harness && !matched.length) {
      // If entries have no `harness` field at all, accept the first entry; otherwise NO_READING.
      if (json.every((b) => isObj(b) && b.harness === undefined)) return { item: json[0] };
      return { noReading: true };
    }
    // Several entries of one harness: pick this account's by identity (QA-E N5).
    if (own && matched.length > 1) {
      const mine = matched.filter((b) => isObj(b) && own(b.account ?? b.accountId));
      return mine.length ? { item: mine[0] } : { noReading: true };
    }
    return { item: matched[0] };
  }
  if (!isObj(json)) return { parseError: true };
  if ('budgets' in json) {
    if (!Array.isArray(json.budgets)) return { parseError: true };
    return pickRecord(json.budgets, harness, own);
  }
  if (typeof json.harness === 'string' && harness && json.harness !== harness) return { noReading: true };
  return { item: json };
}

/**
 * Pure parser `(text, { now, account, manualCaps })` ->
 * `{ windows, blocked, updatedAt, sourceStale, identity, caveats }` or `{ failure: { code } }`.
 */
export function parseMapPlanLimits(text, { account, ownsIdentity } = {}) {
  if (typeof text !== 'string' || !text.trim()) return { failure: { code: 'PARSE_ERROR' } };
  let json;
  try { json = JSON.parse(text); } catch { return { failure: { code: 'PARSE_ERROR' } }; }
  if (json === null || typeof json !== 'object') return { failure: { code: 'PARSE_ERROR' } };

  const picked = pickRecord(json, account && account.harness, ownsIdentity);
  if (picked.parseError) return { failure: { code: 'PARSE_ERROR' } };
  if (picked.noReading) return { failure: { code: 'NO_READING' } };

  const b = picked.item;
  if (!isObj(b)) return { failure: { code: 'PARSE_ERROR' } };

  const rawId = b.account ?? b.accountId;
  if (rawId !== undefined && rawId !== null && (typeof rawId !== 'string' || !rawId.trim())) {
    return { failure: { code: 'PARSE_ERROR' } };
  }
  const identity = typeof rawId === 'string' ? rawId : null;

  let updatedAt = null;
  if (b.updatedAt !== undefined && b.updatedAt !== null && b.updatedAt !== '') {
    const ms = when(b.updatedAt);
    if (!Number.isFinite(ms)) return { failure: { code: 'PARSE_ERROR' } };
    updatedAt = ms;
  }

  const has5h = ('fiveHourPct' in b && b.fiveHourPct !== null && b.fiveHourPct !== undefined)
    || ('fiveHourResetAt' in b && b.fiveHourResetAt != null)
    || ('fiveHourResetsAt' in b && b.fiveHourResetsAt != null);
  const hasWeek = ('weekPct' in b && b.weekPct !== null && b.weekPct !== undefined)
    || ('weekResetAt' in b && b.weekResetAt != null)
    || ('weekResetsAt' in b && b.weekResetsAt != null);

  if (!has5h && !hasWeek) return { failure: { code: 'NO_READING' } };

  const pace = PACE.has(b.paceStatus) ? b.paceStatus : 'unknown';
  const windows = [];
  let rejected = 0;

  if (has5h) {
    const w = parseWindow('5h', 'rolling', 'PT5H', b.fiveHourPct, b.fiveHourResetAt ?? b.fiveHourResetsAt, pace);
    if (w) windows.push(w); else rejected++;
  }
  if (hasWeek) {
    const w = parseWindow('week', 'fixed', 'P7D', b.weekPct, b.weekResetAt ?? b.weekResetsAt, pace);
    if (w) windows.push(w); else rejected++;
  }

  if (!windows.length) return { failure: { code: 'PARSE_ERROR' } };

  return {
    windows,
    blocked: b.status === 'hold' ? true : null,
    updatedAt,
    sourceStale: b.stale === true,
    identity,
    caveats: rejected > 0 ? ['READER_PARTIAL'] : [],
  };
}
