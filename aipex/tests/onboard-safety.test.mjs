// Spec 010 §9 A13, A14, A20, A21 and Spec 012 A33: the silent-failure risk of onboarding lives in billing.
// Written before the code. Invented harnesses, plans and accounts; temp HOME, workspace and PATH.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { world, runInit, runAccount, readJson, readAll, tree, tokenOf } from './onboard-fixture.mjs';
import { cli as route } from '../scripts/route.mjs';
import { userPath, wsPath } from '../scripts/lib/paths.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const accountsOf = (s) => (readJson(userPath(s.env, 'accounts')) || { accounts: [] }).accounts;
const routeJson = (s, argv) => {
  const out = [];
  const code = route([...argv, '--json'], { log: (x) => out.push(x), err: () => {}, env: s.env });
  return { code, j: JSON.parse(out.join('\n')) };
};

// h-a offers 2 plans (options 1-2), then 3 subscription other, 4 company API, 5 own API, 6 free, 7 local, 8 unknown.
// h-b offers none: 1 subscription, 2 company API, 3 own API, 4 free, 5 local, 6 unknown.
const UNKNOWN_BOTH = ['8', '6', 'y'];

test('A13: every account unknown, route exits 12 with the question; account add unlocks it', () => {
  const s = world();
  assert.equal(runInit(s, [], { input: UNKNOWN_BOTH }).code, 0);
  assert.deepEqual(accountsOf(s).map((a) => a.billing), ['unknown', 'unknown']);
  const r = routeJson(s, ['--kind', 'docs', '--dry-run']);
  assert.equal(r.code, 12);
  assert.equal(r.j.data.needs, 'billing');
  assert.match(r.j.data.store, /^aipex account add --id sha256:[0-9a-f]{64}$/);
  assert.deepEqual(r.j.data.options, ['subscription', 'api-company', 'api-personal', 'free', 'local', 'unknown']);
  // the store command works: answer for that very account, then route again
  const id = r.j.data.store.split(' ').pop();
  const add = runAccount(s, ['add', '--id', id], { input: ['2', '', '', 'y'] });
  assert.equal(add.code, 0, add.errs + add.out);
  const known = accountsOf(s).find((a) => a.id === id);
  assert.equal(known.billing, 'subscription');
  assert.equal(routeJson(s, ['--kind', 'docs', '--dry-run']).code, 0);
});

test('A13: one known and one unknown account, the known one is picked and the other is skipped BILLING_UNKNOWN', () => {
  const s = world();
  assert.equal(runInit(s, [], { input: ['1', '6', 'y'] }).code, 0); // h-a plan-s, h-b unknown
  const r = routeJson(s, ['--kind', 'docs', '--dry-run']);
  assert.equal(r.code, 0);
  assert.equal(r.j.data.harness, 'h-a');
  assert.ok(r.j.data.skipped.some((x) => x.code === 'BILLING_UNKNOWN'), JSON.stringify(r.j.data.skipped));
});

test('A14: billing is never inferred from environment, key shape, credentials file or plan-like label', () => {
  const s = world({
    env: {
      ANTHROPIC_API_KEY: 'sk-ant-api03-fake', OPENAI_API_KEY: 'sk-proj-fake', CODEX_API_KEY: 'x', AIPEX_BILLING: 'api-company',
      H_A_PLAN: 'plan-m', AIPEX_HARNESS: 'h-a',
    },
  });
  fs.mkdirSync(path.join(s.env.HOME, '.h-a'), { recursive: true });
  fs.writeFileSync(path.join(s.env.HOME, '.h-a', 'credentials.json'), JSON.stringify({ subscriptionType: 'max', plan: 'plan-m' }));
  // "I don't know" is stored as unknown, whatever the machine shows
  // a stored account whose label looks like a plan, with no answer behind it, stays unknown
  fs.mkdirSync(path.dirname(userPath(s.env, 'accounts')), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'accounts'), JSON.stringify({ accounts: [{ harness: 'h-a', label: 'plan-m max 20x', billing: 'subscription', plan: 'plan-m' }] }));
  assert.equal(JSON.parse(JSON.stringify(accountsOf(s)))[0].label, 'plan-m max 20x');
  fs.rmSync(userPath(s.env, 'accounts'));
  assert.equal(runInit(s, [], { input: UNKNOWN_BOTH }).code, 0);
  for (const a of accountsOf(s)) assert.equal(a.billing, 'unknown');
  // an empty answer is no answer: nothing is written, exit 5
  const t = world({ env: { ANTHROPIC_API_KEY: 'sk-ant-api03-fake' } });
  const r = runInit(t, [], { input: ['', '', '', ''] });
  assert.equal(r.code, 5);
  assert.equal(fs.existsSync(userPath(t.env, 'accounts')), false);
  // end of input is no answer either
  assert.equal(runInit(world(), [], { input: [] }).code, 5);
});

test('A14: an answers file without billing is refused before anything is written', () => {
  const s = world();
  const file = path.join(s.root, 'answers.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a', plan: 'plan-m' }] }));
  const before = tree(s.root);
  const r = runInit(s, ['--answers', file, '--dry-run']);
  assert.equal(r.code, 2);
  assert.match(r.errs, /ANSWER_BILLING_MISSING/);
  assert.equal(tree(s.root), before);
  assert.equal(tokenOf(s), null);
});

test('A14: static search, no billing line in the onboarding code reads environment, files, labels or plan names', () => {
  const files = ['scripts/init.mjs', 'scripts/account.mjs', 'scripts/lib/onboard-core.mjs', 'scripts/lib/onboard-ask.mjs', 'scripts/lib/config-write.mjs'];
  const bad = /process\.env|\benv\b|\bPATH\b|\.label|readFileSync|\.harness\b|sk-|apiKey|API_KEY/;
  const near = /process\.env|\benv\.|\bPATH\b|readFileSync|sk-|apiKey|API_KEY/; // question text may name the harness and label
  for (const f of files) {
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    // any line within three lines of one that names billing: inference sources are forbidden there
    lines.forEach((l, i) => {
      if (!/\bbilling\b/.test(l)) return;
      for (let j = Math.max(0, i - 3); j <= Math.min(lines.length - 1, i + 3); j++) {
        if ((j === i ? bad : near).test(lines[j].replace(/'[^']*'/g, "''").replace(/\/\/.*$/, ''))) assert.fail(`${f}:${j + 1} is next to billing and reads an inference source: ${lines[j].trim()}`);
      }
    });
  }
  // the loader never derives billing either (016 §3.3): the only inference-looking read is the human answer
  const core = fs.readFileSync(path.join(ROOT, 'scripts/lib/config-core.mjs'), 'utf8');
  assert.match(core, /billing = BILLINGS\.includes\(a\.billing\) \? a\.billing : 'unknown'/);
});

test('A21: --answers without a valid token writes nothing and exits 5; a token is single use and tied to the file', () => {
  const s = world();
  const file = path.join(s.root, 'answers.json');
  const write = (o) => fs.writeFileSync(file, JSON.stringify({ schema: 'aipex/answers/1', ...o }));
  write({ accounts: [{ harness: 'h-a', billing: 'subscription', plan: 'plan-s' }, { harness: 'h-b', billing: 'unknown' }] });
  const before = tree(s.root);
  assert.equal(runInit(s, ['--answers', file]).code, 5);
  assert.equal(runInit(s, ['--answers', file], { env: { AIPEX_HUMAN_APPROVAL: 'not-a-token' } }).code, 5);
  assert.equal(tree(s.root), before);
  // dry run: validates, shows the diff, writes the token to the terminal only
  const dry = runInit(s, ['--answers', file, '--dry-run']);
  assert.equal(dry.code, 0, dry.errs);
  const token = tokenOf(s);
  assert.ok(token);
  assert.ok(!dry.out.includes(token) && !dry.errs.includes(token), 'the token never reaches stdout or stderr');
  assert.equal(fs.existsSync(userPath(s.env, 'accounts')), false);
  // the token does not open another file
  write({ accounts: [{ harness: 'h-a', billing: 'api-company' }] });
  assert.equal(runInit(s, ['--answers', file], { env: { AIPEX_HUMAN_APPROVAL: token } }).code, 5);
  assert.equal(fs.existsSync(userPath(s.env, 'accounts')), false);
  // original file, valid token: written once, then the token is spent
  write({ accounts: [{ harness: 'h-a', billing: 'subscription', plan: 'plan-s' }, { harness: 'h-b', billing: 'unknown' }] });
  const ok = runInit(s, ['--answers', file], { env: { AIPEX_HUMAN_APPROVAL: token } });
  assert.equal(ok.code, 0, ok.errs);
  assert.deepEqual(accountsOf(s).map((a) => [a.harness, a.billing, a.plan, a.answeredBy]), [['h-a', 'subscription', 'plan-s', 'human'], ['h-b', 'unknown', null, 'human']]);
  fs.rmSync(userPath(s.env, 'accounts'));
  assert.equal(runInit(s, ['--answers', file], { env: { AIPEX_HUMAN_APPROVAL: token } }).code, 5);
});

test('A20: after onboarding the workspace and the ledger hold no billing, account, label or approver', () => {
  const s = world();
  // full path, company API with another person as approver and a distinctive label through account add
  const r = runInit(s, ['--full'], { input: [
    '', '', '', // assistants: all; leadership: one assistant, the default one
    '4', 'y', '300/month', '2', 'Zed Approver', // h-a: company API, shared with a team, ceiling, another person approves
    '1', '', '', // h-b: subscription without a listed plan, no ceiling, you approve
    '', '', '', '', '', // preset, permissiveness, parallel tasks, forbidden models, mix: the defaults
    'y',
  ] });
  assert.equal(r.code, 0, r.errs + r.out);
  assert.equal(accountsOf(s).length, 2);
  const lab = runAccount(s, ['add', '--harness', 'h-c', '--label', 'secret-label-77'], { input: ['2', '', '', '3', 'y'] });
  assert.equal(lab.code, 0, lab.errs + lab.out);
  routeJson(s, ['--kind', 'docs']); // a real ledger line
  const ws = readAll(s.ws);
  for (const banned of ['api-company', 'subscription', 'Zed Approver', 'secret-label-77', 'approver', 'plan-s', 'billing']) {
    assert.ok(!ws.includes(banned), `workspace holds "${banned}"`);
  }
  assert.ok(fs.existsSync(wsPath(s.ws, 'ledger')));
  assert.equal(fs.existsSync(wsPath(s.ws, 'policy')), false, 'the workspace policy layer is never written by onboarding');
  assert.ok(readAll(path.join(s.ws, '.aipex')).length > 0);
});
