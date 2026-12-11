// Spec 016 §3.1-3.6 and Spec 012 §1.2-1.3, §5: the effective object built by loadEffectiveConfig.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadEffectiveConfig, pruneExpiredOverrides } from '../scripts/lib/config-core.mjs';
import { userPath } from '../scripts/lib/paths.mjs';
import { setup } from './config-fixture.mjs';

const NOW = '2026-11-24T10:00:00Z';

const load = (s, extra = {}) =>
  loadEffectiveConfig({ workspace: s.ws, env: { ...s.env, ...(extra.env || {}) }, now: extra.now || NOW });

const ids = (list) => list.map((w) => w.id);

// ---- step 1: presets, normalization, merge, tighten-only

test('moderate is the default preset and fills policy from the 010 §3.6 table', () => {
  const r = load(setup());
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const e = r.effective;
  assert.equal(e.schema, 'aipex/effective/1');
  assert.equal(e.preset, 'moderate');
  assert.equal(e.policy.profile, 'balanced');
  assert.deepEqual(e.policy.permissiveness, { subscription: 2, 'api-personal': 1, 'api-company': 1, free: 2, local: 2 });
  assert.equal(e.policy.caps.parallel.max, 3);
  assert.deepEqual(e.policy.brakes, [
    { window: 'binding', reserveUnits: 0.3, action: 'limit', maxFronts: 2 },
    { window: 'binding', reserveUnits: 0.15, action: 'minimum', maxFronts: 1 },
    { window: 'any', pace: 'over', action: 'downshift' },
    { blocked: true, action: 'excludeHarness' },
  ]);
  assert.equal(e.policy.pause, false); // only the owner pauses (010 §5.2, owner decision 2026-11-25)
  assert.equal(e.policy.qa.depth, 'risk');
  assert.equal(e.policy.qa.differentModel, true);
  assert.deepEqual(e.policy.escalation, { afterFailures: 2, maxStepsUp: 2, preferCrossHarness: true });
  assert.deepEqual(e.limits, { sources: ['agentistics', 'cli', 'manual', 'ledger'], ttlMinutes: { agentistics: 15, cli: 15, manual: 60 }, paceTolerancePct: 10 });
  assert.deepEqual(e.agentistics, { mode: 'auto', keepTerminals: true });
  assert.deepEqual(e.hints, { agentistics: true, periodDays: 7 });
  assert.deepEqual(e.provenance, {});
});

test('conservative and liberal presets flow into policy', () => {
  const c = load(setup({ 'user:policy': { preset: 'conservative' } })).effective;
  assert.equal(c.policy.profile, 'frugal');
  assert.deepEqual(c.policy.permissiveness, { subscription: 1, 'api-personal': 1, 'api-company': 0, free: 1, local: 1 });
  assert.equal(c.policy.brakes[0].reserveUnits, 0.4);
  assert.equal(c.policy.brakes[0].maxFronts, 1);
  assert.equal(c.policy.brakes[1].reserveUnits, 0.25);
  const l = load(setup({ 'user:policy': { preset: 'liberal' } })).effective;
  assert.equal(l.policy.profile, 'max-quality');
  assert.deepEqual(l.policy.permissiveness, { subscription: 3, 'api-personal': 2, 'api-company': 1, free: 3, local: 3 });
  assert.equal(l.policy.caps.parallel.max, 4);
  assert.equal(l.policy.brakes[1].reserveUnits, 0.08);
  assert.equal(l.policy.qa.depth, 'all-non-visual');
  assert.equal(l.policy.escalation.afterFailures, 1);
});

test('A8: a workspace preset looser than the user one is ignored; a stricter one applies with its defaults', () => {
  const loose = load(setup({ 'user:policy': { preset: 'moderate' }, 'ws:policy': { preset: 'liberal' } }));
  assert.equal(loose.effective.preset, 'moderate');
  assert.ok(loose.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS' && w.key === 'policy.preset'));
  const tight = load(setup({ 'user:policy': { preset: 'liberal' }, 'ws:policy': { preset: 'conservative' } })).effective;
  assert.equal(tight.preset, 'conservative');
  assert.equal(tight.policy.profile, 'frugal');
});

test('a scalar permissiveness becomes the per-billing map; workspace compares it per billing kind', () => {
  const s = setup({ 'user:policy': { permissiveness: 3 }, 'ws:policy': { permissiveness: { subscription: 1, local: 3 } } });
  const r = load(s);
  assert.deepEqual(r.effective.policy.permissiveness, { subscription: 1, 'api-personal': 3, 'api-company': 3, free: 3, local: 3 });
  const s2 = setup({ 'user:policy': { permissiveness: { local: 1 } }, 'ws:policy': { permissiveness: 2 } });
  const r2 = load(s2);
  assert.equal(r2.effective.policy.permissiveness.local, 1);
  assert.equal(r2.effective.policy.permissiveness.subscription, 2);
  assert.ok(r2.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS' && w.key === 'policy.permissiveness.local'));
});

test('atPct becomes reserveUnits before the merge; both on one brake is an error', () => {
  const r = load(setup({ 'user:policy': { brakes: [{ window: 'binding', atPct: 80, action: 'limit' }] } }));
  assert.equal(r.effective.policy.brakes[0].reserveUnits, 0.2);
  assert.equal('atPct' in r.effective.policy.brakes[0], false);
  assert.equal(r.effective.policy.brakes[0].maxFronts, 2, 'fields not given keep the lower layer value');
  const bad = load(setup({ 'user:policy': { brakes: [{ window: 'binding', atPct: 80, reserveUnits: 0.2, action: 'limit' }] } }));
  assert.equal(bad.ok, false);
  assert.equal(bad.effective, undefined);
  assert.deepEqual(ids(bad.errors), ['VAL_ONEOF']);
});

test('brakes merge by (window, action); new entries add, none is removed; workspace only tightens each entry', () => {
  const s = setup({
    'user:policy': { brakes: [{ window: '5h', reserveUnits: 0.5, action: 'limit', maxFronts: 1 }] },
    'ws:policy': { brakes: [
      { window: 'binding', atPct: 80, action: 'limit', maxFronts: 1 }, // reserve 0.20 < 0.30: looser, ignored; maxFronts 1 tighter
      { window: 'binding', reserveUnits: 0.2, action: 'stopNew' }, // 0.20 > 0.15: tighter; the old name merges into minimum
    ] },
  });
  const r = load(s);
  const b = r.effective.policy.brakes;
  assert.equal(b.length, 5);
  assert.deepEqual(b[0], { window: 'binding', reserveUnits: 0.3, action: 'limit', maxFronts: 1 });
  assert.deepEqual(b[1], { window: 'binding', reserveUnits: 0.2, action: 'minimum', maxFronts: 1 });
  assert.ok(r.warnings.some((w) => w.id === 'BRAKE_ACTION_RENAMED' && w.key === 'policy.brakes[1].action'));
  assert.deepEqual(b[4], { window: '5h', reserveUnits: 0.5, action: 'limit', maxFronts: 1 });
  assert.ok(r.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS' && w.key === 'policy.brakes[binding|limit].reserveUnits'));
});

test('A4/A5 of 012: null falls through; union arrays merge, plain arrays replace', () => {
  const s = setup({
    'user:policy': { profile: 'frugal', neverUse: ['h-a:frontier'], harnesses: { prefer: { bulk: ['h-a'] } }, gates: { notify: ['h-b:strong'] } },
    'ws:policy': { profile: null, neverUse: ['h-b:frontier'], harnesses: { prefer: { bulk: ['h-b'] } }, gates: { notify: ['h-c:strong'] } },
  });
  const p = load(s).effective.policy;
  assert.equal(p.profile, 'frugal');
  assert.deepEqual(p.neverUse, ['h-a:frontier', 'h-b:frontier']);
  assert.deepEqual(p.harnesses.prefer.bulk, ['h-b']);
  assert.deepEqual(p.gates.notify, ['h-c:strong']);
});

test('012 §1.2: workspace tighten-only per key, user-only keys ignored', () => {
  const s = setup({
    'user:policy': { profile: 'frugal', caps: { parallel: { max: 2 } }, kinds: { docs: { class: 'standard', effort: 'medium' } }, leadership: { harness: 'h-a' } },
    'ws:policy': { profile: 'max-quality', caps: { parallel: { max: 4 }, spend: { 'h-a': { dayPct: 20 } } }, kinds: { docs: { class: 'fast', effort: 'high' } }, leadership: { harness: 'h-b' } },
    'user:config': { limits: { sources: ['cli', 'manual', 'ledger'] } },
    'ws:config': { agentistics: { mode: 'on' }, hints: { agentistics: false }, limits: { sources: ['cli', 'agentistics'], ttlMinutes: { cli: 5 }, paceTolerancePct: 20 } },
  });
  const r = load(s);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const e = r.effective;
  assert.equal(e.policy.profile, 'frugal');
  assert.equal(e.policy.caps.parallel.max, 2);
  assert.deepEqual(e.policy.caps.spend, { 'h-a': { dayPct: 20 } });
  assert.deepEqual(e.policy.kinds.docs, { class: 'fast', effort: 'medium' });
  assert.equal(e.policy.leadership.harness, 'h-a');
  assert.equal(e.agentistics.mode, 'auto');
  assert.equal(e.hints.agentistics, true);
  assert.deepEqual(e.limits.sources, ['cli', 'manual', 'ledger'], 'a source list that adds an entry is looser');
  assert.equal(e.limits.ttlMinutes.cli, 5);
  assert.equal(e.limits.paceTolerancePct, 10);
  const loosened = r.warnings.filter((w) => w.id === 'WORKSPACE_LOOSENS').map((w) => w.key).sort();
  assert.deepEqual(loosened, ['agentistics.mode', 'hints.agentistics', 'limits.paceTolerancePct', 'limits.sources',
    'policy.caps.parallel.max', 'policy.kinds.docs.effort', 'policy.leadership.harness', 'policy.profile']);
  const off = load(setup({ 'ws:config': { agentistics: { mode: 'off' }, limits: { sources: ['cli'] } } })).effective;
  assert.equal(off.agentistics.mode, 'off');
  assert.deepEqual(off.limits.sources, ['cli']);
});

test('A1: provenance names the winning layer and the overridden ones', () => {
  const s = setup({ 'user:policy': { caps: { parallel: { max: 2 } } }, 'ws:policy': { caps: { parallel: { max: 1 } } } });
  const p = load(s).effective.provenance['policy.caps.parallel.max'];
  assert.equal(p.layer, 'workspace');
  assert.match(p.file, /policy\.json$/);
  assert.equal(p.line, null);
  assert.deepEqual(p.overrode, [{ layer: 'user', value: 2 }, { layer: 'default', value: 3 }]);
});

// ---- step 2: accounts, billing, capacity

const PLANS = { schema: 'aipex/plans/1', harnesses: { 'h-a': { offers: [
  { id: 'plan-s', billing: 'subscription', capacityUnits: 1 },
  { id: 'plan-m', billing: 'subscription', capacityUnits: 5 },
  { id: 'plan-x', billing: 'subscription' },
] } } };
const acct = (o) => ({ harness: 'h-a', label: 'mine', answeredBy: 'human', answeredAt: '2026-11-20', ...o });

test('A6: billing is copied only from a human answer; otherwise unknown with a warning', () => {
  const s = setup({ 'user:accounts': { accounts: [
    acct({ identifier: 'a1', billing: 'subscription', plan: 'plan-m' }),
    acct({ identifier: 'a2', billing: 'api-personal', answeredBy: 'ai' }),
    acct({ identifier: 'a3' }),
    acct({ identifier: 'a4', billing: 'pay-as-you-go' }),
  ] }, 'user:plans': PLANS });
  const r = load(s);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.effective.accounts.map((a) => a.billing), ['subscription', 'unknown', 'unknown', 'unknown']);
  assert.deepEqual(r.warnings.filter((w) => w.id === 'BILLING_NOT_HUMAN').map((w) => w.key), ['accounts[1].billing']);
  assert.deepEqual(r.warnings.filter((w) => w.id === 'BILLING_UNKNOWN').map((w) => w.key), ['accounts[1].billing', 'accounts[2].billing', 'accounts[3].billing']);
});

test('account id is sha256(harness:identifier), "default" when none; contacts and identifiers never enter', () => {
  const s = setup({ 'user:accounts': {
    accounts: [acct({ identifier: 'someone@example.com', billing: 'api-personal', approver: 'boss' }), acct({ harness: 'h-b', billing: 'local' })],
    approvers: { boss: { label: 'budget owner', contact: 'boss@example.com' }, me: 'self' },
  } });
  const e = load(s).effective;
  const sha = (x) => `sha256:${crypto.createHash('sha256').update(x).digest('hex')}`;
  assert.equal(e.accounts[0].id, sha('h-a:someone@example.com'));
  assert.equal(e.accounts[1].id, sha('h-b:default'));
  assert.deepEqual(e.approvals.approvers, { boss: { label: 'budget owner' }, me: 'self' });
  assert.deepEqual(Object.keys(e.accounts[0]).sort(), ['answeredAt', 'answeredBy', 'approver', 'billing', 'capacity', 'hardLimit', 'harness', 'id', 'label', 'plan', 'pool', 'windows']);
  assert.doesNotMatch(JSON.stringify(e), /example\.com/);
});

test('capacity: plan capacityUnits, spend cap or credit, else one unit with CAPACITY_UNKNOWN on a subscription', () => {
  const s = setup({ 'user:accounts': { accounts: [
    acct({ identifier: '1', billing: 'subscription', plan: 'plan-m' }),
    acct({ identifier: '2', billing: 'subscription', plan: 'plan-s' }),
    acct({ identifier: '3', billing: 'subscription', plan: null }),
    acct({ identifier: '4', billing: 'subscription', plan: 'plan-x' }),
    acct({ identifier: '5', billing: 'api-personal', hardLimit: { per: 'month', amount: 200, currency: 'usd' } }),
    acct({ identifier: '6', billing: 'api-company', hardLimit: { per: 'credit', amount: 50, currency: 'usd' } }),
    acct({ identifier: '7', billing: 'api-company' }),
  ] }, 'user:plans': PLANS });
  const r = load(s);
  assert.deepEqual(r.effective.accounts.map((a) => a.capacity), [
    { units: 5, source: 'plan' }, { units: 1, source: 'plan' }, { units: 1, source: 'none' }, { units: 1, source: 'none' },
    { units: 1, source: 'spendCap' }, { units: 1, source: 'credit' }, { units: 1, source: 'none' },
  ]);
  assert.deepEqual(r.warnings.filter((w) => w.id === 'CAPACITY_UNKNOWN').map((w) => w.key), ['accounts[2]', 'accounts[3]']);
});

test('POOL_BILLING, ACCOUNT_DUPLICATE and unknown account fields are errors', () => {
  for (const [accounts, id] of [
    [[acct({ billing: 'api-personal', pool: true })], 'POOL_BILLING'],
    [[acct({ billing: 'local' }), acct({ billing: 'free' })], 'ACCOUNT_DUPLICATE'],
    [[acct({ billing: 'local', apiKey: 'x' })], 'UNKNOWN_KEY'],
    [[acct({ billing: 'local', approver: 'nobody' })], 'VAL_ENUM'],
  ]) {
    const r = load(setup({ 'user:accounts': { accounts } }));
    assert.equal(r.ok, false, id);
    assert.ok(ids(r.errors).includes(id), `${id}: ${JSON.stringify(r.errors)}`);
  }
  assert.equal(load(setup({ 'user:accounts': { accounts: [acct({ billing: 'api-company', pool: true })] } })).ok, true);
});

test('workspace files may not hold accounts, approvers, manual caps or commands (012 §1.2, 016 §3.6)', () => {
  for (const [files, id] of [
    [{ 'ws:policy': { accounts: [] } }, 'LAYER_FORBIDDEN'],
    [{ 'ws:config': { approvers: {} } }, 'LAYER_FORBIDDEN'],
    [{ 'ws:config': { limits: { manualCaps: {} } } }, 'LAYER_FORBIDDEN'],
    [{ 'ws:config': { limits: { cli: { 'h-a': { command: ['x'] } } } } }, 'EXEC_FORBIDDEN'],
    [{ 'ws:config': { liveSessionsCommand: ['x'] } }, 'EXEC_FORBIDDEN'],
  ]) {
    const r = load(setup(files));
    assert.equal(r.ok, false, JSON.stringify(files));
    assert.deepEqual(ids(r.errors), [id]);
  }
  const user = load(setup({ 'user:config': { liveSessionsCommand: ['x'], limits: { cli: { 'h-a': { command: ['x'] } }, manualCaps: {} }, language: 'pt' } }));
  assert.equal(user.ok, true, 'the user layer may hold them; they stay out of the object');
  assert.doesNotMatch(JSON.stringify(user.effective), /command|manualCaps|liveSessions/i);
});

test('A7: an env var for an account key is refused with LAYER_FORBIDDEN', () => {
  const r = load(setup(), { env: { AIPEX_ACCOUNTS_0_BILLING: 'subscription' } });
  assert.equal(r.ok, false);
  assert.deepEqual(ids(r.errors), ['LAYER_FORBIDDEN']);
});

test('010 A30/A31: policy.pause lives only in the user layer; an old stopNew loads as minimum', () => {
  const user = load(setup({ 'user:policy': { pause: true, brakes: [{ window: 'binding', reserveUnits: 0.15, action: 'stopNew', maxFronts: 0 }] } }));
  assert.equal(user.ok, true, JSON.stringify(user.errors));
  assert.equal(user.effective.policy.pause, true);
  assert.equal(user.effective.provenance['policy.pause'].layer, 'user');
  assert.deepEqual(user.effective.policy.brakes[1], { window: 'binding', reserveUnits: 0.15, action: 'minimum', maxFronts: 0 });
  assert.ok(!JSON.stringify(user.effective.policy.brakes).includes('stopNew'));
  assert.ok(user.warnings.some((w) => w.id === 'BRAKE_ACTION_RENAMED'));
  const ws = load(setup({ 'ws:policy': { pause: true } }));
  assert.equal(ws.effective.policy.pause, false);
  assert.ok(ws.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS' && w.key === 'policy.pause'));
  const env = load(setup(), { env: { AIPEX_POLICY_PAUSE: 'true' } });
  assert.deepEqual(ids(env.errors), ['LAYER_FORBIDDEN'], 'an environment variable is not an order of the owner');
});

// ---- step 3: session layer, overrides, checks, fingerprint, freeze

const ov = (o) => ({ workspace: 'ws-1', createdAt: '2026-11-24T09:00:00Z', expiresAt: '2026-11-24T12:00:00Z', createdBy: 'human', approvedBy: 'none-needed', ...o });

test('A3: an env var wins over the files and is shown as session (env); it never loosens a workspace value', () => {
  const r = load(setup({ 'user:policy': { permissiveness: 2 } }), { env: { AIPEX_POLICY_PERMISSIVENESS: '0' } });
  assert.deepEqual(Object.values(r.effective.policy.permissiveness), [0, 0, 0, 0, 0]);
  const p = r.effective.provenance['policy.permissiveness.subscription'];
  assert.equal(p.layer, 'session');
  assert.equal(p.env, 'AIPEX_POLICY_PERMISSIVENESS');
  const w = load(setup({ 'ws:policy': { caps: { parallel: { max: 2 } } } }), { env: { AIPEX_POLICY_CAPS_PARALLEL_MAX: '5' } });
  assert.equal(w.effective.policy.caps.parallel.max, 2);
  assert.ok(w.warnings.some((x) => x.id === 'WORKSPACE_LOOSENS' && x.key === 'policy.caps.parallel.max'));
  const h = load(setup(), { env: { AIPEX_HINTS_AGENTISTICS: 'false' } });
  assert.deepEqual(ids(h.errors), ['LAYER_FORBIDDEN'], 'hints are user-only');
});

test('A9/A25: an override is active until expiresAt and absent 1 s after, without writing anything', () => {
  const s = setup({ 'ws:workspace': { schema: 'aipex/workspace/1', id: 'ws-1' }, 'user:overrides': { overrides: [
    ov({ id: 'ov-3', set: { 'policy.profile': 'frugal' } }),
    ov({ id: 'ov-9', workspace: 'other', set: { 'policy.caps.parallel.max': 1 } }),
  ] } });
  const file = userPath(s.env, 'overrides');
  const before = fs.readFileSync(file, 'utf8');
  const live = load(s, { now: '2026-11-24T11:59:59Z' }).effective;
  assert.equal(live.workspaceId, 'ws-1');
  assert.equal(live.policy.profile, 'frugal');
  assert.equal(live.policy.caps.parallel.max, 3, 'another workspace override does not apply');
  assert.deepEqual(live.overrides.active, [{ id: 'ov-3', keys: ['policy.profile'], expiresAt: '2026-11-24T12:00:00Z', raises: false }]);
  assert.equal(live.provenance['policy.profile'].overrideId, 'ov-3');
  const after = load(s, { now: '2026-11-24T12:00:01Z' }).effective;
  assert.equal(after.policy.profile, 'balanced');
  assert.deepEqual(after.overrides.active, []);
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'reads never prune');
  assert.equal(fs.existsSync(userPath(s.env, 'journal')), false);
});

test('A9: a raising override without a human approval fails the load; with one it applies, past a workspace value too', () => {
  const files = (o) => ({ 'ws:workspace': { id: 'ws-1' }, 'ws:policy': { profile: 'frugal' }, 'user:overrides': { overrides: [ov(o)] } });
  const bad = load(setup(files({ id: 'ov-4', set: { 'policy.profile': 'max-quality' } })));
  assert.deepEqual(ids(bad.errors), ['OVERRIDE_UNAPPROVED']);
  const good = load(setup(files({ id: 'ov-4', set: { 'policy.profile': 'max-quality' }, approvedBy: 'human' })));
  assert.equal(good.effective.policy.profile, 'max-quality');
  assert.equal(good.effective.overrides.active[0].raises, true);
  const allow = load(setup(files({ id: 'ov-5', allow: { target: 'h-a:frontier', kinds: ['design'] } })));
  assert.deepEqual(ids(allow.errors), ['OVERRIDE_UNAPPROVED'], 'an allowance always raises');
});

test('freezes and allowances reach overrides.freeze and approvals.allowances', () => {
  const s = setup({ 'ws:workspace': { id: 'ws-1' }, 'user:overrides': { overrides: [
    ov({ id: 'ov-5', allow: { target: 'h-a:frontier', kinds: ['design'] }, approvedBy: 'human' }),
    ov({ id: 'ov-6', freeze: { rungs: [], classes: ['frontier'], harnesses: ['h-c'] } }),
  ] } });
  const e = load(s).effective;
  assert.deepEqual(e.approvals.allowances, [{ id: 'ov-5', target: 'h-a:frontier', kinds: ['design'], expiresAt: '2026-11-24T12:00:00Z' }]);
  assert.deepEqual(e.overrides.freeze, { rungs: [], classes: ['frontier'], harnesses: ['h-c'] });
});

test('cross-checks: GATE_SYNTAX, MIX_SUM, QA_SAME_MODEL fail; LEADERSHIP_EMPTY and UNKNOWN_KEY warn', () => {
  for (const [policy, id] of [
    [{ gates: { human: ['a:b:c'] } }, 'GATE_SYNTAX'],
    [{ mix: { 'h-b': { targets: { light: 70, mid: 20 } } } }, 'MIX_SUM'],
    [{ qa: { differentModel: false } }, 'QA_SAME_MODEL'],
  ]) assert.deepEqual(ids(load(setup({ 'user:policy': policy })).errors), [id]);
  const r = load(setup({ 'user:policy': { leadership: { mode: 'multimodel' }, profil: 'frugal', mix: { 'h-b': { targets: { light: 70, mid: 30 } } } } }));
  assert.equal(r.ok, true);
  assert.equal(r.effective.policy.leadership.mode, 'strongest');
  assert.deepEqual(ids(r.warnings).sort(), ['LEADERSHIP_EMPTY', 'UNKNOWN_KEY']);
  assert.deepEqual(r.effective['x-unknown'], { 'policy.profil': 'frugal' });
});

test('A4: same inputs give the same fingerprint; a routing value changes it; formatting and builtAt do not', () => {
  const a = load(setup({ 'user:policy': { profile: 'frugal' } })).effective;
  const b = load(setup({ 'user:policy': '{\n  "profile":   "frugal"\n}\n' }), { now: '2026-11-25T00:00:00Z' }).effective;
  assert.match(a.fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.notEqual(a.builtAt, b.builtAt);
  const c = load(setup({ 'user:policy': { profile: 'frugal', caps: { parallel: { max: 2 } } } })).effective;
  assert.notEqual(a.fingerprint, c.fingerprint);
});

test('A14: the object is deep-frozen and rebuilt on every call', () => {
  const s = setup();
  const e = load(s).effective;
  assert.throws(() => { e.policy.profile = 'frugal'; }, TypeError);
  assert.throws(() => { e.policy.brakes.push({}); }, TypeError);
  assert.notEqual(load(s).effective, e);
});

test('pruneExpiredOverrides: journal entry of kind expiry first, then the file without the expired ones', () => {
  const s = setup({ 'ws:workspace': { id: 'ws-1' }, 'user:overrides': { schema: 'aipex/overrides/1', version: 1, overrides: [
    ov({ id: 'ov-1', set: { 'policy.profile': 'frugal' }, expiresAt: '2026-11-24T09:30:00Z' }),
    ov({ id: 'ov-2', set: { 'policy.profile': 'frugal' } }),
  ] } });
  assert.deepEqual(pruneExpiredOverrides({ env: s.env, now: NOW }), ['ov-1']);
  const left = JSON.parse(fs.readFileSync(userPath(s.env, 'overrides'), 'utf8'));
  assert.deepEqual(left.overrides.map((o) => o.id), ['ov-2']);
  const lines = fs.readFileSync(userPath(s.env, 'journal'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].actor.kind, 'expiry');
  assert.equal(lines[0].key, 'overrides.ov-1');
  assert.deepEqual(pruneExpiredOverrides({ env: s.env, now: NOW }), [], 'idempotent');
});

test('validation errors fail the whole load (A5)', () => {
  for (const [files, id] of [
    [{ 'user:policy': { profile: 'cheap' } }, 'VAL_ENUM'],
    [{ 'user:policy': { permissiveness: 5 } }, 'VAL_RANGE'],
    [{ 'ws:policy': '{ not json' }, 'VAL_JSON'],
    [{ 'user:policy': { schema: 'aipex/policy/2', version: 2 } }, 'SCHEMA_NEWER'],
  ]) {
    const r = load(setup(files));
    assert.equal(r.ok, false, id);
    assert.equal(r.effective, undefined);
    assert.ok(ids(r.errors).includes(id), `${id}: ${JSON.stringify(r.errors)}`);
    for (const e of r.errors) assert.ok(e.message_en && e.message_pt, 'messages in both languages');
  }
});

test('A11 of 017: a workspace that raises ttlMinutes, lowers reserveUnits or raises atPct is ignored and reported', () => {
  const r = load(setup({ 'ws:config': { limits: { ttlMinutes: { agentistics: 60 } } } }));
  assert.equal(r.effective.limits.ttlMinutes.agentistics, 15);
  assert.ok(r.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS' && w.key === 'limits.ttlMinutes.agentistics'));
  const lower = load(setup({ 'ws:policy': { brakes: [{ window: 'binding', reserveUnits: 0.1, action: 'limit' }] } }));
  assert.equal(lower.effective.policy.brakes[0].reserveUnits, 0.3);
  assert.ok(lower.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS' && w.key === 'policy.brakes[binding|limit].reserveUnits'));
  const raise = load(setup({ 'ws:policy': { brakes: [{ window: 'binding', atPct: 90, action: 'stopNew' }] } }));
  assert.equal(raise.effective.policy.brakes[1].reserveUnits, 0.15);
  assert.ok(raise.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS' && w.key === 'policy.brakes[binding|minimum].reserveUnits'));
});

test('QA-D N1/N2: hardLimit without currency and per credit warn that no ceiling is enforced', () => {
  const s = setup({ 'user:accounts': { accounts: [
    acct({ identifier: '1', billing: 'api-personal', hardLimit: { per: 'month', amount: 20 } }),
    acct({ identifier: '2', billing: 'api-company', hardLimit: { per: 'credit', amount: 50, currency: 'usd' } }),
  ] }, 'user:plans': PLANS });
  const ids = load(s).warnings.map((w) => `${w.id}@${w.key}`);
  assert.ok(ids.includes('HARDLIMIT_NO_CURRENCY@accounts[0].hardLimit.currency'));
  assert.ok(ids.includes('HARDLIMIT_CREDIT_NOT_ENFORCED@accounts[1].hardLimit.per'));
});
