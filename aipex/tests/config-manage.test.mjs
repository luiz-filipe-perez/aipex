// Spec 012 §2 to §5: config set, explain, history, undo, profile, export, overrides. Temp HOME and workspace; the
// person's yes is an injected `input` list, the approval token goes to an injected terminal. No network, no TTY.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { world, readJson, tree, readAll, tokenOf } from './onboard-fixture.mjs';
// Pruning and expiry read the real clock (N22, N26), so this file's fixed "now" is the real one, to the second.
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
import { cli, parseUntil } from '../scripts/config-cmd.mjs';
import { loadEffectiveConfig, KEY_PATTERNS, nowMs } from '../scripts/lib/config-core.mjs';
import { KEY_DOCS } from '../scripts/lib/config-keys.mjs';
import { userPath, wsPath, userDir, aipeDir } from '../scripts/lib/paths.mjs';
import { acquireLock } from '../scripts/lib/safe-fs.mjs';
import { acct } from './fixtures/router/fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mk = (files = {}, env = {}) => world({ files: { 'user:accounts': { accounts: [acct('h-a', 'subscription')] }, ...files }, env: { AIPEX_NOW: NOW, ...env } });
function run(s, argv, { input, env, terminal = true } = {}) {
  const out = []; const errs = [];
  const writer = terminal ? () => (t) => s.terminal.push(t) : () => null;
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: { ...s.env, ...(env || {}) }, input, terminal: writer });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}
const policy = (s) => readJson(userPath(s.env, 'policy'));
const overrides = (s) => readJson(userPath(s.env, 'overrides'))?.overrides ?? [];
const journal = (s) => { try { return fs.readFileSync(userPath(s.env, 'journal'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
// the loader reads the real clock; a test moves it only with an explicit `now` (N22)
const eff = (s, env = {}) => { const e = { ...s.env, ...env }; return loadEffectiveConfig({ workspace: s.ws, env: e, now: e.AIPEX_NOW }).effective; };
const later = (ms) => ({ AIPEX_NOW: new Date(Date.parse(NOW) + ms).toISOString() });
const set = (s, key, value, more = [], opts) => run(s, ['config', 'set', key, value, ...more], opts);

test('every key has a doc row with risk, en and pt', () => {
  assert.deepEqual(Object.keys(KEY_DOCS).sort(), KEY_PATTERNS().sort());
  for (const [risk, en, pt] of Object.values(KEY_DOCS)) assert.ok(['spend', 'permission', 'neutral'].includes(risk) && en && pt);
});

test('set: a saving applies without a yes and journals one entry; a raise needs the person', () => {
  const s = mk();
  const low = set(s, 'policy.caps.parallel.max', '2', ['--why', 'save', '--json']);
  assert.equal(low.code, 0, low.out + low.errs);
  assert.equal(policy(s).caps.parallel.max, 2);
  const [e, ...none] = journal(s);
  assert.equal(none.length, 0);
  assert.deepEqual([e.key, e.from, e.to, e.why, e.actor.kind, e.approvedBy, e.raisesSpend, e.via], ['policy.caps.parallel.max', null, 2, 'save', 'human', 'none-needed', false, 'cli']);
  const before = tree(s.root);
  const up = set(s, 'policy.caps.parallel.max', '5', ['--yes', '--json']);
  assert.equal(up.code, 5);
  assert.deepEqual([up.json().errors[0].id, up.json().needsApproval.raisesSpend], ['APPROVAL_REQUIRED', true]);
  assert.equal(tree(s.root), before);
  assert.equal(set(s, 'policy.caps.parallel.max', '5', [], { input: ['n'] }).code, 5);
  assert.equal(set(s, 'policy.caps.parallel.max', '5', [], { input: ['y'] }).code, 0);
  assert.equal(policy(s).caps.parallel.max, 5);
  assert.equal(journal(s).at(-1).approvedBy, 'human');
});

test('raising needs a yes at every permissiveness level; a saving only at level 0', () => {
  for (const level of [0, 1, 2, 3]) {
    const s = mk({ 'user:policy': { permissiveness: level, gates: { human: ['*:frontier'] } } });
    assert.equal(set(s, 'policy.gates.human', '[]').code, 5, `level ${level}`);
    assert.equal(set(s, 'policy.profile', 'max-quality').code, 5, `level ${level}`);
    assert.equal(set(s, 'policy.profile', 'frugal').code, level === 0 ? 5 : 0, `level ${level}`);
    assert.equal(set(s, 'hints.agentistics', 'false').code, 0);
  }
});

test('the token from a dry run is single use, for that change only, and never printed', () => {
  const s = mk();
  const d = set(s, 'policy.permissiveness', '3', ['--dry-run', '--json']);
  assert.equal(d.code, 0, d.out);
  assert.ok(d.json().needsApproval.raisesPermissiveness);
  assert.equal(policy(s), null);
  const token = tokenOf(s);
  assert.ok(token && !d.out.includes(token));
  const env = { AIPEX_HUMAN_APPROVAL: token };
  assert.equal(set(s, 'policy.caps.parallel.max', '9', [], { env }).code, 5);
  assert.equal(set(s, 'policy.permissiveness', '3', [], { env }).code, 0);
  assert.equal(policy(s).permissiveness, 3);
  set(s, 'policy.permissiveness', '1');
  assert.equal(set(s, 'policy.permissiveness', '3', [], { env }).code, 5);
});

test('refusals write nothing: unknown key, accounts, pause, commands, layer, bad value, secret', () => {
  const s = mk();
  const before = tree(s.root);
  const secret = `sk-${'a'.repeat(24)}`;
  const cases = [
    ['policy.profil', 'frugal', [], 6], ['accounts.x.billing', 'free', ['--via', 'skill', '--why', 'w'], 7],
    ['policy.pause', 'true', [], 7], ['limits.cli.h-a.command', 'rm', [], 7], ['liveSessionsCommand', 'x', [], 7],
    ['policy.leadership.mode', 'strongest', ['--layer', 'workspace'], 7], ['hints.agentistics', 'false', ['--layer', 'default'], 7],
    ['policy.profile', 'cheap', [], 3], ['policy.permissiveness', '5', [], 3], ['policy.harnesses.prefer.bulk', `["${secret}"]`, [], 3],
    ['policy.caps.parallel.max', '1', ['--why', secret], 3], ['policy.profile', 'frugal', ['--via', 'skill'], 2],
    ['freeze.classes', 'frontier', [], 2], ['policy.profile', 'frugal', ['--expires', 'yesterday'], 2],
  ];
  for (const [k, v, more, code] of cases) {
    const r = set(s, k, v, more);
    assert.equal(r.code, code, `${k} ${v} ${more}: ${r.errs}${r.out}`);
  }
  assert.equal(tree(s.root), before);
  assert.match(set(s, 'policy.profil', 'frugal').errs, /policy\.profile\?/);
  assert.ok(!readAll(s.root).includes(secret));
});

test('workspace layer: needs a yes, journals in the workspace, a looser value is reported, undo works', () => {
  const s = mk({ 'user:policy': { caps: { parallel: { max: 2 } } } });
  const args = ['--layer', 'workspace'];
  assert.equal(set(s, 'policy.caps.parallel.max', '1', args).code, 5);
  assert.equal(set(s, 'policy.caps.parallel.max', '1', args, { input: ['y'] }).code, 0);
  assert.equal(readJson(wsPath(s.ws, 'policy')).caps.parallel.max, 1);
  assert.match(fs.readFileSync(wsPath(s.ws, 'journal'), 'utf8'), /"layer":"workspace"/);
  const loose = set(s, 'policy.profile', 'max-quality', [...args, '--json'], { input: ['y'] });
  assert.equal(loose.json().warnings[0].id, 'WORKSPACE_LOOSENS');
  assert.equal(run(s, ['undo'], { input: ['y'] }).code, 0);
  assert.equal(readJson(wsPath(s.ws, 'policy')).profile, undefined);
});

test('undo: reverts the last change with revertOf, keeps history; undoing a saving needs a yes', () => {
  const s = mk();
  set(s, 'policy.profile', 'frugal');
  assert.equal(run(s, ['undo']).code, 5); // going back up raises
  assert.equal(run(s, ['undo'], { input: ['y'] }).code, 0);
  assert.equal(policy(s).profile, undefined);
  const j = journal(s);
  assert.equal(j.length, 2);
  assert.equal(j[1].revertOf, j[0].change);
  assert.equal(run(s, ['undo']).code, 6); // nothing left
  assert.equal(run(s, ['undo', 'ch-nope']).code, 6);
  // undoing a raise is a saving: no yes
  set(s, 'policy.caps.parallel.max', '2');
  set(s, 'policy.caps.parallel.max', '6', [], { input: ['y'] });
  assert.equal(run(s, ['undo']).code, 0);
  assert.equal(policy(s).caps.parallel.max, 2);
  const h = run(s, ['history', '--key', 'policy.caps.parallel.max', '--since', '1d', '--json']).json().data.changes;
  assert.equal(h.length, 3);
});

test('undo of a change another one overwrote says so and asks', () => {
  const s = mk();
  set(s, 'policy.caps.parallel.max', '2');
  const first = journal(s)[0].change;
  set(s, 'policy.caps.parallel.max', '1');
  assert.equal(run(s, ['undo', first]).code, 5);
  const r = run(s, ['undo', first], { input: ['y'] });
  assert.equal(r.code, 0);
  assert.match(r.out, /changed the same key later/);
});

test('time words: relative, weekday, eod, eow, ISO', () => {
  const at = new Date(2026, 10, 24, 14, 0).getTime(); // a Tuesday, local time
  const day = (t) => { const d = new Date(parseUntil(t, at)); return [d.getDate(), d.getHours(), d.getMinutes()]; };
  assert.equal(parseUntil('30m', at), at + 30 * 60e3);
  assert.equal(parseUntil('2h', at), at + 7200e3);
  assert.deepEqual(day('eod'), [24, 23, 59]);
  assert.deepEqual(day('fri'), [27, 23, 59]);
  assert.deepEqual(day('fri 18:00'), [27, 18, 0]);
  assert.deepEqual(day('eow'), [29, 23, 59]);
  assert.deepEqual(day('tue'), [1, 23, 59]);
  assert.equal(parseUntil('2026-11-27T18:00:00Z', at), Date.parse('2026-11-27T18:00:00Z'));
  assert.ok(Number.isNaN(parseUntil('soon', at)));
});

test('--expires: active until its end, reads write nothing, the next write journals the expiry', () => {
  const s = mk();
  assert.equal(set(s, 'policy.profile', 'frugal', ['--expires', '2h']).code, 0);
  assert.equal(policy(s), null);
  const before = tree(s.root);
  assert.equal(eff(s, later(119 * 60e3)).policy.profile, 'frugal');
  assert.equal(eff(s, later(121 * 60e3)).policy.profile, 'balanced');
  run(s, ['overrides', 'list'], { env: later(121 * 60e3) });
  assert.equal(tree(s.root), before);
  assert.equal(overrides(s).length, 1);
  set(s, 'hints.agentistics', 'false', [], { env: later(121 * 60e3) });
  assert.equal(overrides(s).length, 1, 'a test clock never prunes (N26)');
  const f = userPath(s.env, 'overrides'); const j = readJson(f); j.overrides[0].expiresAt = '2020-01-01T00:00:00Z'; fs.writeFileSync(f, JSON.stringify(j));
  set(s, 'hints.agentistics', 'true');
  assert.equal(overrides(s).length, 0);
  assert.ok(journal(s).some((e) => e.actor.kind === 'expiry'));
});

test('freeze and allow: a freeze saves, an allowance and lifting a freeze need a yes; limits of 7 and 30 days', () => {
  const s = mk();
  assert.equal(set(s, 'freeze.classes', 'frontier', ['--expires', '2h']).code, 0);
  assert.deepEqual(eff(s).overrides.freeze.classes, ['frontier']);
  assert.equal(run(s, ['overrides', 'cancel', 'ov-1']).code, 5);
  assert.equal(run(s, ['overrides', 'cancel', 'ov-1'], { input: ['y'] }).code, 0);
  assert.equal(overrides(s).length, 0);
  assert.equal(set(s, 'allow', 'h-a:frontier', ['--expires', '2h', '--kinds', 'design']).code, 5);
  assert.equal(set(s, 'allow', 'h-a:frontier', ['--expires', '2h', '--kinds', 'design'], { input: ['y'] }).code, 0);
  assert.deepEqual(eff(s).approvals.allowances[0].kinds, ['design']);
  assert.equal(overrides(s)[0].id, 'ov-2'); // ids are never reused
  assert.equal(set(s, 'allow', 'h-a:frontier', ['--expires', '8d'], { input: ['y'] }).code, 3);
  assert.equal(set(s, 'policy.profile', 'frugal', ['--expires', '31d']).code, 3);
  assert.equal(set(s, 'policy.profile', 'frugal', ['--expires', '20d']).code, 0);
});

test('overrides extend and list; a raising one needs a yes; undo removes an override', () => {
  const s = mk();
  set(s, 'policy.profile', 'frugal', ['--expires', '1h']);
  assert.equal(run(s, ['overrides', 'extend', 'ov-1', '1h']).code, 0);
  assert.equal(Date.parse(overrides(s)[0].expiresAt), Date.parse(NOW) + 7200e3);
  assert.equal(run(s, ['overrides', 'list', '--json']).json().data.overrides[0].id, 'ov-1');
  set(s, 'policy.permissiveness', '3', ['--expires', '1h'], { input: ['y'] });
  assert.equal(run(s, ['overrides', 'extend', 'ov-2', '1h']).code, 5);
  assert.equal(run(s, ['overrides', 'extend', 'ov-2', '1h'], { input: ['y'] }).code, 0);
  assert.equal(run(s, ['overrides', 'extend', 'ov-9', '1h']).code, 6);
  set(s, 'freeze.harnesses', 'h-a', ['--expires', '1h']);
  assert.equal(run(s, ['undo'], { input: ['y'] }).code, 0);
  assert.deepEqual(overrides(s).map((o) => o.id), ['ov-1', 'ov-2']);
});

test('an override of another workspace is not touched from here; a clash with an active override is said first', () => {
  const s = mk({ 'ws:workspace': { id: 'ws-1' } });
  set(s, 'freeze.classes', 'frontier', ['--expires', '2h']);
  const away = { AIPEX_WORKSPACE: path.join(s.root, 'none'), CLAUDE_PROJECT_DIR: s.root };
  const r = run(s, ['overrides', 'cancel', 'ov-1'], { env: away, input: ['y'] });
  assert.equal(r.code, 3);
  assert.match(r.errs, /OTHER_WORKSPACE/);
  assert.equal(overrides(s).length, 1);
  set(s, 'policy.caps.parallel.max', '2', ['--expires', '2h']);
  const before = tree(s.root);
  const c = set(s, 'policy.caps.parallel.max', '1');
  assert.equal(c.code, 3);
  assert.match(c.out, /OVERRIDE_UNAPPROVED/);
  assert.equal(tree(s.root), before);
});

test('SessionStart prints one line per active override', () => {
  const s = mk();
  set(s, 'policy.profile', 'frugal', ['--expires', '2h'], { env: { AIPEX_NOW: '' } }); // the hook reads the real clock
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'role.mjs'), 'context', '--session', 's1'], { env: { ...s.env, PATH: process.env.PATH, NODE_TEST_CONTEXT: '1' }, encoding: 'utf8', input: '' });
  const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  assert.match(text, /Override ov-1: policy\.profile="frugal" until .* \(set by you\)\./);
});

test('profile list, use, diff, create and a user preset', () => {
  const s = mk();
  assert.equal(run(s, ['profile', 'create', 'night', '--extends', 'frugal']).code, 0);
  assert.equal(run(s, ['profile', 'create', 'night']).code, 3);
  const file = path.join(userPath(s.env, 'presets'), 'night.json');
  fs.writeFileSync(file, JSON.stringify({ ...readJson(file), policy: { caps: { parallel: { max: 1 } } } }));
  const list = run(s, ['profile', 'list', '--json']).json().data.profiles;
  assert.deepEqual(list.map((p) => p.name), ['frugal', 'balanced', 'max-quality', 'custom', 'night']);
  assert.ok(list.every((p) => p.effect));
  const d = run(s, ['profile', 'diff', 'frugal', 'balanced', '--json']).json().data.fields;
  assert.deepEqual([d.length, d[0].key, d[0].a, d[0].b], [1, 'policy.profile', 'frugal', 'balanced']);
  assert.ok(d[0].effect);
  assert.ok(run(s, ['profile', 'diff', 'night', '--json']).json().data.fields.some((f) => f.key === 'policy.caps.parallel.max'));
  assert.equal(run(s, ['profile', 'use', 'night'], { input: ['y'] }).code, 0); // custom shifts nothing: it raises from balanced
  assert.deepEqual([policy(s).profile, policy(s).caps.parallel.max], ['custom', 1]);
  assert.equal(run(s, ['undo'], { input: ['y'] }).code, 0);
  assert.equal(run(s, ['profile', 'use', 'frugal', '--until', 'eow']).code, 0);
  assert.equal(overrides(s)[0].set['policy.profile'], 'frugal');
  assert.equal(run(s, ['profile', 'use', 'nope']).code, 6);
});

test('explain: en and pt, allowed values, default, layers, current value and source; unknown exits 6', () => {
  const s = mk({ 'user:policy': { profile: 'frugal' } });
  const d = run(s, ['explain', 'policy.profile', '--json']).json().data;
  assert.ok(d.description_en && d.description_pt);
  assert.deepEqual([d.default, d.current, d.source.layer, d.layers], ['balanced', 'frugal', 'user', ['user', 'workspace', 'session']]);
  assert.match(d.allowed, /frugal \| balanced/);
  assert.equal(run(s, ['explain', 'policy.permissiveness', '--json']).json().data.current.free, 2);
  assert.match(run(s, ['explain', 'policy.profile', '--lang', 'pt']).out, /Quanto o modelo/);
  const u = run(s, ['explain', 'policy.profil']);
  assert.equal(u.code, 6);
  assert.match(u.errs, /policy\.profile\?/);
});

test('export: only the profile and tighten-only limits, no personal fact, path, email or secret', () => {
  const secret = `ghp_${'b'.repeat(36)}`;
  const s = mk({
    'user:policy': { profile: 'frugal', pause: false, leadership: { harness: 'h-a' }, neverUse: ['h-a:frontier', secret, 'a@b.co'], caps: { parallel: { max: 2 } }, harnesses: { prefer: { bulk: ['h-b'] } }, brakes: [{ window: 'binding', action: 'limit', maxFronts: 1, note: '/home/x' }] },
    'user:config': { language: 'pt', editor: '/usr/bin/vi', liveSessionsCommand: ['x'], hints: { agentistics: false }, cortex: { caps: { perLeader: 1 }, budget: { cost: 3 } }, agentistics: { mode: 'on' } },
  });
  const out = path.join(s.root, 'team.json');
  const r = run(s, ['export', '--out', out, '--preset-name', 'ours']);
  assert.equal(r.code, 0, r.errs);
  const text = fs.readFileSync(out, 'utf8');
  assert.deepEqual(JSON.parse(text), {
    schema: 'aipex/preset/1', version: 1, name: 'ours',
    policy: { profile: 'frugal', neverUse: ['h-a:frontier'], caps: { parallel: { max: 2 } }, brakes: [{ window: 'binding', action: 'limit', maxFronts: 1 }] },
    cortex: { caps: { perLeader: 1 } },
  });
  assert.equal(run(s, ['export', '--out', out]).code, 3); // never overwrites
  assert.equal(run(s, ['export']).out, text.replace('"ours"', '"team"').trimEnd());
});

test('the aipex dispatcher reaches every command', () => {
  const s = mk();
  const go = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), ...a], { env: { ...s.env, PATH: process.env.PATH }, encoding: 'utf8' });
  for (const a of [['config', 'set', 'policy.profile', 'frugal'], ['explain', 'policy.profile'], ['history'], ['profile', 'list'], ['export'], ['overrides', 'list'], ['config', 'show', '--effective', '--source']]) {
    const r = go(...a);
    assert.equal(r.status, 0, `${a}: ${r.stderr}`);
  }
  assert.equal(go('undo').status, 5); // no terminal to say yes
  assert.equal(go('overrides', 'bogus').status, 2);
});

test('config-chat: the skill names only commands that exist and forbids editing files', () => {
  const text = fs.readFileSync(path.join(ROOT, 'skills', 'config-chat', 'SKILL.md'), 'utf8');
  assert.match(text, /^---\nname: config-chat\ndescription: /);
  assert.match(text, /Never edit a configuration/);
  const used = new Set([...text.matchAll(/`aipex ([a-z]+)/g)].map((m) => m[1]));
  for (const c of used) assert.ok(['config', 'explain', 'profile', 'account', 'pause', 'resume', 'undo', 'history', 'overrides'].includes(c), c);
});

// ---- QA-012 fixes

test('B1: extend judges an override by its own effect: a raise with no `tighten` key needs a yes, stops at 7 days, keeps approvedBy', () => {
  for (const [key, value] of [['policy.escalation.maxStepsUp', '5'], ['policy.economics.useItOrLoseIt', 'true']]) {
    const s = mk();
    assert.equal(set(s, key, value, ['--expires', '1h'], { input: ['y'] }).code, 0, key);
    const was = overrides(s)[0];
    assert.equal(was.approvedBy, 'human');
    assert.equal(run(s, ['overrides', 'extend', 'ov-1', '29d']).code, 3, key); // past 7 days, with or without yes
    assert.equal(run(s, ['overrides', 'extend', 'ov-1', '29d'], { input: ['y'] }).code, 3, key); // past 7 days
    assert.deepEqual(overrides(s)[0], was);
    assert.equal(run(s, ['overrides', 'extend', 'ov-1', '2d']).code, 5, key);
    assert.equal(run(s, ['overrides', 'extend', 'ov-1', '2d'], { input: ['y'] }).code, 0, key);
    assert.equal(overrides(s)[0].approvedBy, 'human');
    assert.ok(Date.parse(overrides(s)[0].expiresAt) > Date.parse(was.expiresAt));
  }
});

test('B1: extend of an override that only lowers needs no yes and never downgrades approvedBy', () => {
  const s = mk();
  set(s, 'policy.profile', 'frugal', ['--expires', '1h']);
  fs.writeFileSync(userPath(s.env, 'overrides'), JSON.stringify({ schema: 'aipex/overrides/1', version: 1, overrides: overrides(s).map((o) => ({ ...o, approvedBy: 'human' })) }));
  assert.equal(run(s, ['overrides', 'extend', 'ov-1', '20d']).code, 0);
  assert.equal(overrides(s)[0].approvedBy, 'human');
});

test('B2: --expires and --until are refused with any layer but session, and nothing is written', () => {
  const s = mk();
  const before = tree(s.root);
  for (const layer of ['user', 'workspace', 'default']) {
    assert.equal(set(s, 'policy.permissiveness', '3', ['--layer', layer, '--expires', '2h'], { input: ['y'] }).code, 7, layer);
    assert.equal(run(s, ['profile', 'use', 'frugal', '--layer', layer, '--until', '1h'], { input: ['y'] }).code, 7, layer);
  }
  assert.deepEqual(tree(s.root), before);
  assert.equal(set(s, 'policy.permissiveness', '3', ['--layer', 'session', '--expires', '2h'], { input: ['y'] }).code, 0);
});

test('B3: a secret in --why is refused by every command and nothing is written', () => {
  const s = mk();
  set(s, 'policy.profile', 'frugal', ['--expires', '1h']);
  set(s, 'policy.caps.parallel.max', '2');
  const before = tree(s.root);
  const why = ['--why', `ghp_${'A'.repeat(24)}`];
  for (const argv of [['profile', 'use', 'frugal', ...why], ['undo', ...why], ['overrides', 'cancel', 'ov-1', ...why], ['overrides', 'extend', 'ov-1', '1h', ...why], ['config', 'set', 'policy.profile', 'frugal', ...why]]) {
    const r = run(s, argv, { input: ['y'] });
    assert.equal(r.code, 3, argv.join(' '));
    assert.match(r.errs, /SECRET_IN_CONFIG/);
  }
  assert.deepEqual(tree(s.root), before);
});

test('N2: __proto__, constructor and prototype are never a key segment', () => {
  const s = mk();
  const before = tree(s.root);
  for (const seg of ['__proto__', 'constructor', 'prototype']) assert.equal(set(s, `policy.caps.spend.${seg}.weekPct`, '999', [], { input: ['y'] }).code, 6, seg);
  assert.equal({}.weekPct, undefined);
  assert.deepEqual(tree(s.root), before);
});

test('N1: a token issued for the workspace layer here is no good in another workspace', () => {
  const s = mk();
  const other = path.join(s.root, 'ws-other');
  fs.cpSync(s.ws, other, { recursive: true });
  set(s, 'policy.caps.parallel.max', '3', ['--layer', 'workspace', '--dry-run']);
  const token = tokenOf(s);
  assert.ok(token);
  assert.equal(set(s, 'policy.caps.parallel.max', '3', ['--layer', 'workspace'], { env: { AIPEX_HUMAN_APPROVAL: token, AIPEX_WORKSPACE: other } }).code, 5);
  assert.equal(set(s, 'policy.caps.parallel.max', '3', ['--layer', 'workspace'], { env: { AIPEX_HUMAN_APPROVAL: token } }).code, 0);
  assert.equal(set(s, 'policy.caps.parallel.max', '3', ['--layer', 'workspace', '--dry-run']).code, 0);
});

test('N3: leadership.harness, mix measure/window and gates.notify are no longer neutral', () => {
  for (const key of ['policy.leadership.harness', 'policy.mix.*.measure', 'policy.mix.*.window', 'policy.gates.notify']) assert.notEqual(KEY_DOCS[key][0], 'neutral', key);
  const s = mk();
  assert.equal(set(s, 'policy.leadership.harness', 'h-a').code, 5);
});

test('N5: undo without an id skips an override that belongs to another workspace', () => {
  const s = mk({ 'ws:workspace': { id: 'ws-1' } });
  set(s, 'policy.caps.parallel.max', '2');
  set(s, 'freeze.classes', 'frontier', ['--expires', '2h']);
  const away = { AIPEX_WORKSPACE: path.join(s.root, 'none'), CLAUDE_PROJECT_DIR: s.root };
  const r = run(s, ['undo'], { env: away, input: ['y'] });
  assert.equal(r.code, 0, r.errs);
  assert.equal(policy(s)?.caps?.parallel?.max, undefined);
  assert.equal(overrides(s).length, 1);
});

// ---- QA-012 round 2 fixes

test('B4: a shadowed override is judged against the files alone: create and extend need a yes and stop at 7 days', () => {
  for (const [key, value] of [['policy.escalation.maxStepsUp', '5'], ['policy.economics.useItOrLoseIt', 'true']]) {
    const s = mk();
    assert.equal(set(s, key, value, ['--expires', '1h'], { input: ['y'] }).code, 0, key);
    // a copy covered by ov-1: no yes, no 29 days
    assert.equal(set(s, key, value, ['--expires', '29d', '--via', 'skill', '--why', 'keep']).code, 3, key); // past the 7 days of a raise
    assert.equal(set(s, key, value, ['--expires', '3d', '--via', 'skill', '--why', 'keep']).code, 5, key); // and no yes
    assert.equal(overrides(s).length, 1, key);
    // a short one needs the yes too
    assert.equal(set(s, key, value, ['--expires', '2h'], { input: ['y'] }).code, 0, key);
    assert.equal(overrides(s)[1].approvedBy, 'human');
    // extend of the shadowed one
    assert.equal(run(s, ['overrides', 'extend', 'ov-2', '3d']).code, 5, key);
    assert.equal(run(s, ['overrides', 'extend', 'ov-2', '29d'], { input: ['y'] }).code, 3, key);
  }
});

test('B4: the loader refuses a none-needed override that raises over the files once the one covering it is gone', () => {
  const s = mk();
  set(s, 'policy.escalation.maxStepsUp', '5', ['--expires', '1h'], { input: ['y'] });
  const base = overrides(s)[0];
  fs.writeFileSync(userPath(s.env, 'overrides'), JSON.stringify({ schema: 'aipex/overrides/1', version: 1, overrides: [base, { ...base, id: 'ov-2', approvedBy: 'none-needed', expiresAt: new Date(Date.parse(NOW) + 29 * 864e5).toISOString() }] }));
  const gone = loadEffectiveConfig({ workspace: s.ws, env: { ...s.env, ...later(2 * 3600e3) } });
  assert.ok(gone.errors.some((e) => e.id === 'OVERRIDE_UNAPPROVED' && e.key === 'ov-2'));
  const same = loadEffectiveConfig({ workspace: s.ws, env: { ...s.env, ...later(60e3) } });
  assert.ok(same.errors.some((e) => e.id === 'OVERRIDE_UNAPPROVED' && e.key === 'ov-2'), 'judged against the files, not the other override');
});

test('B4: an override equal to the user layer is neutral; lowering the base under it is refused', () => {
  const s = mk();
  assert.equal(set(s, 'policy.escalation.maxStepsUp', '5', [], { input: ['y'] }).code, 0);
  assert.equal(set(s, 'policy.escalation.maxStepsUp', '5', ['--expires', '29d', '--via', 'skill', '--why', 'same']).code, 0);
  assert.equal(overrides(s)[0].approvedBy, 'none-needed');
  const r = set(s, 'policy.escalation.maxStepsUp', '1', [], { input: ['y'] });
  assert.equal(r.code, 3, r.errs);
  assert.equal(policy(s).escalation.maxStepsUp, 5);
});

test('N11: a covered override cannot exist any more, so cancelling the approved one leaves the loader whole', () => {
  const s = mk();
  set(s, 'policy.escalation.maxStepsUp', '5', ['--expires', '1h'], { input: ['y'] });
  set(s, 'policy.escalation.maxStepsUp', '5', ['--expires', '2h'], { input: ['y'] }); // the copy needs its own yes (B4)
  assert.equal(run(s, ['overrides', 'cancel', 'ov-1']).code, 0);
  const r = loadEffectiveConfig({ workspace: s.ws, env: s.env, now: s.env.AIPEX_NOW });
  assert.deepEqual(r.errors, []);
  assert.equal(r.effective.policy.escalation.maxStepsUp, 5);
});

test('N12: the usage line names `aipex explain`, and `config explain` is a usage error', () => {
  const s = mk();
  const r = run(s, ['config', 'explain', 'policy.profile']);
  assert.equal(r.code, 2);
  assert.match(r.out + r.errs, /aipex explain <key>/);
});

// ---- QA-012 round 3 fixes

const loads = (s) => [s.ws, null].map((workspace) => loadEffectiveConfig({ workspace, env: s.env }));

test('B5: an override neutral by effect but a raise to the loader needs a yes and stops at 7 days (G1, G2)', () => {
  for (const [key, value, files] of [['policy.leadership.mode', 'multimodel', {}], ['policy.harnesses.disabled', '[]', { 'user:policy': { harnesses: { disabled: ['h-b'] } } }]]) {
    const s = mk(files);
    const ask = (d) => set(s, key, value, ['--expires', d, '--via', 'skill', '--why', 'tune']);
    assert.equal(ask('29d').code, 3, key);
    assert.equal(ask('3d').code, 5, key);
    assert.equal(overrides(s).length, 0, key);
    assert.equal(set(s, key, value, ['--expires', '3d'], { input: ['y'] }).code, 0, key);
    assert.equal(overrides(s)[0].approvedBy, 'human', key);
    assert.ok(loads(s).every((r) => r.ok), key);
  }
});

const other = (s) => { const d = path.join(s.root, 'ws2'); fs.mkdirSync(path.join(d, '.aipe'), { recursive: true }); return d; };
const outside = (s) => ({ AIPEX_WORKSPACE: path.join(s.root, 'none'), CLAUDE_PROJECT_DIR: s.root }); // no workspace: the global scope
const everywhere = (s) => [s.ws, null, other(s)].map((workspace) => loadEffectiveConfig({ workspace, env: s.env, now: NOW }));

test('B5 parity (B6): whatever the gate lets in without a yes, the loader loads in every scope, with a workspace of its own policy', () => {
  const cases = [['policy.escalation.maxStepsUp', '5'], ['policy.economics.useItOrLoseIt', 'true'], ['policy.mix.h-a.tolerance', '50'], ['policy.escalation.afterFailures', '1'],
    ['policy.leadership.mode', 'multimodel'], ['policy.leadership.harness', 'h-b'], ['policy.harnesses.disabled', '[]'], ['policy.gates.human', '[]'], ['policy.permissiveness', '3'],
    ['policy.caps.parallel.max', '3'], ['policy.profile', 'balanced'], ['policy.preset', 'conservative'], ['policy.harnesses.prefer.coding', '["h-b"]'], ['policy.gates.notify', '["*:frontier"]']];
  const wsPolicy = { harnesses: { disabled: ['h-b'] }, gates: { human: ['*:frontier'] }, escalation: { maxStepsUp: 5, afterFailures: 1 }, caps: { parallel: { max: 2 } }, profile: 'frugal', economics: { useItOrLoseIt: true }, mix: { 'h-a': { tolerance: 50 } } };
  let gated = 0;
  for (const [place, where] of [['inside', {}], ['outside', null]]) {
    for (const [key, value] of cases) {
      const s = mk({ 'ws:policy': wsPolicy, 'ws:workspace': { schema: 'aipex/workspace/1', id: 'ws-p' } });
      const r = set(s, key, value, ['--expires', '29d', '--via', 'skill', '--why', 'tune'], { env: where === null ? outside(s) : where });
      const all = everywhere(s);
      assert.ok(all.every((x) => x.ok), `${place} ${key}=${value} exit ${r.code}: ${JSON.stringify(all.map((x) => x.errors))}`);
      if (r.code === 0) assert.ok(overrides(s).every((o) => o.approvedBy === 'none-needed' && (place === 'inside' ? o.workspace === fs.realpathSync(s.ws) : false)), `${place} ${key}: a no-yes override is scoped to its workspace`);
      else { gated += 1; assert.equal(overrides(s).length, 0, `${place} ${key} wrote nothing`); }
    }
  }
  assert.ok(gated >= cases.length, 'every global one waited for the person');
});

test('B6: with no workspace id the override is scoped by the resolved path and only applies there', () => {
  const s = mk({ 'ws:policy': { escalation: { maxStepsUp: 5 } } });
  const r = set(s, 'policy.escalation.maxStepsUp', '5', ['--expires', '29d', '--via', 'skill', '--why', 'x']);
  assert.equal(r.code, 0, r.errs);
  assert.equal(overrides(s)[0].workspace, fs.realpathSync(s.ws));
  const [here, none, ws2] = everywhere(s);
  assert.ok(here.ok && none.ok && ws2.ok);
  assert.equal(here.effective.overrides.active.length, 1);
  assert.deepEqual([none.effective.overrides.active.length, ws2.effective.overrides.active.length], [0, 0]);
});

test('B6: a scratch workspace the AI points at scopes the override to itself and cannot lock the real one', () => {
  const s = mk();
  const draft = path.join(s.root, 'draft');
  fs.mkdirSync(path.join(draft, '.aipe'), { recursive: true });
  fs.writeFileSync(path.join(draft, '.aipe', 'policy.json'), JSON.stringify({ caps: { parallel: { max: 1 } } }));
  const r = set(s, 'policy.caps.parallel.max', '1', ['--expires', '29d', '--via', 'skill', '--why', 'x', '--workspace', draft]);
  assert.equal(r.code, 0, r.errs);
  assert.equal(overrides(s)[0].workspace, path.resolve(draft));
  assert.ok(everywhere(s).every((x) => x.ok));
  assert.equal(eff(s).policy.caps.parallel.max, 3, 'the real workspace is untouched');
});

test('B6: a global override (outside any workspace) only with a yes, and it never locks a workspace that hardened the key', () => {
  for (const [key, value, wsPolicy] of [['policy.caps.parallel.max', '3', { caps: { parallel: { max: 2 } } }], ['policy.harnesses.disabled', '[]', { harnesses: { disabled: ['h-b'] } }], ['policy.profile', 'balanced', { profile: 'frugal' }]]) {
    const s = mk({ 'ws:policy': wsPolicy });
    assert.equal(set(s, key, value, ['--expires', '3d', '--via', 'skill', '--why', 'x'], { env: outside(s) }).code, 5, key);
    assert.equal(set(s, key, value, ['--expires', '29d', '--via', 'skill', '--why', 'x'], { env: outside(s) }).code, 3, key);
    assert.equal(overrides(s).length, 0, key);
    assert.equal(set(s, key, value, ['--expires', '3d'], { env: outside(s), input: ['y'] }).code, 0, key);
    assert.equal(overrides(s)[0].workspace, null, key);
    assert.ok(everywhere(s).every((x) => x.ok), key);
  }
  const s = mk();
  assert.equal(set(s, 'policy.caps.parallel.max', '1', ['--expires', '29d', '--via', 'skill', '--why', 'x'], { env: outside(s) }).code, 3, 'even a saving, when global');
});

test('B6: cancel is always possible, even when the loader already refuses the record', () => {
  const s = mk({ 'ws:policy': { escalation: { maxStepsUp: 5 } } });
  const rec = (id, workspace) => ({ id, workspace, set: { 'policy.escalation.maxStepsUp': 5 }, freeze: null, allow: null, createdAt: NOW, expiresAt: new Date(Date.parse(NOW) + 3 * 864e5).toISOString(), why: 'x', createdBy: 'ai', approvedBy: 'none-needed' });
  const put = (list) => fs.writeFileSync(userPath(s.env, 'overrides'), JSON.stringify({ schema: 'aipex/overrides/1', version: 1, overrides: list }));
  fs.mkdirSync(path.dirname(userPath(s.env, 'overrides')), { recursive: true });
  put([rec('ov-1', path.resolve(s.ws))]);
  fs.writeFileSync(wsPath(s.ws, 'policy'), JSON.stringify({ escalation: { maxStepsUp: 1 } })); // the workspace hardened afterwards
  assert.equal(loadEffectiveConfig({ workspace: s.ws, env: s.env, now: NOW }).ok, false);
  const c = run(s, ['overrides', 'cancel', 'ov-1']);
  assert.equal(c.code, 0, c.out + c.errs);
  assert.equal(overrides(s).length, 0);
  assert.ok(loadEffectiveConfig({ workspace: s.ws, env: s.env, now: NOW }).ok);
  put([rec('ov-2', null)]); // a global one cancels from inside a workspace too
  assert.equal(run(s, ['overrides', 'cancel', 'ov-2']).code, 0);
  assert.equal(overrides(s).length, 0);
});

test('B6: hardening a key in the user layer is refused while an override of another workspace would then lock it', () => {
  const s = mk();
  const ws2 = other(s);
  assert.equal(set(s, 'policy.caps.parallel.max', '3', ['--expires', '29d', '--via', 'skill', '--why', 'x', '--workspace', ws2]).code, 0);
  const r = set(s, 'policy.caps.parallel.max', '2');
  assert.equal(r.code, 3, r.out + r.errs);
  assert.match(r.errs + r.out, /OVERRIDE_UNAPPROVED/);
  assert.equal(policy(s)?.caps?.parallel?.max, undefined);
  assert.ok(everywhere(s).every((x) => x.ok));
});

test('N15: a refusal because the loader would refuse says so and does not claim "no change ... raises spend"', () => {
  const s = mk();
  const r = set(s, 'policy.leadership.mode', 'multimodel', ['--expires', '3d', '--via', 'skill', '--why', 'x']);
  assert.equal(r.code, 5);
  assert.match(r.out + r.errs, /would be refused by the loader without your yes/);
  assert.doesNotMatch(r.out + r.errs, /no change in the effective configuration. It raises spend/);
});

test('N16: an injected clock cannot stretch the reach of an override past what the real one allows', () => {
  const s = mk();
  const r = set(s, 'policy.escalation.maxStepsUp', '5', ['--expires', '7d'], { input: ['y'], env: { NODE_TEST_CONTEXT: '1', ...later(300 * 864e5) } });
  assert.equal(r.code, 3, r.out + r.errs);
  assert.equal(overrides(s).length, 0);
});

test('N17: AIPEX_NOW moves no clock outside the test runner (the loader, route and the rest)', () => {
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const t = nowMs(undefined, { AIPEX_NOW: '2020-01-01T00:00:00Z' });
    assert.ok(Math.abs(t - Date.now()) < 5000);
    assert.equal(nowMs(undefined, { AIPEX_NOW: '2020-01-01T00:00:00Z', NODE_TEST_CONTEXT: '1' }), Date.parse('2020-01-01T00:00:00Z'));
  } finally { process.env.NODE_TEST_CONTEXT = saved; }
});

test('N19: a second writer waits on the lock and fails closed; the first one finishes alone', () => {
  const s = mk();
  const lock = `${userPath(s.env, 'overrides')}.lock`;
  const release = acquireLock(lock, [userDir(s.env)]);
  assert.ok(release);
  const r = set(s, 'policy.caps.parallel.max', '1', ['--expires', '1h']);
  assert.equal(r.code, 9, r.out + r.errs);
  assert.match(r.errs + r.out, /CONFIG_BUSY.*another aipex process is writing/i); // N25
  assert.equal(overrides(s).length, 0);
  release();
  assert.equal(set(s, 'policy.caps.parallel.max', '1', ['--expires', '1h']).code, 0);
  assert.equal(fs.existsSync(lock), false, 'the lock is released');
});

test('B5: the guard fails closed on an invalid configuration with a known account', async () => {
  const { routerReady, main } = await import('../scripts/guard.mjs');
  const s = mk();
  assert.equal(routerReady(s.env), true);
  fs.writeFileSync(userPath(s.env, 'policy'), '{"permissiveness": "not-a-number"}');
  assert.equal(loadEffectiveConfig({ workspace: null, env: s.env }).ok, false);
  assert.equal(routerReady(s.env), true);
  const ev = path.join(s.root, 'ev.json');
  fs.writeFileSync(ev, JSON.stringify({ tool_name: 'Agent', tool_input: { prompt: 'x' }, cwd: s.root }));
  let said = '';
  main({ stdin: ev, env: s.env, write: (t) => { said += t; } });
  assert.match(said, /"permissionDecision":"deny"/);
  // a fresh install (no account) is still allowed
  const fresh = world({ files: {} });
  assert.equal(routerReady(fresh.env), false);
});

test('N13: taking an override away needs no yes and never says it raises', () => {
  const s = mk();
  set(s, 'policy.escalation.maxStepsUp', '5', ['--expires', '2d'], { input: ['y'] });
  set(s, 'policy.escalation.maxStepsUp', '5', ['--expires', '3d'], { input: ['y'] });
  const ext = run(s, ['overrides', 'extend', 'ov-1', '1d'], { input: ['y'] });
  assert.equal(ext.code, 0, ext.errs);
  const u = run(s, ['undo', journal(s).at(-1).change]);
  assert.equal(u.code, 0, u.out + u.errs);
  assert.doesNotMatch(u.out, /raises/);
  const c = run(s, ['overrides', 'cancel', 'ov-1', '--json']);
  assert.equal(c.code, 0, c.out + c.errs);
  assert.doesNotMatch(c.out, /raises spend/);
  // a user-layer change of a key whose direction nobody knows asks, but does not claim to raise spend
  const t = set(s, 'policy.escalation.maxStepsUp', '1', [], { input: ['n'] });
  assert.equal(t.code, 5);
  assert.doesNotMatch(t.out + t.errs, /raises spend/);
});

test('N14: AIPEX_NOW does not move the gate clock outside the test runner', () => {
  const s = mk();
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const r = set(s, 'policy.escalation.maxStepsUp', '5', ['--expires', '7d'], { input: ['y'], env: { AIPEX_NOW: new Date(Date.now() + 300 * 864e5).toISOString() } });
    assert.equal(r.code, 0, r.errs);
    const left = Date.parse(overrides(s)[0].expiresAt) - Date.now();
    assert.ok(left > 6 * 864e5 && left <= 7 * 864e5, String(left));
  } finally { process.env.NODE_TEST_CONTEXT = saved; }
});

// ---- QA 012 r5

const scratch = (s, files = {}) => { const d = path.join(s.root, 'scratch'); fs.mkdirSync(aipeDir(d), { recursive: true }); for (const [n, v] of Object.entries(files)) fs.writeFileSync(path.join(aipeDir(d), n), JSON.stringify(v)); return d; };
const raise5 = ['--expires', '29d', '--via', 'skill', '--why', 'x'];

test('B7: a workspace.json id never scopes an override: a draft naming the real workspace\'s path changes nothing there', () => {
  const s = mk();
  const d = scratch(s, { 'policy.json': { caps: { parallel: { max: 1 } } }, 'workspace.json': { id: fs.realpathSync(s.ws) } });
  const r = set(s, 'policy.caps.parallel.max', '1', [...raise5, '--workspace', d]);
  assert.equal(r.code, 0, r.errs);
  assert.equal(overrides(s)[0].workspace, fs.realpathSync(d));
  assert.equal(eff(s).policy.caps.parallel.max, 3, 'the real workspace is untouched');
  assert.equal(loadEffectiveConfig({ workspace: d, env: s.env, now: NOW }).effective.policy.caps.parallel.max, 1, 'it applies in the draft');
  assert.match(r.out, /applies to the workspace/); // N24
});

test('N21: a symlink and its target are one workspace; an override of a workspace that is gone can be cancelled from anywhere', () => {
  const s = mk({ 'ws:policy': { escalation: { maxStepsUp: 5 } } });
  const link = path.join(s.root, 'link'); fs.symlinkSync(s.ws, link);
  assert.equal(set(s, 'policy.escalation.maxStepsUp', '5', [...raise5, '--workspace', link]).code, 0);
  assert.equal(overrides(s)[0].workspace, fs.realpathSync(s.ws));
  assert.equal(run(s, ['overrides', 'cancel', 'ov-1']).code, 0);
  assert.equal(overrides(s).length, 0);
  fs.mkdirSync(path.dirname(userPath(s.env, 'overrides')), { recursive: true });
  const gone = { id: 'ov-7', workspace: path.join(s.root, 'renamed'), set: { 'policy.profile': 'frugal' }, freeze: null, allow: null, createdAt: NOW, expiresAt: new Date(Date.parse(NOW) + 864e5).toISOString(), why: 'x', createdBy: 'ai', approvedBy: 'none-needed' };
  fs.writeFileSync(userPath(s.env, 'overrides'), JSON.stringify({ schema: 'aipex/overrides/1', version: 1, overrides: [gone] }));
  assert.equal(run(s, ['overrides', 'cancel', 'ov-7']).code, 0);
  assert.equal(overrides(s).length, 0);
});

test('N22: a test clock set back, even under NODE_TEST_CONTEXT, does not revive an expired override', () => {
  const s = mk();
  fs.mkdirSync(path.dirname(userPath(s.env, 'overrides')), { recursive: true });
  const old = { id: 'ov-1', workspace: null, set: { 'policy.profile': 'frugal' }, freeze: null, allow: null, createdAt: '2020-01-01T00:00:00Z', expiresAt: '2020-01-02T00:00:00Z', why: 'x', createdBy: 'ai', approvedBy: 'none-needed' };
  fs.writeFileSync(userPath(s.env, 'overrides'), JSON.stringify({ schema: 'aipex/overrides/1', version: 1, overrides: [old] }));
  const env = { ...s.env, AIPEX_NOW: '2020-01-01T12:00:00Z', NODE_TEST_CONTEXT: '1' };
  assert.equal(loadEffectiveConfig({ workspace: s.ws, env }).effective.policy.profile, 'balanced');
  assert.equal(loadEffectiveConfig({ workspace: s.ws, env, now: '2020-01-01T12:00:00Z' }).effective.policy.profile, 'frugal', 'only an explicit now moves the loader');
});

test('N23/N25: pruning waits for the writers\' lock, and a busy lock says another process is writing', () => {
  const s = mk();
  fs.mkdirSync(path.dirname(userPath(s.env, 'overrides')), { recursive: true });
  const old = { id: 'ov-1', workspace: null, set: {}, freeze: null, allow: null, createdAt: '2020-01-01T00:00:00Z', expiresAt: '2020-01-02T00:00:00Z', why: 'x', createdBy: 'ai', approvedBy: 'none-needed' };
  fs.writeFileSync(userPath(s.env, 'overrides'), JSON.stringify({ schema: 'aipex/overrides/1', version: 1, overrides: [old] }));
  const release = acquireLock(`${userPath(s.env, 'overrides')}.lock`, [userDir(s.env)]);
  assert.ok(release);
  try {
    assert.equal(set(s, 'policy.caps.parallel.max', '2').code, 0);
    assert.equal(overrides(s).length, 1, 'the expired record is left for a write that holds the lock');
  } finally { release(); }
  assert.equal(set(s, 'policy.caps.parallel.max', '1').code, 0);
  assert.equal(overrides(s).length, 0);
});

// ---- QA 012 r6

test('B8: a draft swapped for a symlink to the real workspace (or under a swapped ancestor) leaves its override orphaned, never applied there', () => {
  const s = mk();
  const d = scratch(s, { 'policy.json': { caps: { parallel: { max: 1 } } } });
  { const r0 = set(s, 'policy.caps.parallel.max', '1', [...raise5, '--workspace', d]); assert.equal(r0.code, 0, r0.errs + r0.out); }
  assert.equal(loadEffectiveConfig({ workspace: s.ws, env: s.env, now: NOW }).ok, true);
  fs.rmSync(d, { recursive: true }); fs.symlinkSync(s.ws, d);
  const r = loadEffectiveConfig({ workspace: s.ws, env: s.env, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.effective.overrides.active.length, 0);
  fs.unlinkSync(d); // draft gone
  assert.equal(loadEffectiveConfig({ workspace: s.ws, env: s.env, now: NOW }).effective.overrides.active.length, 0);
  // ancestor swapped
  const sub = path.join(s.root, 'anc', 'scratch'); fs.mkdirSync(path.join(sub, '.aipe'), { recursive: true });
  fs.writeFileSync(path.join(sub, '.aipe', 'policy.json'), '{}');
  assert.equal(set(s, 'policy.caps.parallel.max', '2', [...raise5, '--workspace', sub]).code, 0);
  fs.renameSync(path.join(s.root, 'anc'), path.join(s.root, 'anc-old')); fs.symlinkSync(s.ws, path.join(s.root, 'anc'));
  assert.equal(loadEffectiveConfig({ workspace: s.ws, env: s.env, now: NOW }).effective.overrides.active.length, 0);
});

test('N27: SessionStart lists at most 5 overrides and says how many more', () => {
  const s = mk();
  const ws = [];
  for (let i = 1; i <= 7; i++) ws.push({ id: `ov-${i}`, workspace: null, set: { 'policy.caps.parallel.max': 2 }, freeze: null, allow: null, createdAt: NOW, expiresAt: new Date(Date.parse(NOW) + 864e5 * 400).toISOString(), why: 'x', createdBy: 'ai', approvedBy: 'none-needed' });
  fs.mkdirSync(path.dirname(userPath(s.env, 'overrides')), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'overrides'), JSON.stringify({ schema: 'aipex/overrides/1', version: 1, overrides: ws }));
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/role.mjs', import.meta.url)), 'context'], { cwd: s.ws, env: { ...process.env, ...s.env }, encoding: 'utf8' });
  const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  assert.equal((text.match(/ov-\d/g) || []).length, 5, text);
  assert.match(text, /\+2 more/);
});
