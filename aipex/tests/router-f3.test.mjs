// Spec 010 F3 (escalation ladder, QA on another model) in the pure router. Written before the code (slice 8).
// Invented harnesses, models and accounts; `previous` is what the shell reads from the ledger for `--prev <id>`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../scripts/lib/route-core.mjs';
import { NOW, catalog, effective, acct } from './fixtures/router/fixture.mjs';

const CLASSES = ['fast', 'standard', 'reasoning', 'frontier'];
const EFFORTS = ['low', 'medium', 'high', 'max'];
const T = (o) => ({ signals: [], ...o });
const run = (task, e, limits = [], cat = catalog()) => route(T(task), e, limits, cat, NOW, null);
const reason = (r, code) => ((r.decision || {}).reasons || []).some((x) => x.code === code);
const has = (r, code) => ((r.decision || r.error || {}).skipped || []).some((s) => s.code === code);
const prevOf = (d, step = 0, attempt = 1) => ({ id: 'r-prev', kind: d.kind, rung: d.rung, harness: d.harness, class: d.class, effort: d.effort, step, attempt });
const P = (rung, effort, step = 0, extra = {}) => {
  const r = catalog().rungs.find((x) => x.id === rung);
  return { id: 'r-prev', kind: 'docs', rung, harness: r.harness, class: r.class, effort, step, attempt: 1, ...extra };
};
const one = () => effective({ accounts: [acct('h-a', 'subscription')] });
const two = (policy) => effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')], policy });

/** A 017 record for the account of harness `h` with `used` percent in its 5h window. */
function rec(e, h, used) {
  const a = e.accounts.find((x) => x.harness === h);
  return {
    schema: 'aipex/usage-limit/1', harness: h, account: a.id, billing: a.billing, origin: 'manual', confidence: 'declared', observedAt: NOW,
    ageMinutes: 0, freshness: 'fresh', windows: [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used, cap: 100, usedPct: used, remainingPct: 100 - used, remaining: 100 - used, resetAt: null, pace: 'on' }],
    capacity: { units: 1, source: 'plan', plan: null }, binding: { window: '5h', remainingPct: 100 - used, remainingUnits: (100 - used) / 100 }, blocked: false,
    failure: null, fallbackFrom: [], caveats: [],
  };
}

// ---- A25

test('A25: qa-reject steps up exactly one pair (same rung, next effort) and counts the step', () => {
  const e = one();
  const base = run({ kind: 'docs' }, e);
  assert.deepEqual([base.exit, base.decision.rung, base.decision.effort], [0, 'h-a-mid', 'medium']);
  const r = run({ kind: 'docs', lastFailure: 'qa-reject', previous: prevOf(base.decision) }, e);
  assert.equal(r.exit, 0);
  assert.deepEqual([r.decision.rung, r.decision.effort, r.decision.escalation.step], ['h-a-mid', 'high', 1]);
  assert.ok(reason(r, 'ESCALATED'));
  const r2 = run({ kind: 'docs', lastFailure: 'qa-reject', previous: prevOf(r.decision, 1) }, e);
  assert.deepEqual([r2.decision.rung, r2.decision.effort, r2.decision.escalation.step], ['h-a-strong', 'low', 2]);
});

test('A25: wrong-scope does not step and says REWRITE_BRIEF', () => {
  const r = run({ kind: 'docs', lastFailure: 'wrong-scope', previous: P('h-a-mid', 'high', 1) }, one());
  assert.equal(r.exit, 0);
  assert.deepEqual([r.decision.rung, r.decision.effort, r.decision.escalation.step], ['h-a-mid', 'high', 1]);
  assert.ok(reason(r, 'REWRITE_BRIEF'));
  assert.ok(!reason(r, 'ESCALATED'));
});

test('A25: the step after maxStepsUp exits 10 ESCALATION_EXHAUSTED with the proposed next and the method rule', () => {
  const e = one(); // moderate: maxStepsUp 2
  const r = run({ kind: 'docs', lastFailure: 'qa-reject', previous: P('h-a-strong', 'low', 2) }, e);
  assert.equal(r.exit, 10);
  const d = r.decision;
  assert.ok(reason(r, 'ESCALATION_EXHAUSTED'));
  assert.equal(d.needsApproval, true);
  assert.ok(['ask', 'approver'].includes(d.approval));
  assert.deepEqual([d.rung, d.effort], ['h-a-strong', 'medium']);
  assert.deepEqual(d.next && [d.next.rung, d.next.effort], ['h-a-strong', 'medium']);
  assert.match(d.escalation.rule_en, /two attempts/i);
  assert.match(d.escalation.rule_pt, /duas tentativas/i);
  // the chain from the floor: two steps, then exhausted
  let prev = run({ kind: 'docs' }, e).decision;
  const exits = [];
  for (let i = 0; i < 3; i++) {
    const x = run({ kind: 'docs', lastFailure: 'qa-reject', previous: prevOf(prev, prev.escalation ? prev.escalation.step : 0) }, e);
    exits.push(x.exit);
    prev = x.decision;
  }
  assert.deepEqual(exits, [0, 0, 10]);
});

// ---- A26

test('A26: a qa route never returns the author model or family', () => {
  const e = two();
  for (const [model, harness] of [['model-b-mid', 'h-b'], ['model-b-6', 'h-b'], ['model-a-mid', 'h-a']]) {
    for (const signals of [[], ['silent']]) {
      const r = run({ kind: 'qa', signals, authorModel: model, authorHarness: harness }, e);
      assert.equal(r.exit, 0);
      assert.notEqual(r.decision.harness, harness, `${model} ${signals}`); // every rung of the author's harness shares the family
    }
  }
});

test('A26: with no other model a qa or review route exits 13 QA_NO_OTHER_MODEL, never a same-model QA', () => {
  const r = run({ kind: 'qa', authorModel: 'model-a-mid', authorHarness: 'h-a' }, one());
  assert.equal(r.exit, 13);
  assert.equal(r.error.id, 'QA_NO_OTHER_MODEL');
  assert.ok(has(r, 'SAME_MODEL'));
  const cat = catalog();
  cat.rungs.find((x) => x.id === 'h-b-mid').family = 'fam-a';
  const rv = run({ kind: 'review', authorModel: 'model-a-mid', authorHarness: 'h-a' }, two(), [], cat);
  assert.deepEqual([rv.exit, rv.error.id], [13, 'QA_NO_OTHER_MODEL']);
  // a qa route that escalates still never lands on the author's family
  const up = run({ kind: 'qa', authorModel: 'model-a-mid', authorHarness: 'h-a', lastFailure: 'self-report-stuck', previous: P('h-b-mid', 'high', 0, { kind: 'qa' }) }, two());
  assert.ok([0, 10].includes(up.exit));
  assert.equal(up.decision.harness, 'h-b');
});

// ---- Properties over a generated space, fixed seed

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (R, list) => list[Math.floor(R() * list.length)];
const subset = (R, list, p = 0.3) => list.filter(() => R() < p);
const CASES = 400;
const WRITING = ['hard-bug', 'design', 'merge', 'spec-impl', 'polish', 'mechanical', 'docs', 'sweep', 'probe'];
const EVENTS = [undefined, 'qa-reject', 'self-report-stuck', 'tests-red-after-fix', 'wrong-scope', 'rate-limited'];
const UP = new Set(['qa-reject', 'self-report-stuck', 'tests-red-after-fix']);
const BASES = {};
const baseOf = (key, accounts) => { if (!BASES[key]) BASES[key] = effective({ accounts }); return JSON.parse(JSON.stringify(BASES[key])); };
const ACCOUNT_SETS = {
  a: [acct('h-a', 'subscription')],
  ab: [acct('h-a', 'subscription'), acct('h-b', 'subscription')],
  abc: [acct('h-a', 'subscription'), acct('h-b', 'subscription'), acct('h-c', 'subscription')],
  mixed: [acct('h-a', 'api-personal'), acct('h-b', 'api-company'), acct('h-c', 'local')],
};
const keyOf = (cat, rung, effort) => {
  const r = cat.rungs.find((x) => x.id === rung);
  return [CLASSES.indexOf(r.class), r.capability || 0, effort ? EFFORTS.indexOf(effort) : -1];
};
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** A generated world: accounts, families, efforts, gates, neverUse, escalation and preference keys. */
function world(R) {
  const set = pick(R, Object.keys(ACCOUNT_SETS));
  const e = baseOf(set, ACCOUNT_SETS[set]);
  const cat = catalog();
  const fams = ['fam-a', 'fam-b', 'fam-c', 'fam-x', undefined];
  for (const r of cat.rungs) {
    if (R() < 0.25) { const f = pick(R, fams); if (f) r.family = f; else delete r.family; }
    if (R() < 0.2) r.efforts = subset(R, EFFORTS, 0.6).filter((x) => x !== 'max' || r.class === 'frontier');
    if (!r.efforts || !r.efforts.length) r.efforts = ['medium'];
  }
  const ids = cat.rungs.map((r) => r.id);
  e.policy.gates.human = subset(R, ids, 0.15);
  e.policy.neverUse = subset(R, ids, 0.1);
  e.policy.escalation = { afterFailures: 1 + Math.floor(R() * 3), maxStepsUp: Math.floor(R() * 6), preferCrossHarness: R() < 0.5 };
  e.policy.qa.preferDifferentHarness = R() < 0.5;
  e.policy.qa.depth = pick(R, ['silent', 'risk', 'all-non-visual']);
  const hs = ['h-a', 'h-b', 'h-c'];
  e.policy.harnesses.prefer = { bulk: subset(R, hs, 0.5), heavy: subset(R, hs, 0.5), qa: subset(R, hs, 0.5) };
  return { e, cat };
}

test('property (generated, seed 20261125): QA never runs on the author model or family, also when escalated or suggested', () => {
  const R = rng(20261125);
  let checked = 0;
  for (let n = 0; n < CASES; n++) {
    const { e, cat } = world(R);
    const author = pick(R, cat.rungs.filter((r) => r.model));
    const fams = new Set(cat.rungs.filter((r) => r.model === author.model && r.family).map((r) => r.family));
    const bad = (d) => d && d.model && (d.model === author.model || fams.has((cat.rungs.find((r) => r.id === d.rung) || {}).family));
    const kind = pick(R, ['qa', 'review']);
    const task = { kind, signals: R() < 0.3 ? ['silent'] : [], authorModel: author.model, authorHarness: author.harness };
    const base = run(task, e, [], cat);
    if (base.exit === 13 && base.error.id === 'QA_NO_OTHER_MODEL') { checked++; continue; }
    if (base.decision) { assert.ok(!bad(base.decision), `case ${n}`); checked++; }
    if (![0, 10].includes(base.exit) || !base.decision.rung) continue;
    const ev = pick(R, EVENTS);
    const up = run({ ...task, lastFailure: ev, attempt: 1 + Math.floor(R() * 4), previous: prevOf(base.decision, Math.floor(R() * 3)) }, e, [], cat);
    if (up.decision) { assert.ok(!bad(up.decision), `case ${n} ${ev}`); assert.ok(!bad(up.decision.next), `case ${n} next`); }
    // the QA suggested for a writing decision never shares the dev's model or family
    const w = run({ kind: pick(R, WRITING), signals: R() < 0.5 ? ['silent', 'decided'] : ['decided'] }, e, [], cat);
    const s = w.decision && w.decision.qa.suggested;
    if (s && s.model) {
      const devFams = new Set(cat.rungs.filter((r) => r.model === w.decision.model && r.family).map((r) => r.family));
      assert.notEqual(s.model, w.decision.model, `case ${n} suggested`);
      assert.ok(!devFams.has((cat.rungs.find((r) => r.id === s.rung) || {}).family), `case ${n} suggested family`);
    }
  }
  assert.ok(checked > CASES / 2, `checked ${checked}`);
});

test('property (generated, seed 20261126): every up step is monotone up and passes over no available pair; rate-limited never goes up', () => {
  const R = rng(20261126);
  let ups = 0;
  let rl = 0;
  for (let n = 0; n < CASES; n++) {
    const { e, cat } = world(R);
    const kind = pick(R, WRITING);
    const signals = R() < 0.3 ? ['silent'] : [];
    const base = run({ kind, signals }, e, [], cat);
    if (![0, 10].includes(base.exit) || !base.decision.rung) continue;
    const step = Math.floor(R() * 3);
    const prev = prevOf(base.decision, step);
    const pk = keyOf(cat, prev.rung, prev.effort);
    const ev = pick(R, EVENTS);
    const attempt = 1 + Math.floor(R() * 4);
    const r = run({ kind, signals, lastFailure: ev, attempt, previous: prev }, e, [], cat);
    const goesUp = UP.has(ev) || (!ev && attempt >= e.policy.escalation.afterFailures + 1);
    const d = r.decision;
    if (goesUp && d && d.rung && [0, 10].includes(r.exit)) {
      ups++;
      const rk = keyOf(cat, d.rung, d.effort);
      assert.ok(cmp(rk, pk) > 0, `case ${n}: ${prev.rung}/${prev.effort} -> ${d.rung}/${d.effort}`);
      // no pair of the landing harness strictly between was available: a gated one would have been taken (exit 10)
      // the floor the decision reports: the kind's class and effort (silent for tests-red-after-fix)
      const floor = d.escalation.floor;
      // reading kinds have no silent variant (010 §3.3)
      if (ev === 'tests-red-after-fix' && !['sweep', 'probe'].includes(kind)) assert.ok(CLASSES.indexOf(floor.class) >= 1, `case ${n} silent floor`);
      const fc = CLASSES.indexOf(floor.class);
      const harness = cat.harnesses[d.harness];
      const noEffort = harness.launch.effort.how === 'none';
      for (const q of cat.rungs.filter((x) => x.harness === d.harness && x.model && x.class && !x.retired)) {
        for (const eff of noEffort ? [null] : q.efforts) {
          const qk = keyOf(cat, q.id, eff);
          if (cmp(qk, pk) <= 0 || cmp(qk, rk) >= 0 || qk[0] < fc) continue;
          if (qk[0] === fc && eff && EFFORTS.indexOf(eff) < EFFORTS.indexOf(floor.effort)) continue; // below the floor effort
          assert.ok(e.policy.neverUse.includes(q.id), `case ${n}: passed over ${q.id}/${eff} on the way to ${d.rung}/${d.effort}`);
        }
      }
      if (!reason(r, 'ESCALATION_EXHAUSTED')) assert.equal(d.escalation.step, step + 1, `case ${n} step`);
      else assert.ok(step >= e.policy.escalation.maxStepsUp || !d.rung, `case ${n} exhausted early`);
    }
    if (ev === 'rate-limited' && d && d.rung && [0, 10].includes(r.exit)) {
      rl++;
      assert.notEqual(d.harness, prev.harness, `case ${n}`);
      assert.equal(d.class, prev.class, `case ${n}`);
      if (d.effort && prev.effort) assert.ok(EFFORTS.indexOf(d.effort) <= EFFORTS.indexOf(prev.effort), `case ${n} effort up`);
      assert.equal(d.escalation.step, step);
    }
    if (ev === 'wrong-scope' && d && d.rung && r.exit === 0 && !['mechanical', 'sweep'].includes(kind)) {
      assert.deepEqual([d.rung, d.effort], [prev.rung, prev.effort], `case ${n}`);
    }
  }
  assert.ok(ups > 50 && rl > 5, `ups ${ups} rate-limited ${rl}`);
});

test('property (generated, seed 20261127): a step never skips ask or approver: a gated next pair exits 10 instead of being passed over', () => {
  const R = rng(20261127);
  let gated = 0;
  for (let n = 0; n < CASES; n++) {
    const { e, cat } = world(R);
    e.policy.escalation.maxStepsUp = 9;
    const kind = pick(R, WRITING);
    const base = run({ kind }, e, [], cat);
    if (![0, 10].includes(base.exit) || !base.decision.rung) continue;
    const prev = prevOf(base.decision, 0);
    const r = run({ kind, lastFailure: 'qa-reject', previous: prev }, e, [], cat);
    if (!r.decision || !r.decision.rung) continue;
    const gate = e.policy.gates.human.includes(r.decision.rung);
    if (gate) { gated++; assert.equal(r.exit, 10, `case ${n}`); assert.ok(['ask', 'approver'].includes(r.decision.approval)); }
  }
  assert.ok(gated > 10, `gated ${gated}`);
});

test('property (generated, seed 20261128): the ladder always terminates; at most maxStepsUp steps without the owner', () => {
  const R = rng(20261128);
  for (let n = 0; n < CASES / 2; n++) {
    const { e, cat } = world(R);
    const kind = pick(R, [...WRITING, 'qa']);
    const authorId = pick(R, ['h-a-mid', 'h-b-mid', 'h-c-strong']);
    const author = cat.rungs.find((r) => r.id === authorId);
    const task = { kind, ...(kind === 'qa' ? { authorModel: author.model, authorHarness: author.harness } : {}) };
    let d = run(task, e, [], cat).decision;
    if (!d || !d.rung) continue;
    let free = 0;
    let i = 0;
    for (; i < 60; i++) {
      const r = run({ ...task, lastFailure: pick(R, ['qa-reject', 'self-report-stuck', 'tests-red-after-fix']), previous: prevOf(d, d.escalation ? d.escalation.step : 0) }, e, [], cat);
      if (!r.decision || !r.decision.rung || ![0, 10].includes(r.exit)) break;
      if (reason(r, 'ESCALATION_EXHAUSTED')) { if (!r.decision.next) break; } else free++;
      d = r.decision; // the owner approved the proposed step, or it ran
    }
    assert.ok(i < 60, `case ${n} never ended`);
    assert.ok(free <= e.policy.escalation.maxStepsUp, `case ${n}: ${free} steps without the owner, max ${e.policy.escalation.maxStepsUp}`);
  }
});

// ---- The other ladder rows (010 §6.1)

test('tests-red-after-fix steps up once and the unit becomes silent (class floor, QA required)', () => {
  const r = run({ kind: 'mechanical', lastFailure: 'tests-red-after-fix', previous: P('h-a-fast', 'medium', 0, { kind: 'mechanical' }) }, one());
  assert.equal(r.exit, 0);
  assert.deepEqual([r.decision.class, r.decision.rung, r.decision.effort], ['standard', 'h-a-mid', 'medium']);
  assert.equal(r.decision.qa.required, true);
  assert.ok(reason(r, 'SILENT_FLOOR') || reason(r, 'ESCALATED'));
});

test('no named event: below afterFailures + 1 the same pair again; at it, one step up', () => {
  const e = one(); // afterFailures 2
  const same = run({ kind: 'docs', attempt: 2, previous: P('h-a-mid', 'medium') }, e);
  assert.deepEqual([same.decision.rung, same.decision.effort, same.decision.escalation.step], ['h-a-mid', 'medium', 0]);
  const up = run({ kind: 'docs', attempt: 3, previous: P('h-a-mid', 'medium') }, e);
  assert.deepEqual([up.decision.rung, up.decision.effort, up.decision.escalation.step], ['h-a-mid', 'high', 1]);
  // without previous, the start is the section 3 pick
  const fresh = run({ kind: 'docs', attempt: 3 }, e);
  assert.deepEqual([fresh.decision.rung, fresh.decision.effort, fresh.decision.escalation.step], ['h-a-mid', 'high', 1]);
});

test('rate-limited: the same class and effort on another harness, never up; alone it has nowhere to go', () => {
  const r = run({ kind: 'hard-bug', lastFailure: 'rate-limited', previous: P('h-a-strong', 'medium', 1, { kind: 'hard-bug' }) }, two());
  assert.equal(r.exit, 0);
  assert.deepEqual([r.decision.harness, r.decision.class, r.decision.effort, r.decision.escalation.step], ['h-b', 'reasoning', 'medium', 1]);
  assert.ok(has(r, 'RATE_LIMITED'));
  const alone = run({ kind: 'hard-bug', lastFailure: 'rate-limited', previous: P('h-a-strong', 'medium', 1, { kind: 'hard-bug' }) }, one());
  assert.equal(alone.exit, 13);
});

test('mechanical and sweep: a corrected brief goes back to the kind floor', () => {
  for (const [kind, rung] of [['mechanical', 'h-a-fast'], ['sweep', 'h-a-fast']]) {
    const base = run({ kind }, one()).decision;
    const r = run({ kind, lastFailure: 'wrong-scope', previous: P('h-a-mid', 'high', 2, { kind }) }, one());
    assert.equal(r.exit, 0);
    assert.deepEqual([r.decision.rung, r.decision.effort, r.decision.escalation.step], [rung, base.effort, 0]);
    assert.ok(reason(r, 'REWRITE_BRIEF') && reason(r, 'BACK_TO_FLOOR'));
  }
});

test('preferCrossHarness: a preferred harness whose step is clear is taken first (CROSS_HARNESS_STEP); not clear, the same harness steps', () => {
  const policy = { harnesses: { prefer: { bulk: ['h-b'] } } };
  const e = two(policy);
  const prev = P('h-a-mid', 'high');
  const clear = run({ kind: 'docs', lastFailure: 'qa-reject', previous: prev }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 10)]);
  assert.deepEqual([clear.decision.harness, clear.decision.rung, clear.decision.effort], ['h-b', 'h-b-strong-1', 'low']);
  assert.ok(reason(clear, 'CROSS_HARNESS_STEP'));
  const limit = run({ kind: 'docs', lastFailure: 'qa-reject', previous: prev }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 75)]);
  assert.deepEqual([limit.decision.harness, limit.decision.rung], ['h-a', 'h-a-strong']);
  const off = two({ ...policy, escalation: { preferCrossHarness: false } });
  const same = run({ kind: 'docs', lastFailure: 'qa-reject', previous: prev }, off, [rec(off, 'h-a', 10), rec(off, 'h-b', 10)]);
  assert.equal(same.decision.harness, 'h-a');
});

test('a step on a tight account decelerates (one front) instead of stopping, or crosses to a clear preferred harness', () => {
  const e = two({ escalation: { preferCrossHarness: false } });
  const prev = P('h-b-mid', 'high');
  const r = run({ kind: 'docs', lastFailure: 'qa-reject', previous: prev }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 95)]);
  assert.equal(r.exit, 0); // owner decision 2026-11-25: the band formerly stop runs at the minimum shape
  assert.equal(r.decision.harness, 'h-b');
  assert.ok(reason(r, 'DECELERATE') && reason(r, 'ESCALATED'));
  assert.ok(!reason(r, 'DECELERATE_CLASS')); // a ladder pair never shifts down
  const busy = run({ kind: 'docs', lastFailure: 'qa-reject', previous: prev, parallelLive: 1 }, e, [rec(e, 'h-a', 10), rec(e, 'h-b', 95)]);
  assert.deepEqual([busy.exit, busy.decision.rung, busy.decision.brake.code], [11, null, 'DECELERATE_FRONTS']);
  const x = two({ harnesses: { prefer: { bulk: ['h-a'] } } });
  const c = run({ kind: 'docs', lastFailure: 'qa-reject', previous: prev }, x, [rec(x, 'h-a', 10), rec(x, 'h-b', 95)]);
  assert.equal(c.decision.harness, 'h-a');
  assert.ok(reason(c, 'CROSS_HARNESS_STEP'));
});

test('a gated rung on the way is taken with exit 10; a neverUse rung is passed over', () => {
  const g = effective({ accounts: [acct('h-a', 'subscription')], policy: { gates: { human: ['h-a-strong'] } } });
  const r = run({ kind: 'docs', lastFailure: 'qa-reject', previous: P('h-a-mid', 'high') }, g);
  assert.deepEqual([r.exit, r.decision.rung, r.decision.approval], [10, 'h-a-strong', 'ask']);
  const nu = effective({ accounts: [acct('h-a', 'subscription')], policy: { neverUse: ['h-a-strong'] } });
  const s = run({ kind: 'docs', lastFailure: 'qa-reject', previous: P('h-a-mid', 'high') }, nu);
  assert.equal(s.decision.rung, 'h-a-top');
  assert.equal(s.exit, 10); // frontier on a subscription without a band asks (010 §3.7)
});

test('next: the step an up event would take; null when exhausted or at the top of the ladder', () => {
  const e = one();
  const d = run({ kind: 'docs' }, e).decision;
  assert.deepEqual(d.next && [d.next.harness, d.next.rung, d.next.effort, d.next.class], ['h-a', 'h-a-mid', 'high', 'standard']);
  const atMax = run({ kind: 'docs', lastFailure: 'qa-reject', previous: P('h-a-mid', 'high', 1) }, e).decision;
  assert.equal(atMax.escalation.step, 2);
  assert.equal(atMax.next, null);
  const top = run({ kind: 'docs', lastFailure: 'wrong-scope', previous: P('h-a-top', 'max', 0) }, e);
  assert.equal(top.decision.next, null);
  const over = run({ kind: 'docs', lastFailure: 'qa-reject', previous: P('h-a-top', 'max', 0) }, e);
  assert.equal(over.exit, 10);
  assert.ok(reason(over, 'ESCALATION_EXHAUSTED'));
  assert.deepEqual([over.decision.rung, over.decision.next, over.decision.approval], [null, null, null]);
});

test('unknown lastFailure, attempt below 1 or a previous without rung exit 2', () => {
  assert.equal(run({ kind: 'docs', lastFailure: 'boom' }, one()).exit, 2);
  assert.equal(run({ kind: 'docs', attempt: 0 }, one()).exit, 2);
  assert.equal(run({ kind: 'docs', lastFailure: 'qa-reject', previous: { id: 'x', rung: null } }, one()).exit, 2);
});

// ---- QA (010 §6.2)

test('qa.preferDifferentHarness orders the author harness last; off, the cheaper author harness wins', () => {
  const cat = catalog();
  cat.rungs.find((x) => x.id === 'h-b-fast').family = 'fam-bf';
  const task = { kind: 'qa', authorModel: 'model-b-fast', authorHarness: 'h-b' };
  const on = run(task, two(), [], cat);
  assert.equal(on.decision.rung, 'h-a-mid');
  assert.ok(reason(on, 'QA_OTHER_HARNESS'));
  const off = run(task, two({ qa: { preferDifferentHarness: false } }), [], cat);
  assert.equal(off.decision.rung, 'h-b-mid');
});

test('qa.suggested: filled with the qa route for the dev model as author when qa.depth requires QA; null otherwise', () => {
  const r = run({ kind: 'spec-impl', signals: ['silent'] }, two());
  const d = r.decision;
  assert.equal(d.qa.required, true);
  assert.equal(d.rung, 'h-b-strong-1');
  assert.deepEqual([d.qa.suggested.exit, d.qa.suggested.harness, d.qa.suggested.rung, d.qa.suggested.class], [0, 'h-a', 'h-a-strong', 'reasoning']);
  assert.equal(run({ kind: 'docs' }, two()).decision.qa.suggested, null);
  const sil = run({ kind: 'design' }, two({ qa: { depth: 'silent' } })).decision;
  assert.deepEqual([sil.qa.required, sil.qa.suggested], [false, null]);
  const all = run({ kind: 'merge' }, two({ qa: { depth: 'all-non-visual' } })).decision;
  assert.equal(all.qa.required, true);
  assert.equal(all.qa.suggested.harness, 'h-a');
  const alone = run({ kind: 'spec-impl', signals: ['silent'] }, one()).decision;
  assert.deepEqual(alone.qa.suggested, { exit: 13, code: 'QA_NO_OTHER_MODEL' });
});
