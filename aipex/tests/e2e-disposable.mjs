#!/usr/bin/env node
// Spec 022 §3.4 item 2: fresh workspace + disposable HOME. Install, second run idempotent, `doctor --budget`,
// migration from the phase 1 fixture, `--uninstall`. Node built-ins only; every path lives under one temp root.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = path.join(ROOT, 'install.mjs');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'paths', 'phase1-ws', 'ws');
const HARNESS = 'codex'; // writes only an AGENTS.md block: nothing outside the workspace and HOME

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-e2e-'));
const home = path.join(tmp, 'home');
const ws = path.join(tmp, 'ws');
fs.mkdirSync(home);
fs.mkdirSync(ws);
const cfgHome = path.join(tmp, 'xdg');
const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: cfgHome, AIPEX_HOME: '', AIPEX_LANG: 'en',
  GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
delete env.AGENTOP_MANAGED_ID;

const aipex = (...args) => {
  const r = spawnSync(process.execPath, [INSTALL, ...args], { cwd: ws, env, encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const git = (...args) => spawnSync('git', args, { cwd: ws, env, encoding: 'utf8' });
const snap = (dir) => {
  const out = {};
  const walk = (d) => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, n.name);
      if (n.isDirectory()) walk(p);
      else out[path.relative(dir, p).split(path.sep).join('/')] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  walk(dir);
  return out;
};
const results = [];
const step = (name, fn) => {
  try { fn(); results.push([name, 'ok']); } catch (e) { results.push([name, `FAIL: ${e.message.split('\n')[0]}`]); }
};

step('fixture seeded', () => {
  assert.equal(git('init', '-q').status, 0);
  fs.cpSync(FIXTURE, ws, { recursive: true });
  fs.writeFileSync(path.join(ws, 'AGENTS.md'), 'user text kept\n');
});

let afterFirst;
step('install', () => {
  const r = aipex('--harness', HARNESS, '--workspace', ws);
  assert.equal(r.code, 0, r.out);
  const md0 = fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8');
  assert.match(md0, /user text kept/);
  assert.match(md0, /aipex:begin/, 'no owned block');
  assert.ok(Object.keys(snap(ws)).some((f) => f.startsWith('.aipex/')), 'no .aipex state');
  afterFirst = { ws: snap(ws), home: snap(home) };
});

step('second run is idempotent', () => {
  const r = aipex('--harness', HARNESS, '--workspace', ws);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(snap(ws), afterFirst.ws, 'workspace changed');
  assert.deepEqual(snap(home), afterFirst.home, 'home changed');
});

step('doctor --budget --json', () => {
  const r = aipex('doctor', '--budget', '--json');
  assert.equal(r.code, 0, r.out);
  const j = JSON.parse(r.out.slice(r.out.indexOf('{')));
  assert.equal(j.ok, true);
  assert.ok(j.data && j.data.budget, 'no budget report');
});

step('phase 1 migration reaches layout 1', () => {
  const r = aipex('migrate', '--workspace', ws);
  assert.equal(r.code, 0, r.out);
  const again = aipex('migrate', '--workspace', ws);
  assert.equal(again.code, 0, again.out);
});

step('--uninstall keeps user text, strips owned block', () => {
  const r = aipex('--uninstall', '--harness', HARNESS, '--workspace', ws);
  assert.equal(r.code, 0, r.out);
  const md = fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8');
  assert.match(md, /user text kept/);
  assert.doesNotMatch(md, /aipex:begin/);
});

let failed = 0;
for (const [n, s] of results) { console.log(`${s === 'ok' ? 'PASS' : 'FAIL'}  ${n}${s === 'ok' ? '' : `  (${s})`}`); if (s !== 'ok') failed++; }
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `e2e-disposable: ${failed} failed` : `e2e-disposable: ${results.length} passed`);
process.exit(failed ? 1 : 0);
