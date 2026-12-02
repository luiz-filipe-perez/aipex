// Spec 010 §3.4 (A13 amendment) and 038 R8: a model row per harness, CATALOG_GAP as an expected note,
// the catalog next step, and route never exiting 13 on what `init` produced for a harness with a model argument.
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, runInit } from './onboard-fixture.mjs';
import { shippedCatalog, validateCatalog } from '../scripts/lib/catalog.mjs';
import { cli as route } from '../scripts/route.mjs';
import { cli as doctor } from '../scripts/doctor.mjs';
import { cli as status } from '../scripts/status.mjs';

const REAL = { 'user:catalog': { schema: 'aipex/catalog/1' }, 'user:layout': { layout: 1 } }; // no user rows: the shipped catalog decides
const cap = (fn, argv, env) => {
  const out = []; const errs = [];
  const code = fn(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
};
const NEXT = 'Next: set "model" on the empty rows of catalog.json in your AIPEx user folder, then run: aipex catalog validate';
const gaps = (s) => cap(doctor, ['--json'], s.env).json().data.findings.filter((f) => f.id === 'CATALOG_GAP');

test('R-A: shipped rows: every codex and gemini row has a model and verified:false; cursor, copilot, kimi stay null', () => {
  const rungs = shippedCatalog().rungs;
  for (const h of ['codex', 'gemini']) {
    const mine = rungs.filter((r) => r.harness === h);
    assert.equal(mine.length, 3, h);
    for (const r of mine) assert.ok(typeof r.model === 'string' && r.model && r.verified === false, r.id);
  }
  for (const h of ['cursor', 'copilot', 'kimi']) for (const r of rungs.filter((x) => x.harness === h)) assert.equal(r.model, null, r.id);
  assert.deepEqual(validateCatalog(shippedCatalog()).errors, []);
});

for (const h of ['codex', 'gemini']) {
  test(`R-B end to end: only ${h}: init, then route exits 0 with a model, doctor has no CATALOG_GAP, init and status add no catalog Next`, () => {
    const s = world({ detect: [h], files: REAL });
    const i = runInit(s, [], { input: ['1', 'y'] });
    assert.equal(i.code, 0, i.errs);
    assert.ok(!i.out.includes(NEXT));
    const r = cap(route, ['--kind', 'docs', '--dry-run', '--json'], s.env);
    assert.equal(r.code, 0, r.errs + r.out);
    const d = r.json().data;
    assert.equal(d.harness, h);
    assert.ok(typeof d.model === 'string' && d.model, 'a model is named');
    assert.deepEqual(gaps(s), []);
    const st = cap(status, ['--no-probe'], s.env);
    assert.ok(!st.out.includes(NEXT));
  });
}

test('R-C: a user catalog that nulls a codex model: route 13, doctor warns, init and status end with the fill command', () => {
  const nulled = { schema: 'aipex/catalog/1', rungs: shippedCatalog().rungs.filter((r) => r.harness === 'codex').map((r) => ({ ...r, model: null })) };
  const s = world({ detect: ['codex'], files: { 'user:catalog': nulled, 'user:layout': { layout: 1 } } });
  const i = runInit(s, [], { input: ['1', 'y'] });
  assert.equal(i.code, 0, i.errs);
  assert.equal(i.out.trim().split('\n').pop(), NEXT);
  assert.equal(cap(route, ['--kind', 'docs', '--dry-run', '--json'], s.env).code, 13);
  const g = gaps(s);
  assert.ok(g.length > 0 && g.every((f) => f.severity === 'warn'));
  assert.equal(cap(status, ['--no-probe'], s.env).out.trim().split('\n').pop(), NEXT);
  assert.equal(cap(doctor, ['--quiet'], s.env).code, 4);
  // N6: the Next line is human output only
  const ij = runInit(s, ['--json'], { input: ['1', 'y'] });
  assert.ok(!ij.out.includes('catalog validate'));
  const id = runInit(s, ['--dry-run'], { input: ['1', 'y'] });
  assert.ok(!id.out.includes('catalog validate'));
});

test('N1: only codex with policy docs=frontier (no frontier rung): CATALOG_GAP is warn, route exits 13 with the catalog message', () => {
  const s = world({ detect: ['codex'], files: { ...REAL, 'user:policy': { kinds: { docs: { class: 'frontier' } } } } });
  runInit(s, [], { input: ['1', 'y'] });
  const g = gaps(s);
  assert.ok(g.some((f) => f.severity === 'warn'));
  const r = cap(route, ['--kind', 'docs', '--dry-run', '--json'], s.env);
  assert.equal(r.code, 13);
  assert.ok(!r.out.includes('takes a model argument'));
});

test('R-D: only cursor (no model argument): CATALOG_GAP is an info note, doctor exits 0 for it, no catalog Next', () => {
  const s = world({ detect: ['cursor-agent'], files: REAL });
  const i = runInit(s, [], { input: ['1', 'y'] });
  assert.equal(i.code, 0, i.errs + i.out);
  const g = gaps(s);
  assert.ok(g.length > 0 && g.every((f) => f.severity === 'info'));
  assert.ok(!cap(status, ['--no-probe'], s.env).out.includes(NEXT));
  const i2 = runInit(s, ['--dry-run'], { input: ['1', 'y'] });
  assert.ok(!i2.out.includes(NEXT));
  const r = cap(route, ['--kind', 'docs', '--dry-run', '--json'], s.env); // N2: the message says the harness takes no model
  assert.equal(r.code, 13);
  assert.ok(r.out.includes('takes a model argument'));
  const warns = cap(doctor, ['--json'], s.env).json().data.findings.filter((f) => f.severity === 'warn' && f.id === 'CATALOG_GAP');
  assert.deepEqual(warns, []);
});
