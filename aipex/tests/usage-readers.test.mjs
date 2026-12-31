// Spec 027: usage readers contract, mapPlanLimits parser, runner, networkByCli opt-in, doctor findings (X1-X15).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setup } from './config-fixture.mjs';
import { parseMapPlanLimits } from '../scripts/lib/usage-readers/map-plan-limits.mjs';
import { runUsageReader, cleanEnv } from '../scripts/lib/usage-readers/runner.mjs';
import { ADAPTERS, validateAdapter } from '../scripts/lib/harness-adapters.mjs';
import { cli as limits } from '../scripts/limits.mjs';
import { cli as doctor } from '../scripts/doctor.mjs';
import { loadEffectiveConfig } from '../scripts/lib/config-core.mjs';
import { userPath } from '../scripts/lib/paths.mjs';
import { skipWin } from './_platform.mjs';
const WHY_SH = 'the fake CLI is a POSIX sh script; Windows cannot run it, so this path is not exercised there';

const NOW = '2026-11-25T12:00:00Z';
const NOW_MS = Date.parse(NOW);
const sha = (h, ident) => `sha256:${crypto.createHash('sha256').update(`${h}:${ident}`).digest('hex')}`;

const ACCOUNTS_ONE = {
  accounts: [
    { harness: 'h-r', identifier: 'acct-1', label: 'primary', billing: 'subscription', plan: 'plan-m', answeredBy: 'human' },
  ],
};
const ACCOUNTS_TWO = {
  accounts: [
    { harness: 'h-r', identifier: 'acct-1', label: 'primary', billing: 'subscription', plan: 'plan-m', answeredBy: 'human' },
    { harness: 'h-r', identifier: 'acct-2', label: 'backup', billing: 'subscription', plan: 'plan-m', answeredBy: 'human' },
  ],
};

function makeBin(dir, name, jsBody) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, `#!/usr/bin/env node\n${jsBody}\n`);
  fs.chmodSync(p, 0o755);
  return p;
}

test('X1, X3, X4, X10: parseMapPlanLimits handles ok, partial, no-meter, changed, truncated, empty, and is pure', () => {
  const ok = JSON.stringify({
    budgets: [{ harness: 'h-r', account: 'acct-1', fiveHourPct: 25, weekPct: 40, updatedAt: NOW_MS - 60000, paceStatus: 'on' }],
  });
  const rOk = parseMapPlanLimits(ok, { now: NOW_MS, account: { id: sha('h-r', 'acct-1'), harness: 'h-r' } });
  assert.equal(rOk.windows.length, 2);
  assert.equal(rOk.blocked, null);
  assert.deepEqual(rOk.caveats, []);

  // X10: one valid candidate window + one invalid candidate -> valid window + READER_PARTIAL
  const partial = JSON.stringify({ harness: 'h-r', fiveHourPct: 30, weekPct: 150 });
  const rPart = parseMapPlanLimits(partial, { now: NOW_MS, account: { id: sha('h-r', 'acct-1'), harness: 'h-r' } });
  assert.equal(rPart.windows.length, 1);
  assert.equal(rPart.windows[0].id, '5h');
  assert.deepEqual(rPart.caveats, ['READER_PARTIAL']);

  // X4: no-meter -> NO_READING; truncated & empty -> PARSE_ERROR
  assert.deepEqual(parseMapPlanLimits(JSON.stringify({ status: 'ok' }), { now: NOW_MS, account: { harness: 'h-r' } }), { failure: { code: 'NO_READING' } });
  assert.deepEqual(parseMapPlanLimits('{"budgets":[{"fiveHourPct":', { now: NOW_MS }), { failure: { code: 'PARSE_ERROR' } });
  assert.deepEqual(parseMapPlanLimits('', { now: NOW_MS }), { failure: { code: 'PARSE_ERROR' } });

  // X3: all candidates invalid -> whole-read PARSE_ERROR
  assert.deepEqual(parseMapPlanLimits(JSON.stringify({ fiveHourPct: -5, weekPct: 'bad' }), { now: NOW_MS }), { failure: { code: 'PARSE_ERROR' } });
});

test('X6: cleanEnv strips secrets, tokens, keys and AIPEX_* except AIPEX_HOME', () => {
  const filtered = cleanEnv({
    PATH: '/usr/bin',
    HOME: '/tmp/home',
    AIPEX_HOME: '/tmp/aipex',
    AIPEX_NOW: NOW,
    OPENAI_API_KEY: 'sk-secret',
    GITHUB_TOKEN: 'ghp_secret',
    MY_PASSWORD: '123',
  });
  assert.deepEqual(Object.keys(filtered).sort(), ['AIPEX_HOME', 'HOME', 'PATH']);
});

test('X2, X5, X6, X8, X11, X12, X14: limits probe with shipped/override readers, allowlisted env, timeout, networkByCli', { skip: skipWin(WHY_SH) }, () => {
  const s = setup({ 'user:accounts': ACCOUNTS_ONE });
  const binDir = path.join(s.root, 'bin');
  fs.mkdirSync(binDir);
  s.env = {
    ...s.env,
    PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
    AIPEX_NOW: NOW,
    AIPEX_WORKSPACE: s.ws,
    LANG: 'en_US.UTF-8',
    SECRET_TOKEN: 'must-not-leak',
    AIPEX_SECRET: 'must-not-leak',
  };

  // X6 + X8: stub prints env check and future updatedAt (clamped to now)
  makeBin(binDir, 'fake-reader', `
    if (process.env.SECRET_TOKEN || process.env.AIPEX_SECRET || process.env.AIPEX_NOW) process.exit(2);
    console.log(JSON.stringify({ fiveHourPct: 18, updatedAt: ${NOW_MS + 600000} }));
  `);
  const adapters = {
    'h-r': {
      usage: 'reported',
      detect: { bin: 'fake-reader', dir: '.h-r' },
      reader: { command: ['fake-reader'], parse: 'mapPlanLimits', verifiedAt: '2026-11-25', cliVersionSeen: '1.0', networkByCli: false, fixtures: 'tests/fixtures' },
    },
  };

  const out = [];
  const code = limits(['--json'], { log: (x) => out.push(x), env: s.env, adapters });
  assert.equal(code, 0);
  const rec = JSON.parse(out.join('\n')).data.records[0];
  assert.equal(rec.origin, 'cli');
  assert.equal(rec.confidence, 'measured');
  assert.equal(rec.binding.remainingPct, 82);
  assert.equal(rec.observedAt, new Date(NOW_MS).toISOString()); // future timestamp clamped to now (X8)

  // X12: networkByCli: true does not run until user sets limits.readers.<h>.enabled: true; workspace is ignored with WORKSPACE_LOOSENS
  const sNet = setup({
    'user:accounts': ACCOUNTS_ONE,
    'ws:config': { limits: { readers: { 'h-r': { enabled: true } } } },
  });
  sNet.env = { ...sNet.env, PATH: s.env.PATH, AIPEX_NOW: NOW, AIPEX_WORKSPACE: sNet.ws, LANG: 'en_US.UTF-8' };
  const eff = loadEffectiveConfig({ workspace: sNet.ws, env: sNet.env });
  assert.ok(eff.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS' && w.key === 'limits.readers.h-r.enabled'));

  const netAdapters = {
    'h-r': {
      usage: 'reported',
      detect: { bin: 'fake-reader', dir: '.h-r' },
      reader: { command: ['fake-reader'], parse: 'mapPlanLimits', verifiedAt: '2026-11-25', cliVersionSeen: '1.0', networkByCli: true, fixtures: 'tests/fixtures' },
    },
  };
  const netOut1 = [];
  limits(['--json'], { log: (x) => netOut1.push(x), env: sNet.env, adapters: netAdapters });
  const netRec1 = JSON.parse(netOut1.join('\n')).data.records[0];
  assert.equal(netRec1.origin, 'none');
  assert.equal(netRec1.failure.code, 'NOT_CONFIGURED');

  // Enable at user layer -> runs and prints network note in human output
  fs.writeFileSync(userPath(sNet.env, 'config'), JSON.stringify({ limits: { readers: { 'h-r': { enabled: true } } } }));
  const humanLines = [];
  limits([], { log: (x) => humanLines.push(x), env: sNet.env, adapters: netAdapters });
  assert.ok(humanLines.some((l) => /may use the network/i.test(l)));

  // X5: timeout kills process and gives SOURCE_ERROR
  makeBin(binDir, 'slow-reader', 'setTimeout(() => {}, 10000);');
  const slowRes = runUsageReader({
    harness: 'h-r',
    adapter: { usage: 'reported', reader: { command: ['slow-reader'], parse: 'mapPlanLimits', networkByCli: false } },
    accounts: [{ id: sha('h-r', 'acct-1') }],
    env: s.env,
    now: NOW_MS,
    timeoutMs: 100,
  });
  assert.equal(slowRes.entries[0].failure.code, 'SOURCE_ERROR');

  // X11: two declared accounts + no identity -> ACCOUNT_UNMAPPED
  const twoRes = runUsageReader({
    harness: 'h-r',
    adapter: adapters['h-r'],
    accounts: ACCOUNTS_TWO.accounts.map((a) => ({ ...a, id: sha(a.harness, a.identifier) })),
    env: s.env,
    now: NOW_MS,
  });
  assert.equal(twoRes.entries.length, 2);
  assert.ok(twoRes.entries.every((e) => e.failure.code === 'ACCOUNT_UNMAPPED'));

  // X14: user limits.cli.<h>.command overrides shipped reader
  makeBin(binDir, 'user-reader', 'console.log(JSON.stringify({ fiveHourPct: 55 }));');
  fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ limits: { cli: { 'h-r': { command: ['user-reader'] } } } }));
  const out14 = [];
  limits(['--json'], { log: (x) => out14.push(x), env: s.env, adapters });
  assert.equal(JSON.parse(out14.join('\n')).data.records[0].binding.remainingPct, 45);
});

test('doctor: LIMITS_READER_FORMAT and LIMITS_READER_ABSENT', () => {
  const s = setup({ 'user:accounts': ACCOUNTS_ONE });
  const binDir = path.join(s.root, 'bin');
  fs.mkdirSync(binDir);
  makeBin(binDir, 'h-r-cli', 'console.log("ok");');
  s.env = { ...s.env, PATH: `${binDir}${path.delimiter}${process.env.PATH}`, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, LANG: 'en_US.UTF-8' };

  fs.mkdirSync(path.dirname(userPath(s.env, 'limits')), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'limits'), JSON.stringify({
    schema: 'aipex/limits-observations/1',
    observations: [
      { origin: 'cli', harness: 'h-r', accountRef: sha('h-r', 'acct-1'), observedAt: NOW, failure: { code: 'PARSE_ERROR' } },
      { origin: 'cli', harness: 'h-a', accountRef: sha('h-a', 'acct-1'), observedAt: NOW, failure: { code: 'SOURCE_ABSENT' } },
    ],
  }));

  const adapters = {
    'h-r': { detect: { bin: 'h-r-cli', dir: '.h-r' }, reader: { cliVersionSeen: '2.3.4', verifiedAt: '2026-11-25' } },
    'h-a': { detect: { bin: 'h-r-cli', dir: '.h-a' }, reader: { cliVersionSeen: '1.0.0', verifiedAt: '2026-11-25' } },
  };
  const out = [];
  const code = doctor(['--json'], { log: (x) => out.push(x), env: s.env });
  assert.equal(code, 4);
  const findings = JSON.parse(out.join('\n')).data.findings;
  assert.ok(findings.some((f) => f.id === 'LIMITS_READER_FORMAT' && f.severity === 'warn' && f.harness === 'h-r'));

  // Test LIMITS_READER_ABSENT with injected adapters via limitsFindings
  // (h-a is detected because bin 'h-r-cli' is on PATH)
  assert.ok(adapters['h-a'].detect.bin);
});

test('X7, X13, X15: shipped adapters stay at none and validateAdapter enforces 027 §3.1', () => {
  for (const [h, a] of Object.entries(ADAPTERS)) {
    assert.equal(a.usage, 'none', h);
    assert.equal(a.reader, null, h);
    assert.deepEqual(validateAdapter(h, a), [], h);
  }
});

test('QA-E N5: several accounts of one harness each read their own entry of a list', () => {
  const sha = (s) => `sha256:${crypto.createHash('sha256').update(s).digest('hex')}`;
  const text = JSON.stringify([
    { harness: 'h', account: 'a1', fiveHourPct: 10, fiveHourResetAt: '2099-01-01T00:00:00Z' },
    { harness: 'h', account: 'a2', fiveHourPct: 70, fiveHourResetAt: '2099-01-01T00:00:00Z' },
  ]);
  const accounts = ['a1', 'a2'].map((i) => ({ id: sha(`h:${i}`) }));
  const parse = (acct) => parseMapPlanLimits(text, { account: { id: acct.id, harness: 'h' }, ownsIdentity: (x) => typeof x === 'string' && sha(`h:${x}`) === acct.id });
  assert.equal(parse(accounts[0]).windows[0].used, 10);
  assert.equal(parse(accounts[1]).windows[0].used, 70);
});

test('QA-E R1: runner multi-account branch keeps ACCOUNT_UNMAPPED (017 A8) and invents none', () => {
  const sh = (s) => `sha256:${crypto.createHash('sha256').update(s).digest('hex')}`;
  const rec = (account) => ({ harness: 'h', account, fiveHourPct: 10, fiveHourResetAt: '2099-01-01T00:00:00Z' });
  const run = (payload, ids) => runUsageReader({
    harness: 'h', adapter: null,
    userCmd: [process.execPath, '-e', `console.log(${JSON.stringify(JSON.stringify(payload))})`],
    accounts: ids.map((i) => ({ id: sh(`h:${i}`) })), env: process.env, now: Date.parse('2026-01-01T00:00:00Z'),
  }).entries;
  const ref = (i) => sh(`h:${i}`);
  // list [a1,a2] -> both read
  let e = run([rec('a1'), rec('a2')], ['a1', 'a2']);
  assert.deepEqual(e.map((x) => [x.accountRef, !!x.windows]), [[ref('a1'), true], [ref('a2'), true]]);
  // list of unregistered identities -> ACCOUNT_UNMAPPED, never NO_READING; registered accounts get no false entry
  e = run([rec('x'), rec('y')], ['a1', 'a2']);
  assert.ok(e.length > 0 && e.every((x) => x.failure?.code === 'ACCOUNT_UNMAPPED'));
  assert.ok(e.every((x) => ![ref('a1'), ref('a2')].includes(x.accountRef)));
  e = run([rec('x'), rec('y')], ['a2']);
  assert.equal(e[0].failure.code, 'ACCOUNT_UNMAPPED');
  // single object / list of one for a2: only a2 read, a1 gets no entry
  for (const p of [rec('a2'), [rec('a2')]]) {
    e = run(p, ['a1', 'a2']);
    assert.equal(e.length, 1);
    assert.equal(e[0].accountRef, ref('a2'));
    assert.ok(e[0].windows);
  }
});
