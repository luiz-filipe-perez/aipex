// Spec 010 §4.2 onboarding paths and §9 A15-A19: quick path, full path, --only, --edit, --answers, account add,
// and the approval properties over class x billing x level. Invented harnesses; temp HOME, workspace and PATH.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world, runInit, runAccount, readJson, tree, tokenOf, PLANS } from './onboard-fixture.mjs';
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
  assert.match(pt.out, /Como "h-a" é cobrada\?/);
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

test('--answers with no terminal: the dry run says so and issues nothing; the real run still exits 5', () => {
  const s = world();
  const f = path.join(s.root, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'h-a', billing: 'free' }] }));
  const r = runInit(s, ['--answers', f, '--dry-run', '--json'], { terminal: false });
  assert.equal(r.code, 0);
  assert.equal(r.json().data.tokenIssued, false);
  assert.equal(runInit(s, ['--answers', f], { terminal: false }).code, 5);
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
  for (const cls of CLASSES) for (const level of [0, 1, 2, 3]) for (const band of [null, 'clear']) {
    let prev = -1;
    for (const billing of ORDER) {
      const w = W[approvalOf({ cls, billing, level, band })];
      assert.ok(w >= prev, `${cls} level ${level} band ${band}: ${billing} lightens`);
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
