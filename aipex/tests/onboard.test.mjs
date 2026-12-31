// Spec 010 §4.2 onboarding paths and §9 A15-A19: quick path, full path, --only, --edit, --answers, account add,
// and the approval properties over class x billing x level. Invented harnesses; temp HOME, workspace and PATH.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world, runInit, runAccount, readJson, readAll, tree, tokenOf, PLANS } from './onboard-fixture.mjs';
import { cli as route } from '../scripts/route.mjs';
import { approvalOf } from '../scripts/lib/route-core.mjs';
import { loadEffectiveConfig } from '../scripts/lib/config-core.mjs';
import { userPath } from '../scripts/lib/paths.mjs';
import { accountId } from '../scripts/lib/onboard-core.mjs';
import { effective } from './fixtures/router/fixture.mjs';
import { ONBOARD_IDS, onboardMessages } from '../scripts/lib/onboard-i18n.mjs';

const policyOf = (s) => readJson(userPath(s.env, 'policy')) || {};
const accountsOf = (s) => (readJson(userPath(s.env, 'accounts')) || { accounts: [] }).accounts;
const journal = (s) => { try { return fs.readFileSync(userPath(s.env, 'journal'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const strip = (o) => { const { schema, version, ...r } = o; return r; };
const eff = (s) => { const r = loadEffectiveConfig({ workspace: s.ws, env: s.env }); assert.ok(r.ok, JSON.stringify(r.errors)); return r.effective; };
const routeJson = (s, argv) => { const out = []; const code = route([...argv, '--json'], { log: (x) => out.push(x), err: () => {}, env: s.env }); return { code, j: JSON.parse(out.join('\n')) }; };
const flatKeys = (s) => journal(s).map((e) => e.key).sort();

/** Applies an answers object the way a person does: dry run for the token, then the real run. */
function apply(s, answers) {
  const file = path.join(s.root, `answers-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({ schema: 'aipex/answers/1', ...answers }));
  s.terminal.length = 0;
  assert.equal(runInit(s, ['--answers', file, '--dry-run']).code, 0);
  const r = runInit(s, ['--answers', file], { env: { AIPEX_HUMAN_APPROVAL: tokenOf(s) } });
  assert.equal(r.code, 0, r.errs + r.out);
  return r;
}

// ---- A19 quick path

test('A19 quick: one question per detected account, plan offers as options, preset moderate, leader = running harness, strongest', () => {
  const s = world();
  const before = tree(s.ws);
  const r = runInit(s, ['--harness', 'h-b', '--json'], { input: ['2', '4', 'y'] }); // h-a plan-m, h-b free
  assert.equal(r.code, 0, r.errs + r.out);
  const env = r.json();
  assert.equal(env.data.asked, 2);
  assert.deepEqual(strip(policyOf(s)), { preset: 'moderate', leadership: { mode: 'strongest', harness: 'h-b' } });
  const [a, b] = accountsOf(s);
  assert.deepEqual([a.harness, a.billing, a.plan, a.windows, a.answeredBy, a.answeredAt], ['h-a', 'subscription', 'plan-m', ['5h', 'week'], 'human', '2026-11-24T14:05:00.000Z']);
  assert.deepEqual([b.harness, b.billing, b.plan], ['h-b', 'free', null]);
  assert.equal(eff(s).accounts.find((x) => x.harness === 'h-a').capacity.units, 5); // the plan answers the capacity
  assert.equal(tree(s.ws), before, 'the workspace layer is never written');
});

test('A19 quick: plan offers and kinds are listed, nothing is pre-selected, and a bad number asks again', () => {
  const s = world({ detect: ['h-a'] });
  const r = runInit(s, [], { input: ['99', '', '1', 'y'] });
  assert.equal(r.code, 0, r.errs);
  for (const t of ['monthly plan with 5-hour window', 'larger monthly plan', 'Company API', 'Your own API', 'Free tier', 'A model on this machine', "I don't know", 'No option is pre-selected']) assert.ok(r.out.includes(t), t);
  assert.equal(accountsOf(s)[0].plan, 'plan-s');
});

test('A19 quick: pt text, a second run asks only about accounts not yet answered, and a no at the confirm writes nothing', () => {
  const s = world();
  const pt = runInit(s, ['--lang', 'pt'], { input: ['1', '6', 'n'] });
  assert.equal(pt.code, 5);
  assert.match(pt.out, /Como você paga a conta "h-a"\?/);
  assert.match(pt.errs, /NOT_CONFIRMED/);
  assert.ok(!/—/.test(pt.out + pt.errs), 'no em dash');
  assert.equal(fs.existsSync(userPath(s.env, 'accounts')), false);
  assert.equal(runInit(s, [], { input: ['1', '6', 'y'] }).code, 0); // h-b unknown
  const again = runInit(s, ['--json'], { input: ['2', 'y'] }); // only h-b is asked
  assert.equal(again.code, 0, again.errs);
  assert.equal(again.json().data.asked, 1);
  assert.deepEqual(accountsOf(s).map((a) => a.billing), ['subscription', 'api-company']);
});

test('A19: the change is one journal change id, via init, user layer, one line per key; a snapshot keeps the old files', () => {
  const s = world({ files: { 'user:policy': { profile: 'frugal' } } });
  assert.equal(runInit(s, [], { input: ['1', '6', 'y'] }).code, 0);
  const lines = journal(s);
  assert.ok(lines.length >= 6);
  assert.equal(new Set(lines.map((l) => l.change)).size, 1);
  for (const l of lines) assert.deepEqual([l.via, l.layer, l.schema, l.approvedBy, l.actor.kind], ['init', 'user', 'aipex/journal/1', 'human', 'human']);
  assert.ok(lines.some((l) => l.key === 'policy.preset' && l.to === 'moderate'));
  assert.ok(lines.every((l) => !/[a-z]@[a-z]/.test(JSON.stringify(l))), 'no contact in the journal');
  assert.equal(strip(policyOf(s)).profile, 'frugal', 'other keys stay as the person wrote them');
  const snap = path.join(path.dirname(userPath(s.env, 'journal')), 'snapshots', lines[0].change, 'policy.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(snap, 'utf8')), { profile: 'frugal' });
});

test('writer: a file changed while answering exits 9 and a config that fails to load puts the old files back', () => {
  const s = world();
  // concurrent edit: the accounts file appears between reading and writing (the confirm line edits it)
  const lines = ['1', '6', 'y'];
  const hooked = { next() { const v = lines.shift() ?? null; if (v === 'y') fs.writeFileSync(userPath(s.env, 'accounts'), '{"accounts":[]}'); return v; } };
  const r = runInit(s, [], { input: hooked });
  assert.equal(r.code, 9, r.errs + r.out);
  assert.equal(fs.readFileSync(userPath(s.env, 'accounts'), 'utf8'), '{"accounts":[]}');
  assert.equal(fs.existsSync(userPath(s.env, 'policy')), false);
  // a policy value the loader rejects after the write: old files restored, exit 3
  const t = world();
  const f = path.join(t.root, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a', billing: 'subscription', plan: 'plan-s' }], mix: { 'h-a': { targets: { mid: 100 } } }, preset: 'liberal' }));
  fs.writeFileSync(userPath(t.env, 'policy'), '{"qa":{"differentModel":false}}'); // loads as an error already
  assert.equal(runInit(t, ['--answers', f, '--dry-run']).code, 0);
  const bad = runInit(t, ['--answers', f], { env: { AIPEX_HUMAN_APPROVAL: tokenOf(t) } });
  assert.equal(bad.code, 3);
  assert.equal(fs.readFileSync(userPath(t.env, 'policy'), 'utf8'), '{"qa":{"differentModel":false}}');
  assert.equal(fs.existsSync(userPath(t.env, 'accounts')), false);
});

// ---- A19 full path and --only

test('A19 full: each of the ten answers changes exactly the keys of 4.2 (one --only section each)', () => {
  const cases = [
    ['harnesses', ['2'], ['policy.harnesses.disabled']],
    ['leadership', ['1', '2'], ['policy.leadership.harness', 'policy.leadership.mode']],
    ['leadership', ['2', '2,1'], ['policy.leadership.harnesses', 'policy.leadership.mode']],
    ['profile', ['1'], ['policy.preset']],
    ['permissiveness', ['3'], ['policy.permissiveness']],
    ['caps', ['5'], ['policy.caps.parallel.max']],
    ['mix', ['h-a-top,h-b:frontier', 'h-a mid=70 strong=30'], ['policy.mix.h-a', 'policy.neverUse']],
  ];
  for (const [section, input, keys] of cases) {
    const s = world();
    const r = runInit(s, ['--only', section], { input: [...input, 'y'] });
    assert.equal(r.code, 0, `${section}: ${r.errs}${r.out}`);
    assert.deepEqual(flatKeys(s), [...keys].sort(), section);
    assert.equal(fs.existsSync(userPath(s.env, 'accounts')), false, section);
  }
  const p = (input, section) => { const s = world(); runInit(s, ['--only', section], { input: [...input, 'y'] }); return strip(policyOf(s)); };
  assert.deepEqual(p(['2'], 'harnesses'), { harnesses: { disabled: ['h-a'] } });
  assert.deepEqual(p(['3'], 'permissiveness'), { permissiveness: 2 });
  assert.deepEqual(p(['', 'h-a mid=70 strong=30'], 'mix').mix, { 'h-a': { targets: { mid: 70, strong: 30 } } });
});

test('A19 full: accounts (3 to 5) and approvers (6) change only their keys; "nobody" adds no approver', () => {
  const s = world({ detect: ['h-b'] });
  // h-b: company API, shared, ceiling 20/day
  assert.equal(runInit(s, ['--only', 'accounts'], { input: ['2', 'y', '20/day', 'y'] }).code, 0);
  const a = accountsOf(s)[0];
  assert.deepEqual([a.billing, a.pool, a.hardLimit], ['api-company', true, { amount: 20, per: 'day' }]);
  assert.ok(!('approver' in a));
  const keys = flatKeys(s);
  assert.ok(keys.every((k) => k.startsWith('accounts[')), keys.join(','));
  // approvers: another person by label
  assert.equal(runInit(s, ['--only', 'approvers'], { input: ['2', 'Pat Lee', 'y'] }).code, 0);
  const f = readJson(userPath(s.env, 'accounts'));
  assert.equal(f.accounts[0].approver, 'pat-lee');
  assert.deepEqual(f.approvers, { 'pat-lee': { label: 'Pat Lee' } });
  assert.deepEqual(eff(s).approvals.approvers, { 'pat-lee': { label: 'Pat Lee' } });
  assert.equal(runInit(s, ['--only', 'approvers'], { input: ['3', 'y'] }).code, 0);
  assert.equal(readJson(userPath(s.env, 'accounts')).accounts[0].approver, null);
  // the ceiling on an API account is the account's capacity for the brakes
  assert.equal(eff(s).accounts[0].capacity.source, 'spendCap');
});

test('A19 full: a full run asks the ten questions and a fresh home gets the defaults of the quick path for the rest', () => {
  const s = world({ detect: ['h-a'] });
  const r = runInit(s, ['--full'], { input: ['', '', '', '3', '', '', '3', '2', '6', '', '', 'y'] });
  // assistants all, one leader (the default), account: subscription on another plan, no ceiling, you approve; economy; ask the expensive; 6 tasks; no forbidden model, no mix
  assert.equal(r.code, 0, r.errs + r.out);
  const p = strip(policyOf(s));
  assert.equal(p.preset, 'conservative');
  assert.equal(p.permissiveness, 1);
  assert.equal(p.caps.parallel.max, 6);
  assert.deepEqual(p.leadership, { mode: 'strongest', harness: 'h-a' });
  assert.equal(accountsOf(s)[0].plan, null);
  assert.equal(eff(s).warnings.some((w) => w.id === 'CAPACITY_UNKNOWN'), true, 'a subscription without a plan counts as one unit');
});

test('--only with an unknown or unsupported section exits 2', () => {
  const s = world();
  for (const sec of ['brakes', 'nope']) assert.equal(runInit(s, ['--only', sec]).code, 2);
  assert.equal(runInit(s, ['--full', '--answers', 'x']).code, 2);
});

// ---- --edit keeps hand edits

test('--edit keeps a hand-edited value ("kept (your edit)"); a value init wrote itself is not marked', () => {
  const s = world({ files: { 'user:policy': { preset: 'liberal' } } }); // by hand: no journal line
  const r = runInit(s, ['--edit'], { input: ['', '', '', '1', '', '', '6', '', '', '', '', '', '', '', 'y'] });
  assert.equal(r.code, 0, r.errs + r.out);
  assert.equal(strip(policyOf(s)).preset, 'liberal');
  assert.match(r.out, /policy\.preset\s+kept \(your edit\)/);
  // quick path on top of a hand edit: the derived preset never overwrites it
  const q = world({ files: { 'user:policy': { preset: 'conservative' } } });
  const qr = runInit(q, [], { input: ['1', '6', 'y'] });
  assert.equal(strip(policyOf(q)).preset, 'conservative');
  assert.match(qr.out, /policy\.preset\s+kept \(your edit\)/);
  // init's own value is not a hand edit: the same run again says nothing
  const t = world();
  runInit(t, [], { input: ['1', '6', 'y'] });
  const again = runInit(t, ['--only', 'profile'], { input: ['', ] });
  assert.ok(!/kept \(your edit\)/.test(again.out), again.out);
  // after a real hand edit of that value it is kept
  const f = readJson(userPath(t.env, 'policy'));
  fs.writeFileSync(userPath(t.env, 'policy'), JSON.stringify({ ...f, preset: 'liberal' }));
  assert.match(runInit(t, ['--only', 'profile'], { input: [''] }).out, /policy\.preset\s+kept \(your edit\)/);
  assert.equal(strip(policyOf(t)).preset, 'liberal');
  // an explicit answer replaces it
  assert.equal(runInit(t, ['--only', 'profile'], { input: ['3', 'y'] }).code, 0);
  assert.equal(strip(policyOf(t)).preset, 'conservative');
});

// ---- --answers

test('--answers: subscription only, company API with approver, team pool, local plus free, mixed', () => {
  const cases = {
    sub: [[{ harness: 'h-a', billing: 'subscription', plan: 'plan-s' }], (e) => [e.accounts[0].billing, e.accounts[0].capacity]],
    company: [[{ harness: 'h-a', billing: 'api-company', approver: { label: 'Dana Fox' }, hardLimit: { amount: 100, per: 'month' } }], (e) => [e.accounts[0].billing, e.accounts[0].approver, e.approvals.approvers]],
    pool: [[{ harness: 'h-a', billing: 'api-company', pool: true }], (e) => [e.accounts[0].pool]],
    localfree: [[{ harness: 'h-a', billing: 'local' }, { harness: 'h-b', billing: 'free' }], (e) => e.accounts.map((a) => a.billing)],
    mixed: [[{ harness: 'h-a', billing: 'subscription', plan: 'plan-m' }, { harness: 'h-b', billing: 'api-personal' }, { harness: 'h-c', billing: 'unknown' }], (e) => e.accounts.map((a) => [a.billing, a.capacity.units])],
  };
  const want = {
    sub: ['subscription', { units: 1, source: 'plan' }],
    company: ['api-company', 'dana-fox', { 'dana-fox': { label: 'Dana Fox' } }],
    pool: [true],
    localfree: ['local', 'free'],
    mixed: [['subscription', 5], ['api-personal', 1], ['unknown', 1]],
  };
  for (const [name, [accounts, pick]] of Object.entries(cases)) {
    const s = world({ detect: ['h-a', 'h-b', 'h-c'] });
    apply(s, { accounts });
    assert.deepEqual(pick(eff(s)), want[name], name);
  }
});

test('the same harness answered as subscription in one home and as company API in another', () => {
  const a = world(); const b = world();
  apply(a, { accounts: [{ harness: 'h-a', billing: 'subscription', plan: 'plan-s' }] });
  apply(b, { accounts: [{ harness: 'h-a', billing: 'api-company' }] });
  assert.equal(accountsOf(a)[0].id, accountsOf(b)[0].id, 'same harness, same account id');
  assert.deepEqual([eff(a).accounts[0].billing, eff(b).accounts[0].billing], ['subscription', 'api-company']);
});

test('--answers validates: plan only on a subscription and only an offered one, pool only on company API, ranges, unknown harness', () => {
  const s = world();
  const bad = [
    [{ accounts: [{ harness: 'h-a', billing: 'subscription', plan: 'plan-zzz' }] }, 'ANSWER_PLAN_UNKNOWN'],
    [{ accounts: [{ harness: 'h-a', billing: 'free', plan: 'plan-s' }] }, 'ANSWER_PLAN_BILLING'],
    [{ accounts: [{ harness: 'h-a', billing: 'free', pool: true }] }, 'ANSWER_POOL_BILLING'],
    [{ accounts: [{ harness: 'h-a', billing: 'gold' }] }, 'ANSWER_BILLING_INVALID'],
    [{ accounts: [{ harness: 'h-zz', billing: 'free' }] }, 'ANSWER_HARNESS_UNKNOWN'],
    [{ permissiveness: 4 }, 'ANSWER_RANGE'],
    [{ mix: { 'h-a': { targets: { mid: 50 } } } }, 'ANSWER_MIX_SUM'],
    [{ schema: 'wrong' }, 'ANSWER_SCHEMA'],
  ];
  for (const [a, id] of bad) {
    const f = path.join(s.root, 'bad.json');
    fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', ...a }));
    const r = runInit(s, ['--answers', f, '--dry-run']);
    assert.equal(r.code, 2, id);
    assert.match(r.errs, new RegExp(id));
  }
  assert.equal(runInit(s, ['--answers', path.join(s.root, 'missing.json'), '--dry-run']).code, 2);
  assert.equal(tokenOf(s), null);
});

test('--answers with no terminal: the dry run is read-only (exit 0, no token); the real run exits 5', () => {
  const s = world();
  const f = path.join(s.root, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a', billing: 'free' }] }));
  const r = runInit(s, ['--answers', f, '--dry-run', '--json'], { terminal: false });
  assert.equal(r.code, 0, r.errs);
  assert.equal(r.json().data.tokenIssued, false);
  assert.equal(r.json().data.written, false);
  assert.equal(runInit(s, ['--answers', f], { terminal: false }).code, 5);
});

// ---- 038 R2: no terminal, zero writes
const snap = (s) => `${tree(s.root)}#${readAll(s.root)}`;

test('R2: init --dry-run with no terminal and no answers: exit 0, lists pending, zero writes', () => {
  const s = world();
  const before = snap(s);
  const r = runInit(s, ['--dry-run'], { terminal: false });
  assert.equal(r.code, 0, r.errs);
  assert.match(r.out, /h-a, h-b/);
  assert.match(r.out, /answers-template/);
  assert.equal(snap(s), before);
  const j = runInit(s, ['--dry-run', '--json'], { terminal: false }).json();
  assert.deepEqual(j.data, { pending: ['h-a', 'h-b'], tokenIssued: false, written: false });
  assert.equal(snap(s), before);
});

test('R2: init --answers f --dry-run with no terminal shows the diff, issues no token, zero writes', () => {
  const s = world();
  const f = path.join(s.root, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a', billing: 'free' }] }));
  const before = snap(s);
  const r = runInit(s, ['--answers', f, '--dry-run'], { terminal: false });
  assert.equal(r.code, 0, r.errs);
  assert.match(r.out, /Changes/);
  assert.match(r.out, /Read-only: no token/);
  assert.equal(snap(s), before);
  assert.equal(tokenOf(s), null);
  assert.equal(s.terminal.length, 0);
  assert.equal(runInit(s, ['--answers', f, '--dry-run', '--lang', 'pt'], { terminal: false }).code, 0);
  assert.equal(snap(s), before);
});

test('R2: a bad answers file still fails in a no-terminal dry run (exit 2) with zero writes', () => {
  const s = world();
  const f = path.join(s.root, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a' }] }));
  const before = snap(s);
  assert.equal(runInit(s, ['--answers', f, '--dry-run'], { terminal: false }).code, 2);
  assert.equal(snap(s), before);
});

test('R2: init real with no terminal still refuses (exit 5) and writes nothing', () => {
  const s = world();
  const before = snap(s);
  assert.equal(runInit(s, [], { terminal: false }).code, 5);
  assert.equal(snap(s), before);
});

test('R2: --answers-template prints a fillable file, no terminal, zero writes; it fails validation until billing is chosen', () => {
  const s = world();
  const before = snap(s);
  const r = runInit(s, ['--answers-template'], { terminal: false });
  assert.equal(r.code, 0, r.errs);
  const t = JSON.parse(r.out);
  assert.equal(t.schema, 'aipex/answers/1');
  assert.deepEqual(t.accounts.map((a) => a.harness), ['h-a', 'h-b']);
  assert.equal(runInit(s, ['--answers-template', '--json'], { terminal: false }).json().data.template.schema, 'aipex/answers/1');
  assert.equal(snap(s), before);
  const f = path.join(s.root, 'tpl.json');
  fs.writeFileSync(f, r.out);
  assert.equal(runInit(s, ['--answers', f, '--dry-run'], { terminal: false }).code, 2); // billing never prefilled
  t.accounts.forEach((a) => { a.billing = 'free'; });
  fs.writeFileSync(f, JSON.stringify(t));
  assert.equal(runInit(s, ['--answers', f, '--dry-run'], { terminal: false }).code, 0);
  assert.equal(runInit(s, ['--answers-template', '--answers', f], { terminal: false }).code, 2);
  assert.ok(JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'schemas', 'answers.schema.json'), 'utf8')).properties._help); // N1: the template's _help is in the published schema
  // N2: an already answered account is not listed again
  const g = path.join(s.root, 'one.json');
  fs.writeFileSync(g, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a', billing: 'free' }] }));
  assert.equal(runInit(s, ['--answers', g, '--dry-run']).code, 0);
  assert.equal(runInit(s, ['--answers', g], { env: { AIPEX_HUMAN_APPROVAL: tokenOf(s) } }).code, 0);
  assert.deepEqual(JSON.parse(runInit(s, ['--answers-template'], { terminal: false }).out).accounts.map((a) => a.harness), ['h-b']);
  assert.equal(runInit(s, ['--answers-template', '--dry-run'], { terminal: false }).code, 2);
});

test('N3/N4: no detected assistant -> accounts [] with its own help; --harness narrows the template', () => {
  const none = world({ detect: [] });
  const r = runInit(none, ['--answers-template'], { terminal: false });
  assert.equal(r.code, 0, r.errs);
  const t = JSON.parse(r.out);
  assert.deepEqual(t.accounts, []);
  assert.match(t._help, /No assistant was detected/);
  const s = world();
  assert.deepEqual(JSON.parse(runInit(s, ['--answers-template', '--harness', 'h-b'], { terminal: false }).out).accounts.map((a) => a.harness), ['h-b']);
  assert.deepEqual(JSON.parse(runInit(s, ['--answers-template', '--harness', 'h-zz'], { terminal: false }).out).accounts, []);
});

test('N5: the no-terminal dry run says how to apply (run it at a terminal)', () => {
  assert.match(onboardMessages('DRY_NO_TOKEN').message_en, /run the same command at a terminal/);
  assert.match(onboardMessages('DRY_NO_TOKEN').message_pt, /rode o mesmo comando num terminal/);
});

test('N6: an issueApproval failure other than NO_TERMINAL is exit 5 with its id, not a "no terminal" dry run', () => {
  const s = world();
  const f = path.join(s.root, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a', billing: 'free' }] }));
  fs.mkdirSync(userPath(s.env, 'approvals'), { recursive: true }); // a directory where the token store file should be
  const r = runInit(s, ['--answers', f, '--dry-run']); // with a terminal
  assert.equal(r.code, 5);
  assert.match(r.errs, /^APPROVAL_STORE:/);
  assert.doesNotMatch(r.errs + r.out, /no terminal/i);
  assert.equal(tokenOf(s), null, 'no token was shown');
  assert.doesNotMatch(r.errs, /\n\s+at /, 'no stack trace');
});

// ---- account add

test('account add: --harness adds an account, --id of an unknown id exits 2, a no writes nothing, --dry-run writes nothing', () => {
  const s = world();
  assert.equal(runAccount(s, ['add', '--id', 'sha256:abc']).code, 2);
  assert.equal(runAccount(s, ['add', '--harness', 'h-zz'], { input: [] }).code, 2);
  assert.equal(runAccount(s, ['add', '--harness', 'h-b', '--label', 'second plan'], { input: ['1', '', '', 'n'] }).code, 5);
  assert.equal(fs.existsSync(userPath(s.env, 'accounts')), false);
  assert.equal(runAccount(s, ['add', '--harness', 'h-b', '--dry-run'], { input: ['1', '', ''] }).code, 0);
  assert.equal(fs.existsSync(userPath(s.env, 'accounts')), false);
  const ok = runAccount(s, ['add', '--harness', 'h-b', '--identifier', 'work', '--label', 'second plan'], { input: ['2', 'n', '', '1', 'y'] });
  assert.equal(ok.code, 0, ok.errs + ok.out);
  const [a] = accountsOf(s);
  assert.deepEqual([a.label, a.billing, a.pool, a.approver], ['second plan', 'api-company', false, 'self']);
  assert.match(a.id, /^sha256:[0-9a-f]{64}$/);
  assert.equal(eff(s).approvals.approvers.self, 'self');
  assert.equal(policyOf(s).preset, undefined, 'account add never sets the preset or the leader');
});

test('slice 6 QA note: account add --harness --identifier finds the stored account instead of adding a second one', () => {
  const ident = 'me@x.test';
  const byId = world({ files: { 'user:accounts': { accounts: [{ id: accountId('h-a', ident), harness: 'h-a', label: 'mine', billing: 'unknown' }] } } });
  assert.equal(runAccount(byId, ['add', '--harness', 'h-a', '--identifier', ident], { input: ['4', 'n', '', '1', 'y'] }).code, 0);
  assert.deepEqual(accountsOf(byId).map((a) => [a.id, a.label, a.billing]), [[accountId('h-a', ident), 'mine', 'api-company']]);
  const custom = world({ files: { 'user:accounts': { accounts: [{ id: 'custom-1', harness: 'h-a', identifier: ident, label: 'mine', billing: 'unknown' }] } } });
  assert.equal(runAccount(custom, ['add', '--harness', 'h-a', '--identifier', ident], { input: ['4', 'n', '', '1', 'y'] }).code, 0);
  assert.deepEqual(accountsOf(custom).map((a) => [a.id, a.billing]), [['custom-1', 'api-company']]);
  const twice = { id: accountId('h-a', ident), harness: 'h-a', label: 'x', billing: 'unknown' };
  const dup = world({ files: { 'user:accounts': { accounts: [twice, { ...twice, label: 'y' }] } } });
  const before = fs.readFileSync(userPath(dup.env, 'accounts'), 'utf8');
  const r = runAccount(dup, ['add', '--harness', 'h-a', '--identifier', ident, '--json'], { input: ['4', 'n', '', '1', 'y'] });
  assert.deepEqual([r.code, r.json().errors[0].id], [3, 'ACCOUNT_AMBIGUOUS']);
  assert.equal(fs.readFileSync(userPath(dup.env, 'accounts'), 'utf8'), before);
});

test('slice 6 QA note: the ACCOUNT_UNKNOWN text names an account only', () => {
  const m = onboardMessages('ACCOUNT_UNKNOWN');
  assert.ok(!/assistant|assistente/.test(m.message_en + m.message_pt), JSON.stringify(m));
});

// ---- A15, A16 end to end; A17, A18 properties

const SILENT_FRONTIER = { policy: { kinds: { design: { class: 'frontier' } } } };
test('A15: the same frontier rung is ask on subscription and approver on api-company with an approver label; liberal keeps both', () => {
  const run = (billing, preset, approver) => {
    const s = world({ files: { 'user:policy': SILENT_FRONTIER.policy } });
    apply(s, { preset, accounts: [{ harness: 'h-a', billing, ...(billing === 'subscription' ? { plan: 'plan-s' } : {}), ...(approver ? { approver } : {}) }] });
    return { s, ...routeJson(s, ['--kind', 'design', '--dry-run']) };
  };
  for (const preset of ['moderate', 'liberal']) {
    const sub = run('subscription', preset);
    assert.equal(sub.code, 10, preset);
    assert.equal(sub.j.data.approval, 'ask', preset);
    const co = run('api-company', preset, { label: 'Dana Fox' });
    assert.equal(co.code, 10, preset);
    assert.equal(co.j.data.approval, 'approver', preset);
    assert.equal(eff(co.s).policy.permissiveness['api-company'], 1, `${preset}: company permissiveness stays 1`);
  }
});

test('A16: a free account never gets reasoning, frontier or a silent kind; a local one never a silent kind', () => {
  const free = world();
  apply(free, { accounts: [{ harness: 'h-a', billing: 'free' }] });
  for (const k of [['--kind', 'hard-bug'], ['--kind', 'design'], ['--kind', 'spec-impl', '--signals', 'decided,silent']]) assert.notEqual(routeJson(free, [...k, '--dry-run']).code, 0, k.join(' '));
  assert.equal(routeJson(free, ['--kind', 'docs', '--dry-run']).code, 0);
  const local = world();
  apply(local, { accounts: [{ harness: 'h-a', billing: 'local' }] });
  assert.notEqual(routeJson(local, ['--kind', 'spec-impl', '--signals', 'decided,silent', '--dry-run']).code, 0);
  assert.equal(routeJson(local, ['--kind', 'hard-bug', '--dry-run']).code, 0);
});

const W = { none: 0, notify: 1, ask: 2, approver: 3 };
const CLASSES = ['fast', 'standard', 'reasoning', 'frontier'];
const ORDER = ['local', 'free', 'subscription', 'api-personal', 'api-company']; // spend what is already paid first (010 §3.5)

test('A17: a higher level never yields a heavier approval than a lower one (class x billing x pool x band x pace)', () => {
  for (const cls of CLASSES) for (const billing of ORDER) for (const pool of [false, true]) for (const band of [null, 'clear', 'limit']) for (const paceOver of [false, true]) {
    let prev = Infinity;
    for (let level = 0; level <= 3; level++) {
      const w = W[approvalOf({ cls, billing, pool: pool && billing === 'api-company', level, band, paceOver })];
      assert.ok(w <= prev, `${cls} ${billing} pool=${pool} band=${band} pace=${paceOver}: level ${level} asks more than level ${level - 1}`);
      prev = w;
    }
  }
});

test('A18: a costlier billing kind never lightens any approval (same level; and with each preset\'s own levels)', () => {
  for (const cls of CLASSES) for (const level of [0, 1, 2, 3]) for (const band of [null, 'clear', 'limit', 'stop']) for (const paceOver of [false, true]) for (const pool of [false, true]) {
    let prev = -1;
    for (const billing of ORDER) {
      const w = W[approvalOf({ cls, billing, level, band, paceOver, pool: pool && billing === 'api-company' })];
      assert.ok(w >= prev, `${cls} level ${level} band ${band} pace ${paceOver} pool ${pool}: ${billing} lightens`);
      prev = w;
    }
  }
  for (const preset of ['conservative', 'moderate', 'liberal']) {
    const levels = effective({ policy: { preset } }).policy.permissiveness;
    for (const cls of CLASSES) {
      let prev = -1;
      for (const billing of ORDER) {
        const w = W[approvalOf({ cls, billing, level: levels[billing], band: 'clear' })];
        assert.ok(w >= prev, `${preset} ${cls}: ${billing} lightens`);
        prev = w;
      }
    }
  }
});

test('A18: answering a costlier billing kind for the same account never lightens the routed approval', () => {
  const approvals = {};
  for (const billing of ['local', 'free', 'subscription', 'api-personal', 'api-company']) {
    const s = world({ files: { 'user:policy': SILENT_FRONTIER.policy } });
    apply(s, { accounts: [{ harness: 'h-a', billing, ...(billing === 'subscription' ? { plan: 'plan-s' } : {}) }] });
    const r = routeJson(s, ['--kind', 'design', '--dry-run']);
    approvals[billing] = r.code === 0 || r.code === 10 ? W[r.j.data.approval] : null;
  }
  // free never gets a frontier rung: not routed at all, so nothing to lighten
  assert.equal(approvals.free, null);
  assert.ok(approvals.subscription >= approvals.local && approvals['api-personal'] >= approvals.subscription && approvals['api-company'] >= approvals['api-personal'], JSON.stringify(approvals));
  void PLANS;
});

test('messages: every id has en and pt text, short, no em dash, no placeholder left over', () => {
  for (const id of ONBOARD_IDS) {
    const m = onboardMessages(id, { key: 'k', label: 'l', harness: 'h', id: 'i' });
    for (const t of [m.message_en, m.message_pt]) {
      assert.ok(t && t.length > 1 && t.length < 260, id);
      assert.ok(!t.includes('\u2014') && !/\{\w+\}/.test(t), id);
    }
    assert.notEqual(m.message_en, m.message_pt, `${id} is translated`);
  }
});

// ---- QA slice 6 fixes

const HUMAN = { answeredBy: 'human', answeredAt: '2026-11-01T00:00:00.000Z' };

test('B1: a billing value no person gave is never pre-selected or kept with Enter, in account add and in the quick path', () => {
  const orphan = { id: accountId('h-a', null), harness: 'h-a', label: 'h-a', billing: 'api-personal' }; // no answeredBy
  const s = world({ files: { 'user:accounts': { accounts: [orphan] } } });
  assert.equal(eff(s).accounts[0].billing, 'unknown');
  const before = fs.readFileSync(userPath(s.env, 'accounts'), 'utf8');
  // the exit 12 store command: Enter is not an answer, the question repeats, then nothing is written
  const r = runAccount(s, ['add', '--id', orphan.id], { input: ['', '', ''] });
  assert.equal(r.code, 5);
  assert.equal((r.out.match(/How is "h-a" paid/g) || []).length, 3);
  assert.equal(fs.readFileSync(userPath(s.env, 'accounts'), 'utf8'), before);
  // the quick path asks about it too
  const q = runInit(s, ['--json'], { input: ['8', '6', 'y'] });
  assert.equal(q.code, 0, q.errs);
  assert.equal(q.json().data.asked, 2);
  assert.equal(accountsOf(s).find((a) => a.harness === 'h-a').billing, 'unknown');
  // a human-answered value is kept with Enter, and the hint names it
  const h = world({ files: { 'user:accounts': { accounts: [{ ...orphan, ...HUMAN }] } } });
  const k = runAccount(h, ['add', '--id', orphan.id], { input: ['', '', '', 'y'] });
  assert.equal(k.code, 0, k.errs + k.out);
  assert.match(k.out, /Enter keeps: Your own API/);
  assert.equal(accountsOf(h)[0].billing, 'api-personal');
});

test('B2: --edit with Enter keeps pool true and the approver', () => {
  const acc = { id: accountId('h-a', null), harness: 'h-a', label: 'h-a', billing: 'api-company', pool: true, approver: 'pat-lee', ...HUMAN };
  const s = world({ detect: ['h-a'], files: {
    'user:accounts': { accounts: [acc], approvers: { 'pat-lee': { label: 'Pat Lee' } } },
    'user:policy': { preset: 'moderate' },
  } });
  const r = runInit(s, ['--edit'], { input: ['', '', '', '', '', '', '', '', '', '', '', '', 'y'] });
  assert.equal(r.code, 0, r.errs + r.out);
  const a = accountsOf(s)[0];
  assert.deepEqual([a.pool, a.approver, a.billing], [true, 'pat-lee', 'api-company']);
  assert.deepEqual(readJson(userPath(s.env, 'accounts')).approvers, { 'pat-lee': { label: 'Pat Lee' } });
  // nobody stays nobody, you stays you
  const n = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [{ ...acc, pool: false, approver: null }] } } });
  runInit(n, ['--edit'], { input: ['', '', '', '', '', '', '', '', '', '', '', '', 'y'] });
  assert.equal(accountsOf(n)[0].approver ?? null, null);
});

test('M1: the token is tied to what will be written; a changed leader after the dry run invalidates it', () => {
  const s = world();
  const f = path.join(s.root, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a', billing: 'free' }] }));
  assert.equal(runInit(s, ['--answers', f, '--dry-run'], { env: { AIPEX_HARNESS: 'h-a' } }).code, 0);
  const tok = tokenOf(s);
  assert.equal(runInit(s, ['--answers', f], { env: { AIPEX_HARNESS: 'h-b', AIPEX_HUMAN_APPROVAL: tok } }).code, 5);
  assert.equal(fs.existsSync(userPath(s.env, 'accounts')), false);
  const ok = runInit(s, ['--answers', f], { env: { AIPEX_HARNESS: 'h-a', AIPEX_HUMAN_APPROVAL: tok } });
  assert.equal(ok.code, 0, ok.errs);
  assert.equal(strip(policyOf(s)).leadership.harness, 'h-a');
});

test('M2: a token is spent only after a successful write', () => {
  const s = world();
  const f = path.join(s.root, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a', billing: 'free' }] }));
  fs.writeFileSync(userPath(s.env, 'policy'), '{"qa":{"differentModel":false}}'); // makes the load fail after the write
  assert.equal(runInit(s, ['--answers', f, '--dry-run']).code, 0);
  const tok = tokenOf(s);
  const env = { AIPEX_HUMAN_APPROVAL: tok };
  assert.equal(runInit(s, ['--answers', f], { env }).code, 3);
  assert.equal(runInit(s, ['--answers', f], { env }).code, 3, 'still 3, not 5: the token was not spent');
  fs.rmSync(userPath(s.env, 'policy'));
  // the file changed, so the old token no longer holds (spec 012 §4.3); a new one writes once, and is then spent
  assert.equal(runInit(s, ['--answers', f], { env }).code, 5, 'bound to the file it was issued for');
  s.terminal.length = 0;
  assert.equal(runInit(s, ['--answers', f, '--dry-run']).code, 0);
  env.AIPEX_HUMAN_APPROVAL = tokenOf(s);
  assert.equal(runInit(s, ['--answers', f], { env }).code, 0);
  fs.rmSync(userPath(s.env, 'accounts'));
  assert.equal(runInit(s, ['--answers', f], { env }).code, 5);
});

test('M4: a person labelled "Self" never shares the slug of "you"; the journal keeps the real from', () => {
  const s = world({ detect: ['h-a', 'h-b'] });
  apply(s, { accounts: [{ harness: 'h-a', billing: 'api-company', approver: { label: 'Self' } }, { harness: 'h-b', billing: 'api-company', approver: 'you' }] });
  const ap = readJson(userPath(s.env, 'accounts')).approvers;
  assert.equal(ap.self, 'self');
  assert.equal(Object.keys(ap).length, 2);
  assert.ok(Object.values(ap).some((v) => v && v.label === 'Self'));
  apply(s, { accounts: [{ harness: 'h-a', billing: 'api-company', approver: 'you' }] });
  assert.equal(readJson(userPath(s.env, 'accounts')).approvers.self, 'self');
  const line = journal(s).filter((l) => l.key === 'approvers.self');
  assert.equal(line.length, 1);
});

test('M5: answeredAt moves when the plan, pool or approver answer changes', () => {
  const acc = { id: accountId('h-b', null), harness: 'h-b', label: 'h-b', billing: 'api-company', ...HUMAN };
  const s = world({ files: { 'user:accounts': { accounts: [acc] } } });
  const r = runAccount(s, ['add', '--id', acc.id], { input: ['', 'y', '', '1', 'y'], env: { AIPEX_NOW: '2026-12-02T10:00:00Z' } });
  assert.equal(r.code, 0, r.errs + r.out);
  const a = accountsOf(s)[0];
  assert.equal(a.pool, true);
  assert.equal(a.answeredAt, '2026-12-02T10:00:00.000Z');
});

test('M6: a rolled back change is not "last journaled", and a fresh --edit does not list leadership as kept', () => {
  const s = world({ detect: ['h-a'] });
  const fresh = runInit(s, ['--edit'], { input: ['', '', '', '1', '', '', '', '', '', '', '', 'y'], env: {} });
  assert.equal(fresh.code, 0, fresh.errs + fresh.out);
  assert.ok(!/policy\.leadership\.\w+\s+kept/.test(fresh.out), fresh.out);
  const t = world();
  fs.writeFileSync(userPath(t.env, 'policy'), '{"qa":{"differentModel":false}}');
  const f = path.join(t.root, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', preset: 'liberal', accounts: [{ harness: 'h-a', billing: 'free' }] }));
  runInit(t, ['--answers', f, '--dry-run']);
  assert.equal(runInit(t, ['--answers', f], { env: { AIPEX_HUMAN_APPROVAL: tokenOf(t) } }).code, 3);
  fs.writeFileSync(userPath(t.env, 'policy'), '{"preset":"liberal"}');
  const e = runInit(t, ['--only', 'profile'], { input: [''] });
  assert.match(e.out, /policy\.preset\s+kept \(your edit\)/, 'the rolled back value counts as a hand edit now, not as init\'s own');
  fs.writeFileSync(userPath(t.env, 'policy'), '{"qa":{"differentModel":false}}');
  assert.equal(runInit(t, ['--answers', f, '--dry-run']).code, 0);
  assert.equal(runInit(t, ['--answers', f], { env: { AIPEX_HUMAN_APPROVAL: tokenOf(t) } }).code, 3);
  fs.writeFileSync(userPath(t.env, 'policy'), '{}');
  const g = runInit(t, ['--only', 'profile'], { input: [''] });
  assert.ok(!/kept/.test(g.out), g.out);
});

test('M7: A16 names the reason, A19 counts printed prompts, questions 3 to 5 touch exactly their keys, ceiling accepts "50/mês"', () => {
  const free = world();
  apply(free, { accounts: [{ harness: 'h-a', billing: 'free' }] });
  const d = routeJson(free, ['--kind', 'design', '--dry-run']);
  assert.ok(d.j.errors[0].skipped.some((x) => x.code === 'BILLING_FLOOR'), JSON.stringify(d.j.errors));
  const s = world();
  const r = runInit(s, [], { input: ['1', '6', 'y'] });
  assert.equal((r.out.match(/ paid\? \(assistant:/g) || []).length, 2, 'one billing question per detected account');
  assert.ok(!/credits shared|ceiling you must not pass|approves the most/.test(r.out), 'quick path asks only question 3');
  const t = world({ detect: ['h-b'] });
  assert.equal(runInit(t, ['--only', 'accounts'], { input: ['2', 'y', '50/mês', 'y'] }).code, 0);
  assert.deepEqual(journal(t).map((e) => e.key.replace(/^accounts\[sha256:[0-9a-f]+\]\./, '')).sort(),
    ['answeredAt', 'answeredBy', 'billing', 'hardLimit', 'harness', 'label', 'plan', 'pool', 'windows']);
  assert.deepEqual(accountsOf(t)[0].hardLimit, { amount: 50, per: 'month' });
});

test('schema: aipex/answers/1 is shipped in schemas/ and an example validates', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const sch = JSON.parse(fs.readFileSync(path.join(root, 'schemas', 'answers.schema.json'), 'utf8'));
  assert.equal(sch.properties.schema.const, 'aipex/answers/1');
  assert.ok(sch.description_en && sch.description_pt);
  assert.match(fs.readFileSync(path.join(root, 'specs', '012-config-management.md'), 'utf8'), /`aipex\/answers\/1`/);
});

test('pt: the diff has no raw key and no English "account"; the prompts use the plain words of the QA', () => {
  const s = world();
  const r = runInit(s, ['--lang', 'pt'], { input: ['1', '6', 'y'] });
  assert.equal(r.code, 0, r.errs);
  const diff = r.out.split('Mudanças')[1];
  assert.ok(diff && !/\baccount\b|policy\.|accounts\[/.test(diff), diff);
  assert.match(r.out, /Como você paga a conta "h-a"\?/);
  assert.match(r.out, /Assinatura \(outro plano, ou não sei qual\)/);
  assert.match(r.out, /Pago por uso, pela empresa/);
  assert.doesNotMatch(r.out + r.errs, /API|—/);
});

// ---- QA slice 6, second round

test('N1: the exit 12 store answers an entry that has billing and answeredAt but no answeredBy; route stops exiting 12', () => {
  const id = accountId('h-a', null);
  const s = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [{ id, harness: 'h-a', label: 'h-a', billing: 'api-personal', plan: null, windows: [], pool: false, hardLimit: null, approver: 'self', answeredAt: '2026-11-01T00:00:00.000Z' }], approvers: { self: 'self' } } } });
  assert.equal(routeJson(s, ['--kind', 'docs', '--dry-run']).code, 12);
  // the person picks "your own API" on purpose: option 5 (two plan offers come first), no ceiling, you approve
  const r = runAccount(s, ['add', '--id', id], { input: ['5', '', '', 'y'] });
  assert.equal(r.code, 0, r.errs + r.out);
  assert.doesNotMatch(r.out, /Nothing to change/);
  const a = accountsOf(s)[0];
  assert.deepEqual([a.billing, a.answeredBy, a.answeredAt], ['api-personal', 'human', '2026-11-24T14:05:00.000Z']);
  assert.equal(eff(s).accounts[0].billing, 'api-personal');
  assert.notEqual(routeJson(s, ['--kind', 'docs', '--dry-run']).code, 12);
});

test('N2: Enter on the approver question changes nothing; "2" always asks for a new name', () => {
  const id = accountId('h-a', null);
  const accounts = { accounts: [{ id, harness: 'h-a', label: 'h-a', billing: 'api-company', approver: 'flagship', ...HUMAN }], approvers: { flagship: 'self' } };
  const s = world({ detect: ['h-a'], files: { 'user:accounts': accounts } });
  const r = runInit(s, ['--only', 'approvers'], { input: [''] });
  assert.equal(r.code, 0, r.errs + r.out);
  assert.match(r.out, /Nothing to change/);
  assert.deepEqual(readJson(userPath(s.env, 'accounts')).approvers, { flagship: 'self' });
  // "2" names someone new, even when someone is stored already
  const t = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [{ id, harness: 'h-a', label: 'h-a', billing: 'api-company', approver: 'pat-lee', ...HUMAN }], approvers: { 'pat-lee': { label: 'Pat Lee' } } } } });
  const w = runInit(t, ['--only', 'approvers'], { input: ['2', 'Sam Roe', 'y'] });
  assert.equal(w.code, 0, w.errs + w.out);
  assert.equal(accountsOf(t)[0].approver, 'sam-roe');
});

test('N3: the pt diff shows values in the words of the questions, a plain date, and plain examples', () => {
  const s = world();
  const r = runInit(s, ['--lang', 'pt'], { input: ['1', '6', 'y'] });
  assert.equal(r.code, 0, r.errs);
  const diff = r.out.split('Mudanças')[1].split('Salvo')[0];
  assert.doesNotMatch(diff, /strongest|moderate|subscription|unknown|human|\bself\b|"5h"|\bweek\b|T\d\d:\d\d|true|false/);
  assert.match(diff, /24\/11\/2026 14:05/);
  assert.match(diff, /Assinatura/);
  assert.match(diff, /Equilíbrio/);
  const full = runInit(world(), ['--lang', 'pt', '--only', 'mix'], { input: [''] });
  assert.match(full.out, /Digite o nome do modelo, como/);
  assert.doesNotMatch(full.out, /degrau|faixa|assistente:classe|grupo=%/);
});

test('M7: an account labelled like a plan, with a billing nobody answered, is unknown in the loader and after a real init', () => {
  const s = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [{ harness: 'h-a', label: 'plan-m max 20x', billing: 'subscription', plan: 'plan-m' }] } } });
  assert.equal(eff(s).accounts[0].billing, 'unknown');
  assert.equal(eff(s).warnings.some((w) => w.id === 'BILLING_NOT_HUMAN'), true);
  const r = runInit(s, [], { input: ['8', 'y'] }); // "I don't know"
  assert.equal(r.code, 0, r.errs + r.out);
  assert.equal(accountsOf(s).length, 1);
  assert.deepEqual([accountsOf(s)[0].billing, accountsOf(s)[0].answeredBy], ['unknown', 'human']);
  assert.equal(eff(s).accounts[0].billing, 'unknown');
});

// ---- QA slice 6, third round: the account id travels with the answer

import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const idOf = (s) => `sha256:${crypto.createHash('sha256').update(s).digest('hex')}`;
const ENT = (o) => ({ label: 'x', billing: 'unknown', ...o });

test('R1 (a): an account with only its id (hash of harness and an email) is answered in place; no phantom account; route sends work to it', () => {
  const id = idOf('h-a:me@work.example');
  const s = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [ENT({ id, harness: 'h-a', label: 'work plan' })] } } });
  assert.equal(routeJson(s, ['--kind', 'docs', '--dry-run']).code, 12);
  const r = runAccount(s, ['add', '--id', id], { input: ['1', '', '', 'y'] });
  assert.equal(r.code, 0, r.errs + r.out);
  const list = accountsOf(s);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].id, list[0].label, list[0].billing, list[0].plan, list[0].answeredBy], [id, 'work plan', 'subscription', 'plan-s', 'human']);
  const ro = routeJson(s, ['--kind', 'docs', '--dry-run']);
  assert.equal(ro.code, 0);
  assert.equal(ro.j.data.account, id);
});

test('R1 (b): a custom-id account and an id-less one of the same harness: --id custom changes only the custom one, the other stays byte for byte', () => {
  const custom = idOf('custom-account');
  const other = { harness: 'h-a', label: 'second', billing: 'local', answeredBy: 'human', answeredAt: '2026-11-01T00:00:00.000Z' };
  const s = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [ENT({ id: custom, harness: 'h-a', label: 'custom' }), other] } } });
  const r = runAccount(s, ['add', '--id', custom], { input: ['4', 'n', '', '1', 'y'] });
  assert.equal(r.code, 0, r.errs + r.out);
  const list = accountsOf(s);
  assert.equal(list.length, 2);
  assert.deepEqual(list[1], other);
  assert.deepEqual([list[0].id, list[0].label, list[0].billing], [custom, 'custom', 'api-company']);
});

test('R1: an unknown --id exits 2 and creates nothing; two entries that resolve to one id exit with an error and write nothing', () => {
  const s = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [ENT({ harness: 'h-a' })] } } });
  const before = fs.readFileSync(userPath(s.env, 'accounts'), 'utf8');
  assert.equal(runAccount(s, ['add', '--id', accountId('h-b', null)], { input: ['1', '', '', 'y'] }).code, 2);
  assert.equal(runAccount(s, ['add', '--id', idOf('nothing')], { input: ['1', '', '', 'y'] }).code, 2);
  const dup = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [ENT({ harness: 'h-a' }), ENT({ id: accountId('h-a', null), harness: 'h-a', label: 'twin' })] } } });
  const b2 = fs.readFileSync(userPath(dup.env, 'accounts'), 'utf8');
  const r = runAccount(dup, ['add', '--id', accountId('h-a', null)], { input: ['1', '', '', 'y'] });
  assert.notEqual(r.code, 0);
  assert.equal(fs.readFileSync(userPath(dup.env, 'accounts'), 'utf8'), b2);
  assert.equal(fs.readFileSync(userPath(s.env, 'accounts'), 'utf8'), before);
});

test('R1 (c) property: over generated account files, `account add --id X` changes exactly the entry of X or errors without writing', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const harnesses = ['h-a', 'h-b'];
  for (let round = 0; round < 40; round++) {
    const n = 1 + rnd(4);
    const entries = [];
    for (let i = 0; i < n; i++) {
      const h = harnesses[rnd(2)];
      const kind = rnd(4);
      const e = { harness: h, label: `acct-${round}-${i}`, billing: ['unknown', 'local', 'free'][rnd(3)], answeredBy: 'human' };
      if (kind === 0) e.id = idOf(`${h}:mail-${round}-${i}`);
      else if (kind === 1) e.id = idOf(`custom-${round}-${i}`);
      else if (kind === 2) e.identifier = `ident-${round}-${i}`;
      entries.push(e);
    }
    const idsOf = (e) => e.id || accountId(e.harness, e.identifier);
    const all = entries.map(idsOf);
    const s = world({ detect: ['h-a', 'h-b'], files: { 'user:accounts': { accounts: entries } } });
    const target = rnd(5) === 0 ? idOf(`ghost-${round}`) : all[rnd(n)];
    const before = fs.readFileSync(userPath(s.env, 'accounts'), 'utf8');
    const r = runAccount(s, ['add', '--id', target], { input: ['6', '', '1', 'y'] });
    const dupes = all.filter((x) => x === target).length;
    if (!all.includes(target) || dupes !== 1) {
      assert.notEqual(r.code, 0, `round ${round}`);
      assert.equal(fs.readFileSync(userPath(s.env, 'accounts'), 'utf8'), before, `round ${round} wrote on an error`);
      continue;
    }
    assert.equal(r.code, 0, `round ${round}: ${r.errs}${r.out}`);
    const after = accountsOf(s);
    assert.equal(after.length, n, `round ${round}: no account appears`);
    const changed = after.map((e, i) => JSON.stringify(e) !== JSON.stringify(entries[i]));
    assert.deepEqual(changed.map((c, i) => (c ? i : -1)).filter((i) => i >= 0), [all.indexOf(target)], `round ${round}`);
  }
});

test('minors: "nobody" on an account with no approver is stored and Enter keeps it; the pt diff shows the name as typed, and the slug has no accents', () => {
  const id = accountId('h-a', null);
  const s = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [{ id, harness: 'h-a', label: 'h-a', billing: 'api-company', ...HUMAN }] } } });
  assert.equal(runInit(s, ['--only', 'approvers'], { input: ['3', 'y'] }).code, 0);
  assert.equal(accountsOf(s)[0].approver, null);
  assert.ok('approver' in accountsOf(s)[0], 'the answer "nobody" is stored');
  const again = runInit(s, ['--only', 'approvers'], { input: [''] });
  assert.match(again.out, /Nothing to change/);
  assert.equal(accountsOf(s)[0].approver, null);
  const t = world({ detect: ['h-a'], files: { 'user:accounts': { accounts: [{ id, harness: 'h-a', label: 'h-a', billing: 'api-company', ...HUMAN }] } } });
  const r = runInit(t, ['--lang', 'pt', '--only', 'approvers'], { input: ['2', 'João Silva', 'y'] });
  assert.equal(r.code, 0, r.errs + r.out);
  assert.match(r.out, /João Silva/);
  assert.doesNotMatch(r.out, /jo-o|joao-silva/);
  assert.equal(accountsOf(t)[0].approver, 'joao-silva');
});

test('usage errors with --json return a 012 envelope in init and account add', () => {
  const s = world();
  const rInit = runInit(s, ['--bogus', '--json']);
  assert.equal(rInit.code, 2);
  assert.equal(rInit.errs, '');
  const jInit = JSON.parse(rInit.out);
  assert.equal(jInit.ok, false);
  assert.equal(jInit.command, 'init');
  assert.equal(jInit.schemaVersion, 1);
  assert.equal(jInit.errors[0].id, 'USAGE');

  const rAcc = runAccount(s, ['--bogus', '--json']);
  assert.equal(rAcc.code, 2);
  assert.equal(rAcc.errs, '');
  const jAcc = JSON.parse(rAcc.out);
  assert.equal(jAcc.ok, false);
  assert.equal(jAcc.command, 'account add');
  assert.equal(jAcc.schemaVersion, 1);
  assert.equal(jAcc.errors[0].id, 'ACCOUNT_USAGE');
});
