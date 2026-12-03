// `aipex route` and `aipex route approve` against a temp HOME and workspace (Spec 010 §3.2, §3.7-§3.9).
// Invented harnesses and models; no network, no real harness, no Agentistics.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './config-fixture.mjs';
import { cli } from '../scripts/route.mjs';
import { run as aipex } from '../install.mjs';
import { wsPath, userPath } from '../scripts/lib/paths.mjs';
import { NO_TERMINAL_EN } from '../scripts/lib/common-i18n.mjs';
import { CATALOG, NOW, acct } from './fixtures/router/fixture.mjs';

function env0({ accounts = [acct('h-a', 'subscription')], policy, approvers, layout = true, files = {} } = {}) {
  const f = { 'user:accounts': { accounts, ...(approvers ? { approvers } : {}) }, 'user:catalog': CATALOG, ...files };
  if (policy) f['user:policy'] = policy;
  if (layout) f['ws:layout'] = { layout: 1 };
  const s = setup(f);
  s.env = { ...s.env, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, LANG: 'en_US.UTF-8' };
  return s;
}
function run(s, argv, opts = {}) {
  const out = []; const errs = [];
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: s.env, ...opts });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}
const ledger = (s) => { try { return fs.readFileSync(wsPath(s.ws, 'ledger'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const tree = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort().join('|') : '');

test('route --json: envelope, decision id, one ledger line without billing, label, contact or path', () => {
  const s = env0();
  const r = run(s, ['--kind', 'docs', '--unit', 'u-1', '--task', 't-9', '--json']);
  assert.equal(r.code, 0);
  const env = r.json();
  assert.deepEqual([env.ok, env.command, env.schemaVersion, env.needsApproval], [true, 'route', 1, null]);
  assert.match(env.data.id, /^r-20261124T140500-[0-9a-f]{4}$/);
  assert.match(env.data.catalog, /^sha256:/);
  const [line] = ledger(s);
  assert.deepEqual([line.t, line.id, line.rung, line.model, line.unit, line.task, line.journey], ['decision', env.data.id, 'h-a-mid', 'model-a-mid', 'u-1', 't-9', null]);
  for (const k of ['kind', 'matchedRule', 'class', 'effort', 'harness', 'account', 'approval', 'reasonRequired', 'reason', 'effective', 'catalog', 'priceDate']) assert.ok(k in line, k);
  const raw = fs.readFileSync(wsPath(s.ws, 'ledger'), 'utf8');
  for (const banned of ['subscription', 'h-a plan', 'h-a-id', s.root]) assert.ok(!raw.includes(banned), banned);
  assert.ok(raw.length < 2048);
});

test('--dry-run writes nothing; without a workspace or on layout 0 only --dry-run routes', () => {
  const s = env0();
  const before = tree(s.root);
  assert.equal(run(s, ['--kind', 'docs', '--dry-run', '--json']).code, 0);
  assert.equal(tree(s.root), before);
  const old = env0({ layout: false });
  const b2 = tree(old.root);
  assert.equal(run(old, ['--kind', 'docs']).code, 8);
  assert.equal(tree(old.root), b2);
  assert.equal(run(old, ['--kind', 'docs', '--dry-run']).code, 0);
  const none = env0();
  none.env.AIPEX_WORKSPACE = path.join(none.root, 'nowhere');
  const r = run(none, ['--kind', 'docs', '--json']);
  assert.deepEqual([r.code, r.json().errors[0].id], [2, 'NO_WORKSPACE']);
  assert.equal(run(none, ['--kind', 'docs', '--dry-run']).code, 0);
});

test('A7 end to end: gates.reason exits 10, and with a 15-character reason exits 0 with the reason in the ledger', () => {
  const s = env0({ policy: { gates: { reason: ['h-a:strong'] } } });
  const no = run(s, ['--kind', 'hard-bug', '--json']);
  assert.equal(no.code, 10);
  assert.deepEqual(no.json().needsApproval, { id: no.json().data.id, approval: 'none', reasonRequired: true });
  const yes = run(s, ['--kind', 'hard-bug', '--reason', 'owner asked for this', '--json']);
  assert.equal(yes.code, 0);
  assert.equal(ledger(s).at(-1).reason, 'owner asked for this');
});

test('A8: the ledger line carries the effective fingerprint and it changes with a routing-relevant value', () => {
  const a = env0();
  const b = env0({ policy: { harnesses: { prefer: { bulk: ['h-a'] } } } });
  run(a, ['--kind', 'docs']); run(b, ['--kind', 'docs']);
  const [fa, fb] = [ledger(a)[0].effective.fingerprint, ledger(b)[0].effective.fingerprint];
  assert.match(fa, /^sha256:/);
  assert.notEqual(fa, fb);
  const d1 = run(a, ['--kind', 'docs', '--json', '--dry-run']).json().data;
  const d2 = run(a, ['--kind', 'docs', '--json', '--dry-run']).json().data;
  assert.deepEqual({ ...d1, id: null }, { ...d2, id: null });
});

test('route approve: ask is approved by the quoted words, once; unknown id, no quote and nothing to approve exit 2', () => {
  const s = env0({ policy: { gates: { human: ['h-a-strong'] } } });
  const r = run(s, ['--kind', 'hard-bug', '--json']);
  assert.equal(r.code, 10);
  const id = r.json().data.id;
  const long = 'yes, go ahead '.repeat(30);
  const a = run(s, ['approve', '--id', id, '--quote', long, '--json']);
  assert.equal(a.code, 0);
  const line = ledger(s).at(-1);
  assert.deepEqual([line.t, line.id, line.by, line.quote.length], ['approval', id, 'self', 200]);
  assert.equal(run(s, ['approve', '--id', id, '--quote', 'again', '--json']).json().data.already, true);
  assert.equal(ledger(s).filter((l) => l.t === 'approval').length, 1);
  assert.equal(run(s, ['approve', '--id', 'r-nope', '--quote', 'x']).code, 2);
  assert.equal(run(s, ['approve', '--id', id]).code, 2);
  const ok = run(s, ['--kind', 'docs', '--json']).json().data.id;
  assert.equal(run(s, ['approve', '--id', ok, '--quote', 'sure', '--json']).json().errors[0].id, 'NOTHING_TO_APPROVE');
});

test('route approve: with no terminal the first sentence is the shared NO_TERMINAL text and no token exists (QA-UX-r2 N2)', () => {
  const s = env0({ accounts: [acct('h-a', 'api-company', { approver: 'flagship' })], approvers: { flagship: { label: 'budget owner' } },
    policy: { kinds: { design: { class: 'frontier' } } } });
  const id = run(s, ['--kind', 'design', '--json']).json().data.id;
  const r = run(s, ['approve', '--id', id, '--quote', 'ok'], { terminal: () => null });
  assert.equal(r.code, 5);
  assert.ok(r.errs.includes('NO_TERMINAL: ' + NO_TERMINAL_EN), r.errs);
  assert.ok(!ledger(s).some((l) => l.t === 'approval'));
});

test('route approve: approver needs the terminal token for that decision; the token never reaches stdout', () => {
  const s = env0({ accounts: [acct('h-a', 'api-company', { approver: 'flagship' })], approvers: { flagship: { label: 'budget owner' } },
    policy: { kinds: { design: { class: 'frontier' } } } });
  const r = run(s, ['--kind', 'design', '--json']);
  assert.deepEqual([r.code, r.json().data.approval, r.json().data.approverLabel], [10, 'approver', 'budget owner']);
  const id = r.json().data.id;
  let screen = '';
  const first = run(s, ['approve', '--id', id, '--quote', 'approved by the budget owner', '--json'], { terminal: () => (t) => { screen += t; } });
  assert.deepEqual([first.code, first.json().errors[0].id], [5, 'APPROVAL_TOKEN_SENT']);
  const token = /AIPEX_HUMAN_APPROVAL=(\S+)/.exec(screen)[1];
  assert.ok(!first.out.includes(token));
  assert.equal(ledger(s).filter((l) => l.t === 'approval').length, 0);
  assert.equal(run({ env: { ...s.env, AIPEX_HUMAN_APPROVAL: 'wrong' } }, ['approve', '--id', id, '--quote', 'x']).code, 5);
  const ok = run({ env: { ...s.env, AIPEX_HUMAN_APPROVAL: token } }, ['approve', '--id', id, '--quote', 'approved by the budget owner']);
  assert.equal(ok.code, 0);
  assert.equal(ledger(s).at(-1).by, 'flagship');
  assert.equal(run(s, ['approve', '--id', id, '--quote', 'x'], { terminal: () => null }).code, 0); // already approved
  const r2 = run(s, ['--kind', 'design', '--json']).json().data.id;
  assert.equal(run(s, ['approve', '--id', r2, '--quote', 'x', '--json'], { terminal: () => null }).json().errors[0].id, 'NO_TERMINAL');
  assert.ok(!fs.readFileSync(userPath(s.env, 'approvals'), 'utf8').includes(token)); // only its hash is stored
});

test('exits 12 and 13 print the question or the error and write no ledger line', () => {
  const q = env0({ accounts: [acct('h-b', 'unknown')] });
  const r = run(q, ['--kind', 'docs', '--json']);
  assert.equal(r.code, 12);
  assert.equal(r.json().data.needs, 'billing');
  assert.match(run(q, ['--kind', 'docs']).out, /How is "h-b plan" paid\?/);
  assert.match(run(q, ['--kind', 'docs', '--lang', 'pt']).out, /Como "h-b plan" é cobrada\?/);
  const g = env0({ accounts: [acct('h-c', 'subscription')] });
  const e = run(g, ['--kind', 'docs', '--json']);
  assert.deepEqual([e.code, e.json().errors[0].id], [13, 'CATALOG_GAP']);
  assert.ok(e.json().data.skipped.length);
  assert.deepEqual([ledger(q), ledger(g)], [[], []]);
});

test('usage: lead exits 2; no flag accepts a path to configuration, accounts, catalog or limits (A9)', () => {
  const s = env0();
  assert.equal(run(s, ['--kind', 'lead', '--json']).json().data.id, 'LEADERSHIP_NOT_ROUTED');
  for (const f of ['--catalog', '--accounts', '--limits', '--config', '--effective', '--workspace']) assert.equal(run(s, ['--kind', 'docs', f, 'x']).code, 2, f);
  assert.equal(run(s, ['--kind']).code, 2);
});

test('an invalid configuration exits 3 with no decision; human output names the launch', () => {
  const bad = env0({ files: { 'user:accounts': '{nope' } });
  assert.equal(run(bad, ['--kind', 'docs']).code, 3);
  const s = env0();
  const r = run(s, ['--kind', 'polish']);
  assert.equal(r.code, 0);
  assert.match(r.out, /polish -> h-a model-a-mid low \(h-a-mid, standard\)/);
  assert.match(r.out, /^h-a --model model-a-mid --effort low$/m);
});

test('consult flags reach route: read-only launch and the consult field', () => {
  const s = env0({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')], policy: { leadership: { harness: 'h-a' } } });
  const d = run(s, ['--kind', 'design', '--consult', '--trigger', 'T2', '--json']).json().data;
  assert.deepEqual([d.harness, d.launch.agent, d.consult.trigger, d.consult.crossProvider], ['h-b', 'cortex', 'T2', true]);
  assert.equal(ledger(s).at(-1).consult, 'T2');
});

test('install.mjs dispatches route and catalog', () => {
  const lines = [];
  const saved = console.error; console.error = () => {};
  try { assert.equal(aipex(['catalog', 'bogus'], (x) => lines.push(x)), 2); assert.equal(aipex(['route', '--bogus'], (x) => lines.push(x)), 2); } finally { console.error = saved; }
});

test('route approve: a token store that cannot be written is APPROVAL_STORE (exit 5), not NO_TERMINAL; nothing recorded', () => {
  const s = env0({ accounts: [acct('h-a', 'api-company', { approver: 'flagship' })], approvers: { flagship: { label: 'budget owner' } },
    policy: { kinds: { design: { class: 'frontier' } } } });
  const id = run(s, ['--kind', 'design', '--json']).json().data.id;
  fs.mkdirSync(userPath(s.env, 'approvals'), { recursive: true }); // a directory where the token store file should be
  let screen = '';
  const r = run(s, ['approve', '--id', id, '--quote', 'x', '--json'], { terminal: () => (t) => { screen += t; } });
  assert.deepEqual([r.code, r.json().errors[0].id], [5, 'APPROVAL_STORE']);
  assert.equal(screen, '');
  assert.ok(!ledger(s).some((l) => l.t === 'approval'));
});
