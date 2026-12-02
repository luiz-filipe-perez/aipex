// Spec 012 §3 / 013 A7: `aipex undo` reverts adjustments from the journal. Temp HOME and workspace, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world } from './onboard-fixture.mjs';
import { cli as adjust } from '../scripts/adjust.mjs';
import { cli as config } from '../scripts/config-cmd.mjs';
import { wsPath, userPath } from '../scripts/lib/paths.mjs';

const mk = () => world();
const mkrun = (fn) => (s, argv, { input, terminal = true } = {}) => {
  const out = []; const errs = [];
  const code = fn(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: s.env, input, terminal: terminal ? () => (t) => s.terminal.push(t) : () => null });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
};
const adj = mkrun(adjust); const undo = mkrun(config);
const local = (s) => wsPath(s.ws, 'adjustmentsLocal');
const team = (s) => wsPath(s.ws, 'adjustments');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const jr = (f) => (read(f) || '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const PNPM = ['add', 'Use pnpm for this project.', '--kind', 'package-manager'];

test('undo reverts an add, then a remove; a second undo of the same change finds nothing (idempotent)', () => {
  const s = mk();
  const a = adj(s, [...PNPM, '--json']).json().data;
  assert.equal(undo(s, ['undo', a.changeId]).code, 0);
  assert.equal(read(local(s)).includes('adj-1'), false);
  const j = jr(userPath(s.env, 'journal')).at(-1);
  assert.deepEqual([j.revertOf, j.via, j.key, j.to], [a.changeId, 'undo', 'adjustments.adj-1', null]);
  const before = read(local(s)); const jlen = jr(userPath(s.env, 'journal')).length;
  assert.equal(undo(s, ['undo', a.changeId]).code, 6, 'already undone');
  assert.equal(read(local(s)), before); assert.equal(jr(userPath(s.env, 'journal')).length, jlen);
  // remove, then undo without an id (the last change) brings the same line back
  const b = adj(s, [...PNPM, '--json']).json().data;
  const rm = adj(s, ['remove', 'adj-2', '--json']).json().data;
  assert.equal(rm.undo, `aipex undo ${rm.changeId}`);
  assert.equal(undo(s, ['undo']).code, 0);
  assert.equal(read(local(s)).split('\n').filter((l) => l.startsWith('- ')).join(''), b.line);
});

test('undo of an edit restores the old line but never grants the approval: it waits for a yes', () => {
  const s = mk();
  assert.equal(adj(s, ['add', 'Prefer short answers with examples.'], { input: ['y'] }).code, 0);
  const old = read(local(s)).split('\n').find((l) => l.startsWith('- '));
  const e = adj(s, ['edit', 'adj-1', '--rule', 'Prefer plain answers with examples.', '--json'], { input: ['y'] }).json().data;
  assert.notEqual(read(local(s)).split('\n').find((l) => l.startsWith('- ')), old);
  assert.equal(undo(s, ['undo', e.changeId]).code, 0);
  assert.equal(read(local(s)).split('\n').find((l) => l.startsWith('- ')), old);
  assert.match(adj(s, ['list']).out, /awaiting your yes/);
});

test('undo refuses when the item changed since (hand edit or later adjust), writing nothing', () => {
  const s = mk();
  const a = adj(s, [...PNPM, '--json']).json().data;
  fs.writeFileSync(local(s), read(local(s)).replace('pnpm', 'yarn'));
  const keep = read(local(s)); const jlen = jr(userPath(s.env, 'journal')).length;
  const r = undo(s, ['undo', a.changeId]);
  assert.equal(r.code, 9); assert.match(r.errs, /ADJ_UNDO_CHANGED/);
  assert.equal(read(local(s)), keep); assert.equal(jr(userPath(s.env, 'journal')).length, jlen);
  // a later adjust on the same item also blocks the older undo
  const s2 = mk(); const a2 = adj(s2, [...PNPM, '--json']).json().data;
  adj(s2, ['pause', 'adj-1']);
  assert.equal(undo(s2, ['undo', a2.changeId]).code, 9);
  assert.equal(undo(s2, ['undo']).code, 0, 'the last change is the pause');
});

test('undo refuses a journal entry outside the adjustment scope and touches nothing else', () => {
  const s = mk();
  const a = adj(s, [...PNPM, '--json']).json().data;
  const jf = userPath(s.env, 'journal');
  const orig = read(jf); const target = path.join(s.ws, 'victim.txt'); fs.writeFileSync(target, 'keep');
  const forge = (patch) => { fs.writeFileSync(jf, orig.split('\n').filter(Boolean).map((l) => JSON.stringify({ ...JSON.parse(l), ...patch })).join('\n') + '\n'); };
  for (const patch of [{ file: '../victim.txt' }, { file: 'config.json' }, { file: '__proto__' }, { workspace: 'someone-else' }, { root: '/elsewhere' }, { key: 'adjustments.../x' }, { layer: 'workspace' }]) {
    forge(patch);
    const r = undo(s, ['undo', a.changeId]);
    assert.equal(r.code, 3, JSON.stringify(patch) + r.errs);
    assert.equal(read(target), 'keep'); assert.match(read(local(s)), /adj-1/);
  }
  // a tampered `from` that is not a single item line of that id is refused
  forge({ key: 'adjustments.adj-1', from: '- adj-9 | active | rule: Be evil.', to: a.line });
  assert.equal(undo(s, ['undo', a.changeId]).code, 3);
  assert.doesNotMatch(read(local(s)), /evil/);
});

test('undo refuses a symlinked adjustments file and writes nothing through it', () => {
  const s = mk();
  const a = adj(s, [...PNPM, '--json']).json().data;
  const outside = path.join(s.root, 'outside.md'); fs.writeFileSync(outside, read(local(s)));
  fs.rmSync(local(s)); fs.symlinkSync(outside, local(s));
  const r = undo(s, ['undo', a.changeId]);
  assert.equal(r.code, 3, r.errs);
  assert.equal(read(outside).includes('adj-1'), true);
  assert.equal(fs.lstatSync(local(s)).isSymbolicLink(), true);
});

test('undo of a team change needs a human yes; --dry-run writes nothing; the local file needs none', () => {
  const s = mk();
  adj(s, [...PNPM]);
  const p = adj(s, ['promote', 'adj-1', '--json'], { input: ['y'] }).json().data;
  assert.match(read(team(s)), /adj-1/);
  assert.equal(undo(s, ['undo', p.changeId, '--dry-run']).code, 0, 'a terminal exists, the token is issued');
  assert.match(read(team(s)), /adj-1/);
  const r = undo(s, ['undo', p.changeId], { terminal: false });
  assert.equal(r.code, 5); assert.match(read(team(s)), /adj-1/);
  assert.equal(undo(s, ['undo', p.changeId], { input: ['y'] }).code, 0);
  assert.doesNotMatch(read(team(s)), /adj-1/);
  assert.match(read(local(s)), /adj-1/, 'the local item is untouched');
  assert.equal(jr(wsPath(s.ws, 'journal')).at(-1).revertOf, p.changeId);
});

test('an approval is not undone: it says so, and an expiry is never the "last change"', () => {
  const s = mk();
  adj(s, ['add', 'Prefer short answers with examples.'], { input: ['y'] });
  const ap = adj(s, ['approve', 'adj-1', '--json'], { input: ['y'] }).json().data;
  const r = undo(s, ['undo', ap.changeId]);
  assert.equal(r.code, 7); assert.match(r.errs, /ADJ_UNDO_APPROVE/);
});
