// Spec 010 F1 pure router (`scripts/lib/route-core.mjs`) and Spec 023 §3.4 consult rules.
// Invented harnesses, models and accounts only; no file, env or clock inside `route`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { route, classify, approvalOf, catalogGaps } from '../scripts/lib/route-core.mjs';
import { NOW, catalog, effective, acct } from './fixtures/router/fixture.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = (o) => ({ signals: [], ...o });
const run = (task, eff = effective(), cat = catalog(), now = NOW, limits = []) => route(T(task), eff, limits, cat, now);
const codes = (d) => d.skipped.map((s) => s.code);

// ---- A4, A5 and usage errors

test('A4: each classification row is reached by one signal set and named in matchedRule', () => {
  const rows = [
    [['unknownCause'], null, 'hard-bug', 'signals#1'],
    [['conflict'], null, 'merge', 'signals#2'],
    [['readOnly'], null, 'sweep', 'signals#3'],
    [['reversible'], null, 'design', 'signals#4'],
    [['visualOnly', 'decided'], null, 'polish', 'signals#5'],
    [['decided', 'silent'], null, 'spec-impl', 'signals#6'],
    [['decided', 'reversible'], 'small', 'mechanical', 'signals#7'],
    [['decided'], null, 'spec-impl', 'signals#8'],
  ];
  for (const [signals, size, kind, rule] of rows) {
    const c = classify({ signals, size });
    assert.equal(c.kind, kind, signals.join(','));
    assert.ok(c.matchedRule.startsWith(`${rule} `), c.matchedRule);
  }
  assert.equal(classify({ signals: ['conflict'] }).silent, true);
  assert.equal(classify({ signals: ['decided', 'silent'] }).silent, true);
  assert.equal(classify({ signals: ['decided'] }).silent, false);
});

test('A5 and usage: lead, no kind or signals, unknown kind or signal, QA without author, short reason exit 2', () => {
  assert.deepEqual([run({ kind: 'lead' }).exit, run({ kind: 'lead' }).error.id], [2, 'LEADERSHIP_NOT_ROUTED']);
  assert.equal(run({}).exit, 2);
  assert.equal(run({ kind: 'nope' }).error.id, 'KIND_UNKNOWN');
  assert.equal(run({ signals: ['loud'] }).error.id, 'SIGNAL_UNKNOWN');
  assert.equal(run({ kind: 'qa' }).error.id, 'AUTHOR_REQUIRED');
  assert.equal(run({ kind: 'review', authorModel: 'model-x' }).error.id, 'AUTHOR_REQUIRED');
  assert.equal(run({ kind: 'docs', reason: 'too short' }).error.id, 'REASON_SHORT');
});

test('an effective object of another version exits 8 EFFECTIVE_VERSION', () => {
  const e = effective();
  e.schema = 'aipex/effective/2';
  const r = run({ kind: 'docs' }, e);
  assert.deepEqual([r.exit, r.error.id], [8, 'EFFECTIVE_VERSION']);
});

// ---- A2, A3: class and effort

test('A2: every kind returns its class and effort under balanced with one account', () => {
  const want = {
    'hard-bug': ['reasoning', 'high'], design: ['reasoning', 'high'], merge: ['standard', 'medium'], 'spec-impl': ['standard', 'medium'],
    polish: ['standard', 'low'], mechanical: ['fast', 'medium'], docs: ['standard', 'medium'], sweep: ['fast', 'low'],
    probe: ['fast', 'medium'], qa: ['standard', 'medium'], review: ['standard', 'medium'],
  };
  for (const [kind, [cls, effort]] of Object.entries(want)) {
    const r = run({ kind, authorModel: 'model-x', authorHarness: 'h-x' });
    assert.equal(r.exit, 0, kind);
    assert.deepEqual([r.decision.kind, r.decision.class, r.decision.effort], [kind, cls, effort], kind);
    assert.equal(r.decision.harness, 'h-a');
  }
});

test('A3: frugal lowers docs and never lowers hard-bug, design or spec-impl --signals silent', () => {
  const e = effective({ policy: { profile: 'frugal' } });
  const pick = (task) => { const d = run(task, e).decision; return [d.class, d.effort]; };
  assert.deepEqual(pick({ kind: 'docs' }), ['fast', 'low']);
  assert.deepEqual(pick({ kind: 'hard-bug' }), ['reasoning', 'high']);
  assert.deepEqual(pick({ kind: 'design' }), ['reasoning', 'high']);
  assert.deepEqual(pick({ kind: 'spec-impl', signals: ['silent'] }), ['reasoning', 'medium']);
  assert.ok(run({ kind: 'docs' }, e).decision.reasons.some((x) => x.code === 'PROFILE_SHIFT'));
});

test('pipeline: kinds override, silent floor, max-quality raises protected effort capped at high', () => {
  const o = effective({ policy: { kinds: { mechanical: { class: 'fast', effort: 'low' } } } });
  assert.deepEqual([run({ kind: 'mechanical' }, o).decision.class, run({ kind: 'mechanical' }, o).decision.effort], ['fast', 'low']);
  const d = run({ kind: 'mechanical', signals: ['silent'] }).decision;
  assert.deepEqual([d.class, d.effort, d.qa.required], ['standard', 'medium', true]);
  assert.ok(d.reasons.some((x) => x.code === 'SILENT_FLOOR'));
  const mq = effective({ policy: { profile: 'max-quality' } });
  assert.deepEqual([run({ kind: 'spec-impl', signals: ['silent'] }, mq).decision.effort, run({ kind: 'hard-bug' }, mq).decision.effort], ['high', 'high']);
  assert.equal(run({ kind: 'docs' }, mq).decision.effort, 'medium');
  assert.equal(run({ kind: 'polish', signals: ['silent'] }).decision.kind, 'spec-impl'); // polish has no silent variant
});

test('qa.required follows policy.qa.depth, not the kind column alone', () => {
  assert.equal(run({ kind: 'spec-impl' }).decision.qa.required, false); // risk: not silent
  assert.equal(run({ kind: 'design' }).decision.qa.required, true);
  const all = effective({ policy: { qa: { depth: 'all-non-visual' } } });
  assert.equal(run({ kind: 'spec-impl' }, all).decision.qa.required, true);
  assert.equal(run({ kind: 'polish' }, all).decision.qa.required, false);
  const d = run({ kind: 'design' }).decision;
  assert.deepEqual(d.qa.mustDiffer, { models: ['model-a-strong'], families: ['fam-a'] });
  assert.deepEqual(d.qa.suggested, { exit: 13, code: 'QA_NO_OTHER_MODEL' }); // F3 (010 §6.2): one account, one family
});

// ---- A1: never a decision without a model

test('A1: a needed rung with model null exits 13 CATALOG_GAP; no exit-0 decision has a null model', () => {
  const e = effective({ accounts: [acct('h-c', 'subscription')] });
  const r = run({ kind: 'docs' }, e);
  assert.deepEqual([r.exit, r.error.id], [13, 'CATALOG_GAP']);
  assert.ok(r.error.skipped.some((s) => s.code === 'MODEL_NULL'));
  const restricted = run({ kind: 'docs', rung: 'h-c-mid' }, effective({ accounts: [acct('h-a', 'subscription'), acct('h-c', 'subscription')] }));
  assert.equal(restricted.exit, 13);
  // property: across kinds, billings and catalogs with gaps, exit 0 always names a model
  const kinds = ['hard-bug', 'design', 'merge', 'spec-impl', 'polish', 'mechanical', 'docs', 'sweep', 'probe', 'qa', 'review'];
  const billings = ['subscription', 'api-personal', 'api-company', 'free', 'local', 'unknown'];
  for (const b of billings) for (const gap of [null, 'h-a-mid', 'h-a-strong', 'h-b-fast']) {
    const cat = catalog();
    if (gap) cat.rungs.find((x) => x.id === gap).model = null;
    const e2 = effective({ accounts: [acct('h-a', b), acct('h-b', 'subscription'), acct('h-c', b)] });
    for (const kind of kinds) for (const signals of [[], ['silent']]) {
      const out = route(T({ kind, signals, authorModel: 'model-x', authorHarness: 'h-x' }), e2, [], cat, NOW);
      if (out.exit === 0 || out.exit === 10) assert.equal(typeof out.decision.model, 'string', `${b} ${gap} ${kind}`);
    }
  }
});

test('catalogGaps names each class used by a kind with no rung that has a model on a profiled, enabled harness', () => {
  assert.deepEqual(catalogGaps(effective({ accounts: [acct('h-c', 'subscription')] }), catalog()).map((g) => g.class), ['fast', 'standard']);
  assert.deepEqual(catalogGaps(effective(), catalog()), []);
  assert.deepEqual(catalogGaps(effective({ accounts: [] }), catalog()), []);
});

// ---- candidates and order

test('A6: the cheaper of h-b-strong-1 and h-b-strong-2 swaps between 2026-11-30 and 2026-12-01', () => {
  const e = effective({ accounts: [acct('h-b', 'subscription')] });
  const before = run({ kind: 'hard-bug' }, e, catalog(), '2026-11-30T10:00:00Z').decision;
  const after = run({ kind: 'hard-bug' }, e, catalog(), '2026-12-01T10:00:00Z').decision;
  assert.equal(before.rung, 'h-b-strong-1');
  assert.equal(after.rung, 'h-b-strong-2');
  assert.deepEqual(before.skipped.find((s) => s.rung === 'h-b-strong-2').code, 'COSTLIER_SIBLING');
  assert.equal(after.priceDate, '2026-12-01');
  assert.deepEqual(after.launch.argv, ['h-b', 'exec', '-m', 'model-b-7-high']);
});

test('skip codes: unprofiled, disabled, frozen, neverUse, restricted, no rung for class', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')],
    policy: { harnesses: { disabled: ['h-b'] }, neverUse: ['h-a-top'] } });
  const d = run({ kind: 'hard-bug' }, e).decision;
  assert.equal(d.rung, 'h-a-strong');
  assert.ok(d.skipped.some((s) => s.harness === 'h-c' && s.code === 'HARNESS_UNPROFILED'));
  assert.ok(d.skipped.some((s) => s.harness === 'h-b' && s.code === 'DISABLED'));
  const n = effective({ policy: { neverUse: ['h-a:strong'] } });
  assert.deepEqual(run({ kind: 'hard-bug' }, n).error.skipped.map((s) => s.code).filter((c) => c === 'NEVER_USE'), ['NEVER_USE']);
  const f = effective();
  f.overrides.freeze.classes.push('reasoning');
  assert.ok(codes(run({ kind: 'hard-bug' }, f).error).includes('FROZEN'));
  const two = effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')] });
  const r = run({ kind: 'hard-bug', harness: 'h-b' }, two).decision;
  assert.equal(r.harness, 'h-b');
  assert.ok(r.skipped.some((s) => s.code === 'RESTRICTED'));
  const cat = catalog();
  cat.rungs = cat.rungs.filter((x) => x.id !== 'h-b-fast');
  assert.ok(run({ kind: 'sweep' }, two, cat).decision.skipped.some((s) => s.harness === 'h-b' && s.code === 'NO_RUNG_FOR_CLASS'));
});

test('total order: preference list, then billing order, then cost; capability breaks a cost tie', () => {
  const two = (b1, b2, policy) => effective({ accounts: [acct('h-a', b1), acct('h-b', b2)], policy });
  assert.equal(run({ kind: 'docs' }, two('subscription', 'subscription')).decision.harness, 'h-b'); // unlisted share a place: cost decides
  assert.equal(run({ kind: 'docs' }, two('subscription', 'subscription', { harnesses: { prefer: { bulk: ['h-a'] } } })).decision.harness, 'h-a');
  assert.equal(run({ kind: 'docs' }, two('api-personal', 'local')).decision.harness, 'h-b'); // local before api-personal
  const cat = catalog();
  cat.rungs.find((x) => x.id === 'h-b-strong-2').price = cat.rungs.find((x) => x.id === 'h-b-strong-1').price;
  assert.equal(run({ kind: 'hard-bug' }, effective({ accounts: [acct('h-b', 'subscription')] }), cat).decision.rung, 'h-b-strong-2');
  const mixed = catalog();
  mixed.rungs.find((x) => x.id === 'h-a-mid').price[0].unit = 'credits';
  assert.ok(run({ kind: 'docs' }, two('subscription', 'subscription'), mixed).decision.reasons.some((x) => x.code === 'COST_BY_INDEX'));
});

test('determinism over shuffled catalog and account order (A8 for the pure decision)', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'api-personal'), acct('h-c', 'local')] });
  for (const kind of ['docs', 'hard-bug', 'sweep', 'design']) {
    const base = JSON.stringify(run({ kind }, e));
    for (let i = 0; i < 5; i++) {
      const cat = catalog();
      cat.rungs.reverse(); if (i % 2) cat.rungs.push(cat.rungs.shift());
      const e2 = JSON.parse(JSON.stringify(e));
      e2.accounts.reverse(); if (i % 2) e2.accounts.push(e2.accounts.shift());
      assert.equal(JSON.stringify(run({ kind }, e2, cat)), base, kind);
    }
  }
});

// ---- approval

test('A7: a rung in gates.human exits 10 at levels 0 to 3; gates.reason needs a written reason', () => {
  for (const level of [0, 1, 2, 3]) {
    const e = effective({ policy: { permissiveness: { subscription: level }, gates: { human: ['h-a-strong'] } } });
    const r = run({ kind: 'hard-bug' }, e);
    assert.equal(r.exit, 10, `level ${level}`);
    assert.deepEqual([r.decision.approval, r.decision.needsApproval], ['ask', true]);
  }
  const g = effective({ policy: { gates: { reason: ['h-a:strong'] } } });
  const no = run({ kind: 'hard-bug' }, g);
  assert.deepEqual([no.exit, no.decision.reasonRequired, no.decision.needsApproval], [10, true, true]);
  const yes = run({ kind: 'hard-bug', reason: 'customer bug, owner said go' }, g);
  assert.deepEqual([yes.exit, yes.decision.reasonRequired, yes.decision.needsApproval], [0, true, false]);
});

test('floors: frontier is ask on subscription in F1 and approver on api-company with an approver label', () => {
  const policy = { kinds: { design: { class: 'frontier' } } };
  const sub = run({ kind: 'design' }, effective({ policy }));
  assert.deepEqual([sub.exit, sub.decision.approval], [10, 'ask']);
  const co = effective({ policy, accounts: [acct('h-a', 'api-company', { approver: 'flagship' })], approvers: { flagship: { label: 'budget owner' } } });
  const r = run({ kind: 'design' }, co);
  assert.deepEqual([r.exit, r.decision.approval, r.decision.approverLabel], [10, 'approver', 'budget owner']);
  const self = effective({ policy, accounts: [acct('h-a', 'api-company', { approver: 'me' })], approvers: { me: 'self' } });
  assert.equal(run({ kind: 'design' }, self).decision.approval, 'ask');
  const pool = effective({ accounts: [acct('h-a', 'api-company', { pool: true })] });
  assert.equal(run({ kind: 'hard-bug' }, pool).decision.approval, 'ask'); // pool floor notify, permissiveness 1 asks for reasoning
  const lvl2 = effective({ accounts: [acct('h-a', 'api-company', { pool: true })], policy: { permissiveness: { 'api-company': 2 }, mix: { 'h-a': { targets: { light: 40, mid: 30, strong: 20, top: 10 }, tolerance: 5, window: 'month', measure: 'cost' } } } }); // a pool with a mix (F2 POOL_NO_MIX)
  assert.deepEqual([run({ kind: 'hard-bug' }, lvl2).exit, run({ kind: 'hard-bug' }, lvl2).decision.approval], [0, 'notify']);
});

test('subscription frontier is notify only with a clear band and no pace over', () => {
  const policy = { kinds: { design: { class: 'frontier' } }, permissiveness: { subscription: 3 } };
  const e = effective({ policy });
  const rec = (pace, usedPct) => [{ account: e.accounts[0].id, harness: 'h-a', origin: 'manual', freshness: 'fresh', blocked: false,
    capacity: { units: 1 }, windows: [{ id: '5h', kind: 'rolling', usedPct, pace }] }];
  assert.equal(run({ kind: 'design' }, e, catalog(), NOW, rec('on', 10)).decision.approval, 'notify');
  assert.equal(run({ kind: 'design' }, e, catalog(), NOW, rec('over', 10)).decision.approval, 'ask');
  assert.equal(run({ kind: 'design' }, e, catalog(), NOW, rec('on', 80)).decision.approval, 'ask'); // band limit
  assert.equal(run({ kind: 'design' }, e).decision.approval, 'ask'); // no record: F1 asks
});

test('property: a higher permissiveness level never asks more; a costlier billing never lightens', () => {
  const W = { none: 0, notify: 1, ask: 2, approver: 3 };
  const order = ['local', 'subscription', 'api-personal', 'api-company'];
  for (const cls of ['fast', 'standard', 'reasoning', 'frontier']) for (const billing of ['subscription', 'api-personal', 'api-company', 'free', 'local']) {
    for (let l = 0; l < 3; l++) {
      const at = (lv) => W[approvalOf({ cls, kind: 'docs', billing, pool: false, level: lv, band: null })];
      assert.ok(at(l + 1) <= at(l), `${cls} ${billing} ${l}`);
    }
  }
  for (const cls of ['fast', 'standard', 'reasoning', 'frontier']) for (let l = 0; l <= 3; l++) for (let i = 0; i < order.length - 1; i++) {
    const at = (b) => W[approvalOf({ cls, kind: 'docs', billing: b, pool: false, level: l, band: null })];
    assert.ok(at(order[i + 1]) >= at(order[i]), `${cls} ${l} ${order[i]}`);
  }
});

test('an active allowance satisfies ask, never approver; an expired one does nothing', () => {
  const e = effective({ policy: { gates: { human: ['h-a:strong'] } } });
  e.approvals.allowances = [{ id: 'ov-5', target: 'h-a:strong', kinds: ['hard-bug'], expiresAt: '2026-11-24T18:00:00Z' }];
  const r = run({ kind: 'hard-bug' }, e);
  assert.deepEqual([r.exit, r.decision.approval], [0, 'notify']);
  assert.ok(r.decision.reasons.some((x) => x.code === 'ALLOWANCE' && x.detail === 'ov-5'));
  e.approvals.allowances[0].expiresAt = '2026-11-24T14:00:00Z';
  assert.equal(run({ kind: 'hard-bug' }, e).exit, 10);
});

test('an ungated candidate beats a gated one before preference and billing order', () => {
  const e = effective({ accounts: [acct('h-a', 'local'), acct('h-b', 'subscription')], policy: { gates: { human: ['h-a:strong'] } } });
  const d = run({ kind: 'hard-bug' }, e).decision;
  assert.equal(d.harness, 'h-b');
  assert.ok(d.reasons.some((x) => x.code === 'APPROVAL_FIRST'));
});

test('free never gets reasoning or silent work; local never gets silent work (BILLING_FLOOR)', () => {
  assert.ok(codes(run({ kind: 'hard-bug' }, effective({ accounts: [acct('h-a', 'free')] })).error).includes('BILLING_FLOOR'));
  assert.ok(codes(run({ kind: 'spec-impl', signals: ['silent'] }, effective({ accounts: [acct('h-a', 'local')] })).error).includes('BILLING_FLOOR'));
  assert.equal(run({ kind: 'docs' }, effective({ accounts: [acct('h-a', 'free')] })).exit, 0);
});

// ---- exit 12

test('billing unknown: alone it exits 12 with the question; next to a known account it is skipped', () => {
  const only = run({ kind: 'docs' }, effective({ accounts: [acct('h-b', 'unknown')] }));
  assert.equal(only.exit, 12);
  assert.equal(only.question.needs, 'billing');
  assert.equal(only.question.harness, 'h-b');
  assert.deepEqual(only.question.options, ['subscription', 'api-company', 'api-personal', 'free', 'local', 'unknown']);
  assert.match(only.question.store, /^aipex account add --id sha256:/);
  const both = run({ kind: 'docs' }, effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'unknown')] }));
  assert.equal(both.decision.harness, 'h-a');
  assert.ok(both.decision.skipped.some((s) => s.harness === 'h-b' && s.code === 'BILLING_UNKNOWN'));
  // an unknown account that a floor or a gap would remove anyway does not unlock work: 13, not 12
  assert.equal(run({ kind: 'docs' }, effective({ accounts: [acct('h-c', 'unknown')] })).exit, 13);
});

// ---- QA

test('qa and review never take the author model or family', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')] });
  const d = run({ kind: 'qa', authorModel: 'model-a-mid', authorHarness: 'h-a' }, e).decision;
  assert.equal(d.harness, 'h-b');
  assert.ok(d.skipped.some((s) => s.rung === 'h-a-mid' && s.code === 'SAME_MODEL'));
  const cat = catalog();
  cat.rungs.find((x) => x.id === 'h-b-mid').family = 'fam-a';
  const r = run({ kind: 'review', authorModel: 'model-a-mid', authorHarness: 'h-a' }, e, cat);
  assert.equal(r.exit, 13);
  assert.ok(codes(r.error).filter((c) => c === 'SAME_MODEL').length === 2);
});

// ---- A12: preferences

test('A12: a preference toward a cheaper, equally gated candidate is followed; costlier or gated is ignored', () => {
  const base = (policy) => effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')], policy });
  const pref = (id, h, source = 'local') => ({ id, source, rule: 'x', route: { preferHarness: [h], kinds: ['docs'] } });
  const e1 = base({ harnesses: { prefer: { bulk: ['h-a'] } } });
  e1.preferences = [pref('adj-1', 'h-b')];
  const d1 = run({ kind: 'docs' }, e1).decision;
  assert.equal(d1.harness, 'h-b');
  assert.deepEqual(d1.preferences, ['followed adj-1']);
  const e2 = base({ harnesses: { prefer: { bulk: ['h-b', 'h-a'] } } });
  e2.preferences = [pref('adj-2', 'h-a')];
  assert.deepEqual(run({ kind: 'docs' }, e2).decision.preferences, ['ignored adj-2: COSTLIER']);
  const e3 = base({ gates: { human: ['h-b:mid'] } });
  e3.preferences = [pref('adj-3', 'h-b')];
  const d3 = run({ kind: 'docs' }, e3).decision;
  assert.deepEqual([d3.harness, d3.preferences], ['h-a', ['ignored adj-3: GATED']]);
  const e4 = base();
  e4.preferences = [pref('adj-4', 'h-b'), pref('adj-5', 'h-a')];
  assert.deepEqual(run({ kind: 'docs' }, e4).decision.preferences, ['ignored adj-4: PREF_CONFLICT', 'ignored adj-5: PREF_CONFLICT']);
  const e5 = base();
  e5.preferences = [{ id: 'adj-6', source: 'team', rule: 'free text', route: null }, { ...pref('adj-7', 'h-b'), route: { preferHarness: ['h-b'], kinds: ['qa'] } }];
  assert.deepEqual(run({ kind: 'docs' }, e5).decision.preferences, []);
});

// ---- decision shape and launch

test('decision: launch agent or argv, effort adjust and unsupported, no billing or label inside', () => {
  const d = run({ kind: 'docs' }).decision;
  assert.deepEqual(d.launch, { agent: 'mirror-and-docs', argv: null });
  const p = run({ kind: 'polish' }).decision;
  assert.deepEqual(p.launch.argv, ['h-a', '--model', 'model-a-mid', '--effort', 'low']);
  const cat = catalog();
  cat.rungs.find((x) => x.id === 'h-a-strong').efforts = ['medium'];
  const adj = run({ kind: 'hard-bug' }, effective(), cat).decision;
  assert.equal(adj.effort, 'medium');
  assert.ok(adj.reasons.some((x) => x.code === 'EFFORT_ADJUSTED'));
  const c = run({ kind: 'hard-bug' }, effective({ accounts: [acct('h-c', 'subscription')] })).decision;
  assert.deepEqual([c.effort, c.launch.argv], [null, ['h-c', '-m', 'model-c-1']]);
  assert.ok(c.reasons.some((x) => x.code === 'EFFORT_UNSUPPORTED'));
  const text = JSON.stringify(d);
  for (const banned of ['subscription', 'h-a plan', 'identifier']) assert.ok(!text.includes(banned), banned);
  assert.equal(d.schema, 'aipex/route-decision/1');
  assert.equal(d.id, null); // the shell assigns it
  assert.equal(d.brake, null); // F2 fills quota (010 §5.2)
  assert.deepEqual([d.next.rung, d.next.effort], ['h-a-mid', 'high']); // F3 fills next (010 §6.1)
  assert.ok(Array.isArray(d.quota));
  assert.match(d.effective.fingerprint, /^sha256:/);
});

test('--why adds one trace entry per candidate step', () => {
  const d = run({ kind: 'docs', why: true }).decision;
  assert.ok(Array.isArray(d.trace) && d.trace.length >= 9);
  assert.equal(run({ kind: 'docs' }).decision.trace, undefined);
});

// ---- A9: purity

test('A9: route runs with fs, process.env and the clock stubbed to throw', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'unknown')] });
  const cat = catalog();
  const saved = { read: fs.readFileSync, exists: fs.existsSync, now: Date.now, env: process.env };
  const boom = () => { throw new Error('impure'); };
  try {
    fs.readFileSync = boom; fs.existsSync = boom; Date.now = boom;
    process.env = new Proxy({}, { get: boom, has: boom, ownKeys: boom });
    for (const kind of ['docs', 'hard-bug', 'qa']) route(T({ kind, authorModel: 'm', authorHarness: 'h-x', why: true }), e, [], cat, NOW);
  } finally {
    fs.readFileSync = saved.read; fs.existsSync = saved.exists; Date.now = saved.now; process.env = saved.env;
  }
  const src = fs.readFileSync(path.join(ROOT, 'scripts/lib/route-core.mjs'), 'utf8');
  const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  for (const i of imports) assert.ok(i.startsWith('./') && !/fs|child|env|net|http/.test(i), i);
  assert.ok(!/process\.|Date\.now|new Date\(\)|require\(/.test(src));
});

test('N4, A9 static: route-core and what it imports load no fs or child_process and name neither process.env nor Date.now', () => {
  const impure = (src) => [
    ...[...src.matchAll(/(?:^|\n)\s*import[^;]*?from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((i) => /(^|:)(fs|child_process)(\/|$)/.test(i)),
    ...[/\bprocess\.env\b/, /\bDate\.now\b/, /\brequire\(/, /\bimport\(/].filter((re) => re.test(src)).map(String),
  ];
  assert.ok(impure("import fs from 'node:fs';\nconst x = process.env.A + Date.now();").length >= 3); // the check bites
  for (const f of ['route-core.mjs', 'limits-core.mjs', 'limits-i18n.mjs']) {
    assert.deepEqual(impure(fs.readFileSync(path.join(ROOT, 'scripts/lib', f), 'utf8')), [], f);
  }
});

// ---- Spec 023 §3.4: --consult

const consultEff = (policy = {}) => effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')], policy: { leadership: { harness: 'h-a' }, ...policy } });

test('consult: another provider first, read-only launch, effort floor high, consult field', () => {
  const d = run({ kind: 'spec-impl', consult: { trigger: 'T2' } }, consultEff()).decision;
  assert.equal(d.harness, 'h-b'); // h-a is the coordinator's harness
  assert.equal(d.effort, 'high');
  assert.deepEqual(d.launch, { agent: 'cortex', argv: null }); // h-b declares no read-only mode
  assert.deepEqual(d.consult, { trigger: 'T2', heavierThanLeader: false, crossProvider: true });
  for (const c of ['CROSS_PROVIDER', 'CONSULT_READONLY', 'CONSULT_EFFORT']) assert.ok(d.reasons.some((x) => x.code === c), c);
  const ro = run({ kind: 'hard-bug', harness: 'h-a', consult: { trigger: 'T1', coordinatorRung: 'h-a-mid', coordinatorEffort: 'medium' } }, consultEff()).decision;
  assert.deepEqual(ro.launch.argv, ['h-a', '--model', 'model-a-strong', '--effort', 'high', '--read-only']);
  assert.equal(ro.consult.heavierThanLeader, true);
  assert.equal(ro.consult.crossProvider, false);
});

test('consult away without --heavier-approved: heavier by class skipped, heavier only by effort capped', () => {
  const away = run({ kind: 'hard-bug', consult: { trigger: 'T1', coordinatorRung: 'h-a-mid', coordinatorEffort: 'medium', away: true } }, consultEff());
  assert.equal(away.exit, 13);
  assert.ok(codes(away.error).includes('CORTEX_HEAVIER_SKIPPED'));
  const capped = run({ kind: 'hard-bug', harness: 'h-a', consult: { trigger: 'T1', coordinatorRung: 'h-a-strong', coordinatorEffort: 'medium', away: true } }, consultEff()).decision;
  assert.equal(capped.effort, 'medium');
  assert.ok(capped.reasons.some((x) => x.code === 'CORTEX_EFFORT_CAPPED'));
  assert.equal(capped.consult.heavierThanLeader, false);
  const ok = run({ kind: 'hard-bug', consult: { trigger: 'T1', coordinatorRung: 'h-a-mid', coordinatorEffort: 'medium', away: true, heavierApproved: true } }, consultEff());
  assert.equal(ok.exit, 0);
});
