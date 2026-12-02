// `aipex learn` and the route integration of Spec 030, against a temp HOME and workspace. Synthetic ledgers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './config-fixture.mjs';
import { cli as learn } from '../scripts/learn.mjs';
import { cli as route } from '../scripts/route.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wsPath } from '../scripts/lib/paths.mjs';
import { LEARN_MESSAGE_IDS, learnMessage } from '../scripts/lib/learn-i18n.mjs';
import { CATALOG, NOW, acct } from './fixtures/router/fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function aipex(s, args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), ...args], { env: { PATH: process.env.PATH, ...s.env }, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const effLearning = (s) => { const r = aipex(s, ['config', 'show', '--effective', '--json', '--workspace', s.ws]); return r.code === 0 ? JSON.parse(r.out).data.policy.learning : null; };
const DAY = 86400000;
const NOWMS = Date.parse(NOW);

function env0({ learning, wsLearning, policy = {}, layout = true, files = {} } = {}) {
  const f = {
    'user:accounts': { accounts: [acct('h-a', 'subscription')] }, 'user:catalog': CATALOG,
    'user:policy': { ...policy, ...(learning ? { learning } : {}) }, ...(layout ? { 'ws:layout': { layout: 1 } } : {}), ...files,
  };
  if (wsLearning) f['ws:policy'] = { learning: wsLearning };
  const s = setup(f);
  s.env = { ...s.env, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, LANG: 'en_US.UTF-8' };
  return s;
}
const run = (fn, s, argv) => {
  const out = []; const errs = [];
  const code = fn(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: s.env });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
};
const norm = (x) => x.replace(/r-\d{8}T\d{6}-[0-9a-f]{4}/g, 'r-ID');
const ledgerFile = (s) => wsPath(s.ws, 'ledger');
const learned = (s) => wsPath(s.ws, 'learned');
const readLearned = (s) => JSON.parse(fs.readFileSync(learned(s), 'utf8'));

let seq = 0;
function seed(s, { kind = 'docs', cls = 'standard', rung = 'h-a-mid', count, failed, days = 7, extra = [] }) {
  const lines = [];
  for (let i = 0; i < count; i++) {
    const id = `d-${++seq}`;
    const at = new Date(NOWMS - (1 + (i % days)) * DAY).toISOString();
    lines.push({ t: 'decision', id, at, kind, class: cls, effort: 'medium', harness: 'h-a', account: 'a', rung, model: 'm', signals: [] });
    lines.push({ t: 'outcome', id, at, result: i < failed ? 'failed' : 'ok', qa: null });
  }
  fs.mkdirSync(path.dirname(ledgerFile(s)), { recursive: true });
  fs.appendFileSync(ledgerFile(s), [...lines, ...extra].map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
}
const seedRaise = (s) => { seed(s, { count: 24, failed: 12 }); seed(s, { cls: 'reasoning', rung: 'h-a-strong', count: 10, failed: 1 }); };
const ON = { enabled: true };
const treeOf = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort().join('|') : '');

test('status works with learning off (report only) and prints the blind spot', () => {
  const s = env0();
  seedRaise(s);
  const r = run(learn, s, ['status']);
  assert.equal(r.code, 0);
  assert.match(r.out, /learning: off/);
  assert.match(r.out, /only this workspace/);
  assert.ok(!fs.existsSync(learned(s)));
  const j = run(learn, s, ['status', '--json']).json();
  assert.deepEqual([j.ok, j.command, j.schemaVersion], [true, 'learn status', 1]);
  assert.ok(j.warnings.some((w) => w.id === 'LEDGER_BLIND_SPOT'));
});

test('A2/A4/A17: propose writes a proposed floor, route is unchanged, apply is refused with LEARN_GATE and writes nothing', () => {
  const s = env0({ learning: ON });
  seedRaise(s);
  const before = norm(run(route, s, ['--kind', 'docs', '--dry-run', '--json']).out);
  const p = run(learn, s, ['propose']);
  assert.equal(p.code, 0, p.errs);
  const f = readLearned(s);
  assert.equal(f.schema, 'aipex/learned-floors/1');
  assert.equal(f.floors.length, 1);
  assert.equal(f.floors[0].status, 'proposed');
  assert.deepEqual([f.floors[0].fromClass, f.floors[0].toClass], ['standard', 'reasoning']);
  assert.equal(norm(run(route, s, ['--kind', 'docs', '--dry-run', '--json']).out), before);
  const bytes = fs.readFileSync(learned(s), 'utf8');
  const a = run(learn, s, ['apply', '--id', f.floors[0].id, '--quote', 'yes, raise it']);
  assert.equal(a.code, 3);
  assert.match(a.errs, /LEARN_GATE/);
  assert.equal(fs.readFileSync(learned(s), 'utf8'), bytes);
  assert.equal(run(learn, s, ['apply', '--id', f.floors[0].id, '--quote', 'x', '--json']).json().errors[0].id, 'LEARN_GATE');
});

test('propose with learning off is a report: nothing is written', () => {
  const s = env0();
  seedRaise(s);
  const p = run(learn, s, ['propose']);
  assert.equal(p.code, 0);
  assert.match(p.out, /Learning is off/);
  assert.ok(!fs.existsSync(learned(s)));
});

test('after the gate is recorded: apply activates, route raises exactly one step with LEARNED_FLOOR and counts', () => {
  const s = env0({ learning: ON });
  seedRaise(s);
  run(learn, s, ['propose']);
  const f = readLearned(s);
  fs.writeFileSync(learned(s), JSON.stringify({ ...f, gate: '2027-01-15' }));
  assert.equal(run(learn, s, ['apply', '--id', f.floors[0].id]).code, 2); // quote required
  const a = run(learn, s, ['apply', '--id', f.floors[0].id, '--quote', 'ok, raise docs']);
  assert.equal(a.code, 0, a.errs);
  const stored = readLearned(s);
  assert.equal(stored.floors[0].status, 'active');
  assert.equal(stored.gate, '2027-01-15');
  assert.ok(!JSON.stringify(stored).includes('raise docs'), 'the quote is never stored');
  const d = run(route, s, ['--kind', 'docs', '--dry-run', '--json']).json().data;
  assert.equal(d.class, 'reasoning');
  const lf = d.reasons.find((r) => r.code === 'LEARNED_FLOOR');
  assert.match(lf.detail, /standard -> reasoning n=24 failed=12 days=7/);
  // other kinds and the silent variant of docs keep their floors
  assert.equal(run(route, s, ['--kind', 'mechanical', '--dry-run', '--json']).json().data.class, 'fast');
});

test('A6: an owner policy.kinds override suppresses the floor (OWNER_OVERRIDE); a pause is unchanged', () => {
  const s = env0({ learning: ON, policy: { kinds: { docs: { class: 'standard' } } } });
  seedRaise(s);
  const p = run(learn, s, ['propose']);
  assert.equal(p.code, 0);
  assert.match(p.out, /OWNER_OVERRIDE: docs/);
  assert.equal(readLearned(s).floors.length, 0);
  // an active floor in the file still yields to the override at route time
  fs.writeFileSync(learned(s), JSON.stringify({ schema: 'aipex/learned-floors/1', gate: '2027-01-15', floors: [{ id: 'lf-x', kind: 'docs', variant: 'plain', familyKey: 'fam-a', fromClass: 'standard', toClass: 'reasoning', counts: { n: 24, failed: 12, days: 7 }, computedAt: NOW, status: 'active' }] }));
  const d = run(route, s, ['--kind', 'docs', '--dry-run', '--json']).json().data;
  assert.equal(d.class, 'standard');
  assert.ok(d.reasons.some((r) => r.code === 'OWNER_OVERRIDE'));
  assert.ok(!d.reasons.some((r) => r.code === 'LEARNED_FLOOR'));
});

test('A1: with learning off the route output is byte-identical even with an active floor in the file', () => {
  const s = env0();
  seedRaise(s);
  const plain = norm(run(route, s, ['--kind', 'docs', '--why', '--dry-run', '--json']).out);
  fs.writeFileSync(learned(s), JSON.stringify({ schema: 'aipex/learned-floors/1', floors: [{ id: 'lf-x', kind: 'docs', variant: 'plain', familyKey: 'fam-a', fromClass: 'standard', toClass: 'reasoning', counts: { n: 24, failed: 12, days: 7 }, computedAt: NOW, status: 'active' }] }));
  assert.equal(norm(run(route, s, ['--kind', 'docs', '--why', '--dry-run', '--json']).out), plain);
  const bad = env0({ learning: ON });
  fs.mkdirSync(path.dirname(learned(bad)), { recursive: true });
  fs.writeFileSync(learned(bad), '{not json');
  const r = run(route, bad, ['--kind', 'docs', '--dry-run', '--json']);
  assert.equal(r.code, 0); // LEARNED_UNREADABLE is a warning, never an exit
});

test('with the old defaults set explicitly the effective learning block is the old one; the new default is off, 28d', () => {
  const s = env0();
  assert.deepEqual(effLearning(s), { enabled: false, window: '28d', apply: 'propose' });
  const old = env0({ learning: { enabled: true, window: '14d' } });
  assert.deepEqual(effLearning(old), { enabled: true, window: '14d', apply: 'propose' });
});

test('A16: a workspace cannot raise enabled or apply; it may set enabled false', () => {
  const s = env0({ learning: { enabled: false }, wsLearning: { enabled: true, apply: 'apply-notify' } });
  const l = effLearning(s);
  assert.deepEqual([l.enabled, l.apply], [false, 'propose']);
  const t = env0({ learning: { enabled: true, apply: 'apply-notify' }, wsLearning: { enabled: false, apply: 'propose' } });
  const m = effLearning(t);
  assert.deepEqual([m.enabled, m.apply], [false, 'propose']);
});

test('window is whole days from 14d to 90d', () => {
  for (const w of ['13d', '91d', '30', '1w']) {
    const s = env0({ learning: { window: w } });
    assert.equal(effLearning(s), null, w);
  }
  assert.equal(effLearning(env0({ learning: { window: '90d' } })).window, '90d');
});

test('apply-notify before the gate does not activate; after the gate it activates and prints one line', () => {
  const s = env0({ learning: { enabled: true, apply: 'apply-notify' } });
  seedRaise(s);
  run(learn, s, ['propose']);
  assert.equal(readLearned(s).floors[0].status, 'proposed');
  fs.writeFileSync(learned(s), JSON.stringify({ ...readLearned(s), gate: '2027-01-15', floors: [] }));
  const p = run(learn, s, ['propose']);
  assert.match(p.out, /learned floor active: docs standard -> reasoning/);
  assert.equal(readLearned(s).floors[0].status, 'active');
  assert.equal(run(route, s, ['--kind', 'docs', '--dry-run', '--json']).json().data.class, 'reasoning');
});

test('A9: forget lapses one floor or all at once, route forgets immediately, the ledger is untouched', () => {
  const s = env0({ learning: { enabled: true, apply: 'apply-notify' } });
  seedRaise(s);
  fs.mkdirSync(path.dirname(learned(s)), { recursive: true });
  fs.writeFileSync(learned(s), JSON.stringify({ schema: 'aipex/learned-floors/1', gate: '2027-01-15', floors: [] }));
  run(learn, s, ['propose']);
  const id = readLearned(s).floors[0].id;
  assert.equal(run(route, s, ['--kind', 'docs', '--dry-run', '--json']).json().data.class, 'reasoning');
  const ledger = fs.readFileSync(ledgerFile(s), 'utf8');
  assert.equal(run(learn, s, ['forget', '--id', id]).code, 0);
  assert.equal(readLearned(s).floors[0].status, 'lapsed');
  assert.equal(run(route, s, ['--kind', 'docs', '--dry-run', '--json']).json().data.class, 'standard');
  run(learn, s, ['propose']);
  assert.equal(run(learn, s, ['forget']).code, 0);
  assert.deepEqual(readLearned(s).floors, []);
  assert.equal(readLearned(s).gate, '2027-01-15');
  assert.equal(fs.readFileSync(ledgerFile(s), 'utf8'), ledger);
  assert.equal(run(learn, s, ['forget', '--id', 'lf-nope']).code, 2);
});

test('A10: orphan outcome, malformed line and a line over 2 KB are skipped and counted; exit 0', () => {
  const s = env0({ learning: ON });
  seedRaise(s);
  fs.appendFileSync(ledgerFile(s), `{"t":"outcome","id":"ghost","at":"${NOW}","result":"failed"}\nnot json\n${JSON.stringify({ t: 'decision', id: 'big', pad: 'x'.repeat(2100) })}\n`);
  const j = run(learn, s, ['status', '--json']);
  assert.equal(j.code, 0);
  const d = j.json().data;
  assert.deepEqual([d.ledger.orphans, d.ledger.skipped], [1, 2]);
});

test('A15: propose writes nothing on layout 0 and exits 8; route is not broken', () => {
  const s = env0({ learning: ON, layout: false });
  seedRaise(s);
  assert.equal(run(learn, s, ['propose']).code, 8);
  assert.ok(!fs.existsSync(learned(s)));
  assert.equal(run(route, s, ['--kind', 'docs', '--dry-run', '--json']).code, 0);
});

test('A15b: propose on layout 0 says LAYOUT_OLD with the command; a newer layout says LAYOUT_NEWER, exit 3 (QA-UX-r2 N3)', () => {
  const old = env0({ learning: ON, layout: false });
  seedRaise(old);
  assert.match(run(learn, old, ['propose']).errs, /LAYOUT_OLD: .*aipex migrate --workspace/s);
  const newer = env0({ learning: ON, layout: false, files: { 'ws:layout': { layout: 2 } } });
  seedRaise(newer);
  const r = run(learn, newer, ['propose']);
  assert.equal(r.code, 3);
  assert.match(r.errs, /LAYOUT_NEWER: .*newer AIPEx/s);
  assert.doesNotMatch(r.errs, /LAYOUT_OLD/);
});

test('A7: route outcome --cause records the enum, rejects anything else with exit 2 and echoes no free text', () => {
  const s = env0();
  const id = run(route, s, ['--kind', 'docs', '--json']).json().data.id;
  const bad = run(route, s, ['outcome', '--id', id, '--result', 'failed', '--cause', 'SECRET text', '--json']);
  assert.equal(bad.code, 2);
  assert.ok(!bad.out.includes('SECRET text') && !bad.errs.includes('SECRET text'));
  assert.equal(run(route, s, ['outcome', '--id', id, '--result', 'failed', '--cause', 'blocked']).code, 0);
  const o = fs.readFileSync(ledgerFile(s), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.t === 'outcome');
  assert.equal(o.cause, 'blocked');
});

test('A11/A12: same ledger and AIPEX_NOW give byte-identical output; nothing but ids, enums and counts is echoed', () => {
  const s = env0({ learning: ON });
  seedRaise(s);
  fs.appendFileSync(ledgerFile(s), JSON.stringify({ t: 'decision', id: 'h1', at: NOW, kind: 'docs', class: 'standard', rung: 'h-a-mid', model: 'm', signals: [], reason: 'TOP-SECRET-REASON', unit: '/home/x/label', account: 'acct-label' }) + '\n');
  const a = run(learn, s, ['status', '--json']).out;
  assert.equal(run(learn, s, ['status', '--json']).out, a);
  run(learn, s, ['propose']);
  const all = a + fs.readFileSync(learned(s), 'utf8') + run(learn, s, ['cortex', '--json']).out;
  for (const w of ['TOP-SECRET-REASON', '/home/x/label', 'acct-label']) assert.ok(!all.includes(w), w);
});

test('A13: cortex below the minimums prints insufficient sample and writes nothing', () => {
  const s = env0();
  seedRaise(s);
  const before = treeOf(s.ws) + treeOf(s.env.AIPEX_HOME);
  const r = run(learn, s, ['cortex']);
  assert.equal(r.code, 0);
  assert.match(r.out, /insufficient sample/);
  assert.equal(treeOf(s.ws) + treeOf(s.env.AIPEX_HOME), before);
});

test('usage errors exit 2; the catalog has en and pt for every id with no literal placeholder', () => {
  const s = env0();
  assert.equal(run(learn, s, []).code, 2);
  assert.equal(run(learn, s, ['bogus']).code, 2);
  assert.equal(run(learn, s, ['status', '--wat']).code, 2);
  assert.equal(run(learn, s, ['apply', '--quote', 'x']).code, 2);
  assert.ok(LEARN_MESSAGE_IDS.length > 8);
  for (const id of LEARN_MESSAGE_IDS) {
    const m = learnMessage(id, {});
    for (const l of ['message_en', 'message_pt']) assert.doesNotMatch(m[l], /\{\w+\}/, `${id} ${l}`);
    assert.notEqual(m.message_en, m.message_pt, id);
  }
});

test('the dispatcher routes `aipex learn`', () => {
  const s = env0();
  const r = aipex(s, ['learn', 'status', '--json']);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).command, 'learn status');
});

const FLOOR = (over = {}) => ({ id: 'lf-x', kind: 'docs', variant: 'plain', familyKey: 'fam-a', fromClass: 'standard', toClass: 'reasoning', counts: { n: 24, failed: 12, days: 7 }, computedAt: NOW, status: 'active', ...over });
const putLearned = (s, o) => { fs.mkdirSync(path.dirname(learned(s)), { recursive: true }); fs.writeFileSync(learned(s), JSON.stringify({ schema: 'aipex/learned-floors/1', ...o })); };
const routeDocs = (s, extra = []) => run(route, s, ['--kind', 'docs', '--dry-run', '--json', ...extra]).json();

test('fix: a floor of another family does not raise a route whose rung is in a different family', () => {
  const s = env0({ learning: ON });
  putLearned(s, { gate: '2027-01-15', floors: [FLOOR({ familyKey: 'no-such-family' })] });
  const d = routeDocs(s, ['--rung', 'h-a-mid']).data;
  assert.ok(!d.reasons.some((r) => r.code === 'LEARNED_FLOOR'));
});

test('fix: route warns LEARNED_UNREADABLE when learning is on and learned.json is corrupt; silent when off', () => {
  const bad = env0({ learning: ON });
  fs.mkdirSync(path.dirname(learned(bad)), { recursive: true });
  fs.writeFileSync(learned(bad), '{not json');
  const j = routeDocs(bad);
  assert.ok(j.warnings.some((w) => w.id === 'LEARNED_UNREADABLE'));
  assert.match(j.warnings.find((w) => w.id === 'LEARNED_UNREADABLE').message_en, /unreadable/);
  const off = env0();
  fs.mkdirSync(path.dirname(learned(off)), { recursive: true });
  fs.writeFileSync(learned(off), '{not json');
  assert.ok(!routeDocs(off).warnings.some((w) => w.id === 'LEARNED_UNREADABLE'));
});

test('fix: route ignores an active floor when the file has no gate', () => {
  const s = env0({ learning: ON });
  putLearned(s, { floors: [FLOOR()] });
  assert.ok(!routeDocs(s).data.reasons.some((r) => r.code === 'LEARNED_FLOOR'));
  putLearned(s, { gate: '2027-01-15', floors: [FLOOR()] });
  assert.ok(routeDocs(s).data.reasons.some((r) => r.code === 'LEARNED_FLOOR'));
});

test('fix: --window outside 14d..90d is a usage error, never a silent default', () => {
  const s = env0({ learning: ON });
  for (const w of ['0d', '13d', '91d', '999d']) assert.equal(run(learn, s, ['status', '--window', w]).code, 2, w);
  assert.equal(run(learn, s, ['status', '--window', '30d']).code, 0);
});
