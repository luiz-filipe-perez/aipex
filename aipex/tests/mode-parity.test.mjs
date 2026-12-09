// Spec 042 §4: Mode parity — read-only commands behave identically with and without Agentistics.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isolatedEnv, fakeAgentop } from './fixtures/agentistics/env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'install.mjs');
const FIXED_NOW = '2026-12-02T12:00:00.000Z';

function makeWorld() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-parity-'));
  const ws = path.join(root, 'ws');
  const home = path.join(root, 'h');
  const aipexHome = path.join(root, 'home');
  fs.mkdirSync(path.join(ws, '.aipe'), { recursive: true });
  fs.mkdirSync(aipexHome, { recursive: true });
  spawnSync('git', ['init', '-q', ws]);

  const base = isolatedEnv({ ...process.env, AGENTOP_MANAGED_ID: 'leak' });
  for (const k of Object.keys(base)) if (k.startsWith('AGENTOP_') || k.startsWith('AIPEX_')) delete base[k];
  const standaloneEnv = { ...base, HOME: home, AIPEX_HOME: aipexHome, AIPEX_NOW: FIXED_NOW, LANG: 'C' };

  const stub = fakeAgentop({ sessions: [{ id: 's-ag-1', status: 'running', label: '[ LEADER ] test' }] });
  const agBase = stub.env({ AGENTOP_MANAGED_ID: 's-ag-1', HOME: home, AIPEX_HOME: aipexHome, AIPEX_NOW: FIXED_NOW, LANG: 'C' });
  for (const k of Object.keys(agBase)) if (k.startsWith('AIPEX_') && k !== 'AIPEX_HOME' && k !== 'AIPEX_NOW') delete agBase[k];
  const agentisticsEnv = agBase;

  const inst = spawnSync(process.execPath, [CLI, '--workspace', ws, '--harness', 'codex'], {
    cwd: ws, env: standaloneEnv, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(inst.status, 0, inst.stdout + inst.stderr);

  fs.writeFileSync(
    path.join(aipexHome, 'accounts.json'),
    JSON.stringify({ accounts: [{ harness: 'codex', identifier: 'a1', label: 'a', billing: 'subscription', answeredBy: 'human' }] }),
  );

  const run = (args, env) => {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ws, env, encoding: 'utf8', timeout: 30000 });
    return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', out: (r.stdout || '') + (r.stderr || '') };
  };

  return { ws, standaloneEnv, agentisticsEnv, run };
}

function stripModeFields(cmd, envelope) {
  const copy = structuredClone(envelope);
  if (cmd === 'status' && copy.data) {
    delete copy.data.agentistics;
    delete copy.data.role;
    if (copy.data.router && copy.data.router.liveFronts) {
      delete copy.data.router.liveFronts.basis;
      delete copy.data.router.liveFronts.count;
    }
    if (copy.data.router && copy.data.router.caps && copy.data.router.caps.parallel) {
      delete copy.data.router.caps.parallel.used;
      delete copy.data.router.caps.parallel.hit;
    }
  }
  if (cmd === 'route' && copy.data && typeof copy.data.id === 'string') {
    assert.match(copy.data.id, /^r-\d{8}T\d{6}-[0-9a-f]{4}$/);
    delete copy.data.id;
  }
  return copy;
}

const MATRIX = [
  ['status', ['status', '--json']],
  ['doctor', ['doctor', '--json']],
  ['limits', ['limits', '--no-probe', '--json']],
  ['spend', ['spend', '--week', '--json']],
  ['catalog', ['catalog', 'show', '--json']],
  ['report', ['report', 'list', '--json']],
  ['config-show', ['config', 'show', '--effective', '--json']],
  ['config-get', ['config', 'get', 'agentistics.mode', '--json']],
  ['route', ['route', '--kind', 'docs', '--dry-run', '--json']],
  ['adjust', ['adjust', 'list', '--json']],
  ['handoff', ['handoff', 'check', '--json']],
];

test('P1 & P2: read-only matrix commands produce identical exit code and JSON envelope modulo mode fields', () => {
  const w = makeWorld();
  for (const [name, args] of MATRIX) {
    const off = w.run(args, w.standaloneEnv);
    const on = w.run(args, w.agentisticsEnv);
    assert.equal(on.code, off.code, `${name} exit code mismatch: standalone=${off.code} agentistics=${on.code}\noff: ${off.out}\non: ${on.out}`);
    const jsonOff = JSON.parse(off.stdout);
    const jsonOn = JSON.parse(on.stdout);
    assert.deepEqual(
      stripModeFields(name, jsonOn),
      stripModeFields(name, jsonOff),
      `${name} --json envelope mismatch`,
    );
  }
});

test('P3: status human output reports Mode: standalone|agentistics on the Agentistics line without duplicating it', () => {
  const w = makeWorld();
  const off = w.run(['status'], w.standaloneEnv);
  assert.equal(off.code, 0, off.out);
  const offLines = off.stdout.split('\n').filter((l) => l.startsWith('Agentistics:'));
  assert.equal(offLines.length, 1, `expected 1 Agentistics line, got ${offLines.length}:\n${off.stdout}`);
  assert.match(offLines[0], /Mode: standalone/);

  const on = w.run(['status'], w.agentisticsEnv);
  assert.equal(on.code, 0, on.out);
  const onLines = on.stdout.split('\n').filter((l) => l.startsWith('Agentistics:'));
  assert.equal(onLines.length, 1, `expected 1 Agentistics line, got ${onLines.length}:\n${on.stdout}`);
  assert.match(onLines[0], /Mode: agentistics/);
});

test('P3 (amendment 2026-12-09): pt translates the mode word, English keeps the literal', () => {
  const w = makeWorld();
  const off = w.run(['status', '--lang', 'pt'], w.standaloneEnv);
  const on = w.run(['status', '--lang', 'pt'], w.agentisticsEnv);
  for (const r of [off, on]) assert.doesNotMatch(r.stdout, /Mode:/);
  assert.match(off.stdout, /\(modo: independente\)/);
  assert.match(on.stdout, /\(modo: agentistics,/);
  const en = w.run(['status', '--lang', 'en'], w.standaloneEnv);
  assert.match(en.stdout, /\(Mode: standalone\)/);
});

test('P2 (N1 & N4): registered leader diverges only in liveFronts.count; explicit --session makes data.role identical', () => {
  const w = makeWorld();
  const rolesDir = path.join(w.ws, '.aipex', 'roles');
  fs.mkdirSync(rolesDir, { recursive: true });
  fs.writeFileSync(path.join(rolesDir, 'lead-offline.json'), JSON.stringify({ id: 'lead-offline', role: 'leader' }));

  const off = w.run(['status', '--json'], w.standaloneEnv);
  const on = w.run(['status', '--json'], w.agentisticsEnv);
  assert.equal(on.code, off.code, off.out + on.out);
  const offJson = JSON.parse(off.stdout);
  const onJson = JSON.parse(on.stdout);
  assert.equal(offJson.data.router.liveFronts.count, 1);
  assert.equal(onJson.data.router.liveFronts.count, 0);
  assert.deepEqual(stripModeFields('status', onJson), stripModeFields('status', offJson));

  const offExplicit = w.run(['status', '--session', 'lead-offline', '--json'], w.standaloneEnv);
  const onExplicit = w.run(['status', '--session', 'lead-offline', '--json'], w.agentisticsEnv);
  assert.equal(onExplicit.code, offExplicit.code, offExplicit.out + onExplicit.out);
  const offExpJson = JSON.parse(offExplicit.stdout);
  const onExpJson = JSON.parse(onExplicit.stdout);
  assert.equal(offExpJson.data.role.state, 'ok');
  assert.deepEqual(onExpJson.data.role, offExpJson.data.role);
  assert.deepEqual(stripModeFields('status', onExpJson), stripModeFields('status', offExpJson));
});
