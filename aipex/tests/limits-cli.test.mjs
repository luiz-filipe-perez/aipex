// `aipex limits` (ingest, set, clear, show) and `aipex doctor` limits findings, against a temp HOME and workspace.
// Nothing here talks to Agentistics or agentop: ingest reads fixture files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setup } from './config-fixture.mjs';
import { cli as limits } from '../scripts/limits.mjs';
import { cli as doctor } from '../scripts/doctor.mjs';
import { userPath } from '../scripts/lib/paths.mjs';
import { CATALOG as ROUTER_CATALOG } from './fixtures/router/fixture.mjs';

const sha = (h, ident) => `sha256:${crypto.createHash('sha256').update(`${h}:${ident}`).digest('hex')}`;
const NOW = '2026-11-24T12:00:00Z';
const MIN = (n) => Date.parse(NOW) - n * 60000;

const ACCOUNTS = { accounts: [
  { harness: 'h-a', identifier: 'acct-alpha', label: 'team plan', billing: 'subscription', plan: 'plan-m', answeredBy: 'human' },
  { harness: 'h-b', identifier: 'acct-beta', label: 'api box', billing: 'api-personal', answeredBy: 'human', hardLimit: { amount: 200, per: 'month', currency: 'USD' } },
] };
const PLANS = { harnesses: { 'h-a': { offers: [{ id: 'plan-m', capacityUnits: 5 }] } } };
const A = sha('h-a', 'acct-alpha');
const B = sha('h-b', 'acct-beta');

function env0(files = {}) {
  const s = setup({ 'user:accounts': ACCOUNTS, 'user:plans': PLANS, ...files });
  s.env = { ...s.env, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, LANG: 'en_US.UTF-8' };
  return s;
}
function run(s, argv, opts = {}) {
  const out = []; const errs = [];
  const code = limits(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: s.env, ...opts });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}
const store = (s) => { try { return JSON.parse(fs.readFileSync(userPath(s.env, 'limits'), 'utf8')); } catch { return null; } };
const tree = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort().join('|') : '');
const budget = (over = {}) => ({ harness: 'h-a', account: 'acct-alpha', accountLabel: 'Alpha', plan: 'Plan XL', fiveHourPct: 62,
  fiveHourResetAt: MIN(-120), weekPct: 41, weekResetsAt: MIN(-3000), updatedAt: MIN(7), stale: false, paceStatus: 'over', status: 'ok', ...over });
const feed = (s, payload, origin = 'agentistics') => {
  const f = path.join(s.root, 'plan-limits.json');
  fs.writeFileSync(f, JSON.stringify(payload));
  return run(s, ['ingest', '--origin', origin, f, '--json']);
};

test('A1: nothing ingested: one record per account, origin none, band unknown, exit 0', () => {
  const s = env0();
  const r = run(s, ['--json', '--no-probe']);
  assert.equal(r.code, 0);
  const d = r.json();
  assert.equal(d.command, 'limits');
  assert.equal(d.data.records.length, 2);
  for (const rec of d.data.records) { assert.equal(rec.origin, 'none'); assert.equal(rec.band, 'unknown'); }
  assert.equal(store(s), null); // reading writes nothing
});

test('ingest agentistics: maps the plan-limits payload through the slice 3 mapper and stores it', () => {
  const s = env0();
  const r = feed(s, { budgets: [budget(), budget({ harness: 'h-b', account: 'acct-beta', fiveHourPct: 10, weekPct: null })] });
  assert.equal(r.code, 0);
  const st = store(s);
  assert.equal(st.schema, 'aipex/limits-observations/1');
  assert.equal(st.observations.length, 2);
  const o = st.observations.find((x) => x.accountRef === A);
  assert.deepEqual(o.windows.map((w) => [w.id, w.usedPct, w.pace]), [['5h', 62, 'over'], ['week', 41, 'over']]);
  assert.equal(o.origin, 'agentistics');
  assert.equal(o.confidence, 'measured');
  assert.ok(!('plan' in o) && !('billing' in o) && !('capacity' in o)); // labels discarded
  const show = run(s, ['--json', '--no-probe']).json().data.records.find((x) => x.account === A);
  assert.equal(show.origin, 'agentistics');
  assert.equal(show.billing, 'subscription');
  assert.deepEqual(show.capacity, { units: 5, source: 'plan', plan: 'plan-m' });
  assert.equal(show.band, 'clear'); // 62% of a 5 unit plan
});

test('ingest: stale flag from the tool makes the record stale; status hold blocks', () => {
  const s = env0();
  feed(s, { budgets: [budget({ updatedAt: MIN(1), stale: true, status: 'hold' })] });
  const rec = run(s, ['--json', '--no-probe', '--account', 'team plan']).json().data.records[0];
  assert.equal(rec.freshness, 'stale');
  assert.equal(rec.blocked, true);
  assert.equal(rec.band, 'blocked'); // the provider's hold: wait for the reset, never a brake
});

test('A8 and security: an unmapped identity is stored as a failure, never routed, no raw identity on disk', () => {
  const s = env0();
  const r = feed(s, [budget({ account: 'acct-stranger' })]);
  assert.equal(r.code, 0);
  const text = fs.readFileSync(userPath(s.env, 'limits'), 'utf8');
  assert.ok(!text.includes('acct-stranger') && !text.includes('acct-alpha') && !text.includes('Alpha'));
  const st = JSON.parse(text);
  assert.equal(st.observations[0].failure.code, 'ACCOUNT_UNMAPPED');
  assert.equal(run(s, ['--json', '--no-probe']).json().data.records.every((x) => x.origin === 'none'), true);
});

test('ingest: bad input exits 3 and stores nothing; no reading is a failure entry', () => {
  const s = env0();
  const f = path.join(s.root, 'bad.json');
  fs.writeFileSync(f, '{not json');
  assert.equal(run(s, ['ingest', '--origin', 'agentistics', f]).code, 3);
  fs.writeFileSync(f, JSON.stringify({ something: 'else' }));
  assert.equal(run(s, ['ingest', '--origin', 'agentistics', f]).code, 3);
  assert.equal(run(s, ['ingest', '--origin', 'agentistics', path.join(s.root, 'missing.json')]).code, 3);
  assert.equal(store(s), null);
  assert.equal(run(s, ['ingest', '--origin', 'nope', f]).code, 2);
  assert.equal(feed(s, [budget({ fiveHourPct: null })]).code, 0);
  assert.equal(store(s).observations[0].failure.code, 'NO_READING');
});

test('ingest reads stdin when the source is -', () => {
  const s = env0();
  const r = run(s, ['ingest', '--origin', 'agentistics', '-'], { stdin: JSON.stringify([budget()]) });
  assert.equal(r.code, 0);
  assert.equal(store(s).observations.length, 1);
});

test('ingest cli: direct observations are validated; derived readings need a manual cap', () => {
  const s = env0({ 'user:config': { limits: { manualCaps: { 'team plan': { '5h': 1000 } } } } });
  const o = { origin: 'cli', harness: 'h-a', accountRef: A, observedAt: new Date(MIN(2)).toISOString(), confidence: 'derived', blocked: false,
    windows: [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'tokens', used: 250, cap: null, resetAt: new Date(MIN(-100)).toISOString() }] };
  assert.equal(feed(s, { observations: [{ ...o, billing: 'api-company', capacity: { units: 99 } }] }, 'cli').code, 0);
  assert.ok(!('billing' in store(s).observations[0]) && !('capacity' in store(s).observations[0]));
  const rec = run(s, ['--json', '--no-probe', '--account', A]).json().data.records[0];
  assert.equal(rec.origin, 'cli');
  assert.equal(rec.windows[0].usedPct, 25);
  assert.equal(feed(s, { observations: [{ ...o, windows: [{ id: '5h' }] }] }, 'cli').code, 3);
  assert.equal(feed(s, { observations: [{ ...o, accountRef: 'alice' }] }, 'cli').code, 3);
});

test('set: stores a manual observation, resolves the account by label, last write wins', () => {
  const s = env0();
  assert.equal(run(s, ['set', 'team plan', '--window', '5h', '--used', '45', '--reset', '2026-11-24T14:00:00Z']).code, 0);
  let st = store(s);
  assert.equal(st.observations.length, 1);
  assert.equal(st.observations[0].origin, 'manual');
  assert.equal(st.observations[0].confidence, 'declared');
  assert.equal(st.observations[0].accountRef, A);
  const rec = run(s, ['--json', '--no-probe', '--account', 'team plan']).json().data.records[0];
  assert.equal(rec.origin, 'manual');
  assert.equal(rec.confidence, 'declared');
  assert.equal(rec.windows[0].usedPct, 45);
  assert.equal(rec.windows[0].pace, 'under'); // 45 used, 3h of 5h elapsed = 60
  run(s, ['set', A, '--window', '5h', '--used', '10', '--window', 'week', '--used', '30']);
  st = store(s);
  assert.equal(st.observations.length, 1);
  assert.deepEqual(st.observations[0].windows.map((w) => w.id), ['5h', 'week']);
  assert.equal(run(s, ['set', 'ghost', '--window', '5h', '--used', '1']).code, 3);
  assert.equal(run(s, ['set', 'team plan', '--window', '5h']).code, 2);
  assert.equal(run(s, ['set', 'team plan', '--window', '5h', '--used', 'x']).code, 2);
  assert.equal(run(s, ['set', 'api box', '--window', 'month', '--used', '50', '--unit', 'usd']).code, 2); // needs --cap
  assert.equal(run(s, ['set', 'api box', '--window', 'month', '--used', '150', '--unit', 'usd', '--cap', '200']).code, 0);
  const api = run(s, ['--json', '--no-probe', '--account', 'api box']).json().data.records[0];
  assert.equal(api.windows[0].usedPct, 75);
  assert.equal(api.band, 'limit'); // spend cap: 70 and 85 percent of the cap
});

test('clear: removes by account and by origin; a raw hash clears an unmapped entry', () => {
  const s = env0();
  feed(s, [budget(), budget({ account: 'acct-stranger' })]);
  run(s, ['set', 'team plan', '--window', '5h', '--used', '10']);
  assert.equal(store(s).observations.length, 3);
  assert.equal(run(s, ['clear', 'team plan', '--origin', 'manual']).code, 0);
  assert.deepEqual(store(s).observations.map((o) => o.origin), ['agentistics', 'agentistics']);
  assert.equal(run(s, ['clear', 'team plan']).code, 0);
  const left = store(s).observations;
  assert.equal(left.length, 1);
  assert.equal(run(s, ['clear', left[0].accountRef]).code, 0);
  assert.equal(store(s).observations.length, 0);
  assert.equal(run(s, ['clear', 'ghost']).code, 3);
});

test('human output leads with the label, harness, binding window, units, origin and band', () => {
  const s = env0();
  feed(s, [budget({ fiveHourPct: 62 })]);
  const r = run(s, ['--no-probe', '--harness', 'h-a']);
  assert.match(r.out, /^team plan h-a: 38% left in 5h = 1\.9 of 5 units \(agentistics, 7 min ago\) · clear/);
  const none = run(s, ['--no-probe', '--harness', 'h-b']).out;
  assert.match(none, /^api box h-b: No usage reading/);
  assert.match(none, /unknown/);
  assert.match(run(env0({ 'user:accounts': { accounts: [{ harness: 'h-a', identifier: 'x', label: 'solo', billing: 'subscription', answeredBy: 'human' }] } }),
    ['--no-probe']).out, /solo h-a:/);
  assert.match(run({ ...s, env: { ...s.env, LANG: 'pt_BR.UTF-8' } }, ['--no-probe', '--harness', 'h-b']).out, /Não há leitura/);
});

test('A14: nothing is written under .aipe/ or the workspace, all state is in the user folder', () => {
  const s = env0();
  const before = [tree(s.ws), tree(s.env.HOME)];
  feed(s, [budget()]);
  run(s, ['set', 'team plan', '--window', '5h', '--used', '1']);
  run(s, ['clear', 'api box']);
  run(s, ['--json']);
  assert.deepEqual([tree(s.ws), tree(s.env.HOME)], before);
  assert.ok(fs.existsSync(userPath(s.env, 'limits')));
});

const script = (s, body) => {
  const f = path.join(s.root, `reader-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(f, body);
  return [process.execPath, f];
};
test('cli reader: a declared command runs, its budget goes through the same mapper, --no-probe skips it', () => {
  const s = env0();
  const command = script(s, `console.log(JSON.stringify({ account: 'acct-alpha', fiveHourPct: 30, fiveHourResetAt: ${MIN(-100)}, updatedAt: ${MIN(1)} }));`);
  fs.mkdirSync(path.dirname(userPath(s.env, 'config')), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ limits: { cli: { 'h-a': { command } } } }));
  assert.equal(run(s, ['--json', '--no-probe']).json().data.records.find((x) => x.account === A).origin, 'none');
  const rec = run(s, ['--json']).json().data.records.find((x) => x.account === A);
  assert.equal(rec.origin, 'cli');
  assert.equal(rec.windows[0].usedPct, 30);
  assert.equal(store(s).observations[0].origin, 'cli');
});

test('cli reader: failure, bad output and timeout are failures; a good stored reading is not overwritten', () => {
  const mk = (body) => { const s = env0(); const command = script(s, body);
    fs.mkdirSync(path.dirname(userPath(s.env, 'config')), { recursive: true });
    fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ limits: { cli: { 'h-a': { command } } } })); return s; };
  let s = mk('process.exit(1);');
  assert.equal(run(s, ['--json']).json().data.records.find((x) => x.account === A).failure.code, 'SOURCE_ERROR');
  s = mk('console.log("not json");');
  assert.equal(run(s, ['--json']).json().data.records.find((x) => x.account === A).failure.code, 'PARSE_ERROR');
  s = mk('setTimeout(() => {}, 5000);');
  const t0 = Date.now();
  assert.equal(run(s, ['--json'], { timeoutMs: 300 }).json().data.records.find((x) => x.account === A).failure.code, 'SOURCE_ERROR');
  assert.ok(Date.now() - t0 < 3000);
  s = mk('process.exit(1);');
  run(s, ['set', 'team plan', '--window', '5h', '--used', '20']);
  const rec = run(s, ['--json']).json().data.records.find((x) => x.account === A);
  assert.equal(rec.origin, 'manual');
  assert.equal(rec.fallbackFrom[0].code, 'SOURCE_ERROR');
});

test('cli reader: a program that is not installed is SOURCE_ABSENT, and the manual fallback lists that code', () => {
  const s = env0();
  const command = [path.join(s.root, 'no-such-usage-program')];
  fs.mkdirSync(path.dirname(userPath(s.env, 'config')), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ limits: { cli: { 'h-a': { command } } } }));
  assert.equal(run(s, ['--json']).json().data.records.find((x) => x.account === A).failure.code, 'SOURCE_ABSENT');
  run(s, ['set', 'team plan', '--window', '5h', '--used', '20']);
  const rec = run(s, ['--json']).json().data.records.find((x) => x.account === A);
  assert.equal(rec.origin, 'manual');
  assert.equal(rec.fallbackFrom[0].code, 'SOURCE_ABSENT');
});

test('cli reader: a program without execute permission is SOURCE_ERROR (not SOURCE_ABSENT), and the manual fallback lists that code',
  { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
    const s = env0();
    const file = path.join(s.root, 'not-executable-usage-program');
    fs.writeFileSync(file, '#!/bin/sh\necho {}\n');
    fs.chmodSync(file, 0o644);
    fs.mkdirSync(path.dirname(userPath(s.env, 'config')), { recursive: true });
    fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ limits: { cli: { 'h-a': { command: [file] } } } }));
    assert.equal(run(s, ['--json']).json().data.records.find((x) => x.account === A).failure.code, 'SOURCE_ERROR');
    run(s, ['set', 'team plan', '--window', '5h', '--used', '20']);
    const rec = run(s, ['--json']).json().data.records.find((x) => x.account === A);
    assert.equal(rec.origin, 'manual');
    assert.equal(rec.fallbackFrom[0].code, 'SOURCE_ERROR');
  });

test('security: a probe command in the workspace layer is refused (exit 3), nothing runs', () => {
  const marker = 'ran.txt';
  const s = env0();
  const command = script(s, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(path.join(s.root, marker))}, 'x');`);
  fs.mkdirSync(path.dirname(path.join(s.ws, '.aipex', 'config.json')), { recursive: true });
  fs.writeFileSync(path.join(s.ws, '.aipex', 'config.json'), JSON.stringify({ limits: { cli: { 'h-a': { command } } } }));
  const r = run(s, ['--json']);
  assert.equal(r.code, 3);
  assert.ok(!fs.existsSync(path.join(s.root, marker)));
});

test('usage: unknown subcommand or flag exits 2', () => {
  const s = env0();
  assert.equal(run(s, ['bogus']).code, 2);
  assert.equal(run(s, ['--wat']).code, 2);
});

// ---- doctor

function drun(s, argv = ['--json']) {
  const out = [];
  const code = doctor(argv, { log: (x) => out.push(x), err: () => {}, env: s.env });
  return { code, d: out.length ? JSON.parse(out.join('\n')) : null };
}
const ids = (r) => r.d.data.findings.map((f) => f.id);

test('doctor: LIMITS_STALE for every account without a fresh reading; a note before the first one, a warning after; en/pt text', () => {
  const s = env0();
  const r = drun(s);
  assert.equal(r.code, 0); // 038 R9: never read is expected right after setup
  assert.equal(ids(r).filter((i) => i === 'LIMITS_STALE').length, 2);
  const f = r.d.data.findings[0];
  assert.ok(f.severity === 'info' && f.message_en && f.message_pt && f.account);
  feed(s, [budget(), budget({ harness: 'h-b', account: 'acct-beta' })]);
  const r2 = drun(s);
  assert.ok(!ids(r2).includes('LIMITS_STALE'));
  feed(s, [budget({ updatedAt: MIN(40) })]);
  const r3 = drun(s);
  assert.equal(r3.code, 4);
  assert.deepEqual(r3.d.data.findings.filter((x) => x.id === 'LIMITS_STALE').map((x) => x.severity), ['warn']); // h-b keeps its fresh reading
});

test('doctor: ACCOUNT_UNMAPPED from a stored reading that names no declared account', () => {
  const s = env0();
  feed(s, [budget({ account: 'acct-stranger' })]);
  assert.ok(ids(drun(s)).includes('ACCOUNT_UNMAPPED'));
  run(s, ['clear', store(s).observations[0].accountRef]);
  assert.ok(!ids(drun(s)).includes('ACCOUNT_UNMAPPED'));
});

test('doctor: CAPACITY_UNKNOWN for a subscription without a declared plan size', () => {
  const s = env0({ 'user:accounts': { accounts: [
    { harness: 'h-a', identifier: 'one', label: 'no plan', billing: 'subscription', answeredBy: 'human' },
    { harness: 'h-a', identifier: 'two', label: 'plan no units', billing: 'subscription', plan: 'plan-x', answeredBy: 'human' },
    { harness: 'h-b', identifier: 'three', label: 'api', billing: 'api-personal', answeredBy: 'human' }] },
  'user:plans': { harnesses: { 'h-a': { offers: [{ id: 'plan-x' }] } } } });
  const f = drun(s).d.data.findings.filter((x) => x.id === 'CAPACITY_UNKNOWN');
  assert.deepEqual(f.map((x) => x.account).sort(), ['no plan', 'plan no units']);
});

const CATALOG = { schema: 'aipex/catalog/1', rungs: [
  { id: 'h-b-strong-1', harness: 'h-b', class: 'reasoning', price: [{ from: '2026-01-01', until: '2026-12-01', in: 2, out: 10, unit: 'usd/Mtok' }, { from: '2026-12-01', in: 4, out: 20, unit: 'usd/Mtok' }] },
  { id: 'h-b-strong-2', harness: 'h-b', class: 'reasoning', price: [{ from: '2026-01-01', in: 3, out: 15, unit: 'usd/Mtok' }] },
] };
test('A12: doctor warns PRICE_INVERSION_AHEAD from 2026-11-17, not before, never changes anything', () => {
  const s = env0({ 'user:catalog': CATALOG });
  const at = (d) => { s.env.AIPEX_NOW = `${d}T08:00:00Z`; return ids(drun(s)); };
  assert.ok(!at('2026-11-16').includes('PRICE_INVERSION_AHEAD'));
  assert.ok(at('2026-11-17').includes('PRICE_INVERSION_AHEAD'));
  const f = drun(s).d.data.findings.find((x) => x.id === 'PRICE_INVERSION_AHEAD');
  assert.deepEqual([f.rungs.sort().join(), f.date], ['h-b-strong-1,h-b-strong-2', '2026-12-01']);
  assert.match(f.message_en, /2026-12-01/);
  assert.ok(!at('2026-12-02').includes('PRICE_INVERSION_AHEAD'));
});

test('doctor: clean setup exits 0 and writes nothing', () => {
  const s = env0({ 'user:catalog': { ...ROUTER_CATALOG, rungs: ROUTER_CATALOG.rungs.filter((r) => r.id !== 'h-b-strong-1') } }); // no gap, no inversion
  feed(s, [budget(), budget({ harness: 'h-b', account: 'acct-beta' })]);
  const before = tree(s.root);
  const r = drun(s);
  assert.equal(r.code, 0);
  assert.deepEqual(r.d.data.findings, []);
  assert.equal(tree(s.root), before);
});

// ---- QA notes

const withReader = (body) => { const s = env0(); const command = script(s, body);
  fs.mkdirSync(path.dirname(userPath(s.env, 'config')), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ limits: { cli: { 'h-a': { command } } } })); return s; };

test('QA1: a reader that ignores SIGTERM and never exits is killed at the timeout', () => {
  const s = withReader("process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);");
  const t0 = Date.now();
  const rec = run(s, ['--json'], { timeoutMs: 300 }).json().data.records.find((x) => x.account === A);
  assert.equal(rec.failure.code, 'SOURCE_ERROR');
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
});

test('QA2: the Agentistics stale flag survives a higher TTL and is not shown as a false age', () => {
  const s = env0();
  feed(s, [budget({ updatedAt: MIN(1), stale: true })]);
  assert.equal(store(s).observations[0].sourceStale, true);
  fs.mkdirSync(path.dirname(userPath(s.env, 'config')), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ limits: { ttlMinutes: { agentistics: 600 } } }));
  const rec = run(s, ['--json', '--no-probe', '--account', A]).json().data.records[0];
  assert.equal(rec.freshness, 'stale');
  assert.equal(rec.ageMinutes, 1);
  assert.equal(rec.band, 'limit');
  feed(s, [budget({ updatedAt: MIN(1), stale: false })]);
  assert.equal(run(s, ['--json', '--no-probe', '--account', A]).json().data.records[0].freshness, 'fresh');
});

test('QA3: malformed Agentistics input exits 3 with PARSE_ERROR and stores nothing', () => {
  const s = env0();
  assert.equal(feed(s, { budgets: [{ harnes: 'h-a', fiveHourPct: 5 }] }).code, 3);
  assert.equal(feed(s, [budget({ fiveHourPct: 'abc' })]).code, 3);
  assert.equal(feed(s, [budget({ weekPct: 'x' })]).code, 3);
  assert.equal(feed(s, [budget(), { account: 'x' }]).code, 3);
  assert.equal(store(s), null);
  assert.equal(feed(s, [budget({ fiveHourPct: null })]).code, 0); // no reading is a failure entry, not malformed
});

test('QA4: limits without a declared reader does not rewrite limits.json', () => {
  const s = env0();
  feed(s, [budget()]);
  const f = userPath(s.env, 'limits');
  fs.utimesSync(f, 1000, 1000);
  run(s, ['--json']);
  assert.equal(fs.statSync(f).mtimeMs, 1000000);
  const none = env0();
  run(none, ['--json']);
  assert.equal(store(none), null);
});
