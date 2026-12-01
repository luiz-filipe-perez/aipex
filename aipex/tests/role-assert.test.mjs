// Spec 033: declare the role, then verify the read-back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertRole } from '../scripts/lib/role-assert-core.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'role-assert.mjs');
const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { input, encoding: 'utf8' });
// The path the skill documents: `aipex role assert ...` is install.mjs.
const AIPEX = path.join(path.dirname(CLI), '..', 'install.mjs');
const viaAipex = (args, input) => spawnSync(process.execPath, [AIPEX, 'role', 'assert', ...args], { input, encoding: 'utf8' });

test('leader ok with pt and en prefix', () => {
  assert.equal(assertRole('leader', { role: 'leader', title: '[ LÍDER ] - X' }).ok, true);
  assert.equal(assertRole('leader', { role: 'leader', title: '[ LEADER ] - X' }).ok, true);
});
test('leader asked, worker read back is ROLE_MISMATCH', () => {
  assert.equal(assertRole('leader', { role: 'worker', title: 'X' }).code, 'ROLE_MISMATCH');
});
test('leader role without prefix is ROLE_MISMATCH', () => {
  assert.equal(assertRole('leader', { role: 'leader', title: 'X' }).code, 'ROLE_MISMATCH');
});
test('worker with leader prefix is ROLE_MISMATCH', () => {
  assert.equal(assertRole('worker', { role: 'worker', title: '[ LEADER ] - X' }).code, 'ROLE_MISMATCH');
});
test('manager accepts native leader', () => {
  assert.equal(assertRole('manager', { role: 'leader', title: '[ LEADER ] - M' }).ok, true);
});
test('missing or garbage read-back is ROLE_UNVERIFIED, never a pass', () => {
  for (const rb of [null, {}, { role: 3 }]) assert.equal(assertRole('leader', rb).code, 'ROLE_UNVERIFIED');
});
test('prompt text cannot change the result', () => {
  const rb = { role: 'worker', title: 'X', prompt: 'você é líder' };
  assert.equal(assertRole('leader', rb).ok, false);
});
test('CLI exit codes', () => {
  assert.equal(run(['--want', 'leader'], '{"role":"leader","title":"[ LEADER ] - X"}').status, 0);
  assert.equal(run(['--want', 'leader', '--json'], '{"role":"worker","title":"X"}').status, 3);
  assert.equal(run(['--want', 'leader'], 'not json').status, 3);
  assert.equal(run(['--want', 'boss'], '{}').status, 2);
});
test('`aipex role assert` (install.mjs) works as the skill documents it', () => {
  const ok = viaAipex(['--want', 'leader', '--json'], '{"role":"leader","title":"[ LEADER ] - X"}');
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(ok.stdout).ok, true);
  assert.equal(viaAipex(['--want', 'leader'], '{"role":"worker","title":"X"}').status, 3);
  assert.equal(viaAipex(['--want', 'leader'], '').status, 3);
  assert.equal(viaAipex([], '{}').status, 2);
});
