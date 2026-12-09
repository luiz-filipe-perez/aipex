// Spec 010 F2 (brakes, mix, caps) in the pure router, Spec 017 §3.7 bands. Written before the code (slice 7).
// Invented harnesses, models and accounts; `limits` are hand-built 017 records; no file, env or clock inside `route`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../scripts/lib/route-core.mjs';
import { NOW, catalog, effective, acct } from './fixtures/router/fixture.mjs';

const T = (o) => ({ signals: [], ...o });
const two = (policy, accounts = [acct('h-a', 'subscription'), acct('h-b', 'subscription')]) => effective({ accounts, policy });
const idOf = (e, h) => e.accounts.find((a) => a.harness === h).id;

/** A 017 record for the account of harness `h`: `used` percent in the 5h window (null: no reading). */
function rec(e, h, used, o = {}) {
  const a = e.accounts.find((x) => x.harness === h);
  const none = used === null;
  const w = none ? [] : [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used, cap: 100, usedPct: used, remainingPct: 100 - used, remaining: 100 - used, resetAt: o.resetAt ?? null, pace: o.pace || 'on' }];
  return {
    schema: 'aipex/usage-limit/1', harness: h, account: a.id, billing: a.billing, origin: none ? 'none' : o.origin || 'manual',
    confidence: none ? 'none' : 'declared', observedAt: none ? null : NOW, ageMinutes: none ? null : 0, freshness: none ? 'none' : o.freshness || 'fresh',
    windows: w, capacity: { units: o.units || 1, source: 'plan', plan: null },
    binding: none ? null : { window: '5h', remainingPct: 100 - used, remainingUnits: (100 - used) / 100 }, blocked: o.blocked ?? (none ? null : false),
    failure: null, fallbackFrom: [], caveats: o.freshness === 'stale' ? ['STALE'] : [],
  };
}
const run = (task, e, limits = [], summary = null, cat = catalog()) => route(T(task), e, limits, cat, NOW, summary);
const skipped = (r) => (r.decision || r.error || {}).skipped || [];
const has = (r, code) => skipped(r).some((s) => s.code === code);
const reason = (r, code) => (r.decision.reasons || []).some((x) => x.code === code);

// h-b-mid is cheaper than h-a-mid: with both accounts clear, docs go to h-b.
test('baseline: both clear, the cheaper h-b wins; quota lists every considered account', () => {
  const e = two();
  const r = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10)]);
  assert.equal(r.exit, 0);
  assert.equal(r.decision.harness, 'h-b');
  assert.equal(r.decision.brake, null);
  const q = r.decision.quota;
  assert.deepEqual(q.map((x) => x.harness).sort(), ['h-a', 'h-b']);
  const qb = q.find((x) => x.harness === 'h-b');
  assert.deepEqual([qb.origin, qb.freshness, qb.confidence, qb.band, qb.window, qb.remainingPct, qb.remainingUnits], ['manual', 'fresh', 'declared', 'clear', '5h', 90, 0.9]);
});

// ---- A22

test('A22/A27: band minimum keeps the account, after a clear one on another harness (never BRAKE_STOP)', () => {
  const e = two();
  const r = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 85)]);
  assert.equal(r.decision.harness, 'h-a'); // h-b is cheaper but tight: the harness with room goes first
  assert.ok(!has(r, 'BRAKE_STOP') && !has(r, 'DECELERATE_FRONTS'));
  assert.equal(r.decision.quota.find((q) => q.harness === 'h-b').band, 'minimum');
  assert.equal(r.decision.decelerate, null);
  for (const kind of ['docs', 'hard-bug', 'mechanical', 'sweep', 'design']) {
    const x = run({ kind }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 99)]);
    assert.notEqual(x.decision && x.decision.account, idOf(e, 'h-b'), kind);
  }
});

test('A27: at the band formerly stop the route proceeds at the minimum shape: one front, class one step down', () => {
  const e = two(undefined, [acct('h-b', 'subscription')]);
  const recs = [rec(e, 'h-b', 90, { resetAt: '2026-11-24T18:00:00Z' })];
  const r = run({ kind: 'docs' }, e, recs);
  assert.equal(r.exit, 0);
  assert.deepEqual([r.decision.harness, r.decision.class, r.decision.rung], ['h-b', 'fast', 'h-b-fast']);
  assert.ok(reason(r, 'DECELERATE_CLASS') && reason(r, 'DECELERATE'));
  assert.ok(!reason(r, 'PACE_DOWNSHIFT'));
  assert.deepEqual(r.decision.decelerate, {
    maxFronts: 1, class: 'fast', until: '2026-11-24T18:00:00Z',
    message_en: 'decelerating: 1 front, class fast, until 2026-11-24T18:00:00Z',
    message_pt: 'desacelerando: 1 frente, classe fast, até 2026-11-24T18:00:00Z',
    message_es: 'desacelerando: 1 frente, clase fast, hasta 2026-11-24T18:00:00Z',
  });
  const busy = run({ kind: 'docs', parallelLive: 1 }, e, recs);
  assert.equal(busy.exit, 11); // a wait for the live front, never a refusal
  assert.deepEqual([busy.decision.brake.code, busy.decision.brake.maxFronts, busy.decision.brake.until], ['DECELERATE_FRONTS', 1, '2026-11-24T18:00:00Z']);
  assert.ok(has(busy, 'DECELERATE_FRONTS') && !has(busy, 'BRAKE_STOP'));
  // the silent floor holds: a silent docs unit stays standard; a startsStrong kind steps down one class
  const silent = run({ kind: 'docs', signals: ['silent'] }, e, recs);
  assert.deepEqual([silent.exit, silent.decision.class], [0, 'standard']);
  assert.ok(!reason(silent, 'DECELERATE_CLASS') && reason(silent, 'DECELERATE'));
  const strong = run({ kind: 'hard-bug' }, e, recs);
  assert.deepEqual([strong.exit, strong.decision.class], [0, 'standard']);
  // a harness with no rung one class down keeps the class instead of losing the account
  const noFast = catalog();
  noFast.rungs = noFast.rungs.filter((x) => x.id !== 'h-b-fast');
  const keep = run({ kind: 'docs' }, e, recs, null, noFast);
  assert.deepEqual([keep.exit, keep.decision.class], [0, 'standard']);
});

test('A28: every account tight: the least tight one runs at the minimum shape', () => {
  const e = two();
  const r = run({ kind: 'docs' }, e, [rec(e, 'h-a', 88), rec(e, 'h-b', 95)]);
  assert.equal(r.exit, 0);
  assert.deepEqual([r.decision.harness, r.decision.class], ['h-a', 'fast']); // 0.12 units left beats 0.05
  const flip = run({ kind: 'docs' }, e, [rec(e, 'h-a', 95), rec(e, 'h-b', 88)]);
  assert.equal(flip.decision.harness, 'h-b');
});

test('A29: a provider block waits for the earliest reset; a blocked and a minimum account: the minimum one runs', () => {
  const e = two();
  const blk = (h, at) => rec(e, h, 40, { blocked: true, resetAt: at });
  const r = run({ kind: 'docs' }, e, [blk('h-a', '2026-11-24T20:00:00Z'), blk('h-b', '2026-11-24T16:00:00Z')]);
  assert.equal(r.exit, 11);
  assert.deepEqual([r.decision.brake.code, r.decision.brake.until], ['BLOCKED', '2026-11-24T16:00:00Z']);
  assert.deepEqual([r.decision.model, r.decision.rung], [null, null]);
  const spent = run({ kind: 'docs' }, e, [rec(e, 'h-a', 100, { resetAt: '2026-11-24T19:00:00Z' }), rec(e, 'h-b', 100, { resetAt: '2026-11-24T17:00:00Z' })]);
  assert.deepEqual([spent.exit, spent.decision.brake.code, spent.decision.brake.until], [11, 'BLOCKED', '2026-11-24T17:00:00Z']);
  const mixed = run({ kind: 'docs' }, e, [blk('h-a', '2026-11-24T20:00:00Z'), rec(e, 'h-b', 90)]);
  assert.deepEqual([mixed.exit, mixed.decision.harness, mixed.decision.class], [0, 'h-b', 'fast']);
});

test('A30: only the owner stops: policy.pause and a spend cap exit 14; a freeze or a disabled harness removes its candidates', () => {
  const paused = two({ pause: true });
  const p = run({ kind: 'docs' }, paused, [rec(paused, 'h-a', 10), rec(paused, 'h-b', 10)]);
  assert.deepEqual([p.exit, p.error.id], [14, 'OWNER_PAUSE']);
  assert.equal(route({ kind: 'docs', signals: [], attempt: 3 }, paused, [], catalog(), NOW, null).exit, 14);
  const pausedBlocked = run({ kind: 'docs' }, paused, [rec(paused, 'h-a', 40, { blocked: true, resetAt: '2026-11-24T20:00:00Z' }), rec(paused, 'h-b', 40, { blocked: true, resetAt: '2026-11-24T16:00:00Z' })]);
  assert.deepEqual([pausedBlocked.exit, pausedBlocked.error.id], [14, 'OWNER_PAUSE']); // the owner's stop is never reported as a wait
  const e = two({ caps: { spend: { 'h-a': { dayPct: 20 }, 'h-b': { dayPct: 20 } } } });
  const sum = { schema: 'aipex/ledger-summary/1', mix: {}, spend: { 'h-a': { day: { pct: 25 } }, 'h-b': { day: { pct: 30 } } }, cortex: { live: 0, beyondFirst: 0 }, caveats: [] };
  const capped = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 90)], sum);
  assert.deepEqual([capped.exit, capped.decision.brake.code, capped.decision.brake.until], [14, 'CAP_SPEND', null]);
  const waitWins = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 40, { blocked: true })], { ...sum, spend: { 'h-a': { day: { pct: 25 } } } });
  assert.deepEqual([waitWins.exit, waitWins.decision.brake.code], [11, 'BLOCKED']); // h-b comes back by itself at its reset
  const off = two({ harnesses: { disabled: ['h-b'] } });
  const d = run({ kind: 'docs' }, off, [rec(off, 'h-a', 95), rec(off, 'h-b', 10)]);
  assert.deepEqual([d.exit, d.decision.harness], [0, 'h-a']);
  assert.ok(has(d, 'DISABLED'));
  const onlyOff = two({ harnesses: { disabled: ['h-a', 'h-b'] } });
  assert.equal(run({ kind: 'docs' }, onlyOff, []).exit, 13);
});

test('A31: an old stopNew brake routes exactly like minimum; a maxFronts of 0 reads as 1', () => {
  const old = two({ brakes: [{ window: 'binding', reserveUnits: 0.15, action: 'stopNew' }] }, [acct('h-b', 'subscription')]);
  const now = two(undefined, [acct('h-b', 'subscription')]);
  for (const used of [10, 75, 90]) for (const parallelLive of [0, 1, 2]) {
    const a = run({ kind: 'docs', parallelLive }, old, [rec(old, 'h-b', used)]);
    const b = run({ kind: 'docs', parallelLive }, now, [rec(now, 'h-b', used)]);
    assert.deepEqual([a.exit, a.decision.rung, a.decision.brake], [b.exit, b.decision.rung, b.decision.brake], `${used} ${parallelLive}`);
  }
  const zero = two({ brakes: [{ window: 'binding', reserveUnits: 0.15, action: 'minimum', maxFronts: 0 }, { window: 'binding', reserveUnits: 0.3, action: 'limit', maxFronts: 0 }] }, [acct('h-b', 'subscription')]);
  assert.equal(run({ kind: 'docs' }, zero, [rec(zero, 'h-b', 90)]).exit, 0);
  assert.equal(run({ kind: 'docs' }, zero, [rec(zero, 'h-b', 75)]).exit, 0);
  assert.equal(run({ kind: 'docs', parallelLive: 1 }, zero, [rec(zero, 'h-b', 75)]).decision.brake.code, 'BRAKE_LIMIT');
});

test('A22: blocked removes the account with BLOCKED', () => {
  const e = two();
  const r = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 5, { blocked: true })]);
  assert.equal(r.decision.harness, 'h-a');
  assert.ok(has(r, 'BLOCKED'));
});

test('A22: at limit with parallelLive equal to maxFronts the account is removed (BRAKE_LIMIT); below it, ordered after clear', () => {
  const e = two(); // moderate: limit at 70% on one unit, maxFronts 2
  const lim = [rec(e, 'h-a', 10), rec(e, 'h-b', 75)];
  const below = run({ kind: 'docs', parallelLive: 1 }, e, lim);
  assert.equal(below.decision.harness, 'h-a'); // h-b is cheaper but at limit
  assert.ok(reason(below, 'BRAKE_LIMIT'));
  const at = run({ kind: 'docs', parallelLive: 2 }, e, lim);
  assert.equal(at.decision.harness, 'h-a');
  assert.ok(has(at, 'BRAKE_LIMIT'));
  const both = run({ kind: 'docs', parallelLive: 1 }, e, [rec(e, 'h-a', 75), rec(e, 'h-b', 75)]);
  assert.equal(both.decision.harness, 'h-b'); // both at limit: the usual order
});

test('A22: every account removed by a front ceiling exits 11 wait with a decision carrying brake and no model', () => {
  const e = two();
  const r = run({ kind: 'docs', parallelLive: 1 }, e, [rec(e, 'h-a', 90), rec(e, 'h-b', 95)]);
  assert.equal(r.exit, 11);
  assert.equal(r.decision.brake.code, 'DECELERATE_FRONTS');
  assert.equal(r.decision.decelerate, null);
  assert.deepEqual([r.decision.model, r.decision.rung, r.decision.launch], [null, null, null]);
  assert.ok(Array.isArray(r.decision.quota) && r.decision.quota.length === 2);
  const lim = run({ kind: 'docs', parallelLive: 2 }, e, [rec(e, 'h-a', 75), rec(e, 'h-b', 80)]);
  assert.deepEqual([lim.exit, lim.decision.brake.code], [11, 'BRAKE_LIMIT']);
});

test('exit priority: catalog gap (13) and an unanswered billing (12) come before a brake (11)', () => {
  const e = two(undefined, [acct('h-a', 'subscription'), acct('h-b', 'unknown')]);
  const r = run({ kind: 'docs', parallelLive: 1 }, e, [rec(e, 'h-a', 95), rec(e, 'h-b', 10)]);
  assert.equal(r.exit, 12);
  const cat = catalog();
  for (const x of cat.rungs) if (x.class === 'standard') x.model = null;
  assert.equal(run({ kind: 'docs' }, two(), [], null, cat).exit, 13);
});

// ---- stale and unknown (017 §3.7 rules 3 and 5)

test('a stale reading is one band tighter: clear acts as limit, limit as minimum (never a stop)', () => {
  const e = two();
  const stale = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 20, { freshness: 'stale' })]);
  assert.equal(stale.decision.harness, 'h-a');
  assert.equal(stale.decision.quota.find((q) => q.harness === 'h-b').band, 'limit');
  assert.ok(reason(stale, 'STALE'));
  const staleLimit = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 75, { freshness: 'stale' })]);
  assert.equal(staleLimit.decision.quota.find((q) => q.harness === 'h-b').band, 'minimum');
  assert.equal(staleLimit.decision.harness, 'h-a');
  const alone = two(undefined, [acct('h-b', 'subscription')]);
  const s1 = run({ kind: 'docs' }, alone, [rec(alone, 'h-b', 75, { freshness: 'stale' })]);
  assert.deepEqual([s1.exit, s1.decision.class], [0, 'fast']);
});

test('unknown band acts as limit: never clear, never stop on absence of signal alone', () => {
  const e = two();
  const r = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', null)]);
  assert.equal(r.decision.harness, 'h-a'); // not treated as clear
  assert.equal(r.decision.quota.find((q) => q.harness === 'h-b').band, 'unknown');
  const alone = two(undefined, [acct('h-b', 'subscription')]);
  const a = run({ kind: 'docs' }, alone, [rec(alone, 'h-b', null)]);
  assert.equal(a.exit, 0); // not treated as stop
  const noRecord = run({ kind: 'docs' }, alone, []);
  assert.equal(noRecord.exit, 0);
  const fronts = run({ kind: 'docs', parallelLive: 2 }, alone, [rec(alone, 'h-b', null)]);
  assert.deepEqual([fronts.exit, fronts.decision.brake.code], [11, 'BRAKE_LIMIT']); // the limit brake's maxFronts applies
});

// ---- A24: the coordinator's account

test('A24: the coordinator account gets workers only while clear; LEADER_RESERVE otherwise', () => {
  const e = two({ leadership: { harness: 'h-b' } });
  const clear = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10)]);
  assert.equal(clear.decision.harness, 'h-b');
  const lim = run({ kind: 'docs' }, e, [rec(e, 'h-a', 80), rec(e, 'h-b', 75)]);
  assert.equal(lim.decision.harness, 'h-a');
  assert.ok(has(lim, 'LEADER_RESERVE'));
  const viaFlag = run({ kind: 'docs', coordinator: 'h-b' }, two(), [rec(e, 'h-a', 80), rec(e, 'h-b', 75)]);
  assert.equal(viaFlag.decision.harness, 'h-a');
});

test('A24: the coordinator account stays as the last candidate with warning LEADER_RESERVE_LAST', () => {
  const e = two({ leadership: { harness: 'h-a' } }, [acct('h-a', 'subscription')]);
  const r = run({ kind: 'docs' }, e, [rec(e, 'h-a', null)]); // one account, band unknown, no Agentistics
  assert.equal(r.exit, 0);
  assert.equal(r.decision.harness, 'h-a');
  assert.ok(reason(r, 'LEADER_RESERVE_LAST'));
  const tight = run({ kind: 'docs' }, e, [rec(e, 'h-a', 90)]);
  assert.equal(tight.exit, 0); // the band formerly stop decelerates (owner decision 2026-11-25)
  assert.ok(reason(tight, 'LEADER_RESERVE_LAST') && reason(tight, 'DECELERATE'));
  const blocked = run({ kind: 'docs' }, e, [rec(e, 'h-a', 40, { blocked: true })]);
  assert.deepEqual([blocked.exit, blocked.decision.brake.code], [11, 'BLOCKED']); // the provider's block: wait
});

test('A24: multimodel reserves every entry of policy.leadership.harnesses (harness or rung ids)', () => {
  const accounts = [acct('h-a', 'subscription'), acct('h-b', 'subscription'), acct('h-c', 'subscription')];
  const e = two({ leadership: { mode: 'multimodel', harnesses: ['h-b-strong-2', 'h-c'] } }, accounts);
  const r = run({ kind: 'hard-bug' }, e, [rec(e, 'h-a', 80), rec(e, 'h-b', 75), rec(e, 'h-c', 75)]);
  assert.equal(r.decision.harness, 'h-a');
  assert.ok(skipped(r).filter((s) => s.code === 'LEADER_RESERVE').length >= 2);
});

test('consult: the caller\'s first live Cortex is exempt from LEADER_RESERVE (CONSULT_RESERVE)', () => {
  const e = two({ leadership: { harness: 'h-a' } }, [acct('h-a', 'subscription')]);
  const r = run({ kind: 'hard-bug', consult: { trigger: 'T1' } }, e, [rec(e, 'h-a', 75)]);
  assert.equal(r.exit, 0);
  assert.ok(!has(r, 'LEADER_RESERVE') && !reason(r, 'LEADER_RESERVE_LAST'));
  assert.ok(reason(r, 'CONSULT_RESERVE'));
});

// ---- A23: mix

const MIX = { 'h-b': { targets: { light: 70, mid: 15, strong: 10, top: 5 }, tolerance: 5, window: 'month', measure: 'cost' } };
const share = (h, bucket, pct) => ({ schema: 'aipex/ledger-summary/1', mix: { [h]: { window: 'month', measure: 'cost', shares: { [bucket]: pct } } }, spend: {}, cortex: { live: 0, beyondFirst: 0 }, caveats: ['LEDGER_BLIND_SPOT'] });

test('A23: a bucket at 22% with target 15 and tolerance 5 moves the pick to another candidate', () => {
  const e = two({ mix: MIX });
  const recs = [rec(e, 'h-a', 10), rec(e, 'h-b', 10)];
  assert.equal(run({ kind: 'docs' }, e, recs, share('h-b', 'mid', 20)).decision.harness, 'h-b'); // inside tolerance
  const r = run({ kind: 'docs' }, e, recs, share('h-b', 'mid', 22));
  assert.equal(r.exit, 0);
  assert.equal(r.decision.harness, 'h-a');
  assert.ok(reason(r, 'MIX_OVER'));
});

test('A23: with no other candidate the over-mix pick asks at level 2 and notifies at level 3', () => {
  const e = two({ mix: MIX }, [acct('h-b', 'subscription')]); // moderate: subscription level 2
  const r = run({ kind: 'docs' }, e, [rec(e, 'h-b', 10)], share('h-b', 'mid', 22));
  assert.deepEqual([r.exit, r.decision.approval, r.decision.harness], [10, 'ask', 'h-b']);
  const l3 = two({ mix: MIX, permissiveness: { subscription: 3 } }, [acct('h-b', 'subscription')]);
  const n = run({ kind: 'docs' }, l3, [rec(l3, 'h-b', 10)], share('h-b', 'mid', 22));
  assert.deepEqual([n.exit, n.decision.approval], [0, 'notify']);
});

test('POOL_NO_MIX: a pool account without mix needs ask for every bucket but the cheapest', () => {
  const pool = [acct('h-b', 'api-company', { pool: true })];
  const e = two(undefined, pool);
  const mid = run({ kind: 'docs' }, e, [rec(e, 'h-b', 10)]);
  assert.deepEqual([mid.exit, mid.decision.approval], [10, 'ask']);
  assert.ok(reason(mid, 'POOL_NO_MIX'));
  const light = run({ kind: 'sweep' }, e, [rec(e, 'h-b', 10)]);
  assert.equal(light.exit, 0); // light is h-b's cheapest bucket
  const withMix = two({ mix: MIX }, pool);
  assert.equal(run({ kind: 'docs' }, withMix, [rec(withMix, 'h-b', 10)]).exit, 0);
});

// ---- pace, caps

test('PACE_DOWNSHIFT: an account ahead of pace takes the class one step down for kinds without silent or startsStrong', () => {
  const e = two();
  const r = run({ kind: 'docs' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10, { pace: 'over' })]);
  assert.equal(r.decision.rung, 'h-b-fast');
  assert.equal(r.decision.class, 'fast');
  assert.ok(reason(r, 'PACE_DOWNSHIFT'));
  const silent = run({ kind: 'spec-impl', signals: ['silent'] }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10, { pace: 'over' })]);
  assert.equal(silent.decision.class, 'reasoning');
  const strong = run({ kind: 'hard-bug' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10, { pace: 'over' })]);
  assert.equal(strong.decision.class, 'reasoning');
  const floor = run({ kind: 'sweep' }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10, { pace: 'over' })]);
  assert.equal(floor.decision.class, 'fast'); // floor fast
});

test('CAP_PARALLEL: parallelLive at caps.parallel.max (or withBrowser with --browser) exits 11', () => {
  const e = two();
  const r = run({ kind: 'docs', parallelLive: 3 }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10)]);
  assert.deepEqual([r.exit, r.decision.brake.code], [11, 'CAP_PARALLEL']);
  assert.equal(run({ kind: 'docs', parallelLive: 2 }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10)]).exit, 0);
  const b = two({ caps: { parallel: { withBrowser: 1 } } });
  assert.equal(run({ kind: 'docs', parallelLive: 1, browser: true }, b, [rec(b, 'h-a', 10), rec(b, 'h-b', 10)]).decision.brake.code, 'CAP_PARALLEL');
  assert.equal(run({ kind: 'docs', parallelLive: 1 }, b, [rec(b, 'h-a', 10), rec(b, 'h-b', 10)]).exit, 0);
  const c = run({ kind: 'hard-bug', parallelLive: 3, consult: { trigger: 'T1' } }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10)]);
  assert.equal(c.exit, 0); // the caller's first live Cortex is exempt
});

test('CAP_SPEND: a harness whose spend reached caps.spend is removed', () => {
  const e = two({ caps: { spend: { 'h-b': { dayPct: 20 } } } });
  const recs = [rec(e, 'h-a', 10), rec(e, 'h-b', 10)];
  const sum = (pct) => ({ schema: 'aipex/ledger-summary/1', mix: {}, spend: { 'h-b': { day: { pct } } }, cortex: { live: 0, beyondFirst: 0 }, caveats: ['LEDGER_BLIND_SPOT'] });
  assert.equal(run({ kind: 'docs' }, e, recs, sum(19)).decision.harness, 'h-b');
  const r = run({ kind: 'docs' }, e, recs, sum(20));
  assert.equal(r.decision.harness, 'h-a');
  assert.ok(has(r, 'CAP_SPEND'));
  assert.equal(run({ kind: 'docs' }, e, recs, { ...sum(0), spend: { 'h-b': { day: { pct: null } } } }).decision.harness, 'h-b'); // no denominator: never fires
});

// ---- properties

// Generated space, fixed seed (QA N3): 1 to 3 accounts of mixed billing, every kind, the three presets, leadership off,
// one harness or multimodel, parallelLive 0-4 with and without a browser, bands from no reading to blocked, stale
// readings, pace over, plan sizes 1 and 5, mix and spend caps fed through the ledger summary.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const KINDS = ['hard-bug', 'design', 'merge', 'spec-impl', 'polish', 'mechanical', 'docs', 'sweep', 'probe', 'qa', 'review'];
const HS = ['h-a', 'h-b', 'h-c'];
const MIXP = { 'h-b': { targets: { light: 40, mid: 30, strong: 20, top: 10 }, tolerance: 5, window: 'month', measure: 'cost' } };
const effCache = new Map();
function effOf(spec) {
  const k = JSON.stringify(spec);
  if (!effCache.has(k)) effCache.set(k, effective({ accounts: spec.accounts.map(([h, billing]) => acct(h, billing)), policy: spec.policy }));
  return effCache.get(k);
}
function genCase(R) {
  const pick = (xs) => xs[Math.floor(R() * xs.length)];
  const hs = HS.filter(() => R() < 0.6);
  if (!hs.length) hs.push(pick(HS));
  const accounts = hs.map((h) => [h, pick(['subscription', 'subscription', 'api-personal', 'local'])]);
  const lead = pick([null, 'one', 'multi']);
  const policy = { profile: 'balanced' }; // brakes only differ between presets (profile shifts move the class, not the brakes)
  if (lead === 'one') policy.leadership = { harness: pick(hs) };
  if (lead === 'multi') policy.leadership = { mode: 'multimodel', harnesses: hs.filter(() => R() < 0.5).concat(pick(hs)) };
  if (R() < 0.4) policy.mix = MIXP;
  if (R() < 0.3) policy.caps = { spend: { [pick(hs)]: { dayPct: 50 } } };
  const kind = pick(KINDS);
  const task = { kind, signals: R() < 0.2 && !['polish', 'mechanical'].includes(kind) ? ['silent'] : [], parallelLive: Math.floor(R() * 5), browser: R() < 0.2,
    ...(['qa', 'review'].includes(kind) ? { authorModel: 'model-x', authorHarness: 'h-x' } : {}) };
  const reading = hs.map((h) => ({ h, used: R() < 0.15 ? null : Math.floor(R() * 101), pace: R() < 0.2 ? 'over' : 'on', freshness: R() < 0.2 ? 'stale' : 'fresh', blocked: R() < 0.05, units: R() < 0.3 ? 5 : 1 }));
  const summary = { schema: 'aipex/ledger-summary/1', mix: { 'h-b': { shares: { light: Math.floor(R() * 60), mid: Math.floor(R() * 60), strong: Math.floor(R() * 40) } } },
    spend: Object.fromEntries(hs.map((h) => [h, { day: { pct: Math.floor(R() * 100) } }])), cortex: { live: 0, beyondFirst: Math.floor(R() * 2) }, caveats: ['LEDGER_BLIND_SPOT'] };
  return { accounts, policy, task, reading, summary, x: pick(hs) };
}
const recsOf = (e, reading) => reading.map((r) => rec(e, r.h, r.used, r));
const BRAKE = /^(DECELERATE_FRONTS|BLOCKED|BRAKE_LIMIT|CAP_SPEND|CAP_PARALLEL)$/;
/** The account of harness `h` is held back: removed by a brake or cap, by the coordinator reserve (`reserve`), or exit 11, 12 or 14. */
const held = (r, e, h, reserve) => [11, 12, 14].includes(r.exit) || skipped(r).some((s) => (s.account === idOf(e, h) || (!s.account && (s.harness === h || s.code === 'CAP_PARALLEL')))
  && (BRAKE.test(s.code) || (reserve && s.code === 'LEADER_RESERVE')));
const W = { none: 0, notify: 1, ask: 2, approver: 3 };
const CASES = 400;

test('property (generated, seed 20261124): adding usage never loosens a decision', () => {
  const R = rng(20261124);
  let checked = 0;
  for (let n = 0; n < CASES; n++) {
    const c = genCase(R);
    const e = effOf({ accounts: c.accounts, policy: { ...c.policy, preset: ['conservative', 'moderate', 'liberal'][n % 3] } });
    const before = c.reading;
    const i = before.findIndex((r) => r.h === c.x);
    const bump = { ...before[i] };
    const step = Math.floor(R() * 4);
    if (step === 0) bump.used = bump.used === null ? Math.floor(R() * 101) : Math.min(100, bump.used + 1 + Math.floor(R() * 30));
    else if (step === 1) bump.freshness = 'stale';
    else if (step === 2) bump.blocked = true;
    else bump.used = bump.used === null ? null : 100;
    if (bump.used === null && before[i].used !== null) continue;
    if (step === 0 && before[i].used === null) continue; // no reading to a reading is not "more usage"
    const after = before.map((r, j) => (j === i ? bump : r));
    const a = run(c.task, e, recsOf(e, before), c.summary);
    const b = run(c.task, e, recsOf(e, after), c.summary);
    const tag = `case ${n} ${JSON.stringify({ c: { ...c, summary: undefined }, bump })}`;
    assert.ok(!held(a, e, c.x, true) || held(b, e, c.x, true), `${tag}: ${c.x} came back with more usage`);
    assert.ok(![11, 14].includes(a.exit) || [11, 14].includes(b.exit), `${tag}: exit 11 or 14 lifted`);
    const xa = a.decision && a.decision.account === idOf(e, c.x);
    const xb = b.decision && b.decision.account === idOf(e, c.x);
    assert.ok(!xb || xa, `${tag}: ${c.x} picked only with more usage`);
    if (xa && xb && a.exit !== 11) assert.ok(W[b.decision.approval] >= W[a.decision.approval], `${tag}: lighter approval with more usage`);
    checked++;
  }
  assert.ok(checked > CASES / 2, `only ${checked} cases checked`);
});

test('property (generated, seed 20261124): a tighter preset never brakes later than a looser one', () => {
  const R = rng(20261124 ^ 0x5bd1e995);
  const order = ['conservative', 'moderate', 'liberal']; // tightest first
  let bites = 0;
  for (let n = 0; n < CASES; n++) {
    const c = genCase(R);
    const runs = order.map((preset) => { const e = effOf({ accounts: c.accounts, policy: { ...c.policy, preset } }); return { e, r: run(c.task, e, recsOf(e, c.reading), c.summary) }; });
    for (let k = 0; k + 1 < runs.length; k++) {
      const [t, l] = [runs[k], runs[k + 1]];
      const tag = `case ${n} ${order[k]} vs ${order[k + 1]} ${JSON.stringify({ ...c, summary: undefined })}`;
      for (const [h] of c.accounts) assert.ok(!held(l.r, l.e, h, false) || held(t.r, t.e, h, false), `${tag}: ${h} braked by the looser preset only`);
      assert.ok(![11, 14].includes(l.r.exit) || [11, 14].includes(t.r.exit), `${tag}: exit 11 or 14 under the looser preset only`);
      if (c.accounts.some(([h]) => held(t.r, t.e, h, false) && !held(l.r, l.e, h, false))) bites++;
    }
  }
  assert.ok(bites > 10, `the presets differ in only ${bites} cases`); // the space reaches the thresholds
});

test('property (generated, seed 20261125): no automatic brake stops: with no live front and no provider block, route never waits or stops', () => {
  const R = rng(20261125);
  let free = 0;
  let waits = 0;
  for (let n = 0; n < CASES; n++) {
    const c = genCase(R);
    delete c.policy.caps; // no owner spend cap
    const e = effOf({ accounts: c.accounts, policy: { ...c.policy, preset: ['conservative', 'moderate', 'liberal'][n % 3] } });
    const reading = c.reading.map((x) => ({ ...x, blocked: false, used: x.used === 100 ? 99 : x.used }));
    const r = run(c.task, e, recsOf(e, reading), c.summary);
    const tag = `case ${n} ${JSON.stringify({ ...c, summary: undefined })}`;
    assert.notEqual(r.exit, 14, tag);
    if (r.exit === 11) {
      waits++;
      assert.ok(['CAP_PARALLEL', 'DECELERATE_FRONTS', 'BRAKE_LIMIT'].includes(r.decision.brake.code), tag);
      assert.ok(r.decision.brake.parallelLive >= 1, `${tag}: waited with no live front`);
    }
    if ((c.task.parallelLive || 0) + c.summary.cortex.beyondFirst === 0) { free++; assert.notEqual(r.exit, 11, tag); }
    if (r.decision && r.decision.rung && r.decision.decelerate) assert.equal(r.decision.decelerate.class, r.decision.class, tag);
  }
  assert.ok(free > 20 && waits > 10, `free ${free}, waits ${waits}`);
});

test('determinism: the same inputs give the same F2 decision', () => {
  const e = two({ mix: MIX, leadership: { harness: 'h-a' } });
  const recs = [rec(e, 'h-a', 72), rec(e, 'h-b', 40, { pace: 'over' })];
  const a = run({ kind: 'docs', parallelLive: 1 }, e, recs, share('h-b', 'mid', 30));
  const b = run({ kind: 'docs', parallelLive: 1 }, e, [...recs].reverse(), share('h-b', 'mid', 30));
  assert.deepEqual(a, b);
});
