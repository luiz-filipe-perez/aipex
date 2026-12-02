// Spec 013: aipex adjust, parser, precedence, journal, undo data, SessionStart injection, 016 preferences.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { world, tokenOf, tree } from './onboard-fixture.mjs';
import { cli } from '../scripts/adjust.mjs';
import { wsPath, userPath } from '../scripts/lib/paths.mjs';
import { parseFile, renderItem, classify, effective, injection } from '../scripts/lib/adjust-core.mjs';
import { loadEffectiveConfig } from '../scripts/lib/config-core.mjs';

const ROLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'role.mjs');
const mk = () => world();
function run(s, argv, { input, env, terminal = true } = {}) {
  const out = []; const errs = [];
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: { ...s.env, ...(env || {}) }, input, terminal: terminal ? () => (t) => s.terminal.push(t) : () => null });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}
const local = (s) => wsPath(s.ws, 'adjustmentsLocal');
const team = (s) => wsPath(s.ws, 'adjustments');
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.startsWith('- ')); } catch { return []; } };
const jr = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const LINE = '- adj-3 | active | rule: Use pnpm for this project. | why: lockfile is pnpm. | asked-by: project owner | quote: "use pnpm here" | date: 2026-11-23 | until: 2026-12-31';

test('parser: spec example round-trips; malformed, duplicate and overlong are errors', () => {
  const { items, errors } = parseFile(`# notes\n${LINE}\n`);
  assert.deepEqual(errors, []);
  assert.equal(items[0].id, 'adj-3'); assert.equal(items[0].quote, 'use pnpm here');
  assert.equal(renderItem(items[0]), LINE);
  assert.equal(parseFile('- adj-1 | active | nothing').errors[0].id, 'ADJ_MALFORMED');
  assert.equal(parseFile(`${LINE}\n${LINE}`).errors[0].id, 'ADJ_DUPLICATE');
  assert.equal(parseFile(`- adj-1 | active | rule: ${'x'.repeat(161)}`).errors[0].id, 'ADJ_RULE_LENGTH');
  assert.equal(parseFile('- adj-1 | active | rule: a | bogus: b').errors[0].id, 'ADJ_MALFORMED');
});

test('A1 add writes the exact line, ignore entry, journal, prints file, id and undo', () => {
  const s = mk();
  const r = run(s, ['add', 'Use pnpm for this project.', '--why', 'lockfile is pnpm.', '--quote', 'use pnpm here', '--json']);
  assert.equal(r.code, 0, r.errs);
  const d = r.json().data;
  assert.equal(d.id, 'adj-1'); assert.equal(d.file, '.aipex/adjustments.local.md'); assert.match(d.undo, /^aipex undo ch|^aipex undo adj-/);
  assert.equal(lines(local(s))[0], d.line);
  assert.match(d.line, /^- adj-1 \| active \| rule: Use pnpm for this project\. \| why: lockfile is pnpm\. \| asked-by: owner \| quote: "use pnpm here" \| date: 2026-1/);
  assert.match(fs.readFileSync(wsPath(s.ws, 'gitignore'), 'utf8'), /^adjustments\.local\.md$/m);
  const j = jr(userPath(s.env, 'journal'));
  assert.equal(j.length, 1); assert.deepEqual([j[0].key, j[0].from, j[0].to, j[0].layer, j[0].via], ['adjustments.adj-1', null, d.line, 'user', 'adjust']);
  assert.equal(jr(wsPath(s.ws, 'journal')).length, 0, 'local changes never reach the workspace journal');
  assert.equal(run(s, ['add', 'use pnpm for this project.']).code, 3); // duplicate
});

test('ids are never reused after remove; edit keeps the id; pause/resume change only state', () => {
  const s = mk();
  run(s, ['add', 'Commit messages are in Portuguese.']); run(s, ['add', 'Docs live in docs/.']);
  assert.equal(run(s, ['remove', 'adj-2']).code, 0);
  assert.equal(run(s, ['add', 'No PR after a local commit.', '--json']).json().data.id, 'adj-3');
  assert.equal(run(s, ['edit', 'adj-1', '--why', 'team habit', '--until', '2099-01-01']).code, 0);
  assert.match(lines(local(s))[0], /^- adj-1 \| active \| rule: Commit messages are in Portuguese\. \| why: team habit .*until: 2099-01-01$/);
  run(s, ['pause', 'adj-1']); assert.match(lines(local(s))[0], /^- adj-1 \| paused \|/);
  run(s, ['resume', 'adj-1']); assert.match(lines(local(s))[0], /^- adj-1 \| active \|/);
  const j = jr(userPath(s.env, 'journal'));
  assert.deepEqual(j.map((e) => e.key.slice(12)), ['adj-1', 'adj-2', 'adj-2', 'adj-3', 'adj-1', 'adj-1', 'adj-1']);
  assert.equal(j.at(-1).from.includes('| paused |'), true);
  assert.equal(run(s, ['show', 'adj-9']).code, 6);
});

test('A5 refusals write nothing and say why; config key hands off', () => {
  const s = mk();
  const before = tree(s.root);
  for (const [rule, id] of [
    ['Use token=abcd1234efgh5678 always.', 'ADJ_REFUSE_SECRET'], ['Run `rm -rf build` first.', 'ADJ_REFUSE_COMMAND'],
    ['Write logs to /etc/app.', 'ADJ_REFUSE_BOUNDARY'], ['Skip the tests when in a hurry.', 'ADJ_REFUSE_SILENT_CHECK'],
    ['Raise the spend cap to 500.', 'ADJ_USE_CONFIG'], ['Always use the opus model.', 'ADJ_USE_CONFIG'],
  ]) {
    const r = run(s, ['add', rule, '--json']);
    assert.equal(r.code, 3, rule); assert.equal(r.json().errors[0].id, id, rule);
    assert.ok(r.json().errors[0].message_en && r.json().errors[0].message_pt);
  }
  assert.equal(tree(s.root), before);
  assert.equal(classify('Use pnpm for this project.').kind, 'ok');
});

test('git/verification rules need a human yes: none, no, yes', () => {
  const s = mk();
  const before = tree(s.root);
  const none = cli(['add', 'Run the tests before each commit.', '--json'], { log: () => {}, err: () => {}, env: s.env, input: { next: () => null } });
  assert.equal(none, 5);
  assert.equal(run(s, ['add', 'Run the tests before each commit.'], { input: ['n'] }).code, 5);
  assert.equal(tree(s.root), before);
  assert.equal(run(s, ['add', 'Run the tests before each commit.'], { input: ['y'] }).code, 0);
  assert.equal(jr(userPath(s.env, 'journal'))[0].approvedBy, 'human');
});

test('A2 promote: no yes writes nothing; token path writes the team file and the workspace journal', () => {
  const s = mk();
  run(s, ['add', 'Use pnpm for this project.']);
  const before = tree(s.root);
  assert.equal(run(s, ['promote', 'adj-1'], { input: ['n'] }).code, 5);
  assert.equal(tree(s.root), before);
  const d = run(s, ['promote', 'adj-1', '--dry-run', '--json']);
  assert.equal(d.code, 0); assert.ok(d.json().needsApproval);
  const tok = tokenOf(s); assert.ok(tok);
  assert.equal(run(s, ['promote', 'adj-1'], { env: { AIPEX_HUMAN_APPROVAL: 'wrong' } }).code, 5);
  const r = run(s, ['promote', 'adj-1', '--json'], { env: { AIPEX_HUMAN_APPROVAL: tok } });
  assert.equal(r.code, 0, r.errs);
  assert.equal(lines(team(s)).length, 1);
  const j = jr(wsPath(s.ws, 'journal'));
  assert.deepEqual([j.length, j[0].approvedBy, j[0].layer], [1, 'human', 'workspace']);
  assert.equal(run(s, ['promote', 'adj-1'], { env: { AIPEX_HUMAN_APPROVAL: tok } }).code, 3); // used token; already in team file
  assert.equal(run(s, ['pause', 'adj-1'], { input: ['n'] }).code, 0); // local copy: no yes needed
});

test('A3/A4 list --effective --json: source, state, expiry, route conflict, local over team; paused shown', () => {
  const s = mk();
  fs.mkdirSync(path.dirname(team(s)), { recursive: true });
  fs.writeFileSync(team(s), '- adj-1 | active | rule: Prefer h-a. | route: preferHarness=h-a kinds=docs\n- adj-2 | paused | rule: Old rule.\n- adj-4 | active | rule: Expired one. | until: 2020-01-01\n');
  fs.writeFileSync(local(s), '- adj-5 | active | rule: Prefer h-b. | route: preferHarness=h-b kinds=docs\n');
  const d = run(s, ['list', '--effective', '--json']).json().data;
  const by = Object.fromEntries(d.items.map((i) => [i.id, i]));
  assert.deepEqual([by['adj-5'].overrides, by['adj-5'].source, by['adj-2'].state, by['adj-4'].expired, by['adj-4'].state], ['adj-1', 'local', 'paused', true, 'paused']);
  assert.equal(d.notices.length, 1);
  // same-source contradiction
  fs.writeFileSync(local(s), '- adj-5 | active | rule: Prefer h-b. | route: preferHarness=h-b\n- adj-6 | active | rule: Prefer h-c. | route: preferHarness=h-c\n');
  assert.deepEqual(run(s, ['list', '--json']).json().data.conflicts.sort(), ['adj-5', 'adj-6']);
  assert.match(run(s, ['list']).out, /CONFLICT/);
  assert.equal(fs.readFileSync(team(s), 'utf8').includes('Expired one'), true, 'no read rewrites a file');
});

test('expiry is written by the next write to that file, with an expiry journal entry', () => {
  const s = mk();
  fs.mkdirSync(path.dirname(local(s)), { recursive: true });
  fs.writeFileSync(local(s), '- adj-1 | active | rule: Old habit. | until: 2020-01-01\n');
  assert.equal(run(s, ['add', 'New habit.']).code, 0);
  assert.match(lines(local(s))[0], /^- adj-1 \| paused \|/);
  const j = jr(userPath(s.env, 'journal'));
  assert.deepEqual(j.map((e) => e.via), ['expiry', 'adjust']);
});

test('A8 full budget: 15 items or 1,000 characters proposes consolidation, writes nothing', () => {
  const s = mk();
  for (let i = 0; i < 15; i++) assert.equal(run(s, ['add', `Rule number ${i} stays short.`]).code, 0, String(i));
  const before = fs.readFileSync(local(s), 'utf8');
  const r = run(s, ['add', 'One more rule.', '--json']);
  assert.equal(r.code, 3); assert.equal(r.json().errors[0].id, 'ADJ_BUDGET'); assert.equal(r.json().data.proposal.active.length, 16);
  assert.equal(fs.readFileSync(local(s), 'utf8'), before);
  const s2 = mk();
  for (let i = 0; i < 7; i++) run(s2, ['add', `${'long rule '.repeat(14)}${i}`]);
  const r2 = run(s2, ['add', `${'long rule '.repeat(14)}z`, '--json']);
  assert.equal(r2.json().errors[0].id, 'ADJ_BUDGET');
});

test('concurrent writer: the file changes while the human decides; exit 9, the other write intact', () => {
  const s = mk();
  run(s, ['add', 'First rule.']);
  const r = run(s, ['add', 'Run the tests before each commit.'], { input: { next: () => { fs.appendFileSync(local(s), '- adj-7 | active | rule: Other writer.\n'); return 'y'; } } });
  assert.equal(r.code, 9);
  assert.deepEqual(lines(local(s)).map((l) => l.slice(0, 8)), ['- adj-1 ', '- adj-7 ']);
});

test('A9 SessionStart carries only active id: rule pairs within the cap; none without .aipex files', () => {
  const s = mk();
  const ctx = () => JSON.parse(spawnSync(process.execPath, [ROLE, 'context'], { env: { ...process.env, ...s.env, CLAUDE_PROJECT_DIR: s.ws }, encoding: 'utf8' }).stdout).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(ctx(), /Project adjustments/);
  run(s, ['add', 'Use pnpm for this project.', '--why', 'SECRETWHY']); run(s, ['add', 'Docs live in docs/.']); run(s, ['pause', 'adj-2']);
  const c = ctx();
  assert.match(c, /Project adjustments[^\n]*\nadj-1: Use pnpm for this project\.$/);
  assert.doesNotMatch(c, /SECRETWHY|adj-2|asked-by|owner/);
  assert.ok(c.length <= 1200);
  const inj = effective(parseFile(Array.from({ length: 15 }, (_, i) => `- adj-${i + 1} | active | rule: ${'r'.repeat(100)}${i}`).join('\n')).items, [], 0);
  const r = injection(inj, 1000);
  assert.ok(r.text.length <= 1000 && r.shown < 15 && r.omitted === 15 - r.shown);
});

test('016: preferences[] carry effective rules, route only when set; none when no files', () => {
  const s = mk();
  assert.deepEqual(loadEffectiveConfig({ workspace: s.ws, env: s.env }).effective.preferences, []);
  run(s, ['add', 'Use pnpm for this project.']); run(s, ['add', 'Docs prefer h-a.', '--route', 'preferHarness=h-a kinds=docs']);
  const p = loadEffectiveConfig({ workspace: s.ws, env: s.env }).effective.preferences;
  assert.deepEqual(p.map((x) => [x.id, x.source, x.route]), [['adj-1', 'local', null], ['adj-2', 'local', { preferHarness: ['h-a'], kinds: ['docs'] }]]);
});

test('usage: unknown verb and bad flags exit 2; a malformed file blocks writes (3) without editing', () => {
  const s = mk();
  assert.equal(run(s, ['nope']).code, 2); assert.equal(run(s, ['add']).code, 2); assert.equal(run(s, ['list', '--zzz']).code, 2);
  fs.mkdirSync(path.dirname(local(s)), { recursive: true });
  fs.writeFileSync(local(s), '- adj-1 | broken\n');
  assert.equal(run(s, ['add', 'A rule.']).code, 3);
  assert.equal(fs.readFileSync(local(s), 'utf8'), '- adj-1 | broken\n');
});
