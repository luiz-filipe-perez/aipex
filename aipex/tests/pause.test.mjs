// Spec 012 §2.3: `aipex pause` / `aipex resume`, the owner's stop order. Temp HOME, workspace and PATH; the owner's
// yes comes from an injected `input` list, the approval token from an injected terminal (never a real TTY).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { world, readJson, tree, tokenOf } from './onboard-fixture.mjs';
import { cli } from '../scripts/pause.mjs';
import { cli as route } from '../scripts/route.mjs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEffectiveConfig } from '../scripts/lib/config-core.mjs';
import { userPath, wsPath } from '../scripts/lib/paths.mjs';
import { acct } from './fixtures/router/fixture.mjs';

const INSTALL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'install.mjs');
const mk = (extra = {}) => world({ files: { 'user:accounts': { accounts: [acct('h-a', 'subscription')] }, ...extra } });
function run(s, argv, { input, env, terminal = true } = {}) {
  const out = []; const errs = [];
  const writer = terminal === true ? () => (t) => s.terminal.push(t) : () => null;
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: { ...s.env, ...(env || {}) }, input, terminal: writer });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}
const routeRun = (s) => { const out = []; const code = route(['--kind', 'docs', '--dry-run', '--json'], { log: (x) => out.push(x), err: () => {}, env: s.env }); return { code, json: JSON.parse(out.join('\n')) }; };
const policyOf = (s) => readJson(userPath(s.env, 'policy'));
const journal = (s) => { try { return fs.readFileSync(userPath(s.env, 'journal'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

test('pause with the owner\'s yes: route exits 14 OWNER_PAUSE; resume: route proceeds', () => {
  const s = mk();
  assert.equal(routeRun(s).code, 0);
  const p = run(s, ['pause', '--reason', 'away for the week'], { input: ['y'] });
  assert.equal(p.code, 0, p.errs);
  assert.match(p.out, /paused/i);
  assert.equal(policyOf(s).pause, true);
  const r = routeRun(s);
  assert.equal(r.code, 14);
  assert.equal(r.json.errors[0].id, 'OWNER_PAUSE');
  const u = run(s, ['resume'], { input: ['yes'] });
  assert.equal(u.code, 0, u.errs);
  assert.equal(policyOf(s).pause, false);
  assert.equal(routeRun(s).code, 0);
});

test('refused without the owner: no terminal, no token, nothing written (exit 5 OWNER_ORDER_REQUIRED)', () => {
  const s = mk();
  const before = tree(s.root);
  const r = run(s, ['pause', '--json']);
  assert.equal(r.code, 5);
  const e = r.json();
  assert.deepEqual([e.ok, e.command, e.data, e.errors[0].id], [false, 'pause', null, 'OWNER_ORDER_REQUIRED']);
  assert.ok(e.errors[0].message_en && e.errors[0].message_pt);
  assert.equal(tree(s.root), before);
  const u = run(mk({ 'user:policy': { pause: true } }), ['resume']);
  assert.equal(u.code, 5);
  assert.match(u.errs, /OWNER_ORDER_REQUIRED/);
});

test('a "no" or no answer writes nothing; an unconfirmed pause is exit 5', () => {
  const s = mk();
  const before = tree(s.root);
  const no = run(s, ['pause', '--json'], { input: ['n'] });
  assert.deepEqual([no.code, no.json().errors[0].id], [5, 'NOT_CONFIRMED']);
  const none = run(s, ['pause', '--json'], { input: [] });
  assert.deepEqual([none.code, none.json().errors[0].id], [5, 'NO_ANSWER']);
  assert.equal(tree(s.root), before);
});

test('a bogus token is refused; a real token (from --dry-run at a terminal) works once, for that order only', () => {
  const s = mk();
  const bad = run(s, ['pause', '--json'], { env: { AIPEX_HUMAN_APPROVAL: 'nope' } });
  assert.deepEqual([bad.code, bad.json().errors[0].id], [5, 'OWNER_ORDER_INVALID']);
  assert.equal(policyOf(s), null);
  const d = run(s, ['pause', '--reason', 'r1', '--dry-run', '--json']);
  assert.equal(d.code, 0);
  assert.equal(d.json().needsApproval.id.startsWith('pause-'), true);
  assert.ok(!d.out.includes(tokenOf(s)), 'the token never reaches stdout');
  assert.equal(policyOf(s), null, 'dry run writes no policy');
  const token = tokenOf(s);
  assert.ok(token);
  const other = run(s, ['pause', '--reason', 'other words', '--json'], { env: { AIPEX_HUMAN_APPROVAL: token } });
  assert.deepEqual([other.code, other.json().errors[0].id], [5, 'OWNER_ORDER_INVALID']);
  const ok = run(s, ['pause', '--reason', 'r1', '--json'], { env: { AIPEX_HUMAN_APPROVAL: token } });
  assert.equal(ok.code, 0, ok.out);
  assert.equal(policyOf(s).pause, true);
  const again = run(mk({ 'user:policy': { pause: false } }), ['pause', '--reason', 'r1', '--json'], { env: { AIPEX_HUMAN_APPROVAL: token } });
  assert.equal(again.code, 5, 'a spent or foreign token is not valid');
  const reuse = run(s, ['resume', '--json'], { env: { AIPEX_HUMAN_APPROVAL: token } });
  assert.equal(reuse.code, 5);
});

test('dry run without a terminal issues nothing', () => {
  const s = mk();
  const r = run(s, ['pause', '--dry-run', '--json'], { terminal: false });
  assert.deepEqual([r.code, r.json().errors[0].id], [5, 'OWNER_ORDER_REQUIRED']);
  assert.equal(tree(s.root).includes('approvals'), false);
});

test('idempotent both ways: exit 0, a note, no question, nothing written', () => {
  const s = mk({ 'user:policy': { pause: true } });
  const before = tree(s.root);
  const rawBefore = fs.readFileSync(userPath(s.env, 'policy'), 'utf8');
  const p = run(s, ['pause'], { terminal: false });
  assert.equal(p.code, 0);
  assert.match(p.out, /already paused/);
  const j = run(s, ['pause', '--json']).json();
  assert.deepEqual([j.ok, j.data.changed, j.data.paused], [true, false, true]);
  assert.equal(tree(s.root), before);
  assert.equal(fs.readFileSync(userPath(s.env, 'policy'), 'utf8'), rawBefore);
  const r = mk();
  const u = run(r, ['resume']);
  assert.equal(u.code, 0);
  assert.match(u.out, /not paused/);
  assert.equal(policyOf(r), null);
});

test('writes only the user layer, journal first: one change id, via pause, why is the reason, other keys kept', () => {
  const s = mk({ 'user:policy': { preset: 'liberal', caps: { parallel: { max: 3 } } } });
  const wsBefore = tree(s.ws);
  const r = run(s, ['pause', '--reason', 'budget review', '--json'], { input: ['y'] });
  assert.equal(r.code, 0, r.out);
  const d = r.json().data;
  assert.deepEqual([d.paused, d.changed], [true, true]);
  assert.match(d.changeId, /^ch-/);
  const pol = policyOf(s);
  assert.deepEqual([pol.pause, pol.preset, pol.caps.parallel.max], [true, 'liberal', 3]);
  assert.equal(tree(s.ws), wsBefore);
  const lines = journal(s);
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].key, lines[0].from, lines[0].to, lines[0].layer, lines[0].via, lines[0].why, lines[0].change], ['policy.pause', false, true, 'user', 'pause', 'budget review', d.changeId]);
  assert.equal(fs.existsSync(`${userPath(s.env, 'snapshots')}/${d.changeId}/policy.json`), true);
  const u = run(s, ['resume', '--json'], { input: ['y'] }).json();
  assert.equal(u.data.paused, false);
  const lines2 = journal(s);
  assert.deepEqual([lines2.length, lines2[1].from, lines2[1].to, lines2[1].raisesSpend, lines2[1].why], [2, true, false, true, 'owner order']);
});

test('workspace and session layers still cannot set pause', () => {
  const s = mk();
  fs.mkdirSync(wsPath(s.ws, 'policy').replace(/[^/]+$/, ''), { recursive: true });
  fs.writeFileSync(wsPath(s.ws, 'policy'), JSON.stringify({ pause: true }));
  const e = loadEffectiveConfig({ workspace: s.ws, env: s.env, now: Date.parse('2026-11-24T14:05:00Z') });
  assert.equal(e.effective.policy.pause, false);
  assert.ok(e.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS' && w.key === 'policy.pause'));
  assert.equal(routeRun(s).code, 0);
  run(s, ['pause'], { input: ['y'] });
  assert.equal(routeRun(s).code, 14);
});

test('--json envelope on usage errors and a broken policy file; usage exits 2', () => {
  const s = mk();
  for (const argv of [['pause', '--bogus'], ['pause', '--reason'], ['pause', '--reason', ' '], ['resume', '--reason', 'x'], ['pause', '--lang', 'xx']]) {
    const r = run(s, argv, { input: ['y'] });
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.errs, /usage: aipex pause/);
  }
  const bad = mk({ 'user:policy': '{not json' });
  const raw = fs.readFileSync(userPath(bad.env, 'policy'), 'utf8');
  const r = run(bad, ['pause', '--json'], { input: ['y'] });
  assert.deepEqual([r.code, r.json().errors[0].id], [3, 'POLICY_UNREADABLE']);
  assert.match(r.json().errors[0].message_en, /Fix or delete/);
  assert.equal(fs.readFileSync(userPath(bad.env, 'policy'), 'utf8'), raw);
});

test('pt messages with --lang pt; the dispatcher routes both subcommands', () => {
  const s = mk();
  const p = run(s, ['pause', '--lang', 'pt'], { input: ['s'] });
  assert.equal(p.code, 0);
  assert.match(p.out, /pausado/);
  const f = mk();
  // through the real entry point: no terminal on stdin and no token, so the owner's order is required
  const r = spawnSync(process.execPath, [INSTALL, 'pause', '--json'], { env: { ...f.env, PATH: process.env.PATH }, encoding: 'utf8', input: '' });
  assert.equal(r.status, 5, r.stderr);
  assert.equal(JSON.parse(r.stdout).errors[0].id, 'OWNER_ORDER_REQUIRED');
  const u = spawnSync(process.execPath, [INSTALL, 'resume'], { env: { ...f.env, PATH: process.env.PATH }, encoding: 'utf8', input: '' });
  assert.equal(u.status, 0);
  assert.match(u.stdout, /not paused/);
  assert.equal(policyOf(f), null);
});

test('the owner\'s order holds with an unrelated user file broken; only a broken policy.json is refused', () => {
  const s = mk({ 'user:accounts': '{not json' });
  const p = run(s, ['pause', '--reason', 'away'], { input: ['y'] });
  assert.equal(p.code, 0, p.errs);
  assert.equal(policyOf(s).pause, true);
  assert.equal(fs.readFileSync(userPath(s.env, 'accounts'), 'utf8'), '{not json'); // the other file is left alone
  assert.equal(journal(s).length, 1);
  assert.equal(routeRun(s).code, 3); // still nothing opens until the owner fixes accounts.json
  const u = run(s, ['resume'], { input: ['y'] });
  assert.equal(u.code, 0, u.errs);
  assert.equal(policyOf(s).pause, false);
  // a change that itself breaks the configuration is still undone
  const t = mk({ 'user:accounts': '{not json', 'user:policy': { caps: 'nonsense' } });
  assert.equal(run(t, ['pause'], { input: ['y'] }).code, 0); // errors that were already there do not block
  assert.equal(policyOf(t).pause, true);
});

test('an unreadable policy.json is refused with a message that says how to fix it; nothing is written', () => {
  for (const op of ['pause', 'resume']) {
    const s = mk({ 'user:policy': '[1]' });
    const r = run(s, [op, '--json'], { input: ['y'] });
    assert.deepEqual([r.code, r.json().errors[0].id], [3, 'POLICY_UNREADABLE']);
    assert.match(r.json().errors[0].message_pt, /Conserte ou apague/);
    assert.equal(fs.readFileSync(userPath(s.env, 'policy'), 'utf8'), '[1]');
    assert.deepEqual(journal(s), []);
  }
});

test('usage errors with --json come as an envelope; --reason never swallows the next flag', () => {
  const s = mk();
  for (const argv of [['pause', '--json', '--bogus'], ['resume', '--reason', 'x', '--json'], ['pause', '--reason', '--json']]) {
    const r = run(s, argv, { input: ['y'] });
    assert.equal(r.code, 2, argv.join(' '));
    const e = r.json();
    assert.deepEqual([e.ok, e.command, e.errors[0].id], [false, argv[0], 'PAUSE_USAGE']);
    assert.ok(e.errors[0].message_en && e.errors[0].message_pt);
  }
  assert.equal(policyOf(s), null);
});

test('plain --dry-run says what would change, writes nothing but the token', () => {
  const s = mk();
  const d = run(s, ['pause', '--dry-run']);
  assert.equal(d.code, 0);
  assert.match(d.out, /policy\.pause to true/);
  assert.equal(policyOf(s), null);
  const u = run(mk({ 'user:policy': { pause: true } }), ['resume', '--dry-run', '--lang', 'pt']);
  assert.match(u.out, /policy\.pause em false/);
});

test('a token issued for pause does not survive a pause/resume cycle (bound to the policy file, spec 012 §4.3)', () => {
  const s = mk();
  assert.equal(run(s, ['pause', '--dry-run']).code, 0);
  const first = tokenOf(s);
  assert.equal(run(s, ['pause'], { input: ['y'] }).code, 0);
  assert.equal(run(s, ['resume'], { input: ['y'] }).code, 0);
  const r = run(s, ['pause', '--json'], { env: { AIPEX_HUMAN_APPROVAL: first } });
  assert.equal(r.code, 5);
  assert.equal(policyOf(s).pause, false, 'nothing written');
});
