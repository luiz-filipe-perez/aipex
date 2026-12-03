// Spec 012 §4.3: terminal-only, hashed, single-use approval tokens in state/approvals.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setup } from './config-fixture.mjs';
import { issueApproval, consumeApproval, checkApproval } from '../scripts/lib/approvals.mjs';
import { openTerminal } from '../scripts/lib/safe-fs.mjs';
import { userPath } from '../scripts/lib/paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-11-24T10:00:00Z');
const T = { NODE_TEST_CONTEXT: 'child-v8' }; // the test signal (spec 012 §4.3): without it the fixed clock is ignored

/** A fake terminal that keeps what was written to it. */
function tty() {
  const seen = [];
  const terminal = () => (text) => seen.push(text);
  return { seen, terminal, token: () => /AIPEX_HUMAN_APPROVAL=(\S+)/.exec(seen.join(''))[1] };
}

/** Runs `fn` while recording anything written to stdout or stderr. */
function captureStd(fn) {
  const out = [];
  const keep = [process.stdout.write, process.stderr.write];
  process.stdout.write = process.stderr.write = (s) => { out.push(String(s)); return true; };
  try { return { result: fn(), out: out.join('') }; } finally { [process.stdout.write, process.stderr.write] = keep; }
}

test('the token goes only to the terminal; the store keeps its hash, change id, 15-minute expiry and used flag', () => {
  const s = setup(); s.env = { ...s.env, ...T };
  const t = tty();
  const { result, out } = captureStd(() => issueApproval('ch-0042', { env: s.env, now: NOW, terminal: t.terminal }));
  const token = t.token();
  assert.equal(out, '', 'nothing on stdout or stderr');
  assert.deepEqual(result, { ok: true, changeId: 'ch-0042', expiresAt: '2026-11-24T10:15:00.000Z' });
  assert.doesNotMatch(JSON.stringify(result), new RegExp(token));
  const raw = fs.readFileSync(userPath(s.env, 'approvals'), 'utf8');
  assert.doesNotMatch(raw, new RegExp(token));
  const stored = JSON.parse(raw).tokens;
  assert.deepEqual(stored, [{ hash: crypto.createHash('sha256').update(token).digest('hex'), changeId: 'ch-0042', bind: crypto.createHash('sha256').update('').digest('hex'), expiresAt: '2026-11-24T10:15:00.000Z', used: false }]);
  if (process.platform !== 'win32') assert.equal(fs.statSync(userPath(s.env, 'approvals')).mode & 0o777, 0o600);
});

test('a token is single use, bound to its change id, and refused after expiry', () => {
  const s = setup(); s.env = { ...s.env, ...T };
  const opts = { env: s.env, now: NOW };
  const a = tty();
  issueApproval('ch-1', { ...opts, terminal: a.terminal });
  assert.equal(consumeApproval('ch-2', a.token(), opts), false, 'another change');
  assert.equal(consumeApproval('ch-1', 'guess', opts), false, 'wrong token');
  assert.equal(consumeApproval('ch-1', a.token(), opts), true);
  assert.equal(consumeApproval('ch-1', a.token(), opts), false, 'reuse');
  const b = tty();
  issueApproval('ch-3', { ...opts, terminal: b.terminal });
  assert.equal(consumeApproval('ch-3', b.token(), { env: s.env, now: NOW + 15 * 60 * 1000 }), false, 'expired');
});

test('with no terminal nothing is issued and nothing is stored', () => {
  const s = setup();
  const { result, out } = captureStd(() => issueApproval('ch-1', { env: s.env, now: NOW, terminal: () => null }));
  assert.deepEqual(result, { ok: false, id: 'NO_TERMINAL' });
  assert.equal(out, '');
  assert.equal(fs.existsSync(userPath(s.env, 'approvals')), false);
  const t = openTerminal();
  assert.ok(t === null || typeof t === 'function');
});

test('no token or token hash ever appears in config show --json output', () => {
  const s = setup();
  const t = tty();
  issueApproval('ch-9', { env: s.env, now: NOW, terminal: t.terminal });
  const hash = JSON.parse(fs.readFileSync(userPath(s.env, 'approvals'), 'utf8')).tokens[0].hash;
  const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), 'config', 'show', '--effective', '--json'],
    { env: { PATH: process.env.PATH, ...s.env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const secret of [t.token(), hash, 'ch-9']) assert.ok(!(r.stdout + r.stderr).includes(secret));
});

test('without the test signal AIPEX_NOW and now do not revive an expired token (real clock)', () => {
  const s = setup();
  const env = { ...s.env, ...T };
  const t = tty();
  const past = Date.now() - 3 * 3600 * 1000;
  issueApproval('ch-5', { env, now: past, terminal: t.terminal });
  const real = { ...s.env }; delete real.NODE_TEST_CONTEXT; // a process outside the test runner
  assert.equal(consumeApproval('ch-5', t.token(), { env: { ...real, AIPEX_NOW: new Date(past).toISOString() }, now: past }), false, 'expired in real time, clock set back');
  assert.equal(checkApproval('ch-5', t.token(), { env: real, now: past }), false);
  assert.equal(consumeApproval('ch-5', t.token(), { env, now: past }), true, 'with the test signal the fixed clock holds');
});

test('a token holds only for the file hash it was issued with', () => {
  const s = setup();
  const env = { ...s.env, ...T };
  const t = tty();
  issueApproval('ch-6', { env, now: NOW, terminal: t.terminal, bind: 'policy:aaa' });
  assert.equal(checkApproval('ch-6', t.token(), { env, now: NOW, bind: 'policy:bbb' }), false);
  assert.equal(consumeApproval('ch-6', t.token(), { env, now: NOW, bind: 'policy:bbb' }), false);
  assert.equal(consumeApproval('ch-6', t.token(), { env, now: NOW }), false, 'unbound caller');
  assert.equal(consumeApproval('ch-6', t.token(), { env, now: NOW, bind: 'policy:aaa' }), true);
});

test('N11: an unwritable token store gives { ok:false, id:"APPROVAL_STORE" }: no token written to the terminal, nothing thrown', () => {
  const s = setup(); s.env = { ...s.env, ...T };
  fs.mkdirSync(userPath(s.env, 'approvals'), { recursive: true }); // a directory where the file should be
  const t = tty();
  assert.deepEqual(issueApproval('ch-7', { env: s.env, now: NOW, terminal: t.terminal }), { ok: false, id: 'APPROVAL_STORE' });
  assert.deepEqual(t.seen, []);
});
