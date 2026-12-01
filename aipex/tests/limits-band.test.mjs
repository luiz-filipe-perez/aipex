// Spec 017: band (capacity thresholds), pace, dated prices. Pure, fake data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { band, thresholdPct, paceOf, priceAt, costOrder, priceInversions } from '../scripts/lib/limits-core.mjs';

const MODERATE = [
  { window: 'binding', reserveUnits: 0.30, action: 'limit', maxFronts: 2 },
  { window: 'binding', reserveUnits: 0.15, action: 'minimum', maxFronts: 1 },
  { window: 'any', pace: 'over', action: 'downshift' },
  { blocked: true, action: 'excludeHarness' },
];
const rec = (usedPct, units = 1, extra = {}) => ({
  origin: 'agentistics', freshness: 'fresh', blocked: false, capacity: { units, source: units === 1 ? 'none' : 'plan' },
  windows: [{ id: '5h', kind: 'rolling', usedPct }], ...extra,
});
const bands = (units, values, brakes = MODERATE) => values.map((v) => band(rec(v, units), brakes));

test('A10: base plan of 1 unit brakes at 70 and 85', () => {
  assert.deepEqual(bands(1, [69, 70, 84, 85]), ['clear', 'limit', 'limit', 'minimum']);
});
test('A10: 5 units brake at 94 and 97, same absolute margin', () => {
  assert.deepEqual(bands(5, [93, 94, 96, 97]), ['clear', 'limit', 'limit', 'minimum']);
});
test('thresholds: 8 units, spend cap, plan smaller than the base, cap at 99', () => {
  assert.equal(thresholdPct(0.30, 8), 96.25);
  assert.equal(thresholdPct(0.15, 8), 98.125);
  assert.equal(thresholdPct(0.30, 1), 70);
  assert.equal(thresholdPct(0.15, 0.5), 85); // smaller than the base plan keeps the base percentage
  assert.equal(thresholdPct(0.15, 200), 99); // never above 99
  assert.equal(thresholdPct(0, 1), 99);
});
test('A10: API spend cap brakes at 70 and 85 percent of the cap', () => {
  const spend = (u) => band({ ...rec(u, 1), capacity: { units: 1, source: 'spendCap' } }, MODERATE);
  assert.deepEqual([69, 70, 84, 85].map(spend), ['clear', 'limit', 'limit', 'minimum']);
});
test('A10: unknown capacity brakes as 1 unit (strictest)', () => {
  const r = (u) => band({ ...rec(u, 1), capacity: { units: 1, source: 'none' } }, MODERATE);
  assert.deepEqual([69, 70, 85].map(r), ['clear', 'limit', 'minimum']);
});
test('A10: band follows changed brakes, reserveUnits or atPct', () => {
  const b1 = [{ window: 'binding', reserveUnits: 0.5, action: 'limit' }, { window: 'binding', reserveUnits: 0.25, action: 'stopNew' }];
  assert.deepEqual(bands(1, [49, 50, 74, 75], b1), ['clear', 'limit', 'limit', 'minimum']);
  const b2 = [{ window: 'binding', atPct: 50, action: 'limit' }, { window: 'binding', atPct: 75, action: 'minimum' }];
  assert.deepEqual(bands(1, [49, 50, 74, 75], b2), ['clear', 'limit', 'limit', 'minimum']);
  assert.deepEqual(bands(5, [89, 90, 94, 95], b2), ['clear', 'limit', 'limit', 'minimum']); // atPct scales with plan size
});
test('band: blocked is blocked, any window and named window match, binding window is the lowest remaining', () => {
  assert.equal(band(rec(10, 1, { blocked: true }), MODERATE), 'blocked');
  const two = { ...rec(0), windows: [{ id: '5h', kind: 'rolling', usedPct: 10 }, { id: 'week', kind: 'fixed', usedPct: 90 }] };
  assert.equal(band(two, MODERATE), 'minimum'); // the week window binds
  const named = [{ window: 'week', reserveUnits: 0.30, action: 'limit' }];
  assert.equal(band(two, named), 'limit');
  assert.equal(band({ ...two, windows: [two.windows[0]] }, named), 'clear');
});
test('band: stale is one step tighter, minimum stays minimum: age alone never blocks', () => {
  const st = (u) => band(rec(u, 1, { freshness: 'stale' }), MODERATE);
  assert.deepEqual([10, 70, 85, 99].map(st), ['limit', 'minimum', 'minimum', 'minimum']);
});
test('017 A16: no band is a stop; a reported 100 percent is blocked, a ledger 100 percent decelerates; stopNew reads as minimum', () => {
  assert.equal(band(rec(100), MODERATE), 'blocked');
  assert.equal(band(rec(100, 1, { freshness: 'stale' }), MODERATE), 'blocked');
  assert.equal(band(rec(100, 1, { origin: 'ledger' }), MODERATE), 'minimum');
  assert.equal(band(rec(100, 1, { origin: 'ledger' }), []), 'minimum');
  const old = MODERATE.map((b) => (b.action === 'minimum' ? { window: b.window, reserveUnits: b.reserveUnits, action: 'stopNew' } : b));
  for (const u of [10, 70, 85, 99]) assert.equal(band(rec(u), old), band(rec(u), MODERATE));
  for (const u of [0, 50, 84, 85, 99]) for (const extra of [{}, { freshness: 'stale' }, { origin: 'ledger' }]) {
    assert.ok(['clear', 'limit', 'minimum'].includes(band(rec(u, 1, extra), MODERATE)));
  }
});
test('band: no limit is clear, no signal is unknown', () => {
  assert.equal(band(rec(null, 1, { windows: [{ id: 'x', kind: 'none', usedPct: null }], freshness: 'stale' }), MODERATE), 'clear');
  assert.equal(band(rec(null), MODERATE), 'unknown');
  assert.equal(band({ ...rec(5), origin: 'none', windows: [] }, MODERATE), 'unknown');
  assert.equal(band({ ...rec(5), origin: 'none', windows: [], blocked: null }, MODERATE), 'unknown');
});

test('pace: over, on, under, unknown (017 §3.6)', () => {
  const now = Date.parse('2026-11-24T12:00:00Z');
  // 5h window, reset in 2h30: elapsed 50%.
  const w = (usedPct) => ({ span: 'PT5H', resetAt: '2026-11-24T14:30:00Z', usedPct });
  assert.equal(paceOf(w(61), now, 10), 'over');
  assert.equal(paceOf(w(60), now, 10), 'on');
  assert.equal(paceOf(w(40), now, 10), 'on');
  assert.equal(paceOf(w(39), now, 10), 'under');
  assert.equal(paceOf({ ...w(50), usedPct: null }, now, 10), 'unknown');
  assert.equal(paceOf({ ...w(50), span: null }, now, 10), 'unknown');
  assert.equal(paceOf({ ...w(50), resetAt: null }, now, 10), 'unknown');
});

const RUNGS = [
  { id: 'h-b-strong-1', harness: 'h-b', class: 'reasoning', costIndex: 5, price: [
    { from: '2026-01-01', until: '2026-12-01', in: 2, out: 10, unit: 'usd/Mtok' }, { from: '2026-12-01', in: 4, out: 20, unit: 'usd/Mtok' }] },
  { id: 'h-b-strong-2', harness: 'h-b', class: 'reasoning', costIndex: 6, price: [{ from: '2026-01-01', in: 3, out: 15, unit: 'usd/Mtok' }] },
];
test('priceAt: row valid on the date, open-ended row, no row', () => {
  assert.equal(priceAt(RUNGS[0], '2026-11-30').in, 2);
  assert.equal(priceAt(RUNGS[0], '2026-12-01').in, 4);
  assert.equal(priceAt(RUNGS[0], '2099-01-01').in, 4);
  assert.equal(priceAt(RUNGS[0], '2025-12-31'), null);
  assert.equal(priceAt({ id: 'x' }, '2026-11-30'), null);
});
test('A12: costOrder gives opposite orders on each side of the date from the same data', () => {
  assert.deepEqual(costOrder(RUNGS, '2026-11-30').order, ['h-b-strong-1', 'h-b-strong-2']);
  assert.deepEqual(costOrder(RUNGS, '2026-12-01').order, ['h-b-strong-2', 'h-b-strong-1']);
  assert.equal(costOrder(RUNGS, '2026-11-30').by, 'price');
});
test('costOrder: a rung without a row or another unit sends everyone to costIndex', () => {
  const mixed = [RUNGS[0], { id: 'h-c', costIndex: 1, price: [{ from: '2026-01-01', in: 1, out: 1, unit: 'credits' }] }];
  const r = costOrder(mixed, '2026-11-30');
  assert.deepEqual([r.by, r.order], ['costIndex', ['h-c', 'h-b-strong-1']]);
  assert.equal(costOrder([{ id: 'n' }, { id: 'a', costIndex: 2 }], '2026-11-30').order[0], 'a');
});
test('A12: priceInversions warns within 14 days only, naming both rungs and the date', () => {
  assert.deepEqual(priceInversions(RUNGS, '2026-11-16', 14), []);
  const f = priceInversions(RUNGS, '2026-11-17', 14);
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].a, f[0].b, f[0].date].sort(), ['2026-12-01', 'h-b-strong-1', 'h-b-strong-2']);
  assert.deepEqual(priceInversions(RUNGS, '2026-12-02', 14), []);
  const other = [{ ...RUNGS[1], class: 'standard' }, RUNGS[0]]; // different class: not compared
  assert.deepEqual(priceInversions(other, '2026-11-20', 14), []);
});
