// Spec 012 §6.3: catalog refresh and apply. Every listing comes from an injected reader (invented models, no CLI spawned);
// `defaultReader` is covered with `node` running a temp script as the "CLI".
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from './config-fixture.mjs';
import { cli } from '../scripts/catalog.mjs';
import { defaultReader } from '../scripts/lib/catalog-refresh.mjs';
import { userPath } from '../scripts/lib/paths.mjs';
import { NO_TERMINAL_EN } from '../scripts/lib/common-i18n.mjs';
import { loadCatalog } from '../scripts/lib/catalog.mjs';

const NOW = '2026-11-24T10:00:00Z';
const SHIPPED_PRICE = { in: 3, out: 15, unit: 'usd/Mtok' };

// claude: sonnet repriced + one more effort, opus unchanged, haiku gone, a new model; codex and gemini have no CLI here.
const LISTING = {
  claude: {
    status: 'ok',
    models: [
      { model: 'sonnet', price: { in: 4, out: 20, unit: 'usd/Mtok' }, efforts: ['low', 'medium', 'high', 'max'] },
      { model: 'opus', price: { in: 5, out: 25, unit: 'usd/Mtok' } },
      { model: 'Nova 9', efforts: ['medium'], price: { in: 9, out: 40, unit: 'usd/Mtok' } },
    ],
  },
  codex: { status: 'not-installed' },
  gemini: { status: 'no-listing' },
};
const reader = (table = LISTING) => (h) => table[h] || { status: 'no-listing' };

function run(argv, env, extra = {}) {
  const out = [];
  const errs = [];
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: { ...env, AIPEX_NOW: NOW }, ...extra });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}
const read = (f) => { try { return fs.readFileSync(f); } catch { return null; } };
const world = () => setup({ 'user:policy': { schema: 'aipex/policy/1', version: 1, neverUse: ['haiku'] } });

test('refresh: one change per row of the 012 §6.3 table, listing statuses, nothing written', () => {
  const { env } = world();
  const policy = read(userPath(env, 'policy'));
  const r = run(['refresh', '--json'], env, { read: reader() });
  assert.equal(r.code, 0);
  const d = r.json().data;
  assert.deepEqual(d.harnesses, [{ harness: 'claude', status: 'ok' }, { harness: 'codex', status: 'not-installed' }, { harness: 'copilot', status: 'no-listing' }, { harness: 'cursor', status: 'no-listing' }, { harness: 'gemini', status: 'no-listing' }, { harness: 'kimi', status: 'no-listing' }]);
  const by = Object.fromEntries(d.changes.map((c) => [c.kind + ':' + c.rung, c]));
  const nova = by['new-model:claude-nova-9'];
  assert.ok(nova && nova.class === null && nova.gate === 'human' && nova.raisesSpend === true);
  assert.deepEqual(nova.price, { in: 9, out: 40, unit: 'usd/Mtok' });
  const gone = by['removed-model:claude-small'];
  assert.equal(gone.proposed.retired, true);
  assert.deepEqual(gone.impact, ['neverUse.0']); // the policy references the retired model
  const price = by['price-changed:claude-mid'];
  assert.deepEqual([price.old, price.new], [SHIPPED_PRICE, { in: 4, out: 20, unit: 'usd/Mtok' }]);
  assert.deepEqual(by['efforts-changed:claude-mid'].new, ['low', 'medium', 'high', 'max']);
  assert.equal(d.changes.some((c) => c.rung === 'claude-strong'), false); // unchanged listing: no change
  assert.equal(d.reviewId, null);
  assert.equal(read(userPath(env, 'catalog')), null);
  assert.equal(fs.existsSync(userPath(env, 'reviews')), false);
  assert.deepEqual(read(userPath(env, 'policy')), policy);
});

test('refresh: a CLI that is not installed is reported, never an error, and retires nothing', () => {
  const { env } = world();
  const r = run(['refresh', '--json'], env, { read: reader({ claude: { status: 'not-installed' } }) });
  assert.equal(r.code, 0);
  assert.deepEqual(r.json().data.changes, []);
  const human = run(['refresh'], env, { read: reader({ claude: { status: 'not-installed' } }) });
  assert.match(human.out, /claude: CLI not installed/);
  assert.match(human.out, /No changes\./);
});

test('refresh: a price that reverses the order of two rungs of one class is a warning, never switched', () => {
  const { env } = setup({
    'user:catalog': { schema: 'aipex/catalog/1', rungs: [
      { id: 'claude-alt', harness: 'claude', model: 'alt', class: 'standard', efforts: ['medium'], costIndex: 2,
        price: [{ from: '2026-01-01', in: 2, out: 10, unit: 'usd/Mtok' }] }] },
  });
  const table = { claude: { status: 'ok', models: [{ model: 'alt' }, { model: 'sonnet', price: { in: 1, out: 5, unit: 'usd/Mtok' } }, { model: 'haiku' }, { model: 'opus' }] } };
  const r = run(['refresh', '--json'], env, { read: reader(table) });
  const w = r.json().warnings;
  assert.ok(w.some((x) => x.id === 'PRICE_INVERSION' && [x.a, x.b].sort().join() === 'claude-alt,claude-mid'));
  assert.equal(r.json().data.changes.find((c) => c.rung === 'claude-mid').kind, 'price-changed');
});

test('refresh --review stores the review; policy and accounts stay byte-identical', () => {
  const { env } = world();
  const policy = read(userPath(env, 'policy'));
  const r = run(['refresh', '--review', '--json'], env, { read: reader() });
  const id = r.json().data.reviewId;
  assert.match(id, /^cr-\d{8}T\d{6}-[0-9a-f]{4}$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(userPath(env, 'reviews'), `${id}.json`), 'utf8')).changes.length, 4);
  assert.deepEqual(read(userPath(env, 'policy')), policy);
  assert.equal(read(userPath(env, 'catalog')), null);
  assert.match(run(['refresh', '--review', '--lang', 'pt'], env, { read: reader() }).out, /Revisão cr-/);
});

function review(env) { return run(['refresh', '--review', '--json'], env, { read: reader() }).json().data.reviewId; }
const nums = (env, id, kinds) => JSON.parse(fs.readFileSync(path.join(userPath(env, 'reviews'), `${id}.json`), 'utf8')).changes.filter((c) => kinds.includes(c.kind)).map((c) => c.n).join(',');

test('apply: refused without approval when a new model is in it (exit 5, needsApproval, nothing written)', () => {
  const { env } = world();
  const id = review(env);
  const r = run(['apply', id, '--json'], env, { read: reader() });
  assert.equal(r.code, 5);
  const j = r.json();
  assert.equal(j.ok, false);
  assert.equal(j.needsApproval.id, id);
  assert.equal(j.needsApproval.raisesSpend, true);
  assert.equal(j.errors[0].id, 'APPROVAL_REQUIRED');
  assert.equal(read(userPath(env, 'catalog')), null);
  assert.equal(read(userPath(env, 'journal')), null);
  const bad = run(['apply', id, '--json'], { ...env, AIPEX_HUMAN_APPROVAL: 'not-a-token' }, { read: reader() });
  assert.equal(bad.code, 5);
  assert.equal(bad.json().errors[0].id, 'APPROVAL_INVALID');
});

test('apply --dry-run with no terminal: exit 5, the shared NO_TERMINAL text, nothing written (QA-UX-r2 N2)', () => {
  const { env } = world();
  const id = review(env);
  const r = run(['apply', id, '--dry-run', '--json'], env, { read: reader(), terminal: () => null });
  assert.equal(r.code, 5);
  assert.equal(r.json().errors[0].id, 'NO_TERMINAL');
  assert.equal(r.json().errors[0].message_en, NO_TERMINAL_EN);
  assert.equal(read(userPath(env, 'catalog')), null);
});

test('apply: with the terminal token it writes the user catalog through the journal, snapshot kept, policy untouched', () => {
  const { env } = world();
  const policy = read(userPath(env, 'policy'));
  const id = review(env);
  let sent = '';
  const terminal = () => (s) => { sent += s; };
  const dry = run(['apply', id, '--dry-run', '--json'], env, { terminal });
  assert.equal(dry.code, 0);
  assert.equal(dry.json().data.tokenIssued, true);
  assert.equal(read(userPath(env, 'catalog')), null);
  assert.ok(!dry.out.includes(sent.match(/=(\S+)/)[1]), 'the token never reaches stdout');
  const token = sent.match(/AIPEX_HUMAN_APPROVAL=(\S+)/)[1];
  const r = run(['apply', id, '--json'], { ...env, AIPEX_HUMAN_APPROVAL: token });
  assert.equal(r.code, 0, r.errs);
  const cat = JSON.parse(fs.readFileSync(userPath(env, 'catalog'), 'utf8'));
  assert.equal(cat.schema, 'aipex/catalog/1');
  const rung = (x) => cat.rungs.find((y) => y.id === x);
  assert.equal(rung('claude-small').retired, true);
  assert.equal(rung('claude-small').model, 'haiku'); // retired, never deleted
  assert.equal(rung('claude-nova-9').class, null);
  assert.equal(rung('claude-nova-9').gate, 'human');
  assert.deepEqual(rung('claude-mid').price.map((p) => [p.from, p.until ?? null, p.in]), [['2026-11-24', null, 4]]);
  const lines = fs.readFileSync(userPath(env, 'journal'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lines.length >= 4 && lines.every((l) => l.via === 'catalog' && l.change === r.json().data.changeId));
  assert.ok(lines.some((l) => l.key === 'catalog.rungs.claude-nova-9' && l.raisesSpend === true));
  assert.deepEqual(read(userPath(env, 'policy')), policy);
  // the merged catalog validates and shows the retired rung
  assert.match(run(['show'], env).out, /claude-small\tclaude\tfast\thaiku\t.*retired/);
  assert.equal(run(['validate'], env).code, 0);
  // single use, and the review no longer matches the catalog
  const again = run(['apply', id, '--json'], { ...env, AIPEX_HUMAN_APPROVAL: token });
  assert.equal(again.code, 9);
  assert.equal(again.json().errors[0].id, 'REVIEW_STALE');
});

test('apply --only: changes without a new model need no token, and a refused second apply changes nothing', () => {
  const { env } = world();
  const id = review(env);
  const only = nums(env, id, ['removed-model', 'price-changed', 'efforts-changed']);
  const r = run(['apply', id, '--only', only, '--json'], env);
  assert.equal(r.code, 0, r.errs);
  const cat = JSON.parse(fs.readFileSync(userPath(env, 'catalog'), 'utf8'));
  assert.equal(cat.rungs.some((x) => x.id === 'claude-nova-9'), false);
  assert.equal(cat.rungs.find((x) => x.id === 'claude-small').retired, true);
  // next refresh: the model is already retired, the price is already current: only the new model is left
  const next = run(['refresh', '--json'], env, { read: reader() }).json().data.changes;
  assert.deepEqual(next.map((c) => c.kind), ['new-model']);
  const id2 = review(env);
  assert.equal(run(['apply', id2, '--json'], env).code, 5);
  assert.equal(JSON.parse(fs.readFileSync(userPath(env, 'catalog'), 'utf8')).rungs.some((x) => x.id === 'claude-nova-9'), false); // the refused apply wrote nothing
});

test('apply: unknown or malformed ids and unknown --only numbers exit 2; a stale hash exits 9', () => {
  const { env } = world();
  assert.equal(run(['apply', 'cr-20260101T000000-abcd', '--json'], env).code, 2);
  assert.equal(run(['apply', '../x', '--json'], env).code, 2);
  assert.equal(run(['apply'], env).code, 2);
  const id = review(env);
  assert.equal(run(['apply', id, '--only', '99', '--json'], env).code, 2);
  assert.equal(run(['apply', id, '--only', 'x'], env).code, 2);
  fs.writeFileSync(userPath(env, 'catalog'), JSON.stringify({ schema: 'aipex/catalog/1', note: 'edited by hand' }));
  assert.equal(run(['apply', id, '--only', '1', '--json'], env).code, 9);
});

test('defaultReader: no listing, binary missing, lines, json and a failing listing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-listing-'));
  const script = (name, body) => { const f = path.join(dir, name); fs.writeFileSync(f, body); return [process.execPath, f]; };
  const env = { PATH: dir };
  assert.deepEqual(defaultReader('h', undefined, env), { status: 'no-listing' });
  assert.deepEqual(defaultReader('h', { command: ['aipex-no-such-cli'], format: 'lines' }, env), { status: 'not-installed' });
  assert.deepEqual(defaultReader('h', { command: script('l.mjs', 'console.log("# c\\nm-one\\n\\nm-two")'), format: 'lines' }, env),
    { status: 'ok', models: [{ model: 'm-one' }, { model: 'm-two' }] });
  const j = JSON.stringify([{ model: 'm-x', efforts: ['low'], price: { in: 1, out: 2, unit: 'u' } }, 'm-y']);
  assert.deepEqual(defaultReader('h', { command: script('j.mjs', `console.log(${JSON.stringify(j)})`), format: 'json' }, env),
    { status: 'ok', models: [{ model: 'm-x', efforts: ['low'], price: { in: 1, out: 2, unit: 'u' } }, { model: 'm-y' }] });
  assert.equal(defaultReader('h', { command: script('f.mjs', 'process.exit(3)'), format: 'lines' }, env).status, 'failed');
  assert.equal(defaultReader('h', { command: script('b.mjs', 'console.log("{")'), format: 'json' }, env).status, 'failed');
});

test('the catalog needs a well-formed listing declaration', () => {
  const { env } = setup({ 'user:catalog': { schema: 'aipex/catalog/1', harnesses: { claude: { launch: { command: ['claude', '-p'], model: ['--model', '{model}'], effort: { how: 'frontmatter' } }, listing: { command: [], format: 'x' } } } } });
  assert.equal(run(['validate', '--json'], env).code, 3);
});

// QA F1-F3: approval follows what is written, the token covers one exact set, a new rung never reuses an id.
const revFile = (env, id) => path.join(userPath(env, 'reviews'), `${id}.json`);
const edit = (env, id, fn) => { const f = revFile(env, id); const j = JSON.parse(fs.readFileSync(f, 'utf8')); fn(j); fs.writeFileSync(f, JSON.stringify(j)); };
const onlyNew = { claude: { status: 'ok', models: [{ model: 'sonnet' }, { model: 'opus' }, { model: 'haiku' }, { model: 'Nova 9' }, { model: 'Nova 10' }] } };
const tokenFor = (env, argv) => { let sent = ''; const r = run(argv, env, { terminal: () => (s) => { sent += s; } }); assert.equal(r.code, 0); return sent.match(/AIPEX_HUMAN_APPROVAL=(\S+)/)[1]; };

test('F1: relabelling a new model, even with a recomputed hash, cannot skip the token; an edited review is refused', () => {
  const { env } = world();
  const id = run(['refresh', '--review', '--json'], env, { read: reader(onlyNew) }).json().data.reviewId;
  const sha = (c) => crypto.createHash('sha256').update(JSON.stringify(c)).digest('hex');
  edit(env, id, (j) => { j.changes[0].kind = 'efforts-changed'; j.changes[0].proposed.class = 'reasoning'; j.changes[0].proposed.gate = 'auto'; });
  const tampered = run(['apply', id, '--only', '1', '--json'], env);
  assert.equal(tampered.code, 9);
  assert.equal(tampered.json().errors[0].id, 'REVIEW_ALTERED');
  edit(env, id, (j) => { j.changesHash = sha(j.changes); }); // an attacker who also fixes the hash still needs the token
  const r = run(['apply', id, '--only', '1', '--json'], env);
  assert.equal(r.code, 5);
  assert.equal(r.json().errors[0].id, 'APPROVAL_REQUIRED');
  assert.equal(read(userPath(env, 'catalog')), null);
});

test('F1b: pointing a change at an existing rung with a different model still needs the token', () => {
  const { env } = world();
  const id = run(['refresh', '--review', '--json'], env, { read: reader(onlyNew) }).json().data.reviewId;
  const sha = (c) => crypto.createHash('sha256').update(JSON.stringify(c)).digest('hex');
  const cur = loadCatalog({ env }).catalog.rungs.find((r) => typeof r.model === 'string' && r.class);
  edit(env, id, (j) => { j.changes[0].kind = 'efforts-changed'; j.changes[0].rung = cur.id; j.changes[0].proposed = { ...cur, model: 'nova-9' }; j.changesHash = sha(j.changes); });
  const r = run(['apply', id, '--only', '1', '--json'], env);
  assert.equal(r.code, 5);
  assert.equal(r.json().errors[0].id, 'APPROVAL_REQUIRED');
  assert.equal(read(userPath(env, 'catalog')), null);
});

test('F2: a token issued for --only 1 does not approve another set; the same set applies', () => {
  const { env } = world();
  const id = run(['refresh', '--review', '--json'], env, { read: reader(onlyNew) }).json().data.reviewId;
  const token = tokenFor(env, ['apply', id, '--only', '1', '--dry-run', '--json']);
  const all = run(['apply', id, '--json'], { ...env, AIPEX_HUMAN_APPROVAL: token });
  assert.equal(all.code, 5);
  assert.equal(all.json().errors[0].id, 'APPROVAL_INVALID');
  assert.equal(read(userPath(env, 'catalog')), null);
  const same = run(['apply', id, '--only', '1', '--json'], { ...env, AIPEX_HUMAN_APPROVAL: token });
  assert.equal(same.code, 0, same.errs);
  assert.deepEqual(JSON.parse(fs.readFileSync(userPath(env, 'catalog'), 'utf8')).rungs.map((x) => x.id).filter((x) => x.includes('nova')), ['claude-nova-9']);
});

test('F3: a new rung never overwrites an existing id, and two models with one slug stay distinct', () => {
  const { env } = world();
  const ids = (table) => run(['refresh', '--json'], env, { read: reader(table) }).json().data.changes.filter((c) => c.kind === 'new-model').map((c) => c.rung);
  assert.deepEqual(ids({ claude: { status: 'ok', models: [{ model: 'sonnet' }, { model: 'opus' }, { model: 'haiku' }, { model: 'mid' }] } }), ['claude-mid-2']);
  assert.deepEqual(ids({ claude: { status: 'ok', models: [{ model: 'sonnet' }, { model: 'opus' }, { model: 'haiku' }, { model: 'Nova 9' }, { model: 'nova-9' }] } }), ['claude-nova-9', 'claude-nova-9-2']);
});

test('apply reads user catalog once between bind and write, and usage errors with --json return a 012 envelope', () => {
  const { env } = world();
  const id = run(['refresh', '--review', '--json'], env, { read: reader(onlyNew) }).json().data.reviewId;
  const token = tokenFor(env, ['apply', id, '--only', '1', '--dry-run', '--json']);
  const catFile = userPath(env, 'catalog');
  let reads = 0;
  const orig = fs.readFileSync;
  fs.readFileSync = function (p, ...rest) {
    if (p === catFile) reads += 1;
    return orig.call(this, p, ...rest);
  };
  try {
    const r = run(['apply', id, '--only', '1', '--json'], { ...env, AIPEX_HUMAN_APPROVAL: token });
    assert.equal(r.code, 0, r.errs);
  } finally {
    fs.readFileSync = orig;
  }
  assert.equal(reads, 3, 'loadCatalog (1) + apply bind/base (1) + applyChange lock check (1)');

  const bad = run(['bogus', '--json'], env);
  assert.equal(bad.code, 2);
  assert.equal(bad.errs, '');
  const j = bad.json();
  assert.equal(j.ok, false);
  assert.equal(j.schemaVersion, 1);
  assert.equal(j.errors[0].id, 'USAGE');
});

test('apply --dry-run: a token store that cannot be written is APPROVAL_STORE (exit 5), not NO_TERMINAL; nothing written', () => {
  const { env } = world();
  const id = review(env);
  fs.mkdirSync(userPath(env, 'approvals'), { recursive: true }); // a directory where the token store file should be
  let sent = '';
  const r = run(['apply', id, '--dry-run', '--json'], env, { terminal: () => (s) => { sent += s; } });
  assert.equal(r.code, 5);
  assert.equal(r.json().errors[0].id, 'APPROVAL_STORE');
  assert.equal(sent, '');
  assert.equal(read(userPath(env, 'catalog')), null);
});
