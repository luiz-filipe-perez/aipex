// Spec 019 §3.6, A7: the occasional hint. Fake clock AIPEX_NOW, invented HOME and workspace, no real agentop.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli as doctor } from '../scripts/doctor.mjs';
import { cli as limits } from '../scripts/limits.mjs';
import { cli as hintsCli } from '../scripts/hints.mjs';
import { setup } from './config-fixture.mjs';
import { isolatedEnv, fakeAgentop } from './fixtures/agentistics/env.mjs';
import { userPath, userDir } from '../scripts/lib/paths.mjs';
import { hintText, HINT_IDS } from '../scripts/lib/agentistics-core.mjs';

const DAY = 86400000;
const T0 = Date.parse('2026-11-24T10:00:00Z');
const at = (days) => new Date(T0 + days * DAY).toISOString();

function mk(files = {}) {
  const s = setup(files);
  const base = isolatedEnv();
  s.base = { ...base, ...s.env, AIPEX_WORKSPACE: s.ws, AIPEX_LANG: 'en' };
  s.file = userPath(s.base, 'hints');
  s.state = () => { try { return JSON.parse(fs.readFileSync(s.file, 'utf8')); } catch { return null; } };
  return s;
}
function go(fn, s, argv, { days = 0, tty = true, env = {} } = {}) {
  const out = [];
  const code = fn(argv, { log: (x) => out.push(x), err: () => {}, env: { ...s.base, AIPEX_NOW: at(days), ...env }, tty });
  return { code, out, text: out.join('\n') };
}
const hintLines = (r) => r.out.filter((l) => /hints off/.test(l));

test('H1: default config, first run prints one hint last and records the state', () => {
  const s = mk();
  const r = go(doctor, s, ['--lang', 'en']);
  assert.equal(hintLines(r).length, 1);
  assert.equal(r.out.at(-1), hintText('HINT_AGENTISTICS_1', 'en'));
  assert.deepEqual(s.state(), { schema: 'aipex/hints/1', agentistics: { lastShownAt: at(0), lastTextId: 'HINT_AGENTISTICS_1', count: 1 } });
});

test('H2: +6d suppressed, +8d shown; three showings use three different texts, then wrap', () => {
  const s = mk();
  go(doctor, s, []);
  assert.equal(hintLines(go(doctor, s, [], { days: 6 })).length, 0);
  assert.equal(hintLines(go(doctor, s, [], { days: 7 })).length, 1);
  const ids = [s.state().agentistics.lastTextId];
  for (const d of [15, 23, 31]) { assert.equal(hintLines(go(doctor, s, [], { days: d })).length, 1); ids.push(s.state().agentistics.lastTextId); }
  assert.deepEqual(ids, ['HINT_AGENTISTICS_2', 'HINT_AGENTISTICS_3', 'HINT_AGENTISTICS_1', 'HINT_AGENTISTICS_2']);
  for (let i = 1; i < ids.length; i++) assert.notEqual(ids[i], ids[i - 1]);
  assert.equal(s.state().agentistics.count, 5);
});

test('H3: --json, --quiet and a non-TTY never print and never touch the state; JSON still parses', () => {
  const s = mk();
  const j = go(doctor, s, ['--json']);
  assert.doesNotThrow(() => JSON.parse(j.text));
  assert.equal(hintLines(j).length, 0);
  assert.equal(hintLines(go(doctor, s, ['--quiet'])).length, 0);
  assert.equal(hintLines(go(doctor, s, [], { tty: false })).length, 0);
  assert.equal(fs.existsSync(s.file), false);
});

test('H4: pt text with AIPEX_LANG=pt, no em dash', () => {
  const s = mk();
  const r = go(doctor, s, [], { env: { AIPEX_LANG: 'pt' } });
  assert.equal(r.out.at(-1), hintText('HINT_AGENTISTICS_1', 'pt'));
  assert.ok(!r.out.at(-1).includes('—'));
});

test('H5: a corrupt, foreign or future state never causes a repeat: nothing shown, state repaired with now', () => {
  const bad = ['not json{', '[]', JSON.stringify({ schema: 'other/1' }),
    JSON.stringify({ schema: 'aipex/hints/1', agentistics: { lastShownAt: 'garbage', lastTextId: 'HINT_AGENTISTICS_1', count: 1 } }),
    JSON.stringify({ schema: 'aipex/hints/1', agentistics: { lastShownAt: '2099-01-01T00:00:00Z', lastTextId: 'HINT_AGENTISTICS_1', count: 1 } })];
  for (const raw of bad) {
    const s = mk();
    fs.mkdirSync(path.dirname(s.file), { recursive: true });
    fs.writeFileSync(s.file, raw);
    assert.equal(hintLines(go(doctor, s, [])).length, 0, raw);
    assert.equal(s.state().agentistics.lastShownAt, at(0), raw);
    assert.equal(hintLines(go(doctor, s, [], { days: 1 })).length, 0, raw);
    assert.equal(hintLines(go(doctor, s, [], { days: 8 })).length, 1, raw);
  }
});

test('H6: a state that cannot be written prints nothing and never throws', () => {
  const s = mk();
  fs.mkdirSync(s.file, { recursive: true }); // a directory where hints.json should be
  assert.equal(hintLines(go(doctor, s, [])).length, 0);
  assert.equal(hintLines(go(doctor, s, [], { days: 30 })).length, 0);
});

test('H7: off, S1 and S2 never show and never write', () => {
  const off = mk({ 'user:config': { agentistics: { mode: 'off' } } });
  assert.equal(hintLines(go(doctor, off, [])).length, 0);
  const wsOff = mk({ 'ws:config': { agentistics: { mode: 'off' } } });
  assert.equal(hintLines(go(doctor, wsOff, [])).length, 0);
  const s1 = mk();
  assert.equal(hintLines(go(doctor, s1, [], { env: { AGENTOP_MANAGED_ID: 'sess-1' } })).length, 0);
  const s2 = mk();
  const fake = fakeAgentop({ sessions: [] });
  assert.equal(hintLines(go(doctor, s2, [], { env: { PATH: fake.env().PATH } })).length, 0);
  for (const s of [off, wsOff, s1, s2]) assert.equal(fs.existsSync(s.file), false);
});

test('H8: hints.agentistics false is silent; periodDays 30 stretches the period; periodDays below 7 is refused', () => {
  const quiet = mk({ 'user:config': { hints: { agentistics: false } } });
  assert.equal(hintLines(go(doctor, quiet, [])).length, 0);
  const slow = mk({ 'user:config': { hints: { periodDays: 30 } } });
  go(doctor, slow, []);
  assert.equal(hintLines(go(doctor, slow, [], { days: 8 })).length, 0);
  assert.equal(hintLines(go(doctor, slow, [], { days: 31 })).length, 1);
  const low = mk({ 'user:config': { hints: { periodDays: 3 } } });
  const r = go(doctor, low, ['--json']);
  assert.equal(r.code, 3);
  assert.match(r.text, /VAL_RANGE/);
});

test('H9: limits prints the hint last in the plain view only; ingest/set/clear and --json never do', () => {
  const s = mk();
  const r = go(limits, s, ['--no-probe']);
  assert.equal(r.code, 0);
  assert.equal(r.out.at(-1), hintText('HINT_AGENTISTICS_1', 'en'));
  const t = mk();
  assert.equal(hintLines(go(limits, t, ['--no-probe', '--json'])).length, 0);
  assert.equal(hintLines(go(limits, t, ['--no-probe', '--quiet'])).length, 0);
  assert.equal(hintLines(go(limits, t, ['clear', 'nope'])).length, 0);
  assert.equal(fs.existsSync(t.file), false);
});

test('H10: hints off writes hints.agentistics=false, keeps other keys, and the hint stops', () => {
  const s = mk({ 'user:config': { sessionIdEnv: ['X_ID'], hints: { periodDays: 14 } } });
  const o = go(hintsCli, s, ['off']);
  assert.equal(o.code, 0);
  const cfg = JSON.parse(fs.readFileSync(userPath(s.base, 'config'), 'utf8'));
  assert.deepEqual(cfg, { sessionIdEnv: ['X_ID'], hints: { periodDays: 14, agentistics: false } });
  assert.equal(hintLines(go(doctor, s, [])).length, 0);
  assert.equal(go(hintsCli, s, ['off']).code, 0); // idempotent
});

test('H11: hints off with no config creates it; a corrupt config is refused and left untouched; bad usage exits 2', () => {
  const s = mk();
  assert.equal(go(hintsCli, s, ['off']).code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(userPath(s.base, 'config'), 'utf8')), { hints: { agentistics: false } });
  const c = mk({ 'user:config': 'not json{' });
  assert.equal(go(hintsCli, c, ['off']).code, 3);
  assert.equal(fs.readFileSync(userPath(c.base, 'config'), 'utf8'), 'not json{');
  assert.equal(go(hintsCli, s, []).code, 2);
  assert.equal(go(hintsCli, s, ['on']).code, 2);
  assert.ok(userDir(s.base));
});

test('H12: the hint catalog has at least three texts, each two lines at most, informative', () => {
  assert.ok(HINT_IDS.length >= 3);
  for (const id of HINT_IDS) for (const l of ['en', 'pt']) assert.ok(!/!/.test(hintText(id, l)) && hintText(id, l).split('\n').length <= 2);
});

test('H12: inside the period the agentop probe never runs; after it, the probe runs and an answer silences the hint', () => {
  const s = mk({ 'user:config': { agentistics: { keepTerminals: false } } }); // 048: the doctor's own session probe is off here
  go(doctor, s, []); // first showing, no agentop on PATH
  const fake = fakeAgentop({ sessions: [] });
  const env = { PATH: fake.env().PATH };
  assert.equal(hintLines(go(doctor, s, [], { days: 3, env })).length, 0);
  assert.deepEqual(fake.calls(), []);
  assert.equal(hintLines(go(doctor, s, [], { days: 8, env })).length, 0); // due, but agentop answers: silent
  assert.equal(fake.calls().length, 1);
});

test('H13: a non-numeric count in the state counts as zero', () => {
  const s = mk();
  fs.mkdirSync(path.dirname(s.file), { recursive: true });
  fs.writeFileSync(s.file, JSON.stringify({ schema: 'aipex/hints/1', agentistics: { lastShownAt: at(-8), lastTextId: 'HINT_AGENTISTICS_1', count: 'x' } }));
  assert.equal(hintLines(go(doctor, s, [])).length, 1);
  assert.equal(s.state().agentistics.count, 1);
});
