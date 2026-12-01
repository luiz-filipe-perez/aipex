// Spec 017 §3.3-3.5: selectLimit precedence, freshness, expiry, caveats. Invented accounts, fixed clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { selectLimit, band } from '../scripts/lib/limits-core.mjs';

const NOW = Date.parse('2026-11-24T12:00:00Z');
const mins = (n) => new Date(NOW - n * 60000).toISOString();
const ACC = { id: 'sha256:aaa', harness: 'h-a', label: 'team plan', billing: 'subscription', plan: 'plan-m', capacity: { units: 5, source: 'plan' } };
const LIMITS = { sources: ['agentistics', 'cli', 'manual', 'ledger'], ttlMinutes: { agentistics: 15, cli: 15, manual: 60 }, paceTolerancePct: 10, manualCaps: {} };
const win = (id, usedPct, resetAt, pace = 'unknown', span = id === '5h' ? 'PT5H' : 'P7D') => ({
  id, kind: id === '5h' ? 'rolling' : 'fixed', span, unit: 'pct', used: usedPct, cap: 100, usedPct, remainingPct: 100 - usedPct, remaining: 100 - usedPct, resetAt, pace });
const obs = (origin, age, windows, extra = {}) => ({ origin, harness: 'h-a', accountRef: ACC.id, observedAt: mins(age), windows, blocked: false,
  confidence: origin === 'ledger' ? 'estimated' : origin === 'manual' ? 'declared' : 'measured', ...extra });
const FUT = '2026-11-24T14:00:00Z';
const sel = (observations, over = {}) => selectLimit({ observations, accounts: [ACC], limits: { ...LIMITS, ...over.limits }, now: NOW, ...over.rest })[0];

test('A1: every source absent: one record per account, origin none, all fields present, band unknown', () => {
  const [r] = selectLimit({ observations: [], accounts: [ACC], limits: LIMITS, now: NOW });
  assert.equal(r.origin, 'none');
  assert.deepEqual(r.windows, []);
  assert.equal(r.binding, null);
  assert.equal(r.freshness, 'none');
  assert.equal(r.confidence, 'none');
  assert.equal(r.failure.code, 'SOURCE_ABSENT');
  assert.equal(r.account, ACC.id);
  assert.equal(band(r, []), 'unknown');
  for (const k of ['schema', 'harness', 'account', 'billing', 'origin', 'confidence', 'observedAt', 'ageMinutes', 'freshness', 'windows', 'capacity', 'binding', 'blocked', 'failure', 'fallbackFrom', 'caveats']) assert.ok(k in r, k);
});

test('A2: a fresh agentistics reading wins over cli, manual and ledger; fallbackFrom empty', () => {
  const r = sel([obs('ledger', 0, [win('5h', 1, FUT)]), obs('manual', 1, [win('5h', 2, FUT)]), obs('cli', 2, [win('5h', 3, FUT)]), obs('agentistics', 7, [win('5h', 62, FUT)])]);
  assert.equal(r.origin, 'agentistics');
  assert.equal(r.windows[0].usedPct, 62);
  assert.deepEqual(r.fallbackFrom, []);
  assert.equal(r.freshness, 'fresh');
  assert.equal(r.ageMinutes, 7);
  assert.deepEqual(r.binding, { window: '5h', remainingPct: 38, remainingUnits: 1.9 });
});

test('A13: the order of limits.sources never changes precedence', () => {
  const o = [obs('manual', 1, [win('5h', 2, FUT)]), obs('agentistics', 7, [win('5h', 62, FUT)])];
  for (const sources of [['manual', 'agentistics'], ['ledger', 'manual', 'cli', 'agentistics']]) assert.equal(sel(o, { limits: { sources } }).origin, 'agentistics');
  assert.equal(sel(o, { limits: { sources: ['manual'] } }).origin, 'manual');
});

test('disabled origin is dropped with NOT_CONFIGURED when it had an observation', () => {
  const r = sel([obs('agentistics', 1, [win('5h', 62, FUT)]), obs('manual', 1, [win('5h', 2, FUT)])], { limits: { sources: ['manual'] } });
  assert.equal(r.origin, 'manual');
  assert.deepEqual(r.fallbackFrom, [{ origin: 'agentistics', code: 'NOT_CONFIGURED' }]);
});

test('A3: a 20-minute agentistics reading loses to a fresh cli one and is listed as STALE', () => {
  const r = sel([obs('agentistics', 20, [win('5h', 90, FUT)]), obs('cli', 3, [win('5h', 30, FUT)])]);
  assert.equal(r.origin, 'cli');
  assert.equal(r.freshness, 'fresh');
  assert.deepEqual(r.fallbackFrom, [{ origin: 'agentistics', code: 'STALE' }]);
});

test('A4: only stale readings: the most recent wins, stale, caveat STALE, band one step tighter', () => {
  const r = sel([obs('agentistics', 40, [win('5h', 10, FUT)]), obs('manual', 90, [win('5h', 10, FUT)]), obs('cli', 20, [win('5h', 10, FUT)])]);
  assert.equal(r.origin, 'cli');
  assert.equal(r.freshness, 'stale');
  assert.ok(r.caveats.includes('STALE'));
  const brakes = [{ window: 'binding', reserveUnits: 0.30, action: 'limit' }, { window: 'binding', reserveUnits: 0.15, action: 'stopNew' }];
  assert.equal(band(r, brakes), 'limit'); // 10% used is clear when fresh
});

test('A5: an expired window is dropped with EXPIRED; the other windows still count', () => {
  const r = sel([obs('agentistics', 1, [win('5h', 5, '2026-11-24T11:59:59Z'), win('week', 97, '2026-11-27T00:00:00Z')])]);
  assert.deepEqual(r.windows.map((w) => w.id), ['week']);
  assert.ok(r.caveats.includes('EXPIRED'));
  const brakes = [{ window: 'binding', reserveUnits: 0.30, action: 'limit' }, { window: 'binding', reserveUnits: 0.15, action: 'minimum' }];
  assert.equal(band(r, brakes), 'minimum'); // 97 on 5 units: the expired 5h never hides the week
  assert.equal(r.binding.window, 'week');
});

test('A5: an observation whose windows all expired is dropped whole and the next source is used', () => {
  const r = sel([obs('agentistics', 1, [win('5h', 5, '2026-11-24T12:00:00Z')]), obs('manual', 5, [win('5h', 20, FUT)])]);
  assert.equal(r.origin, 'manual');
  assert.deepEqual(r.fallbackFrom, [{ origin: 'agentistics', code: 'EXPIRED' }]);
  const none = sel([obs('agentistics', 1, [win('5h', 5, '2026-11-24T12:00:00Z')])]);
  assert.equal(none.origin, 'none');
  assert.equal(none.failure.code, 'EXPIRED');
});

test('failures are dropped in order with their code; none record carries the highest-precedence reason', () => {
  const f = (origin, code) => ({ origin, harness: 'h-a', accountRef: ACC.id, observedAt: mins(1), failure: { code, message: 'x' } });
  const r = sel([f('cli', 'SOURCE_ERROR'), f('agentistics', 'NO_READING')]);
  assert.equal(r.origin, 'none');
  assert.equal(r.failure.code, 'NO_READING');
  assert.deepEqual(r.fallbackFrom.map((x) => x.code), ['NO_READING', 'SOURCE_ERROR']);
  const w = sel([f('agentistics', 'NO_READING'), obs('manual', 1, [win('5h', 20, FUT)])]);
  assert.equal(w.origin, 'manual');
  assert.deepEqual(w.fallbackFrom, [{ origin: 'agentistics', code: 'NO_READING' }]);
});

test('A8: an observation naming no declared account produces no record', () => {
  const stray = { ...obs('agentistics', 1, [win('5h', 99, FUT)]), accountRef: 'sha256:zzz' };
  const r = selectLimit({ observations: [stray], accounts: [ACC], limits: LIMITS, now: NOW });
  assert.equal(r.length, 1);
  assert.equal(r[0].origin, 'none');
});

test('A6: cli counted without a manual cap: usedPct null, NO_CAP, no brake; with a cap it divides', () => {
  const counted = { ...obs('cli', 1, [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'tokens', used: 450, cap: null, resetAt: FUT }]), confidence: 'derived' };
  const r = sel([counted]);
  assert.equal(r.windows[0].usedPct, null);
  assert.ok(r.caveats.includes('NO_CAP'));
  assert.equal(band(r, [{ window: 'any', reserveUnits: 0, action: 'stopNew' }]), 'unknown');
  const c = sel([counted], { limits: { manualCaps: { [ACC.id]: { '5h': 1000 } } } });
  assert.equal(c.windows[0].usedPct, 45);
  assert.equal(c.windows[0].remainingPct, 55);
  assert.ok(!c.caveats.includes('NO_CAP'));
  const byLabel = sel([counted], { limits: { manualCaps: { 'team plan': { '5h': 500 } } } });
  assert.equal(byLabel.windows[0].usedPct, 90);
});

test('A7: the ledger record is estimated and carries LEDGER_BLIND_SPOT, always fresh', () => {
  const r = sel([obs('ledger', 500, [win('5h', 10, FUT)])]);
  assert.equal(r.origin, 'ledger');
  assert.equal(r.confidence, 'estimated');
  assert.equal(r.freshness, 'fresh');
  assert.ok(r.caveats.includes('LEDGER_BLIND_SPOT'));
});

test('pace: mapped when the source gives it, computed when it does not', () => {
  const r = sel([obs('agentistics', 1, [win('5h', 90, '2026-11-24T14:30:00Z', 'under'), win('week', 90, '2026-11-24T14:30:00Z', 'unknown', 'PT5H')])]);
  assert.deepEqual(r.windows.map((w) => w.pace), ['under', 'over']);
});

test('A9: billing and capacity come only from the account, never from the observation', () => {
  const sneaky = { ...obs('agentistics', 1, [win('5h', 10, FUT)]), billing: 'api-company', capacity: { units: 99, source: 'plan' }, plan: 'plan-xl' };
  const r = sel([sneaky]);
  assert.equal(r.billing, 'subscription');
  assert.deepEqual(r.capacity, { units: 5, source: 'plan', plan: 'plan-m' });
  const unk = selectLimit({ observations: [sneaky], accounts: [{ ...ACC, billing: 'unknown', plan: null, capacity: { units: 1, source: 'none' } }], limits: LIMITS, now: NOW })[0];
  assert.equal(unk.billing, 'unknown');
  assert.ok(unk.caveats.includes('BILLING_UNKNOWN'));
  assert.deepEqual(unk.capacity, { units: 1, source: 'none', plan: null });
  const sub = selectLimit({ observations: [sneaky], accounts: [{ ...ACC, plan: null, capacity: { units: 1, source: 'none' } }], limits: LIMITS, now: NOW })[0];
  assert.ok(sub.caveats.includes('CAPACITY_UNKNOWN'));
  assert.ok(!sub.caveats.includes('BILLING_UNKNOWN'));
});

test('A9/A15 static: limits code never assigns billing or capacity from anything but the account', () => {
  for (const f of ['scripts/lib/limits-core.mjs', 'scripts/limits.mjs', 'scripts/doctor.mjs']) {
    const text = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    const lines = text.split('\n').filter((l) => /\b(billing|capacity)\s*:/.test(l) && !/^\s*\/\//.test(l));
    for (const l of lines) assert.match(l, /account\.|acct\.|a\.|billing: 'unknown'|capacity: \{ units: 1/, `${f}: ${l.trim()}`);
    assert.doesNotMatch(text, /process\.env\.\w*(BILLING|CAPACITY|PLAN)/i, f);
  }
});

test('shape: the same field set for every origin and for none', () => {
  const keys = (r) => Object.keys(r).sort().join();
  const rs = [sel([]), sel([obs('agentistics', 1, [win('5h', 10, FUT)])]), sel([obs('cli', 1, [win('5h', 10, FUT)])]),
    sel([obs('manual', 1, [win('5h', 10, FUT)])]), sel([obs('ledger', 1, [win('5h', 10, FUT)])])];
  assert.equal(new Set(rs.map(keys)).size, 1);
  assert.ok(rs.every((r) => r.schema === 'aipex/usage-limit/1'));
});

test('selectLimit is pure: the inputs are not changed', () => {
  const o = [obs('agentistics', 1, [win('5h', 5, '2026-11-24T11:00:00Z'), win('week', 10, '2026-11-27T00:00:00Z')])];
  const snap = JSON.stringify(o);
  sel(o);
  assert.equal(JSON.stringify(o), snap);
});
