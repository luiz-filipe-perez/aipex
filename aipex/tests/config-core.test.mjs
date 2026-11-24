// Spec 016 §3.1-3.6 and Spec 012 §1.2-1.3, §5: the effective object built by loadEffectiveConfig.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEffectiveConfig } from '../scripts/lib/config-core.mjs';
import { userPath, wsPath, aipeDir } from '../scripts/lib/paths.mjs';

const NOW = '2026-11-24T10:00:00Z';

/** Temp user dir and workspace; `files` maps 'user:policy' / 'ws:config' etc. to JSON values. */
export function setup(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-cfg-'));
  const ws = path.join(root, 'ws');
  fs.mkdirSync(aipeDir(ws), { recursive: true });
  const env = { AIPEX_HOME: path.join(root, 'home'), HOME: path.join(root, 'h') };
  for (const [k, v] of Object.entries(files)) {
    const [layer, name] = k.split(':');
    const f = layer === 'ws' ? wsPath(ws, name) : userPath(env, name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v));
  }
  return { root, ws, env };
}

export const load = (s, extra = {}) =>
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
    { window: 'binding', reserveUnits: 0.15, action: 'stopNew' },
    { window: 'any', pace: 'over', action: 'downshift' },
    { blocked: true, action: 'excludeHarness' },
  ]);
  assert.equal(e.policy.qa.depth, 'risk');
  assert.equal(e.policy.qa.differentModel, true);
  assert.deepEqual(e.policy.escalation, { afterFailures: 2, maxStepsUp: 2, preferCrossHarness: true });
  assert.deepEqual(e.limits, { sources: ['agentistics', 'cli', 'manual', 'ledger'], ttlMinutes: { agentistics: 15, cli: 15, manual: 60 }, paceTolerancePct: 10 });
  assert.deepEqual(e.agentistics, { mode: 'auto' });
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
      { window: 'binding', reserveUnits: 0.2, action: 'stopNew' }, // 0.20 > 0.15: tighter
    ] },
  });
  const r = load(s);
  const b = r.effective.policy.brakes;
  assert.equal(b.length, 5);
  assert.deepEqual(b[0], { window: 'binding', reserveUnits: 0.3, action: 'limit', maxFronts: 1 });
  assert.deepEqual(b[1], { window: 'binding', reserveUnits: 0.2, action: 'stopNew' });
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
