// Slice 7 shell: `aipex route outcome`, the F2 flags, the ledger summary and the 017 `ledger` origin in `aipex route` and
// `aipex limits` (Spec 010 §3.9, §5.1; 017 §3.2, A7). Temp HOME and workspace; invented harnesses, models and accounts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setup } from './config-fixture.mjs';
import { cli } from '../scripts/route.mjs';
import { cli as limits } from '../scripts/limits.mjs';
import { wsPath } from '../scripts/lib/paths.mjs';
import { CATALOG, NOW, acct } from './fixtures/router/fixture.mjs';

function env0({ accounts = [acct('h-a', 'subscription')], policy, config, ledgerLines, layout = true } = {}) {
  const f = { 'user:accounts': { accounts }, 'user:catalog': CATALOG };
  if (policy) f['user:policy'] = policy;
  if (config) f['user:config'] = config;
  if (layout) f['ws:layout'] = { layout: 1 };
  if (ledgerLines) f['ws:ledger'] = `${ledgerLines.map((l) => JSON.stringify(l)).join('\n')}\n`;
  const s = setup(f);
  s.env = { ...s.env, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, LANG: 'en_US.UTF-8' };
  return s;
}
function run(s, argv, fn = cli) {
  const out = []; const errs = [];
  const code = fn(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: s.env });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}
const ledger = (s) => { try { return fs.readFileSync(wsPath(s.ws, 'ledger'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const ago = (h) => new Date(Date.parse(NOW) - h * 3600000).toISOString();

test('route outcome: one outcome line per decision with the 010 §3.9 fields; a second one writes nothing', () => {
  const s = env0();
  const id = run(s, ['--kind', 'docs', '--json']).json().data.id;
  const r = run(s, ['outcome', '--id', id, '--result', 'ok', '--qa', 'pass', '--tokens', '12000', '--minutes', '7', '--cost', '0.42', '--json']);
  assert.equal(r.code, 0);
  assert.deepEqual([r.json().command, r.json().data.id, r.json().data.recorded], ['route outcome', id, true]);
  const line = ledger(s).at(-1);
  assert.deepEqual(line, { schema: 'aipex/ledger/1', t: 'outcome', id, at: '2026-11-24T14:05:00.000Z', result: 'ok', qa: 'pass', tokens: 12000, minutes: 7, cost: 0.42, estimated: false });
  const again = run(s, ['outcome', '--id', id, '--result', 'failed', '--json']);
  assert.deepEqual([again.code, again.json().data.already], [0, true]);
  assert.equal(ledger(s).filter((l) => l.t === 'outcome').length, 1);
  const est = run(s, ['--kind', 'docs', '--json']).json().data.id;
  run(s, ['outcome', '--id', est, '--result', 'retry', '--tokens', '500', '--estimated']);
  assert.deepEqual([ledger(s).at(-1).result, ledger(s).at(-1).estimated, ledger(s).at(-1).qa, ledger(s).at(-1).cost], ['retry', true, null, null]);
});

test('route outcome: unknown id, bad result, bad qa, a negative number and a missing result exit 2', () => {
  const s = env0();
  const id = run(s, ['--kind', 'docs', '--json']).json().data.id;
  assert.equal(run(s, ['outcome', '--id', 'r-nope', '--result', 'ok', '--json']).json().errors[0].id, 'ROUTE_UNKNOWN_ID');
  for (const bad of [['--result', 'great'], ['--result', 'ok', '--qa', 'meh'], ['--result', 'ok', '--tokens', '-3'], ['--result', 'ok', '--cost', 'x'], []]) {
    assert.equal(run(s, ['outcome', '--id', id, ...bad]).code, 2, bad.join(' '));
  }
  assert.equal(ledger(s).filter((l) => l.t === 'outcome').length, 0);
});

test('--parallel-live at caps.parallel.max exits 11 with brake CAP_PARALLEL; the decision line is in the ledger', () => {
  const s = env0();
  const r = run(s, ['--kind', 'docs', '--parallel-live', '3', '--json']);
  assert.equal(r.code, 11);
  const d = r.json().data;
  assert.deepEqual([d.brake.code, d.model, d.launch], ['CAP_PARALLEL', null, null]);
  assert.equal(ledger(s).at(-1).id, d.id);
  assert.match(run(s, ['--kind', 'docs', '--parallel-live', '3']).errs, /CAP_PARALLEL/);
  assert.match(run(s, ['--kind', 'docs', '--parallel-live', '3']).errs, /Wait: nothing opens now, and the work is not refused/);
  assert.match(run(s, ['--kind', 'docs', '--parallel-live', '3', '--lang', 'pt']).errs, /Espere: nada abre agora/);
  assert.equal(run(s, ['--kind', 'docs', '--parallel-live', 'two']).code, 2);
  assert.equal(run(s, ['--kind', 'docs', '--parallel-live', '1', '--browser', '--json']).code, 0);
});

test('QA N2: route outcome refuses a decision that exited 11 (nothing was dispatched) and writes nothing', () => {
  const s = env0();
  const id = run(s, ['--kind', 'docs', '--parallel-live', '3', '--json']).json().data.id;
  const before = ledger(s).length;
  const r = run(s, ['outcome', '--id', id, '--result', 'ok', '--tokens', '10', '--json']);
  assert.deepEqual([r.code, r.json().errors[0].id], [2, 'OUTCOME_NOT_DISPATCHED']);
  assert.match(r.json().errors[0].message_pt, /não despachou/);
  assert.equal(ledger(s).length, before);
});

test('--coordinator reserves that harness for workers while its band is not clear (A24 through the shell)', () => {
  const s = env0({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')] });
  assert.equal(run(s, ['--kind', 'docs', '--dry-run', '--json']).json().data.harness, 'h-b'); // both unknown: cheaper h-b
  const d = run(s, ['--kind', 'docs', '--coordinator', 'h-b', '--dry-run', '--json']).json().data;
  assert.equal(d.harness, 'h-a');
  assert.ok(d.skipped.some((x) => x.code === 'LEADER_RESERVE'));
});

test('the ledger summary reaches route: a bucket over its mix moves the pick', () => {
  const accounts = [acct('h-a', 'subscription'), acct('h-b', 'subscription')];
  const probe = env0({ accounts });
  const idB = run(probe, ['--kind', 'docs', '--dry-run', '--json']).json().data.account;
  const lines = [
    { t: 'decision', id: 'r-1', at: ago(5), harness: 'h-b', account: idB, rung: 'h-b-fast' }, { t: 'outcome', id: 'r-1', at: ago(4), result: 'ok', cost: 70 },
    { t: 'decision', id: 'r-2', at: ago(3), harness: 'h-b', account: idB, rung: 'h-b-mid' }, { t: 'outcome', id: 'r-2', at: ago(2), result: 'ok', cost: 30 },
  ];
  const s = env0({ accounts, ledgerLines: lines, policy: { mix: { 'h-b': { targets: { light: 70, mid: 15, strong: 10, top: 5 }, tolerance: 5, window: 'month', measure: 'cost' } } } });
  const d = run(s, ['--kind', 'docs', '--dry-run', '--json']).json().data;
  assert.equal(d.harness, 'h-a');
  assert.ok(d.reasons.some((x) => x.code === 'MIX_OVER'));
});

test('017 A7 end to end: the ledger origin in route quota and in aipex limits is estimated with LEDGER_BLIND_SPOT', () => {
  const accounts = [acct('h-a', 'subscription', { windows: ['5h'] })];
  const probe = env0({ accounts });
  const id = run(probe, ['--kind', 'docs', '--dry-run', '--json']).json().data.account;
  const lines = [{ t: 'decision', id: 'r-1', at: ago(2), harness: 'h-a', account: id, rung: 'h-a-mid' }, { t: 'outcome', id: 'r-1', at: ago(1), result: 'ok', tokens: 9000 }];
  const s = env0({ accounts, ledgerLines: lines, config: { limits: { manualCaps: { [id]: { '5h': 10000 } } } } });
  const r = run(s, ['--kind', 'docs', '--dry-run', '--json']);
  assert.equal(r.code, 0); // 90% of the declared 5h cap: past the minimum brake, so it decelerates (owner decision 2026-11-25)
  assert.equal(r.json().data.class, 'fast');
  assert.equal(r.json().data.decelerate.maxFronts, 1);
  const q = r.json().data.quota[0];
  assert.deepEqual([q.origin, q.confidence, q.band], ['ledger', 'estimated', 'minimum']);
  const l = run(s, ['--json', '--no-probe'], limits).json().data.records[0];
  assert.deepEqual([l.origin, l.confidence, l.band], ['ledger', 'estimated', 'minimum']);
  assert.ok(l.caveats.includes('LEDGER_BLIND_SPOT'));
  const off = env0({ accounts, ledgerLines: lines, config: { limits: { sources: ['agentistics', 'cli', 'manual'], manualCaps: { [id]: { '5h': 10000 } } } } });
  assert.equal(run(off, ['--json', '--no-probe'], limits).json().data.records[0].origin, 'none'); // origin disabled
  const empty = env0({ accounts, ledgerLines: [lines[0]] });
  assert.equal(run(empty, ['--json', '--no-probe'], limits).json().data.records[0].failure.code, 'NO_READING');
});
