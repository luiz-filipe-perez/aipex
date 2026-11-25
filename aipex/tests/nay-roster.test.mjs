// Spec 019 §3.5, A5/A6: the Nay roster is written only while the adapter is active. Invented HOME and workspace, stub agentop.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isolatedEnv, fakeAgentop } from './fixtures/agentistics/env.mjs';
import { wsPath } from '../scripts/lib/paths.mjs';

const ROLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'role.mjs');
const NOW = '2026-11-24T14:00:00Z';

function mk(wsFiles = {}, userFiles = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nay-'));
  const ws = path.join(root, 'ws');
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(ws, '.aipe'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  for (const [n, v] of Object.entries(wsFiles)) { fs.mkdirSync(path.dirname(wsPath(ws, n)), { recursive: true }); fs.writeFileSync(wsPath(ws, n), JSON.stringify(v)); }
  for (const [n, v] of Object.entries(userFiles)) fs.writeFileSync(path.join(home, n), JSON.stringify(v));
  return { ws, home, nay: path.join(ws, '.aipex', 'nay') };
}
const run = (s, args, env = isolatedEnv(), extra = {}) => spawnSync(process.execPath, [ROLE, ...args], {
  cwd: s.ws, encoding: 'utf8', env: { ...env, AIPEX_HOME: s.home, AIPEX_LANG: 'en', AIPEX_NOW: NOW, ...extra },
});
const set = (s, id, role, extra = [], env, more) => run(s, ['set', '--session', id, '--role', role, '--product', 'Demo', ...extra], env, more);
const s1 = () => ({ ...isolatedEnv(), AGENTOP_MANAGED_ID: 'sess-1' });

test('A5: no Agentistics signal: no .aipex/nay at all', () => {
  const s = mk();
  assert.equal(set(s, 'l1', 'leader', ['--front', 'Billing']).status, 0);
  assert.equal(fs.existsSync(s.nay), false);
  assert.equal(run(s, ['inherit', '--session', 'l2', '--from', 'l1']).status, 0);
  assert.equal(fs.existsSync(s.nay), false);
});

test('A5: mode off (user layer, or workspace tightening) writes nothing even with S1 and a live agentop', () => {
  for (const [wsFiles, userFiles] of [[{}, { 'config.json': { agentistics: { mode: 'off' } } }], [{ config: { agentistics: { mode: 'off' } } }, {}]]) {
    const s = mk(wsFiles, {});
    for (const [n, v] of Object.entries(userFiles)) fs.writeFileSync(path.join(s.home, n), JSON.stringify(v));
    const fake = fakeAgentop({ sessions: [] });
    const env = fake.env({ AGENTOP_MANAGED_ID: 'sess-1' });
    assert.equal(set(s, 'l1', 'leader', ['--front', 'Billing'], env).status, 0);
    assert.equal(run(s, ['inherit', '--session', 'l2', '--from', 'l1'], env).status, 0);
    assert.equal(fs.existsSync(s.nay), false);
    assert.deepEqual(fake.calls(), []); // off starts no adapter binary
  }
});

test('A6: S1 present: set writes roster.json and README.md; inherit updates them', () => {
  const s = mk({ workspace: { id: 'ws-7f2c' } });
  assert.equal(set(s, 'm1', 'manager', [], s1()).status, 0);
  assert.equal(set(s, 'l1', 'leader', ['--front', 'Billing', '--superior', 'm1', '--task', 't-101'], s1()).status, 0);
  assert.equal(set(s, 'w1', 'worker', ['--superior', 'l1'], s1()).status, 0);
  const j = JSON.parse(fs.readFileSync(path.join(s.nay, 'roster.json'), 'utf8'));
  assert.equal(j.schema, 'aipex/nay-roster/1');
  assert.equal(j.workspaceId, 'ws-7f2c');
  assert.equal(j.arrangement, 'B');
  assert.equal(j.manager, 'm1');
  assert.deepEqual(j.fronts.map((f) => [f.leader, f.front, f.task, f.workers]), [['l1', 'Billing', 't-101', ['w1']]]);
  assert.equal(j.updatedAt, '2026-11-24T14:00:00.000Z');
  const readme = fs.readFileSync(path.join(s.nay, 'README.md'), 'utf8');
  assert.ok(readme.trim().split('\n').length <= 40);
  assert.match(readme, /Nay/);
  assert.equal(run(s, ['inherit', '--session', 'l9', '--from', 'l1'], s1()).status, 0);
  const k = JSON.parse(fs.readFileSync(path.join(s.nay, 'roster.json'), 'utf8'));
  assert.deepEqual(k.fronts.map((f) => f.leader), ['l9']);
});

test('A6: S2 (stub agentop answers) activates the writer; a stub that fails does not', () => {
  const s = mk();
  const ok = fakeAgentop({ sessions: [{ id: 'l1', status: 'running' }] });
  assert.equal(set(s, 'l1', 'leader', ['--front', 'F'], ok.env()).status, 0);
  assert.ok(fs.existsSync(path.join(s.nay, 'roster.json')));
  const t = mk();
  const bad = fakeAgentop({ exit: 3 });
  assert.equal(set(t, 'l1', 'leader', ['--front', 'F'], bad.env()).status, 0);
  assert.equal(fs.existsSync(t.nay), false);
});

test('A5 (A5 byte-identity): a rerun at another time leaves both files byte-identical', () => {
  const s = mk();
  set(s, 'l1', 'leader', ['--front', 'F'], s1());
  const a = ['roster.json', 'README.md'].map((n) => fs.readFileSync(path.join(s.nay, n), 'utf8'));
  set(s, 'l1', 'leader', ['--front', 'F'], s1(), { AIPEX_NOW: '2026-12-01T00:00:00Z' });
  assert.deepEqual(['roster.json', 'README.md'].map((n) => fs.readFileSync(path.join(s.nay, n), 'utf8')), a);
  set(s, 'l2', 'leader', ['--front', 'G'], s1(), { AIPEX_NOW: '2026-12-02T00:00:00Z' }); // content changed: updatedAt moves
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.nay, 'roster.json'), 'utf8')).updatedAt, '2026-12-02T00:00:00.000Z');
});

test('README is Portuguese with AIPEX_LANG=pt and stays within 40 lines', () => {
  const s = mk();
  set(s, 'l1', 'leader', ['--front', 'F'], s1(), { AIPEX_LANG: 'pt' });
  const readme = fs.readFileSync(path.join(s.nay, 'README.md'), 'utf8');
  assert.match(readme, /Nay/);
  assert.match(readme, /gerente/i);
  assert.ok(readme.trim().split('\n').length <= 40);
  assert.ok(!readme.includes('—'));
});

test('a roster that cannot be written never fails set or inherit', () => {
  const s = mk();
  fs.mkdirSync(path.join(s.ws, '.aipex'), { recursive: true });
  fs.writeFileSync(s.nay, 'a file where the folder should be');
  assert.equal(set(s, 'l1', 'leader', ['--front', 'F'], s1()).status, 0);
  assert.equal(run(s, ['inherit', '--session', 'l2', '--from', 'l1'], s1()).status, 0);
});

test('no nay.* configuration key exists', () => {
  const s = mk({}, { 'config.json': { nay: { enabled: true } } });
  const r = spawnSync(process.execPath, [path.join(path.dirname(ROLE), '..', 'install.mjs'), 'config', 'show', '--effective', '--json'],
    { cwd: s.ws, encoding: 'utf8', env: { ...isolatedEnv(), AIPEX_HOME: s.home, AIPEX_WORKSPACE: s.ws } });
  const j = JSON.parse(r.stdout);
  assert.equal(j.data.nay, undefined);
  assert.deepEqual(j.warnings.map((w) => [w.id, w.key]), [['UNKNOWN_KEY', 'nay']]); // `nay` is not a setting
  const src = fs.readFileSync(path.join(path.dirname(ROLE), 'lib', 'config-core.mjs'), 'utf8');
  assert.doesNotMatch(src, /\['nay\./);
});

test('A6: S2 with a user liveSessionsCommand: an answering agentop still activates the roster', () => {
  const live = { 'config.json': { liveSessionsCommand: [process.execPath, '-e', "console.log('l1')"] } };
  const s = mk();
  fs.writeFileSync(path.join(s.home, 'config.json'), JSON.stringify(live['config.json']));
  const ok = fakeAgentop({ sessions: [] });
  assert.equal(set(s, 'l1', 'leader', ['--front', 'F'], ok.env()).status, 0);
  assert.ok(fs.existsSync(path.join(s.nay, 'roster.json')));
  const t = mk();
  fs.writeFileSync(path.join(t.home, 'config.json'), JSON.stringify(live['config.json']));
  assert.equal(set(t, 'l1', 'leader', ['--front', 'F']).status, 0); // no agentop: no roster
  assert.equal(fs.existsSync(t.nay), false);
});

test('A6: the README states the D6 rules in en and pt, with accents and no em dash in pt', () => {
  const rules = {
    en: [/manager before talking to front leaders/, /Never change the role/, /Only after the user's yes, for that opening/, /never reused/],
    pt: [/fale com o gerente antes de falar com os líderes/, /Nunca mude o papel/, /Só depois do sim, para aquela abertura/, /nunca vale para outra abertura/],
  };
  for (const lang of ['en', 'pt']) {
    const s = mk({ workspace: { id: 'ws-1' } });
    assert.equal(set(s, 'l1', 'leader', ['--front', 'F'], s1(), { AIPEX_LANG: lang }).status, 0);
    const readme = fs.readFileSync(path.join(s.nay, 'README.md'), 'utf8');
    for (const re of rules[lang]) assert.match(readme, re);
    assert.ok(!readme.includes('\u2014'));
  }
  const pt = (() => { const s = mk(); set(s, 'l1', 'leader', ['--front', 'F'], s1(), { AIPEX_LANG: 'pt' }); return fs.readFileSync(path.join(s.nay, 'README.md'), 'utf8'); })();
  assert.match(pt, /está ativo|estiver ativo|está ativa/);
  assert.match(pt, /só enquanto/);
});
