// Spec 010 §3.4 catalog, §4.1 plans, 020 §3.2.2 adapters, 012 §8 CATALOG_GAP, and A11 (no model name in code).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './config-fixture.mjs';
import { validateCatalog, loadCatalog, shippedCatalog, shippedPlans } from '../scripts/lib/catalog.mjs';
import { ADAPTERS } from '../scripts/lib/harness-adapters.mjs';
import { loadEffectiveConfig } from '../scripts/lib/config-core.mjs';
import { cli as catalogCli } from '../scripts/catalog.mjs';
import { cli as doctor } from '../scripts/doctor.mjs';
import { CATALOG } from './fixtures/router/fixture.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ids = (list) => list.map((x) => x.id).sort();
const run = (fn, argv, env) => { const out = []; const errs = []; const code = fn(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env }); return { code, out: out.join('\n'), errs: errs.join('\n') }; };

test('validate: every error and warning id on a crafted catalog', () => {
  const bad = JSON.parse(JSON.stringify(CATALOG));
  bad.rungs.push({ ...bad.rungs[0] }); // CAT_DUP_ID
  bad.rungs.push({ id: 'x-ghost', harness: 'h-z', model: 'm', class: 'fast', efforts: ['low'], costIndex: 1 }); // CAT_HARNESS_UNKNOWN
  bad.rungs.push({ id: 'x-free', harness: 'h-a', model: 'm', class: 'fast', efforts: ['low'] }); // CAT_NO_COST
  bad.rungs.push({ id: 'x-overlap', harness: 'h-a', model: 'm', class: 'fast', efforts: ['low'],
    price: [{ from: '2026-01-01', until: '2026-06-01', in: 1, out: 1, unit: 'usd/Mtok' }, { from: '2026-05-01', in: 1, out: 1, unit: 'usd/Mtok' }] });
  bad.rungs.push({ id: 'x-effortless', harness: 'h-a', model: 'm', class: 'fast', efforts: [], costIndex: 1 }); // CAT_EFFORTS_EMPTY
  bad.rungs.push({ id: 'x-new', harness: 'h-a', model: 'm', class: null, efforts: ['low'], costIndex: 1 }); // CAT_CLASS_NULL
  const v = validateCatalog(bad);
  assert.deepEqual([...new Set(ids(v.errors))], ['CAT_DUP_ID', 'CAT_EFFORTS_EMPTY', 'CAT_HARNESS_UNKNOWN', 'CAT_NO_COST', 'CAT_PRICE_OVERLAP']);
  assert.deepEqual([...new Set(ids(v.warnings))], ['CAT_CLASS_NULL', 'CAT_MODEL_NULL']);
  assert.deepEqual(validateCatalog(CATALOG).errors, []);
});

test('the shipped catalog validates; every gap is a null model, never a guessed one', () => {
  const cat = shippedCatalog();
  assert.deepEqual(validateCatalog(cat).errors, []);
  for (const r of cat.rungs) {
    assert.ok(r.class && Array.isArray(r.efforts) && (r.price || typeof r.costIndex === 'number'), r.id);
    for (const p of r.price || []) assert.ok(p.from && p.unit && 'checkedAt' in p, r.id);
  }
});

test('020 §3.2.2: each adapter declares launch and pre-tool hook, and the shipped catalog copies them', () => {
  const cat = shippedCatalog();
  assert.deepEqual(Object.keys(cat.harnesses).sort(), Object.keys(ADAPTERS).sort());
  for (const [h, a] of Object.entries(ADAPTERS)) {
    assert.ok(Array.isArray(a.launch.command) && (a.launch.model.length === 0 || a.launch.model.includes('{model}')) && typeof a.preToolHook === 'boolean', h);
    assert.deepEqual(cat.harnesses[h], { launch: a.launch, preToolHook: a.preToolHook }, h); // the catalog copies only these two (slice 9 added install and usage)
  }
});

test('shipped plans: every offer carries id and capacityUnits; the loader resolves capacity from them', () => {
  for (const [h, { offers }] of Object.entries(shippedPlans().harnesses)) {
    for (const o of offers) assert.ok(typeof o.id === 'string' && o.capacityUnits > 0 && o.billing, `${h} ${o.id}`);
  }
  const s = setup({ 'user:accounts': { accounts: [{ harness: 'claude', label: 'mine', billing: 'subscription', plan: 'claude-max-5x', answeredBy: 'human' }] } });
  const e = loadEffectiveConfig({ workspace: s.ws, env: s.env }).effective;
  assert.deepEqual(e.accounts[0].capacity, { units: 5, source: 'plan' });
  const own = setup({ 'user:accounts': { accounts: [{ harness: 'claude', label: 'mine', billing: 'subscription', plan: 'claude-max-5x', answeredBy: 'human' }] },
    'user:plans': { harnesses: { claude: { offers: [{ id: 'claude-max-5x', capacityUnits: 4 }] } } } });
  assert.equal(loadEffectiveConfig({ workspace: own.ws, env: own.env }).effective.accounts[0].capacity.units, 4); // the person's file wins
});

test('loadCatalog merges ~/.aipex/catalog.json by harness and rung id, freezes it and hashes it', () => {
  const s = setup({ 'user:catalog': { schema: 'aipex/catalog/1', rungs: [{ ...shippedCatalog().rungs.find((r) => r.id === 'codex-mid'), model: 'model-x' }] } });
  const r = loadCatalog({ env: s.env });
  assert.equal(r.catalog.rungs.find((x) => x.id === 'codex-mid').model, 'model-x');
  assert.equal(r.catalog.rungs.length, shippedCatalog().rungs.length);
  assert.ok(Object.isFrozen(r.catalog.rungs[0]));
  assert.match(r.catalog.hash, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(r.catalog.hash, loadCatalog({ env: setup().env }).catalog.hash);
  const broken = setup({ 'user:catalog': '{nope' });
  assert.deepEqual(loadCatalog({ env: broken.env }).errors.map((e) => e.id), ['CAT_JSON']);
});

test('aipex catalog validate|show: envelope, exits 0, 3 and 2', () => {
  const ok = run(catalogCli, ['validate', '--json'], setup().env);
  assert.equal(ok.code, 0);
  const d = JSON.parse(ok.out);
  assert.equal(d.command, 'catalog validate');
  assert.ok(d.warnings.some((w) => w.id === 'CAT_MODEL_NULL' && w.message_pt));
  const dup = setup({ 'user:catalog': { schema: 'aipex/catalog/1', rungs: [{ id: 'x', harness: 'nowhere', model: 'm', class: 'fast', efforts: ['low'], costIndex: 1 }] } });
  assert.equal(run(catalogCli, ['validate'], dup.env).code, 3);
  assert.equal(run(catalogCli, ['validate'], setup({ 'user:catalog': '[' }).env).code, 3);
  const show = run(catalogCli, ['show'], { ...setup().env, AIPEX_NOW: '2026-11-24T10:00:00Z' });
  assert.equal(show.code, 0);
  assert.match(show.out, /claude-mid\tclaude\tstandard/);
  assert.equal(run(catalogCli, ['bogus'], setup().env).code, 2);
  assert.equal(run(catalogCli, ['show', '--path', 'x'], setup().env).code, 2);
});

test('doctor: CATALOG_GAP for a class with no model on any enabled harness', () => {
  const doc = (accounts) => {
    const s = setup({ 'user:accounts': { accounts } });
    const r = run(doctor, ['--json'], { ...s.env, AIPEX_NOW: '2026-11-24T10:00:00Z', AIPEX_WORKSPACE: s.ws });
    return JSON.parse(r.out).data.findings.filter((f) => f.id === 'CATALOG_GAP');
  };
  const codex = doc([{ harness: 'cursor', label: 'c', billing: 'api-personal', answeredBy: 'human' }]); // A13: codex has models now; cursor has no model argument
  assert.deepEqual(codex.map((f) => f.class), ['fast', 'standard', 'reasoning']);
  assert.ok(codex[0].kinds.includes('sweep') && codex[0].message_en && codex[0].message_pt);
  assert.deepEqual(doc([{ harness: 'claude', label: 'c', billing: 'subscription', plan: 'claude-pro', answeredBy: 'human' }]), []);
});

test('A11: no model name in scripts/ (the shipped data files excluded)', () => {
  const names = new Set();
  for (const r of shippedCatalog().rungs) if (r.model) names.add(r.model);
  for (const r of CATALOG.rungs) if (r.model) names.add(r.model);
  for (const f of fs.readdirSync(path.join(ROOT, 'agents'))) {
    const m = /^model:\s*(\S+)/m.exec(fs.readFileSync(path.join(ROOT, 'agents', f), 'utf8'));
    if (m) names.add(m[1]);
  }
  const files = fs.readdirSync(path.join(ROOT, 'scripts'), { recursive: true })
    .filter((f) => /\.(mjs|js)$/.test(f) && !f.split(path.sep).includes('data'));
  assert.ok(files.length > 10);
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8').toLowerCase();
    for (const n of names) assert.ok(!new RegExp(`\\b${n.replace(/[-.]/g, '\\$&')}\\b`).test(src), `${f} names ${n}`);
  }
});
