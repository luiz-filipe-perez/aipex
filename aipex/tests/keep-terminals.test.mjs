// Spec 048: `aipex agentistics terminals [--fix] [--json] [--background]`, the hook entry and the doctor finding.
// Never the real tmux or agentop: fake binaries (node scripts) sit first on PATH, read a JSON scenario and log every call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cli } from '../scripts/agentistics.mjs';
import { cli as doctor } from '../scripts/doctor.mjs';
import { aipeDir, userPath } from '../scripts/lib/paths.mjs';
import { isolatedEnv } from './fixtures/agentistics/env.mjs';
import { skipWin } from './_platform.mjs';
const WHY_TMUX = 'terminal reattach needs tmux, which Windows does not have; the feature is not available there';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-12-11T14:00:00.000Z';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FAKE_AGENTOP = `const fs = require('node:fs');
const sc = process.env.FAKE_SCENARIO; const s = JSON.parse(fs.readFileSync(sc, 'utf8'));
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(['agentop', ...process.argv.slice(2)]) + '\\n');
const a = process.argv.slice(2);
if (a[0] === 'session' && a[1] === 'ls') {
  // Mimics the real defect: into a pipe or socket the output stops at 64 KiB and the exit is 0; into a file it is whole.
  const out = Buffer.from(JSON.stringify({ sessions: s.sessions }));
  fs.writeSync(1, !fs.fstatSync(1).isFile() ? out.subarray(0, 65536) : out); process.exit(0);
}
if (a[0] === 'session' && a[1] === 'attach') {
  const id = a[2]; const mode = (s.attach || {})[id] || 'ok';
  if (mode === 'fail') { process.stderr.write('boom'); process.exit(3); }
  if (mode === 'ok') { s.tmux[id] = { pane: (s.panes || {})[id] || 0 }; fs.writeFileSync(sc, JSON.stringify(s)); }
  process.stdout.write('ok'); process.exit(0);
}
process.exit(9);
`;
const FAKE_TMUX = `const fs = require('node:fs');
const s = JSON.parse(fs.readFileSync(process.env.FAKE_SCENARIO, 'utf8'));
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(['tmux', ...process.argv.slice(2)]) + '\\n');
const a = process.argv.slice(2);
const socket = a[0] === '-L' ? a.splice(0, 2)[1] : 'default';
if (socket !== (s.socket || 'default')) process.exit(1); // the server with the sessions listens on one socket only
const t = a[a.indexOf('-t') + 1] || '';
// tmux target matching: "=name" is exact; a bare name also matches by prefix (agentop-abc finds agentop-abcdef).
const names = Object.keys(s.tmux).map((k) => 'agentop-' + k);
const id = t.startsWith('=') ? t.slice(1).replace(/^agentop-/, '') : (names.find((n) => n.startsWith(t)) || '').replace(/^agentop-/, '');
const has = Object.hasOwn(s.tmux, id);
if (a[0] === 'has-session') process.exit(has ? 0 : 1);
if (a[0] === 'display-message') { if (!has) process.exit(1); process.stdout.write(String(s.tmux[id].pane) + '\\n'); process.exit(0); }
process.exit(9);
`;

/** A temp world: HOME, a workspace (.aipe), fake agentop/tmux, a fake /proc and a scenario file. */
function world({ sessions = [], tmux = {}, attach = {}, panes = {}, extraEnv = {} } = {}) {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'kt-home-'));
  const ws = path.join(home, 'proj'); fs.mkdirSync(aipeDir(ws), { recursive: true });
  const outside = path.join(home, 'elsewhere'); fs.mkdirSync(outside);
  const bin = path.join(home, 'bin'); fs.mkdirSync(bin);
  for (const [name, body] of [['agentop', FAKE_AGENTOP], ['tmux', FAKE_TMUX]]) {
    fs.writeFileSync(path.join(bin, `${name}.cjs`), body);
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, `${name}.cjs`)}" "$@"\n`, { mode: 0o755 });
  }
  const scenario = path.join(home, 'scenario.json');
  const log = path.join(home, 'calls.jsonl');
  const proc = path.join(home, 'proc'); fs.mkdirSync(proc);
  const w = { home, ws, outside, bin, scenario, log, proc };
  w.write = (patch) => fs.writeFileSync(scenario, JSON.stringify({ sessions, tmux, attach, panes, ...patch }));
  w.write({});
  const base = isolatedEnv();
  w.env = (extra = {}) => ({ ...base, PATH: bin + path.delimiter + base.PATH, HOME: home, USERPROFILE: home, AIPEX_HOME: home, AIPEX_LANG: 'en',
    FAKE_SCENARIO: scenario, FAKE_LOG: log, AIPEX_PROC_ROOT: proc, AIPEX_NOW: NOW, ...extraEnv, ...extra });
  w.calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  w.attaches = () => w.calls().filter((c) => c[0] === 'agentop' && c[2] === 'attach');
  w.proc_ = (pid, environ) => { // a fake /proc/<pid>/environ (NUL separated) and no children
    fs.mkdirSync(path.join(proc, String(pid), 'task', String(pid)), { recursive: true });
    fs.writeFileSync(path.join(proc, String(pid), 'environ'), Object.entries(environ).map(([k, v]) => `${k}=${v}\0`).join(''));
    fs.writeFileSync(path.join(proc, String(pid), 'task', String(pid), 'children'), '');
  };
  w.run = (argv, env = w.env()) => {
    const out = []; const errs = [];
    const exit = cli(['terminals', ...argv], { env, log: (s) => out.push(s), err: (s) => errs.push(s) });
    const text = out.join('\n');
    let json = null; try { json = JSON.parse(text); } catch { /* text mode */ }
    return { exit, text, json, stderr: errs.join('\n') };
  };
  return w;
}
const sess = (w, over = {}) => ({ id: 's1', status: 'running', harness: 'claude', cwd: w.ws, label: 'one', conversationId: 'conv-1', ...over });

test('KT1: every live session already has a terminal: nothing to do, no attach', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world({ sessions: [], tmux: { s1: { pane: 1 } } });
  w.write({ sessions: [sess(w)] });
  const r = w.run(['--fix', '--json']);
  assert.equal(r.exit, 0);
  assert.equal(r.json.command, 'agentistics.terminals');
  assert.equal(r.json.data.sessions.length, 1);
  assert.equal(r.json.data.sessions[0].terminal, true);
  assert.equal(w.attaches().length, 0);
});

test('KT1b: sessions on the `agentop` tmux socket are found from a plain terminal (no TMUX)', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world({ tmux: { s1: { pane: 1 } } });
  w.write({ sessions: [sess(w), sess(w, { id: 'gone' })], socket: 'agentop' });
  const r = w.run(['--json']);
  assert.deepEqual(r.json.data.sessions.map((s) => s.terminal), [true, false]);
});

test('KT2: a session without a terminal is attached once, with no shell, and reported attached', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  w.write({ sessions: [sess(w)] });
  const r = w.run(['--fix', '--json']);
  assert.equal(r.json.data.sessions[0].result, 'attached');
  assert.deepEqual(w.attaches(), [['agentop', 'session', 'attach', 's1']]);
  assert.equal(r.exit, 0);
});

test('KT3: without --fix it only reports: no attach call, the session shows terminal:false', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  w.write({ sessions: [sess(w)] });
  const r = w.run(['--json']);
  assert.equal(r.json.data.sessions[0].terminal, false);
  assert.equal(r.json.data.sessions[0].result, undefined);
  assert.equal(w.attaches().length, 0);
});

test('KT4: sessions outside an AIPEx workspace, and sessions not running, are ignored', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  w.write({ sessions: [sess(w, { id: 'out', cwd: w.outside }), sess(w, { id: 'dead', status: 'exited' }), sess(w, { id: 'in', harness: 'codex' })] });
  const r = w.run(['--fix', '--json']);
  assert.deepEqual(r.json.data.sessions.map((s) => s.id), ['in']);
  assert.deepEqual(w.attaches(), [['agentop', 'session', 'attach', 'in']]);
});

test('KT5: a failed attach is reported failed with its reason and does not stop the others', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  w.write({ sessions: [sess(w, { id: 'bad' }), sess(w, { id: 'good' })], attach: { bad: 'fail' } });
  const r = w.run(['--fix', '--json']);
  const by = Object.fromEntries(r.json.data.sessions.map((s) => [s.id, s]));
  assert.equal(by.bad.result, 'failed');
  assert.match(by.bad.reason, /exit 3|boom/);
  assert.equal(by.good.result, 'attached');
  assert.equal(r.exit, 4);
});

test('KT6: an attach that exits 0 but never creates the tmux session is failed (checked afterwards)', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  w.write({ sessions: [sess(w)], attach: { s1: 'ok-no-tmux' } });
  const r = w.run(['--fix', '--json']);
  assert.equal(r.json.data.sessions[0].result, 'failed');
  assert.match(r.json.data.sessions[0].reason, /terminal/i);
});

test('KT7: the same id is not attached again within 10 minutes (stamp), but is after', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  w.write({ sessions: [sess(w)], attach: { s1: 'ok-no-tmux' } });
  w.run(['--fix', '--json']);
  const again = w.run(['--fix', '--json']);
  assert.equal(again.json.data.sessions[0].result, 'skipped');
  assert.match(again.json.data.sessions[0].reason, /recent/);
  assert.equal(w.attaches().length, 1);
  const later = w.run(['--fix', '--json'], w.env({ AIPEX_NOW: '2026-12-11T14:11:00.000Z' }));
  assert.equal(later.json.data.sessions[0].result, 'failed');
  assert.equal(w.attaches().length, 2);
});

test('KT8: a busy lock means exit without attaching', { skip: skipWin(WHY_TMUX) }, async () => {
  const w = world();
  w.write({ sessions: [sess(w)] });
  const lock = userPath(w.env(), 'terminalsLock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, host: os.hostname(), at: NOW }) + '\n');
  const r = w.run(['--fix', '--json'], w.env({ AIPEX_TERMINALS_LOCK_TRIES: '2' }));
  assert.equal(r.exit, 0);
  assert.ok(r.json.warnings.some((x) => x.id === 'TERMINALS_BUSY'));
  assert.equal(w.attaches().length, 0);
});

test('KT9: account check: the conversation lives in another config dir than the pane env -> TERMINAL_ACCOUNT_MISMATCH', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  const dir = path.join(w.home, '.claude-x', 'projects', '-p'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'conv-1.jsonl'), '{}\n');
  fs.mkdirSync(path.join(w.home, '.claude', 'projects'), { recursive: true });
  w.write({ sessions: [sess(w)], panes: { s1: 4242 } });
  w.proc_(4242, { PATH: '/x' }); // no CLAUDE_CONFIG_DIR = the default ~/.claude, but the conversation is in ~/.claude-x
  const r = w.run(['--fix', '--json']);
  const m = r.json.warnings.find((x) => x.id === 'TERMINAL_ACCOUNT_MISMATCH');
  assert.ok(m, JSON.stringify(r.json.warnings));
  assert.equal(m.session, 's1');
  assert.equal(m.expected, path.join(w.home, '.claude-x'));
  assert.equal(m.actual, path.join(w.home, '.claude'));
  assert.equal(r.json.data.sessions[0].result, 'attached');
});

test('KT10: account check passes when the pane env names the right dir, and is unknown without /proc', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  const dir = path.join(w.home, '.claude-x', 'projects', '-p'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'conv-1.jsonl'), '{}\n');
  w.write({ sessions: [sess(w)], panes: { s1: 4242 } });
  w.proc_(4242, { CLAUDE_CONFIG_DIR: path.join(w.home, '.claude-x') });
  const ok = w.run(['--fix', '--json']);
  assert.equal(ok.json.warnings.some((x) => x.id === 'TERMINAL_ACCOUNT_MISMATCH'), false);
  assert.equal(ok.json.data.sessions[0].account, 'match');
  const w2 = world();
  fs.mkdirSync(path.join(w2.home, '.claude-x', 'projects', '-p'), { recursive: true });
  fs.writeFileSync(path.join(w2.home, '.claude-x', 'projects', '-p', 'conv-1.jsonl'), '{}\n');
  w2.write({ sessions: [sess(w2)], panes: { s1: 777 } }); // pid 777 has no fake /proc entry
  const un = w2.run(['--fix', '--json']);
  assert.equal(un.json.data.sessions[0].account, 'unknown');
});

test('KT11: --background returns 0 at once; the detached child attaches after the delay', { skip: skipWin(WHY_TMUX) }, async () => {
  const w = world();
  w.write({ sessions: [sess(w)] });
  const t0 = Date.now();
  const r = w.run(['--fix', '--background'], w.env({ AIPEX_TERMINALS_DELAY_MS: '300' }));
  assert.equal(r.exit, 0);
  assert.ok(Date.now() - t0 < 250, 'the parent must not wait for the delay');
  assert.equal(w.attaches().length, 0);
  for (let i = 0; i < 60 && w.attaches().length === 0; i++) await sleep(100);
  assert.deepEqual(w.attaches(), [['agentop', 'session', 'attach', 's1']]);
});

const HOOK = (w, env) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'agentistics.mjs'), 'terminals', '--fix', '--background', '--from-hook'],
  { cwd: w.ws, env, input: '{"hook_event_name":"SessionStart"}', encoding: 'utf8' });

test('KT12: the hook does nothing (no stdout, exit 0, no agentop call) without AGENTOP_MANAGED_ID', async () => {
  const w = world();
  w.write({ sessions: [sess(w)] });
  const r = HOOK(w, w.env({ AIPEX_TERMINALS_DELAY_MS: '0' }));
  assert.equal(r.status, 0); assert.equal(r.stdout, '');
  await sleep(600);
  assert.equal(w.calls().length, 0);
});

test('KT13: the hook with AGENTOP_MANAGED_ID attaches; agentistics.keepTerminals=false turns it off', { skip: skipWin(WHY_TMUX) }, async () => {
  const w = world();
  w.write({ sessions: [sess(w)] });
  const on = HOOK(w, w.env({ AGENTOP_MANAGED_ID: 's1', AIPEX_TERMINALS_DELAY_MS: '0' }));
  assert.equal(on.status, 0); assert.equal(on.stdout, '');
  for (let i = 0; i < 60 && w.attaches().length === 0; i++) await sleep(100);
  assert.equal(w.attaches().length, 1);
  const w2 = world();
  w2.write({ sessions: [sess(w2)] });
  const cfg = userPath(w2.env(), 'config');
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ agentistics: { keepTerminals: false } }));
  const off = HOOK(w2, w2.env({ AGENTOP_MANAGED_ID: 's1', AIPEX_TERMINALS_DELAY_MS: '0' }));
  assert.equal(off.status, 0); assert.equal(off.stdout, '');
  await sleep(600);
  assert.equal(w2.calls().length, 0);
});

test('KT14: hooks.json runs the terminals command on startup|resume, always exit 0 by design', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks.SessionStart;
  const e = hooks.find((h) => h.matcher === 'startup|resume');
  assert.ok(e);
  const args = e.hooks[0].args;
  assert.ok(args.some((a) => a.endsWith('agentistics.mjs')));
  for (const a of ['terminals', '--fix', '--background', '--from-hook']) assert.ok(args.includes(a), a);
});

test('KT15: doctor warns SESSION_NO_TERMINAL for a live AIPEx session without a terminal, read-only', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  w.write({ sessions: [sess(w)] });
  const out = [];
  const code = doctor(['--json'], { log: (s) => out.push(s), err: () => {}, env: w.env({ AIPEX_WORKSPACE: w.ws }) });
  const f = JSON.parse(out.join('\n')).data.findings.find((x) => x.id === 'SESSION_NO_TERMINAL');
  assert.ok(f);
  assert.equal(f.severity, 'warn');
  assert.match(f.message_en, /aipex agentistics terminals --fix/);
  assert.equal(code, 4);
  assert.equal(w.attaches().length, 0);
  // all with a terminal: no finding
  w.write({ sessions: [sess(w)], tmux: { s1: { pane: 1 } } });
  const out2 = [];
  doctor(['--json'], { log: (s) => out2.push(s), err: () => {}, env: w.env({ AIPEX_WORKSPACE: w.ws }) });
  assert.equal(JSON.parse(out2.join('\n')).data.findings.some((x) => x.id === 'SESSION_NO_TERMINAL'), false);
});

test('KT16: text output exists in the three languages', { skip: skipWin(WHY_TMUX) }, () => {
  for (const [lang, word] of [['en', 'terminal'], ['pt', 'terminal'], ['es', 'terminal']]) {
    const w = world();
    w.write({ sessions: [sess(w)] });
    const r = w.run([], w.env({ AIPEX_LANG: lang }));
    assert.equal(r.exit, 0);
    assert.ok(r.text.includes(word) && r.text.includes('s1'), `${lang}: ${r.text}`);
  }
  const en = world(); en.write({ sessions: [sess(en)] });
  const pt = world(); pt.write({ sessions: [sess(pt)] });
  assert.notEqual(en.run([], en.env({ AIPEX_LANG: 'en' })).text, pt.run([], pt.env({ AIPEX_LANG: 'pt' })).text);
});

test('KT17: an id that is not [A-Za-z0-9_-]{1,64} or starts with - never reaches tmux or attach: skipped (invalid id)', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  w.write({ sessions: [sess(w, { id: '--x' }), sess(w, { id: 'a;b' }), sess(w, { id: 'ok1' })] });
  const r = w.run(['--fix', '--json']);
  const by = Object.fromEntries(r.json.data.sessions.map((s) => [s.id, s]));
  for (const bad of ['--x', 'a;b']) { assert.equal(by[bad].result, 'skipped'); assert.equal(by[bad].reason, 'invalid id'); }
  assert.equal(by.ok1.result, 'attached');
  assert.equal(w.calls().filter((c) => c[0] !== 'agentop' || c[1] !== 'session' || c[2] === 'attach').some((c) => c.some((a) => /--x|a;b/.test(a))), false);
  assert.deepEqual(w.attaches(), [['agentop', 'session', 'attach', 'ok1']]);
  const d = world();
  d.write({ sessions: [sess(d, { id: '--x' })] });
  const out = [];
  doctor(['--json'], { log: (x) => out.push(x), err: () => {}, env: d.env({ AIPEX_WORKSPACE: d.ws }) });
  assert.equal(JSON.parse(out.join('\n')).data.findings.some((x) => x.id === 'SESSION_NO_TERMINAL'), false);
  assert.equal(d.calls().filter((c) => c[0] === 'tmux').length, 0);
});

test('KT18: tmux targets are exact (=agentop-<id>): only agentop-abcdef exists, live session abc counts as without terminal', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  w.write({ sessions: [sess(w, { id: 'abc' })], tmux: { abcdef: { pane: 1 } }, attach: { abc: 'fail' } });
  const r = w.run(['--json']);
  assert.equal(r.json.data.sessions[0].terminal, false);
  const tc = w.calls().filter((c) => c[0] === 'tmux');
  assert.ok(tc.length > 0);
  for (const c of tc) assert.equal(c[c.indexOf('-t') + 1], '=agentop-abc');
});

test('KT-pipe: a session list over 64 KiB is read whole (the probe reads a temp file, not a pipe) and leaves nothing behind', { skip: skipWin(WHY_TMUX) }, () => {
  const w = world();
  const many = Array.from({ length: 1500 }, (_, i) => sess(w, { id: `x${i}`, status: 'exited', label: 'padding '.repeat(4) }));
  w.write({ sessions: [...many, sess(w, { id: 'last' })] });
  assert.ok(JSON.stringify({ sessions: many }).length > 65536);
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'kt-tmp-'));
  const before = fs.readdirSync(tmp);
  const env = w.env({ TMPDIR: tmp, TEMP: tmp, TMP: tmp });
  const r = w.run(['--fix', '--json'], env);
  assert.deepEqual(r.json.data.sessions.map((x) => x.id), ['last']);
  assert.deepEqual(w.attaches(), [['agentop', 'session', 'attach', 'last']]);
  assert.deepEqual(fs.readdirSync(tmp), before);
});
