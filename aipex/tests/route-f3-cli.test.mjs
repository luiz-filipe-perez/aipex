// Slice 8 shell: `--attempt`, `--last-failure`, `--prev` on `aipex route` (Spec 010 §6). The shell reads the previous decision
// and its outcome from the ledger; `route` stays pure. Temp HOME and workspace; invented harnesses, models and accounts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setup } from './config-fixture.mjs';
import { cli } from '../scripts/route.mjs';
import { wsPath } from '../scripts/lib/paths.mjs';
import { CATALOG, NOW, acct } from './fixtures/router/fixture.mjs';

function env0({ accounts = [acct('h-a', 'subscription')], policy } = {}) {
  const f = { 'user:accounts': { accounts }, 'user:catalog': CATALOG, 'ws:layout': { layout: 1 } };
  if (policy) f['user:policy'] = policy;
  const s = setup(f);
  s.env = { ...s.env, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, LANG: 'en_US.UTF-8' };
  return s;
}
function run(s, argv) {
  const out = []; const errs = [];
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: s.env });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}
const ledger = (s) => fs.readFileSync(wsPath(s.ws, 'ledger'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('--prev and --last-failure: one step up from the previous decision; the line keeps attempt, event, prev and step', () => {
  const s = env0();
  const first = run(s, ['--kind', 'docs', '--json']).json().data;
  assert.deepEqual([first.rung, first.effort], ['h-a-mid', 'medium']);
  const r = run(s, ['--prev', first.id, '--last-failure', 'qa-reject', '--json']);
  assert.equal(r.code, 0);
  const d = r.json().data;
  assert.deepEqual([d.kind, d.rung, d.effort, d.escalation.step, d.escalation.attempt, d.escalation.previous], ['docs', 'h-a-mid', 'high', 1, 2, first.id]);
  const line = ledger(s).at(-1);
  assert.deepEqual([line.id, line.attempt, line.lastFailure, line.prev, line.step, line.signals], [d.id, 2, 'qa-reject', first.id, 1, []]);
  assert.ok(JSON.stringify(line).length <= 2048);
});

test('an outcome with --qa reject feeds the ladder: --prev alone steps up', () => {
  const s = env0();
  const first = run(s, ['--kind', 'docs', '--json']).json().data;
  run(s, ['outcome', '--id', first.id, '--result', 'retry', '--qa', 'reject']);
  const d = run(s, ['--prev', first.id, '--json']).json().data;
  assert.deepEqual([d.rung, d.effort, d.escalation.lastFailure, d.escalation.step], ['h-a-mid', 'high', 'qa-reject', 1]);
  // a plain retry without a named event stays on the same pair until attempt afterFailures + 1
  const t = env0();
  const a = run(t, ['--kind', 'docs', '--json']).json().data;
  run(t, ['outcome', '--id', a.id, '--result', 'retry']);
  const b = run(t, ['--prev', a.id, '--json']).json().data;
  assert.deepEqual([b.rung, b.effort, b.escalation.attempt, b.escalation.step], ['h-a-mid', 'medium', 2, 0]);
  const c = run(t, ['--prev', b.id, '--json']).json().data;
  assert.deepEqual([c.rung, c.effort, c.escalation.attempt, c.escalation.step], ['h-a-mid', 'high', 3, 1]);
});

test('the chain ends: after maxStepsUp the route exits 10 ESCALATION_EXHAUSTED and says the method rule', () => {
  const s = env0();
  let id = run(s, ['--kind', 'docs', '--json']).json().data.id;
  const codes = [];
  for (let i = 0; i < 3; i++) {
    const r = run(s, ['--prev', id, '--last-failure', 'self-report-stuck', '--json']);
    codes.push(r.code);
    id = r.json().data.id;
  }
  assert.deepEqual(codes, [0, 0, 10]);
  const last = ledger(s).at(-1);
  assert.deepEqual([last.approval, last.step], ['ask', 3]);
  const text = run(s, ['--prev', ledger(s).at(-2).id, '--last-failure', 'self-report-stuck']);
  assert.equal(text.code, 10);
  assert.match(text.out, /ESCALATION_EXHAUSTED/);
  assert.match(text.out, /Two attempts, then deliver as is and the owner decides/);
  const pt = run(s, ['--prev', ledger(s).at(-2).id, '--last-failure', 'self-report-stuck', '--lang', 'pt']);
  assert.match(pt.out, /Duas tentativas/);
  // the proposed step is approved like any exit 10
  assert.equal(run(s, ['approve', '--id', last.id, '--quote', 'go one more step', '--json']).code, 0);
});

test('top of the ladder: exit 10 with no pick prints the rule and has nothing to approve', () => {
  const s = env0({ policy: { kinds: { docs: { class: 'frontier', effort: 'max' } } } });
  const top = run(s, ['--kind', 'docs', '--json']).json().data; // frontier on a subscription asks: exit 10, still a decision
  assert.deepEqual([top.rung, top.effort], ['h-a-top', 'max']);
  const r = run(s, ['--prev', top.id, '--last-failure', 'qa-reject']);
  assert.equal(r.code, 10);
  assert.match(r.out, /ESCALATION_EXHAUSTED/);
  assert.equal(ledger(s).at(-1).rung, null);
  assert.equal(run(s, ['approve', '--id', ledger(s).at(-1).id, '--quote', 'fine by me, go']).code, 2);
});

test('--prev refusals: unknown id, a decision that dispatched nothing, no workspace; bad --attempt or --last-failure exit 2', () => {
  const s = env0();
  assert.equal(run(s, ['--prev', 'r-nope', '--json']).json().errors[0].id, 'ROUTE_UNKNOWN_ID');
  const braked = run(s, ['--kind', 'docs', '--parallel-live', '3', '--json']).json().data;
  assert.equal(run(s, ['--prev', braked.id, '--json']).json().errors[0].id, 'PREV_NOT_DISPATCHED');
  for (const bad of [['--attempt', '0'], ['--attempt', 'two'], ['--last-failure', 'boom']]) {
    assert.equal(run(s, ['--kind', 'docs', ...bad]).code, 2, bad.join(' '));
  }
  const n = ledger(s).length;
  const t = env0();
  t.env = { ...t.env, AIPEX_WORKSPACE: undefined };
  delete t.env.AIPEX_WORKSPACE;
  const cwd = process.cwd();
  process.chdir(t.root);
  try { assert.equal(run(t, ['--prev', 'r-x', '--dry-run', '--json']).code, 2); } finally { process.chdir(cwd); }
  assert.equal(ledger(s).length, n);
});

test('qa.suggested and next reach the JSON; --kind with --prev keeps the given kind', () => {
  const s = env0({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')] });
  const d = run(s, ['--signals', 'silent,decided', '--json']).json().data;
  assert.equal(d.qa.required, true);
  assert.equal(d.qa.suggested.harness, d.harness === 'h-a' ? 'h-b' : 'h-a');
  assert.ok(d.next && d.next.rung);
  const q = run(s, ['--prev', d.id, '--kind', 'spec-impl', '--last-failure', 'rate-limited', '--json']).json().data;
  assert.deepEqual([q.kind, q.class], ['spec-impl', d.class]);
  assert.notEqual(q.harness, d.harness);
});
