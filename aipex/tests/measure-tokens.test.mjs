// scripts/measure-tokens.mjs: offline, deterministic where it can be, honest about what it cannot measure.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { measureScenarios, measureFixed, measureRouting, measureValue, measureAll } from '../scripts/measure-tokens.mjs';
import { MAX_CTX } from '../scripts/lib/context-budget.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = { rungs: [
  { id: 'c-small', harness: 'c', costIndex: 1, price: [{ from: '2026-01-01', in: 1, out: 5, unit: 'usd/Mtok' }] },
  { id: 'c-big', harness: 'c', costIndex: 5, price: [{ from: '2026-01-01', in: 15, out: 75, unit: 'usd/Mtok' }] },
] };
const line = (o) => JSON.stringify(o);
const dec = (id, rung) => line({ t: 'decision', id, harness: 'c', rung });
const out = (id, extra) => line({ t: 'outcome', id, at: '2026-12-01T10:00:00Z', tokens: 2_000_000, ...extra });

test('scenarios grow with what is added and stay under the SessionStart ceiling', () => {
  const { scenarios, applied } = measureScenarios(ROOT);
  assert.deepEqual(scenarios.map((s) => s.id), ['minimal', 'adjustments', 'overrides']);
  assert.ok(applied.adjustments > 0 && applied.overrides > 0, 'fixtures were really applied');
  assert.ok(scenarios[0].chars < scenarios[1].chars && scenarios[1].chars < scenarios[2].chars);
  for (const s of scenarios) { assert.ok(s.chars <= MAX_CTX); assert.equal(s.tokens, Math.ceil(s.chars / 4)); assert.ok(s.bytes >= s.chars); }
});

test('fixed text is discovered, not listed, and descriptions respect the combined cap', () => {
  const f = measureFixed(ROOT);
  assert.ok(f.descriptions.length >= 10 && f.fragment.chars > 0 && f.bodiesTotal.chars > f.descriptionsTotal.chars);
  assert.ok(f.descriptionsTotal.chars <= 3000);
});

test('routing: no outcome means not measured, and no saving is invented', () => {
  const r = measureRouting('', catalog);
  assert.equal(r.state, 'not measured');
  assert.equal(r.estimatedSavedVsStrongestRung, null);
});

test('routing: tokens are measured; money is estimated only with input and output tokens', () => {
  const noSplit = measureRouting([dec('a', 'c-small'), out('a')].join('\n'), catalog);
  assert.equal(noSplit.state, 'measured');
  assert.equal(noSplit.tokensPerRung['c-small'], 2_000_000);
  assert.equal(noSplit.estimatedSavedVsStrongestRung, null);
  const split = measureRouting([dec('b', 'c-small'), out('b', { inputTokens: 1_000_000, outputTokens: 1_000_000 })].join('\n'), catalog);
  assert.deepEqual(split.estimatedSavedVsStrongestRung, { USD: 84 }); // (15+75) - (1+5)
  const onTop = measureRouting([dec('c', 'c-big'), out('c', { inputTokens: 1_000_000, outputTokens: 1_000_000 })].join('\n'), catalog);
  assert.deepEqual(onTop.estimatedSavedVsStrongestRung, { USD: 0 });
});

test('value: empty is not measured; a small sample is insufficient', () => {
  assert.equal(measureValue('').state, 'not measured');
  const e = { schema: 'aipex/value-entry/1', id: 'v-00000001', day: '2026-12-01', group: 'before', kind: 'docs', activeMinutes: 5, reruns: 0, qaRejects: 0, handoffRounds: 1,
    source: { activeMinutes: 'typed', reruns: 'typed', qaRejects: 'typed', handoffRounds: 'typed' } };
  const v = measureValue(JSON.stringify(e));
  assert.equal(v.state, 'insufficient sample');
  assert.deepEqual(v.rows, []);
});

test('CLI: offline run with explicit empty inputs exits 0 and prints JSON that names its formula', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'measure-tokens.mjs'), '--json', '--ledger', '/nonexistent', '--value', '/nonexistent'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const m = JSON.parse(r.stdout);
  assert.equal(m.schema, 'aipex/measure-tokens/1');
  assert.equal(m.formula, 'ceil(characters / 4)');
  assert.equal(m.routing.state, 'not measured');
  assert.equal(m.perSession.length, 3);
  assert.deepEqual(measureAll({ root: ROOT }).overBudget, []);
});
