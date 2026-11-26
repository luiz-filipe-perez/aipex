// Spec 030 pure core: cells, Wilson, learned floors (raise only), lapse, Cortex bands. Synthetic ledgers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  wilsonLower, proposeFloors, reconcileFloors, cortexReport, LEARN_DEFAULTS, causeOf,
} from '../scripts/lib/learn-core.mjs';
import { CATALOG } from './fixtures/router/fixture.mjs';

const NOWMS = Date.parse('2026-11-24T14:05:00Z');
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
const floorOf = (kind) => ({ docs: 'standard', mechanical: 'fast', design: 'reasoning' }[kind] ? { class: { docs: 'standard', mechanical: 'fast', design: 'reasoning' }[kind], owner: false } : null);

let seq = 0;
/** `count` decisions + outcomes of one cell, `failed` of them failed, spread over `days` UTC days ending before now. */
function cell({ kind = 'docs', cls = 'standard', rung = 'h-a-mid', count, failed, days = 7, cause, signals = [] }) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const id = `d-${++seq}`;
    const at = iso(NOWMS - (1 + (i % days)) * DAY);
    out.push({ t: 'decision', id, at, kind, class: cls, effort: 'medium', harness: 'h-a', rung, model: 'm', signals, matchedRule: `kind:${kind}` });
    const bad = i < failed;
    out.push({ t: 'outcome', id, at, result: bad ? 'failed' : 'ok', qa: null, ...(bad && cause ? { cause } : {}) });
  }
  return out;
}
const run = (lines, extra = {}) => proposeFloors({ lines, catalog: CATALOG, now: NOWMS, floorOf, ...extra });

test('wilson lower bound: known values', () => {
  assert.ok(Math.abs(wilsonLower(7, 20) - 0.1812) < 0.001);
  assert.ok(Math.abs(wilsonLower(10, 20) - 0.2993) < 0.001);
  assert.equal(wilsonLower(0, 0), 0);
});

const base = (n, f, days = 7) => [...cell({ count: n, failed: f, days }), ...cell({ cls: 'reasoning', rung: 'h-a-strong', count: 10, failed: 1, days })];

test('A2/A3 borderline: n 20 passes, n 19 is insufficient; days 5 passes, days 4 does not', () => {
  assert.equal(run(base(20, 10)).floors.length, 1);
  const r19 = run(base(19, 10));
  assert.equal(r19.floors.length, 0);
  assert.match(JSON.stringify(r19.cells), /insufficient sample/);
  assert.equal(r19.cells.find((c) => c.class === 'standard').n, 19);
  assert.equal(run(base(20, 10, 5)).floors.length, 1);
  assert.equal(run(base(20, 10, 4)).floors.length, 0);
});

test('failure rate and Wilson bound: 7/20 fails Wilson, 8/20 passes, 14/40 is exactly 35%', () => {
  assert.equal(run(base(20, 7)).floors.length, 0); // 35% but Wilson lower bound 18.1% < 20%
  assert.equal(run(base(20, 8)).floors.length, 1); // 40%, Wilson 21.9%
  assert.equal(run(base(40, 14)).floors.length, 1); // exactly 35%, Wilson 22.1%
  assert.equal(run(base(40, 13)).floors.length, 0); // 32.5%
});

test('evidence of the next step: needs n >= 10 there and 15 points lower', () => {
  const low = cell({ count: 20, failed: 10 });
  assert.equal(run(low).floors.length, 0);
  assert.equal(run([...low, ...cell({ cls: 'reasoning', rung: 'h-a-strong', count: 9, failed: 0 })]).floors.length, 0);
  assert.equal(run([...low, ...cell({ cls: 'reasoning', rung: 'h-a-strong', count: 10, failed: 4 })]).floors.length, 0); // 40% vs 50%: only 10 points
  assert.equal(run([...low, ...cell({ cls: 'reasoning', rung: 'h-a-strong', count: 20, failed: 7 })]).floors.length, 1); // 35% vs 50% = 15 points
});

test('a raise is exactly one step; reasoning and frontier never raise; fast to standard', () => {
  const r = run(base(20, 10));
  assert.deepEqual([r.floors[0].fromClass, r.floors[0].toClass, r.floors[0].status], ['standard', 'reasoning', 'proposed']);
  const m = run([...cell({ kind: 'mechanical', cls: 'fast', rung: 'h-a-fast', count: 20, failed: 10 }), ...cell({ kind: 'mechanical', cls: 'standard', rung: 'h-a-mid', count: 10, failed: 1 })]);
  assert.deepEqual([m.floors[0].fromClass, m.floors[0].toClass], ['fast', 'standard']);
  const d = run([...cell({ kind: 'design', cls: 'reasoning', rung: 'h-a-strong', count: 20, failed: 12 }), ...cell({ kind: 'design', cls: 'frontier', rung: 'h-a-top', count: 10, failed: 0 })]);
  assert.equal(d.floors.length, 0);
});

test('A7: cause blocked / rate-limited units are excluded and counted; a ledger full of them proposes nothing', () => {
  const lines = [...cell({ count: 20, failed: 20, cause: 'blocked' }), ...cell({ cls: 'reasoning', rung: 'h-a-strong', count: 10, failed: 0 })];
  const r = run(lines);
  assert.equal(r.floors.length, 0);
  assert.equal(r.excluded, 20);
  assert.equal(causeOf({ cause: 'x' }), 'other');
  assert.equal(causeOf({}), 'other');
});

test('a ledger that never records cause excludes nothing (old lines read as other)', () => {
  const r = run(base(20, 10));
  assert.equal(r.excluded, 0);
});

test('retry and qa reject count as failures; earlier attempts of a chain fail their own cell', () => {
  const lines = cell({ count: 20, failed: 0 }).map((l) => (l.t === 'outcome' && l.id.endsWith('1') ? { ...l, result: 'retry' } : l));
  // d-N ids ending in 1 are retries
  const r = run(lines);
  assert.ok(r.cells.find((c) => c.class === 'standard').failed >= 1);
  const a = { t: 'decision', id: 'a1', at: iso(NOWMS - DAY), kind: 'docs', class: 'standard', effort: 'medium', harness: 'h-a', rung: 'h-a-mid', model: 'm', signals: [] };
  const b = { ...a, id: 'a2', prev: 'a1', class: 'reasoning', rung: 'h-a-strong' };
  const out = [a, b, { t: 'outcome', id: 'a1', at: a.at, result: 'ok', qa: null }, { t: 'outcome', id: 'a2', at: a.at, result: 'ok', qa: 'pass' }];
  const rr = run(out);
  assert.equal(rr.cells.find((c) => c.class === 'standard').failed, 1);
  assert.equal(rr.cells.length, 1); // only the cell at the static floor class is reported
});

test('A10 orphan outcome is counted and dropped', () => {
  const r = run([...base(20, 10), { t: 'outcome', id: 'nope', at: iso(NOWMS), result: 'failed' }]);
  assert.equal(r.orphans, 1);
});

test('A11 determinism, input not mutated, line order irrelevant', () => {
  const lines = base(24, 12);
  const snap = JSON.stringify(lines);
  const a = JSON.stringify(run(lines));
  assert.equal(JSON.stringify(lines), snap);
  assert.equal(JSON.stringify(run([...lines].reverse())), a);
  assert.equal(JSON.stringify(run(lines)), a);
});

test('owner override on the kind: skipped with OWNER_OVERRIDE', () => {
  const r = run(base(20, 10), { floorOf: () => ({ class: 'standard', owner: true }) });
  assert.equal(r.floors.length, 0);
  assert.ok(r.skipped.some((s) => s.code === 'OWNER_OVERRIDE' && s.kind === 'docs'));
});

test('window: units older than the window are ignored', () => {
  const old = cell({ count: 20, failed: 10 }).map((l) => ({ ...l, at: iso(NOWMS - 60 * DAY) }));
  assert.equal(run([...old, ...cell({ cls: 'reasoning', rung: 'h-a-strong', count: 10, failed: 1 })]).floors.length, 0);
});

test('A8/A9 reconcile: family change and 60 days lapse; fresh stays active', () => {
  const f = { id: 'lf-1', kind: 'docs', variant: 'plain', familyKey: 'fam-a', fromClass: 'standard', toClass: 'reasoning', status: 'active', computedAt: iso(NOWMS - 10 * DAY) };
  const keep = reconcileFloors([f], { catalog: CATALOG, now: NOWMS })[0];
  assert.equal(keep.status, 'active');
  const swapped = reconcileFloors([{ ...f, familyKey: 'fam-gone' }], { catalog: CATALOG, now: NOWMS })[0];
  assert.deepEqual([swapped.status, swapped.lapse], ['lapsed', 'FAMILY_CHANGED']);
  const old = reconcileFloors([{ ...f, computedAt: iso(NOWMS - 61 * DAY) }], { catalog: CATALOG, now: NOWMS })[0];
  assert.deepEqual([old.status, old.lapse], ['lapsed', 'STALE_60D']);
  const prop = reconcileFloors([{ ...f, status: 'proposed', computedAt: iso(NOWMS - 90 * DAY) }], { catalog: CATALOG, now: NOWMS })[0];
  assert.equal(prop.status, 'lapsed');
});

test('no hostile text leaks: only ids, enums, counts', () => {
  const lines = base(20, 10).map((l) => (l.t === 'decision' ? { ...l, reason: 'SECRET prompt text', label: 'acct-label', path: '/etc/x' } : l));
  const s = JSON.stringify(run(lines));
  for (const w of ['SECRET', 'acct-label', '/etc/x']) assert.ok(!s.includes(w), w);
});

// ---- Cortex bands (3.7)
function cortexLedger({ weeks, perWeek = 3, consultEvery = 3, consultFail = 0, plainFail = 5 }) {
  const out = [];
  const start = NOWMS - weeks * 7 * DAY;
  let n = 0;
  for (let w = 0; w < weeks; w++) {
    for (let i = 0; i < perWeek; i++) {
      n++;
      const at = iso(start + w * 7 * DAY + (i + 1) * 3600000);
      const id = `c-${n}`;
      const withConsult = i % consultEvery === 0;
      out.push({ t: 'decision', id, at, kind: 'hard-bug', class: 'reasoning', effort: 'high', harness: 'h-a', rung: 'h-a-strong', model: 'm', signals: [], ...(withConsult ? { consult: 'T1' } : {}) });
      const failed = withConsult ? n % 10 < consultFail : n % 10 < plainFail;
      out.push({ t: 'outcome', id, at, result: failed ? 'failed' : 'ok', qa: null });
      if (withConsult) { out.push({ t: 'cortex.open', id: `o-${n}`, at }); }
    }
  }
  return out;
}

test('A13 cortex below minimums prints insufficient sample', () => {
  const r = cortexReport({ lines: cortexLedger({ weeks: 2 }), now: NOWMS, preset: 'moderate' });
  assert.equal(r.band.status, 'insufficient sample');
  assert.equal(r.band.proposal, null);
});

test('cortex: windows are 14 days stepped by 7; a long ledger above minimums yields a diff against the preset band', () => {
  const r = cortexReport({ lines: cortexLedger({ weeks: 12, perWeek: 8 }), now: NOWMS, preset: 'moderate' });
  assert.ok(r.windows.length >= 6);
  assert.ok(r.windows.every((w) => w.events >= 0 && 'rate' in w));
  assert.equal(r.band.status, 'proposed');
  assert.deepEqual(r.band.preset, [0.2, 0.5]);
  const [lo, hi] = r.band.proposal;
  assert.ok(Math.abs(lo - 0.2) <= 0.2 + 1e-9 && Math.abs(hi - 0.5) <= 0.2 + 1e-9);
  assert.equal(Math.round(lo * 100) % 5, 0);
  assert.equal(Math.round(hi * 100) % 5, 0);
});

test('A14 NO_BENEFIT_SEEN when consults do not reduce failures; benefit seen otherwise', () => {
  const bad = cortexReport({ lines: cortexLedger({ weeks: 12, perWeek: 8, consultFail: 9, plainFail: 2 }), now: NOWMS, preset: 'moderate' });
  assert.equal(bad.direction.verdict, 'NO_BENEFIT_SEEN');
  assert.equal(bad.band.noIncrease, true);
  const good = cortexReport({ lines: cortexLedger({ weeks: 12, perWeek: 8, consultFail: 0, plainFail: 8 }), now: NOWMS, preset: 'moderate' });
  assert.equal(good.direction.verdict, 'BENEFIT_SEEN');
});

test('cortex is deterministic and does not mutate', () => {
  const lines = cortexLedger({ weeks: 12, perWeek: 8 });
  const snap = JSON.stringify(lines);
  const a = JSON.stringify(cortexReport({ lines, now: NOWMS, preset: 'moderate' }));
  assert.equal(JSON.stringify(lines), snap);
  assert.equal(JSON.stringify(cortexReport({ lines: [...lines].reverse(), now: NOWMS, preset: 'moderate' })), a);
});

test('defaults are the provisional thresholds of 3.3', () => {
  assert.deepEqual([LEARN_DEFAULTS.minN, LEARN_DEFAULTS.minDays, LEARN_DEFAULTS.minRate, LEARN_DEFAULTS.minWilson, LEARN_DEFAULTS.upN, LEARN_DEFAULTS.upDrop, LEARN_DEFAULTS.staleDays],
    [20, 5, 0.35, 0.2, 10, 0.15, 60]);
});
