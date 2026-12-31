// Spec 042: AIPEx works without Agentistics. Every command runs as a child process with every AGENTOP_* variable
// removed and a PATH holding no `agentop`. Each must finish, with a stable exit code and no Agentistics-only demand.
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
const ROLE = path.join(ROOT, 'scripts', 'role.mjs');

function world(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-standalone-'));
  const ws = path.join(root, 'ws');
  fs.mkdirSync(path.join(ws, '.aipe'), { recursive: true });
  spawnSync('git', ['init', '-q', ws]);
  const base = { ...process.env, AGENTOP_MANAGED_ID: 'leak', AGENTOP_X: 'leak' };
  const env = isolatedEnv(base);
  for (const k of Object.keys(env)) if (k.startsWith('AGENTOP_') || k.startsWith('AIPEX_')) delete env[k];
  Object.assign(env, { HOME: path.join(root, 'h'), AIPEX_HOME: path.join(root, 'home'), LANG: 'C', ...extra });
  const run = (args, { input = '', script = CLI } = {}) => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: ws, env, input, encoding: 'utf8', timeout: 30000 });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), signal: r.signal };
  };
  return { root, ws, env, run };
}

test('S0: the child sees no Agentistics (no AGENTOP_*, no agentop binary)', () => {
  const w = world();
  assert.deepEqual(Object.keys(w.env).filter((k) => k.startsWith('AGENTOP_')), []);
  const found = w.env.PATH.split(path.delimiter).filter((d) => ['agentop', 'agentop.exe', 'agentop.cmd'].some((n) => fs.existsSync(path.join(d, n))));
  assert.deepEqual(found, []);
});

test('S1: install, status, doctor, config, package all exit 0 without Agentistics', () => {
  const w = world();
  assert.equal(w.run(['install', '--harness', 'codex']).code, 2); // "install" is the default, not a subcommand
  const inst = w.run(['--workspace', w.ws, '--harness', 'codex']);
  assert.equal(inst.code, 0, inst.out);
  for (const args of [['status'], ['doctor'], ['config', 'show', '--effective'], ['package', 'all', '--check'], ['limits', '--no-probe'], ['spend']]) {
    const r = w.run(args);
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.out}`);
    assert.doesNotMatch(r.out, /agentop|agentistics_/i, args.join(' '));
  }
});

test('S2: init without a person at a terminal is NO_TERMINAL (exit 5), never a prompt', () => {
  const r = world().run(['init']);
  assert.equal(r.code, 5);
  assert.match(r.out, /NO_TERMINAL/);
});

test('S3: role assert, role.mjs set/get/context/roster work with no live-session source', () => {
  const w = world();
  w.run(['--workspace', w.ws, '--harness', 'codex']);
  const a = w.run(['role', 'assert', '--want', 'worker', '--json'], { input: '{"role":"worker"}' });
  assert.equal(a.code, 0, a.out);
  assert.equal(w.run(['role', 'assert', '--want', 'worker'], { input: '{}' }).code, 3);
  assert.equal(w.run(['set', '--session', 's1', '--role', 'worker'], { script: ROLE }).code, 0);
  assert.equal(w.run(['get', '--session', 's1'], { script: ROLE }).code, 0);
  const ctx = w.run(['context'], { script: ROLE });
  assert.equal(ctx.code, 0);
  assert.match(ctx.out, /additionalContext/);
  const ros = w.run(['roster'], { script: ROLE });
  assert.equal(ros.code, 0);
  assert.match(ros.out, /liveness unknown/);
});

test('S4: handoff save/check/claim/resume use the file packet; agentistics handoff warns AGENTISTICS_ABSENT', () => {
  const w = world();
  w.run(['--workspace', w.ws, '--harness', 'codex']);
  assert.equal(w.run(['handoff', 'save', '--id', 'h1', '--kind', 'leader', '--json']).code, 0);
  assert.equal(w.run(['handoff', 'check', '--json']).code, 0);
  const claim = w.run(['handoff', 'claim', '--id', 'h1', '--session', 's2', '--json']);
  assert.equal(claim.code, 0, claim.out);
  assert.equal(w.run(['handoff', 'resume', '--id', 'h1', '--session', 's2', '--json']).code, 0);
  const ag = w.run(['agentistics', 'handoff', '--session', 'n1', '--from', 'o1', '--status']);
  assert.equal(ag.code, 0);
  assert.match(ag.out, /AGENTISTICS_ABSENT/);
});

test('S5: report draft has no Agentistics notice; adjust, route, hints work', () => {
  const w = world();
  w.run(['--workspace', w.ws, '--harness', 'codex']);
  const rep = w.run(['report', 'draft', '--class', 'friction', '--confidence', 'likely', '--summary', 'x', '--json']);
  assert.equal(rep.code, 0, rep.out);
  assert.equal(JSON.parse(rep.out).notice, null);
  assert.equal(w.run(['adjust', 'add', 'use tabs', '--kind', 'format']).code, 0);
  assert.equal(w.run(['adjust', 'list']).code, 0);
  assert.equal(w.run(['route', '--kind', 'docs', '--dry-run']).code, 13); // no account yet: NO_CANDIDATE, not an Agentistics matter
  fs.mkdirSync(w.env.AIPEX_HOME, { recursive: true });
  fs.writeFileSync(path.join(w.env.AIPEX_HOME, 'accounts.json'), JSON.stringify({ accounts: [{ harness: 'claude', identifier: 'a1', label: 'a', billing: 'subscription', answeredBy: 'human' }] }));
  const route = w.run(['route', '--kind', 'docs', '--dry-run']);
  assert.equal(route.code, 0, route.out);
  assert.equal(w.run(['hints', 'off']).code, 0);
});

test('S6: limits with a declared account and no source: SOURCE_ABSENT, band unknown, exit 0 (no Agentistics feed needed)', () => {
  const w = world();
  w.run(['--workspace', w.ws, '--harness', 'codex']);
  fs.mkdirSync(path.join(w.env.AIPEX_HOME), { recursive: true });
  fs.writeFileSync(path.join(w.env.AIPEX_HOME, 'accounts.json'), JSON.stringify({ accounts: [{ harness: 'claude', identifier: 'a1', label: 'a', billing: 'subscription', answeredBy: 'human' }] }));
  const r = w.run(['limits', '--json']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /SOURCE_ABSENT/);
  assert.match(r.out, /"origin": "none"/);
});

test('S7: an agentop that fails or is slow never blocks the commands that probe it', () => {
  const bad = fakeAgentop({ exit: 3 });
  const w = world({ PATH: bad.env().PATH });
  w.run(['--workspace', w.ws, '--harness', 'codex']);
  const t = Date.now();
  for (const [args, script] of [[['status'], CLI], [['roster'], ROLE], [['agentistics', 'handoff', '--session', 'n1', '--from', 'o1', '--status'], CLI]]) {
    const r = w.run(args, { script });
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.out}`);
  }
  assert.ok(Date.now() - t < 20000);
});
