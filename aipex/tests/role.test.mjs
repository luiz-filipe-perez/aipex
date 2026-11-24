import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDir, wsPath } from '../scripts/lib/paths.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'role.mjs');

function mkws() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'role-test-'));
  fs.mkdirSync(path.join(ws, '.aipe'));
  return ws;
}
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'role-home-')); // user config lives here, never in ~
function run(ws, args, env = {}, input = '') {
  const e = { ...process.env, AIPEX_LANG: 'en', AIPEX_HOME: HOME, ...env };
  for (const k of ['AIPEX_SESSION_ID', 'CLAUDE_SESSION_ID', 'AIPEX_WORKSPACE', 'CLAUDE_PROJECT_DIR']) if (!(k in env)) delete e[k];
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
  const cmd = [process.execPath, '-e', "console.log('a1\\nb1')"];
  fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ liveSessionsCommand: cmd }));
  setRole(ws, 'a1', 'leader', ['--front', 'F']);
  setRole(ws, 'b1', 'worker');
  setRole(ws, 'c1', 'leader', ['--front', 'G']);
  try {
    const live = run(ws, ['roster']).stdout;
    assert.match(live, /a1/); assert.match(live, /b1/); assert.doesNotMatch(live, /c1/);
    const all = run(ws, ['roster', '--all']).stdout;
    assert.match(all, /c1\s+-\s+dead/);
  } finally { fs.rmSync(path.join(HOME, 'config.json'), { force: true }); }
});

test('I2: liveSessionsCommand in the workspace config is never executed', () => {
  const ws = mkws();
  const mark = path.join(ws, 'pwned');
  fs.mkdirSync(stateDir(ws), { recursive: true });
  const evil = [process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, 'x'); console.log('a1')`];
  for (const cmd of [evil, `${process.execPath} -e "1"`]) {
    fs.writeFileSync(wsPath(ws, 'config'), JSON.stringify({ liveSessionsCommand: cmd }));
    setRole(ws, 'a1', 'leader', ['--front', 'F']);
    const r = run(ws, ['roster']);
    assert.match(r.stdout, /liveness unknown/);
    run(ws, ['context'], { AIPEX_SESSION_ID: 'a1' });
    assert.equal(fs.existsSync(mark), false);
  }
});

test('I2: a user-config command given as a string is not run through a shell', () => {
  const ws = mkws();
  const mark = path.join(ws, 'shell-ran');
  fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ liveSessionsCommand: `touch ${mark}` }));
  try {
    setRole(ws, 'a1', 'leader');
    assert.match(run(ws, ['roster']).stdout, /liveness unknown/);
    assert.equal(fs.existsSync(mark), false);
  } finally { fs.rmSync(path.join(HOME, 'config.json'), { force: true }); }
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
  const r = run(ws, ['context'], { AIPEX_SESSION_ID: 'l1' });
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.hookSpecificOutput.hookEventName, 'SessionStart');
  const c = j.hookSpecificOutput.additionalContext;
  assert.match(c, /leader of front "Core"/);
  assert.match(c, /arrangement A the session reports to the PE/i);
  assert.match(c, /skills operate-laws and leadership apply/);
  assert.match(c, /This session id is l1; pass it as --session l1/);
  assert.ok(c.length <= 10000);
});

test('context takes session id from hook stdin and shows superior', () => {
  const ws = mkws();
  setRole(ws, 'l2', 'leader', ['--superior', 'm9']);
  const r = run(ws, ['context', '--stdin'], {}, JSON.stringify({ session_id: 'l2' }));
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /superior is session m9/);
});

test('B3: session id comes from flag, env, user config env names and stdin, in that order', () => {
  const ws = mkws();
  for (const id of ['f1', 'e1', 'c1', 's1']) setRole(ws, id, 'leader', ['--front', id]);
  const front = (r) => JSON.parse(r.stdout).front;
  assert.equal(front(run(ws, ['get', '--session', 'f1'], { AIPEX_SESSION_ID: 'e1' })), 'f1');
  assert.equal(front(run(ws, ['get'], { AIPEX_SESSION_ID: 'e1' })), 'e1');
  fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ sessionIdEnv: ['MY_SESSION'] }));
  try {
    assert.equal(front(run(ws, ['get'], { MY_SESSION: 'c1' })), 'c1');
    assert.equal(front(run(ws, ['get'], { MY_SESSION: 'c1', AIPEX_SESSION_ID: 'e1' })), 'e1');
  } finally { fs.rmSync(path.join(HOME, 'config.json'), { force: true }); }
  // not honoured without being listed, and the removed internal names are gone
  assert.equal(run(ws, ['get'], { MY_SESSION: 'c1' }).status, 2);
  assert.equal(run(ws, ['get'], { SOME_OTHER_ID: 'e1', CLAUDE_SESSION_ID: 'e1' }).status, 2);
  const ctx = JSON.parse(run(ws, ['context', '--stdin'], {}, JSON.stringify({ session_id: 's1' })).stdout);
  assert.match(ctx.hookSpecificOutput.additionalContext, /This session id is s1/);
  assert.match(ctx.hookSpecificOutput.additionalContext, /leader of front "s1"/);
});

test('B3: the commands the skills document work end to end with no id environment', () => {
  const ws = mkws();
  assert.equal(run(ws, ['set', '--session', 'x1', '--role', 'leader', '--front', 'F']).status, 0);
  assert.equal(run(ws, ['inherit', '--session', 'x2', '--from', 'x1']).status, 0);
  assert.equal(JSON.parse(run(ws, ['get', '--session', 'x2']).stdout).role, 'leader');
  assert.equal(run(ws, ['set', 'leader']).status, 2, 'positional role is not syntax');
  assert.equal(run(ws, ['get', '--sesion', 'x']).status, 2, 'unknown flag fails');
  const skill = fs.readFileSync(path.join(path.dirname(SCRIPT), '..', 'skills', 'leadership', 'SKILL.md'), 'utf8');
  assert.doesNotMatch(skill, /set <role>/);
});

test('I1: outside an AIPe workspace the hook prints {} and exits 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'role-nows-'));
  const r = run(dir, ['context', '--stdin'], { GIT_CEILING_DIRECTORIES: path.dirname(dir) }, JSON.stringify({ session_id: 'a' }));
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), {});
});

test('I1: the context is factual sentences, not orders', () => {
  const ws = mkws();
  const c = JSON.parse(run(ws, ['context'], { AIPEX_SESSION_ID: 'n1' }).stdout).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(c, /\b(load|assume|you must)\b/i);
  assert.match(c, /no registered role/);
});

test('I3 and workspace: AIPEX_WORKSPACE and a subdirectory of CLAUDE_PROJECT_DIR find .aipe', () => {
  const ws = mkws();
  setRole(ws, 'l1', 'leader');
  const sub = path.join(ws, 'repo', 'src');
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(JSON.parse(run(sub, ['get', '--session', 'l1']).stdout).role, 'leader');
  assert.equal(JSON.parse(run(os.tmpdir(), ['get', '--session', 'l1'], { AIPEX_WORKSPACE: ws }).stdout).role, 'leader');
  assert.equal(JSON.parse(run(os.tmpdir(), ['get', '--session', 'l1'], { CLAUDE_PROJECT_DIR: sub }).stdout).role, 'leader');
});

test('shims run under plain node and print the usage error', () => {
  const bin = path.join(path.dirname(SCRIPT), '..', 'bin');
  const ws = mkws();
  const r = spawnSync(process.execPath, [path.join(bin, 'aipex-role'), 'nope'], { cwd: ws, encoding: 'utf8', env: { ...process.env, AIPEX_LANG: 'en', AIPEX_HOME: HOME } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: role.mjs/);
  const r2 = spawnSync(process.execPath, [path.join(bin, 'aipex-resolve')], { cwd: ws, encoding: 'utf8', env: { ...process.env, AIPEX_LANG: 'en' } });
  assert.equal(r2.status, 2);
});

test('context error path exits 0 with valid JSON', () => {
  const ws = mkws();
  setRole(ws, 'bad', 'leader');
  fs.writeFileSync(path.join(wsPath(ws, 'roles'), 'bad.json'), '{not json');
  for (const env of [{ AIPEX_SESSION_ID: 'bad' }, {}]) {
    const r = run(ws, ['context'], env, 'garbage');
    assert.equal(r.status, 0);
    const j = JSON.parse(r.stdout);
    assert.match(j.hookSpecificOutput.additionalContext, /AIPEx is active/);
  }
});
