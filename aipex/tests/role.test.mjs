import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'role.mjs');

function mkws() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'role-test-'));
  fs.mkdirSync(path.join(ws, '.aipe'));
  return ws;
}
function run(ws, args, env = {}, input = '') {
  const e = { ...process.env, AIPE_MOD_LANG: 'en', ...env };
  for (const k of ['AIPE_MOD_SESSION_ID', 'AGENTOP_MANAGED_ID', 'CLAUDE_SESSION_ID', 'AIPE_MOD_WORKSPACE', 'CLAUDE_PROJECT_DIR']) if (!(k in env)) delete e[k];
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ws, env: e, input, encoding: 'utf8' });
}
const setRole = (ws, id, role, extra = []) => run(ws, ['set', '--session', id, '--role', role, '--product', 'P', ...extra]);
const get = (ws, id) => JSON.parse(run(ws, ['get', '--session', id]).stdout);

test('set and get', () => {
  const ws = mkws();
  assert.equal(setRole(ws, 'm1', 'manager').status, 0);
  const r = get(ws, 'm1');
  assert.equal(r.role, 'manager');
  assert.equal(r.product, 'P');
  assert.equal(run(ws, ['get', '--session', 'nope']).stdout, '');
});

test('set rejects bad id and bad role', () => {
  const ws = mkws();
  assert.equal(run(ws, ['set', '--session', '../x', '--role', 'leader']).status, 2);
  assert.equal(run(ws, ['set', '--session', 'a', '--role', 'boss']).status, 2);
});

test('worker role is accepted', () => {
  const ws = mkws();
  assert.equal(setRole(ws, 'w1', 'worker', ['--superior', 'l1']).status, 0);
  assert.equal(get(ws, 'w1').superior, 'l1');
});

test('inherit re-points subordinates and marks old replaced_by', () => {
  const ws = mkws();
  setRole(ws, 'old', 'manager');
  setRole(ws, 'l1', 'leader', ['--front', 'Core', '--superior', 'old']);
  setRole(ws, 'l2', 'leader', ['--front', 'Edge', '--superior', 'old']);
  setRole(ws, 'l3', 'leader', ['--front', 'Free']);
  const r = run(ws, ['inherit', '--from', 'old', '--session', 'new']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(get(ws, 'new').role, 'manager');
  assert.equal(get(ws, 'old').replaced_by, 'new');
  assert.equal(get(ws, 'l1').superior, 'new');
  assert.equal(get(ws, 'l2').superior, 'new');
  assert.equal(get(ws, 'l3').superior, '');
  assert.equal(run(ws, ['inherit', '--from', 'ghost', '--session', 'x']).status, 4);
});

test('roster hides dead by default, --all shows history', () => {
  const ws = mkws();
  fs.mkdirSync(path.join(ws, '.aipe', 'mod'), { recursive: true });
  const cmd = `${JSON.stringify(process.execPath)} -e "console.log('a1\\nb1')"`;
  fs.writeFileSync(path.join(ws, '.aipe', 'mod', 'config.json'), JSON.stringify({ liveSessionsCommand: cmd }));
  setRole(ws, 'a1', 'leader', ['--front', 'F']);
  setRole(ws, 'b1', 'worker');
  setRole(ws, 'c1', 'leader', ['--front', 'G']);
  const live = run(ws, ['roster']).stdout;
  assert.match(live, /a1/); assert.match(live, /b1/); assert.doesNotMatch(live, /c1/);
  const all = run(ws, ['roster', '--all']).stdout;
  assert.match(all, /c1\s+-\s+dead/);
});

test('roster without liveness command says unknown and shows all', () => {
  const ws = mkws();
  setRole(ws, 'a1', 'leader', ['--front', 'F']);
  const out = run(ws, ['roster']).stdout;
  assert.match(out, /liveness unknown/);
  assert.match(out, /a1/);
});

test('context emits one JSON object with role and laws', () => {
  const ws = mkws();
  setRole(ws, 'l1', 'leader', ['--front', 'Core']);
  const r = run(ws, ['context'], { AIPE_MOD_SESSION_ID: 'l1' });
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.hookSpecificOutput.hookEventName, 'SessionStart');
  const c = j.hookSpecificOutput.additionalContext;
  assert.match(c, /leader of front "Core"/);
  assert.match(c, /arrangement A: report to the PE/i);
  assert.match(c, /Mod laws: load skills operate-laws and leadership before operating\./);
  assert.ok(c.length <= 10000);
});

test('context takes session id from hook stdin and shows superior', () => {
  const ws = mkws();
  setRole(ws, 'l2', 'leader', ['--superior', 'm9']);
  const r = run(ws, ['context'], {}, JSON.stringify({ session_id: 'l2' }));
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /Superior: session m9/);
});

test('context error path exits 0 with valid JSON', () => {
  const ws = mkws();
  setRole(ws, 'bad', 'leader');
  fs.writeFileSync(path.join(ws, '.aipe', 'mod', 'roles', 'bad.json'), '{not json');
  for (const env of [{ AIPE_MOD_SESSION_ID: 'bad' }, {}]) {
    const r = run(ws, ['context'], env, 'garbage');
    assert.equal(r.status, 0);
    const j = JSON.parse(r.stdout);
    assert.match(j.hookSpecificOutput.additionalContext, /Mod laws/);
  }
});
