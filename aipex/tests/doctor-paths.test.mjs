// Spec 015 §4.5 runtime check: `aipex doctor` reports LEGACY_PATH_PRESENT (info) and STRAY_USER_ROLES. Invented HOME and workspace.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli as doctor } from '../scripts/doctor.mjs';
import { setup } from './config-fixture.mjs';
import { legacyWsDir, legacyUserDir, userDir } from '../scripts/lib/paths.mjs';

const LAYOUT = { schema: 'aipex/layout/1', layout: 1 };
function drun(s, argv = ['--json', '--lang', 'en']) {
  const out = [];
  const code = doctor(argv, { log: (x) => out.push(x), err: () => {}, env: { ...s.env, AIPEX_NOW: '2026-11-24T10:00:00Z', AIPEX_WORKSPACE: s.ws } });
  return { code, out, d: argv.includes('--json') ? JSON.parse(out.join('\n')) : null };
}
const pathFindings = (r) => r.d.data.findings.filter((f) => f.id === 'LEGACY_PATH_PRESENT' || f.id === 'STRAY_USER_ROLES');
const mk = (dir) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'old.json'), '{}'); };

test('no legacy folder and no stray roles: no path finding', () => {
  const s = setup({ 'ws:layout': LAYOUT, 'user:layout': LAYOUT });
  assert.deepEqual(pathFindings(drun(s)), []);
});

test('LEGACY_PATH_PRESENT: .aipe/mod and ~/.aipe/mod after a migration, info, with the removal command, en and pt', () => {
  const s = setup({ 'ws:layout': LAYOUT, 'user:layout': LAYOUT });
  mk(legacyWsDir(s.ws)); mk(legacyUserDir(s.env));
  const r = drun(s);
  const f = pathFindings(r);
  assert.deepEqual(f.map((x) => [x.id, x.severity, x.where]).sort(), [['LEGACY_PATH_PRESENT', 'info', 'user'], ['LEGACY_PATH_PRESENT', 'info', 'workspace']]);
  for (const x of f) {
    assert.equal(x.command, 'aipex migrate --remove-legacy --yes');
    assert.ok(x.message_en.includes(x.command) && x.message_pt.includes(x.command));
    assert.ok(x.message_en && x.message_pt && !/\{\w+\}/.test(x.message_en + x.message_pt));
  }
  assert.equal(r.code, 0, 'info alone is not a problem: exit 0');
});

test('LEGACY_PATH_PRESENT only after a successful migration of that tree (layout 1 present)', () => {
  const s = setup({ 'user:layout': LAYOUT });
  mk(legacyWsDir(s.ws)); mk(legacyUserDir(s.env));
  assert.deepEqual(pathFindings(drun(s)).map((x) => x.where), ['user']);
  assert.deepEqual(pathFindings(drun(setup())), []);
});

test('STRAY_USER_ROLES: ~/.aipex/roles exists, warn, exit 4, nothing is read from it', () => {
  const s = setup({ 'ws:layout': LAYOUT, 'user:layout': LAYOUT });
  mk(path.join(userDir(s.env), 'roles'));
  const r = drun(s);
  const f = pathFindings(r);
  assert.deepEqual(f.map((x) => [x.id, x.severity]), [['STRAY_USER_ROLES', 'warn']]);
  assert.ok(f[0].message_en && f[0].message_pt);
  assert.equal(r.code, 4);
});

test('plain output prints the findings and the pt text; a warn keeps exit 4 next to an info', () => {
  const s = setup({ 'ws:layout': LAYOUT, 'user:layout': LAYOUT });
  mk(legacyUserDir(s.env));
  const r = drun(s, ['--lang', 'pt']);
  assert.ok(r.out.some((l) => l.startsWith('info LEGACY_PATH_PRESENT')));
  mk(path.join(userDir(s.env), 'roles'));
  assert.equal(drun(s).code, 4);
});

test('doctor is read-only: it never creates or removes the folders it reports', () => {
  const s = setup({ 'ws:layout': LAYOUT, 'user:layout': LAYOUT });
  mk(legacyWsDir(s.ws)); mk(path.join(userDir(s.env), 'roles'));
  drun(s);
  assert.ok(fs.existsSync(path.join(legacyWsDir(s.ws), 'old.json')) && fs.existsSync(path.join(userDir(s.env), 'roles', 'old.json')));
});

test('workspace is the home itself (~/.aipe exists): live ~/.aipex/roles is not stray and the legacy folder is reported once', () => {
  const s = setup();
  const home = s.env.HOME;
  const env = { ...s.env, AIPEX_HOME: undefined };
  delete env.AIPEX_HOME;
  const layout = path.join(home, '.aipex', 'layout.json');
  fs.mkdirSync(path.dirname(layout), { recursive: true });
  fs.writeFileSync(layout, JSON.stringify(LAYOUT));
  mk(path.join(home, '.aipex', 'roles')); mk(path.join(home, '.aipe', 'mod'));
  const out = [];
  const code = doctor(['--json', '--lang', 'en'], { log: (x) => out.push(x), err: () => {}, env: { ...env, AIPEX_NOW: '2026-11-24T10:00:00Z', AIPEX_WORKSPACE: home } });
  const f = pathFindings({ d: JSON.parse(out.join('\n')) });
  assert.deepEqual(f.map((x) => x.id), ['LEGACY_PATH_PRESENT']);
  assert.equal(code, 0);
});

test('STRAY_USER_ROLES shows the resolved folder when AIPEX_HOME is set', () => {
  const s = setup({ 'ws:layout': LAYOUT, 'user:layout': LAYOUT });
  mk(path.join(userDir(s.env), 'roles'));
  const f = pathFindings(drun(s));
  assert.equal(f[0].path, path.join(userDir(s.env), 'roles') + '/');
  assert.ok(f[0].message_en.includes(f[0].path));
});
