// Spec 024 `aipex status` tests (ST1 to ST18). Invented accounts (h-a, h-b, h-c), sessions (s-aaa, s-bbb), workspace ws-test.
// Fixed clock AIPEX_NOW=2026-11-24T14:00:00Z, isolated HOME/AIPEX_HOME/workspace, fake agentop on PATH.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cli as statusCli } from '../scripts/status.mjs';
import { cli as limitsCli } from '../scripts/limits.mjs';
import { cli as cortexCli } from '../scripts/cortex.mjs';
import { cli as migrateCli } from '../scripts/migrate.mjs';
import { setup } from './config-fixture.mjs';
import { isolatedEnv, fakeAgentop } from './fixtures/agentistics/env.mjs';
import { accountId } from '../scripts/lib/onboard-core.mjs';
import { userPath, wsPath, aipeDir, legacyWsDir } from '../scripts/lib/paths.mjs';
import { makeDirGuarded, writeGuarded } from '../scripts/lib/safe-fs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-11-24T14:00:00.000Z';
const ID_A = accountId('h-a', null);
const ID_B = accountId('h-b', null);
const ID_C = accountId('h-c', null);

const CATALOG = {
  schema: 'aipex/catalog/1',
  harnesses: {
    'h-a': { launch: { command: ['h-a', '-p'], model: ['--model', '{model}'], effort: { how: 'flag', flag: '--effort' } } },
    'h-b': { launch: { command: ['h-b', '-p'], model: ['--model', '{model}'], effort: { how: 'flag', flag: '--effort' } } },
    'h-c': { launch: { command: ['h-c', '-p'], model: ['--model', '{model}'], effort: { how: 'flag', flag: '--effort' } } },
  },
  rungs: [
    { id: 'h-a-fast', harness: 'h-a', model: 'm-fast', class: 'fast', bucket: 'fast', gate: 'auto', efforts: ['low', 'medium'], price: { in: 1, out: 2, unit: 'mtok' } },
    { id: 'h-a-std', harness: 'h-a', model: 'm-std', class: 'standard', bucket: 'std', gate: 'auto', efforts: ['low', 'medium', 'high'], price: { in: 3, out: 6, unit: 'mtok' } },
    { id: 'h-a-rsn', harness: 'h-a', model: 'm-rsn', class: 'reasoning', bucket: 'rsn', gate: 'auto', efforts: ['medium', 'high'], price: { in: 5, out: 10, unit: 'mtok' } },
    { id: 'h-a-frt', harness: 'h-a', model: 'm-frt', class: 'frontier', bucket: 'frt', gate: 'ask', efforts: ['high'], price: { in: 15, out: 30, unit: 'mtok' } },
  ],
};

const ACCOUNTS = {
  accounts: [
    { id: ID_A, harness: 'h-a', label: 'personal plan', billing: 'subscription', plan: 'plan-m', answeredBy: 'human', answeredAt: '2026-11-24T10:00:00Z' },
    { id: ID_B, harness: 'h-b', label: 'team credits', billing: 'api-company', pool: true, answeredBy: 'human', answeredAt: '2026-11-24T10:00:00Z' },
    { id: ID_C, harness: 'h-c', label: 'free tier', billing: 'free', answeredBy: 'human', answeredAt: '2026-11-24T10:00:00Z' },
  ],
};

const LIMITS_OK = {
  schema: 'aipex/limits/1',
  observations: [
    {
      origin: 'cli', harness: 'h-a', accountRef: ID_A, observedAt: '2026-11-24T13:53:00Z', confidence: 'measured', blocked: false,
      windows: [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used: 62, cap: 100, usedPct: 62, remainingPct: 38, resetAt: '2026-11-24T16:00:00Z', pace: 'on' }],
    },
    {
      origin: 'cli', harness: 'h-c', accountRef: ID_C, observedAt: '2026-11-24T13:55:00Z', confidence: 'measured', blocked: false,
      windows: [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used: 10, cap: 100, usedPct: 10, remainingPct: 90, resetAt: '2026-11-24T16:00:00Z', pace: 'on' }],
    },
  ],
};

function fullWorld({ extraFiles = {}, limits = LIMITS_OK, withLedger = true, withRole = true, withLayout = true, mode = 'auto' } = {}) {
  const files = {
    'user:catalog': CATALOG,
    'user:accounts': ACCOUNTS,
    'user:policy': { preset: 'moderate', profile: 'balanced', caps: { parallel: { max: 3 } }, mix: { 'h-a': { window: 'day', measure: 'cost', targets: { fast: 50, std: 50 }, tolerance: 20 } } },
    'user:config': { agentistics: { mode } },
    ...(limits ? { 'user:limits': limits } : {}),
    ...(withLayout ? { 'user:layout': { schema: 'aipex/layout/1', layout: 1 }, 'ws:layout': { schema: 'aipex/layout/1', layout: 1 } } : {}),
    ...extraFiles,
  };
  const s = setup(files);
  if (withRole) {
    writeGuarded(path.join(wsPath(s.ws, 'roles'), 's-aaa.json'), JSON.stringify({ id: 's-aaa', role: 'leader', product: 'ws-test', front: 'Front A', task: 't-91', since: '2026-11-24T09:12:00Z' }), [s.ws]);
  }
  if (withLedger) {
    const lines = [
      { t: 'decision', id: 'd-1', at: '2026-11-24T13:00:00Z', kind: 'mechanical', class: 'fast', harness: 'h-a', account: ID_A, rung: 'h-a-fast', model: 'm-fast' },
      { t: 'outcome', id: 'd-1', at: '2026-11-24T13:10:00Z', tokens: 1000, cost: 0.01, result: 'ok' },
      { t: 'cortex.open', id: 'c-1', caller: 's-aaa', at: '2026-11-24T13:30:00Z', account: ID_A, budget: 50000 },
    ];
    writeGuarded(wsPath(s.ws, 'ledger'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n', [s.ws]);
  }
  const env = { ...isolatedEnv(), ...s.env, AIPEX_WORKSPACE: s.ws, AIPEX_NOW: NOW, AIPEX_LANG: 'en', AIPEX_SESSION_ID: 's-aaa' };
  return { ...s, env };
}

function run(argv, env, opts = {}) {
  const out = [];
  const errs = [];
  const code = statusCli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env, ...opts });
  return { code, out, errs, text: out.join('\n'), errText: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}

test('ST1 & ST16: --json returns 012 envelope with schema aipex/status/1 and all 8 sections; --quiet prints 1 line', () => {
  const s = fullWorld();
  const r = run(['--json', '--no-probe'], s.env);
  assert.equal(r.code, 0, r.errText);
  assert.equal(r.errText, '');
  const body = r.json();
  assert.equal(body.ok, true);
  assert.equal(body.command, 'status');
  assert.equal(body.schemaVersion, 1);
  assert.equal(body.needsApproval, null);
  assert.equal(body.data.schema, 'aipex/status/1');
  assert.equal(body.data.now, NOW);
  for (const k of ['role', 'config', 'limits', 'router', 'cortex', 'layout', 'doctor', 'agentistics']) {
    assert.ok(body.data[k] && typeof body.data[k].state === 'string', `missing section ${k}`);
  }
  assert.match(body.data.config.fingerprint, /^sha256:[0-9a-f]{8}$/);

  const q = run(['--quiet', '--no-probe'], s.env, { tty: true });
  assert.equal(q.code, 0);
  assert.equal(q.out.length, 1);
  assert.match(q.out[0], /^Status: /);
});

test('ST2: human output <= 15 lines in fixed order (en and pt), no ST_* id leaks', () => {
  const s = fullWorld();
  const en = run(['--no-probe'], s.env);
  assert.equal(en.code, 0);
  assert.ok(en.out.length <= 15, `expected <= 15 lines, got ${en.out.length}`);
  const prefixes = en.out.map((l) => l.split(':')[0]);
  assert.deepEqual(prefixes.slice(0, 3), ['Status', 'Role', 'Config']);
  assert.ok(prefixes.includes('Limits') && prefixes.includes('Router') && prefixes.includes('Cortex') && prefixes.includes('Layout') && prefixes.includes('Doctor') && prefixes.includes('Agentistics'));
  assert.doesNotMatch(en.text, /\bST_[A-Z0-9_]+\b/);

  const pt = run(['--no-probe'], { ...s.env, AIPEX_LANG: 'pt' });
  assert.equal(pt.code, 0);
  assert.ok(pt.out.length <= 15);
  assert.match(pt.out[0], /^Estado: /);
  assert.ok(pt.out.some((l) => l.startsWith('Papel: ')));
  assert.ok(pt.out.some((l) => l.startsWith('Roteador: ')));
  assert.doesNotMatch(pt.text, /\bST_[A-Z0-9_]+\b/);
  assert.doesNotMatch(pt.text, / of |, since |, task | on /);
  assert.match(pt.text, / de |, desde |, tarefa /);
});

test('ST3: read-only when hints are not printed — tree and mtimes identical before and after', () => {
  const s = fullWorld();
  const snap = (dir) => {
    const res = {};
    const walk = (d) => {
      for (const n of fs.readdirSync(d).sort()) {
        const p = path.join(d, n);
        const st = fs.lstatSync(p);
        res[p] = st.isDirectory() ? 'dir' : st.mtimeMs;
        if (st.isDirectory()) walk(p);
      }
    };
    walk(dir);
    return res;
  };
  const beforeWs = snap(s.ws);
  const beforeHome = snap(s.env.AIPEX_HOME);
  const r = run(['--no-probe'], s.env, { tty: false });
  assert.equal(r.code, 0);
  assert.deepEqual(snap(s.ws), beforeWs);
  assert.deepEqual(snap(s.env.AIPEX_HOME), beforeHome);
});

test('ST4: outside a workspace with a user config, exit 0; workspace sections absent, user sections show', () => {
  const s = fullWorld({ withLedger: false, withRole: false });
  const emptyDir = fs.mkdtempSync(path.join(path.dirname(s.ws), 'no-ws-'));
  const env = { ...s.env };
  delete env.AIPEX_WORKSPACE;
  const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), 'status', '--json', '--no-probe'], { cwd: emptyDir, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout).data;
  assert.equal(d.role.state, 'absent');
  assert.equal(d.cortex.state, 'absent');
  assert.equal(d.config.state, 'ok');
  assert.equal(d.limits.state, 'ok');
});

test('ST5, ST6, ST7, ST8: agentistics detection, mode off, --no-probe, and probe timeout', () => {
  // ST5: no agentop on PATH: auto -> no warning; on -> AGENTISTICS_UNAVAILABLE
  const sAuto = fullWorld({ mode: 'auto' });
  const rAuto = run(['--json'], sAuto.env);
  assert.equal(rAuto.code, 0);
  assert.equal(rAuto.json().data.agentistics.detected, false);
  assert.equal(rAuto.json().warnings.length, 0);

  const sOn = fullWorld({ mode: 'on' });
  const rOn = run(['--json'], sOn.env);
  assert.equal(rOn.code, 0);
  assert.equal(rOn.json().data.agentistics.detected, false);
  assert.equal(rOn.json().warnings[0].id, 'AGENTISTICS_UNAVAILABLE');

  // ST6: mode off never spawns agentop
  const fake = fakeAgentop({ sessions: [{ id: 's-aaa', status: 'running' }] });
  const sOff = fullWorld({ mode: 'off' });
  const rOff = run(['--json'], fake.env(sOff.env));
  assert.equal(rOff.code, 0);
  assert.equal(rOff.json().data.agentistics.state, 'absent');
  assert.equal(fake.calls().length, 0);

  // ST7: --no-probe spawns 0 subprocesses and liveFronts.basis is registry
  const sAuto2 = fullWorld({ mode: 'auto' });
  const rNoProbe = run(['--json', '--no-probe'], fake.env(sAuto2.env));
  assert.equal(rNoProbe.code, 0);
  assert.equal(fake.calls().length, 0);
  assert.equal(rNoProbe.json().data.router.liveFronts.basis, 'registry');
  assert.equal(rNoProbe.json().data.agentistics.signals.S2, 'skipped');
  assert.equal(rNoProbe.json().data.agentistics.liveSessions, 'unknown');

  // ST8: hanging probe is cut at timeout, returns liveSessions unknown, exit 0
  const slow = fakeAgentop({ sessions: [{ id: 's-aaa', status: 'running' }], sleepMs: 400 });
  const rSlow = run(['--json'], slow.env(sAuto2.env), { timeoutMs: 50 });
  assert.equal(rSlow.code, 0);
  assert.equal(rSlow.json().data.agentistics.liveSessions, 'unknown');
});

test('ST9: routerStatus called exactly once; status.mjs contains no direct band/ledgerSummary or brake arithmetic', () => {
  const s = fullWorld();
  let calls = 0;
  const spy = (args) => {
    calls += 1;
    return { at: NOW, liveFronts: { count: 1, basis: 'registry' }, caps: { parallel: { max: 3, used: 1, hit: false } }, brakes: [], mix: null, spend: null, warnings: [] };
  };
  const r = run(['--json', '--no-probe'], s.env, { routerStatus: spy });
  assert.equal(r.code, 0);
  assert.equal(calls, 1);

  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'status.mjs'), 'utf8');
  assert.doesNotMatch(src, /\bband\s*\(/);
  assert.doesNotMatch(src, /\bledgerSummary\s*\(/);
  assert.doesNotMatch(src, /\busedPct\b/);
  assert.doesNotMatch(src, /https?:\/\/|fetch\(|mcp/i);
});

test('ST10: corrupt limits.json makes limits unavailable (LIMITS_UNREADABLE) while other sections stay ok', () => {
  const s = fullWorld();
  fs.writeFileSync(userPath(s.env, 'limits'), '{not json');
  const r = run(['--json', '--no-probe'], s.env);
  assert.equal(r.code, 0);
  const d = r.json().data;
  assert.equal(d.limits.state, 'unavailable');
  assert.equal(d.limits.reason, 'LIMITS_UNREADABLE');
  assert.equal(d.config.state, 'ok');
  assert.equal(d.role.state, 'ok');
});

test('ST11: verdict ok / attention / blocked and --strict exit 4 only on doctor warning/error', () => {
  // attention: a reading that aged is a doctor warning (038 R9: a missing first reading is only a note)
  const sWarn = fullWorld({ limits: { schema: 'aipex/limits/1', observations: [{
    origin: 'cli', harness: 'h-a', accountRef: ID_A, observedAt: '2026-11-24T08:00:00Z', confidence: 'reported',
    windows: [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used: 10, cap: 100, usedPct: 10, remainingPct: 90, resetAt: '2026-11-24T16:00:00Z', pace: 'on' }],
  }] } });
  const rWarn = run(['--json', '--no-probe'], sWarn.env);
  assert.equal(rWarn.code, 0);
  assert.equal(rWarn.json().data.verdict, 'attention');
  assert.equal(run(['--strict', '--no-probe'], sWarn.env).code, 4);

  // blocked (provider block on h-a)
  const blockedLimits = {
    schema: 'aipex/limits/1',
    observations: [{
      origin: 'cli', harness: 'h-a', accountRef: ID_A, observedAt: '2026-11-24T13:55:00Z', confidence: 'measured', blocked: true,
      windows: [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used: 100, cap: 100, usedPct: 100, remainingPct: 0, resetAt: '2026-11-24T16:00:00Z', pace: 'over' }],
    }],
  };
  const sBlocked = fullWorld({ limits: blockedLimits });
  const rBlocked = run(['--json', '--no-probe'], sBlocked.env);
  assert.equal(rBlocked.code, 0);
  assert.equal(rBlocked.json().data.verdict, 'blocked');

  // clean ok (only h-a with fresh clear reading, no doctor warnings)
  const sOk = setup({
    'user:catalog': CATALOG,
    'user:accounts': { accounts: [{ id: ID_A, harness: 'h-a', label: 'personal api', billing: 'api-personal', answeredBy: 'human', answeredAt: '2026-11-24T10:00:00Z' }] },
    'user:policy': { preset: 'moderate', profile: 'balanced' },
    'user:config': { agentistics: { mode: 'off' } },
    'user:limits': { schema: 'aipex/limits/1', observations: [LIMITS_OK.observations[0]] },
    'user:layout': { schema: 'aipex/layout/1', layout: 1 },
    'ws:layout': { schema: 'aipex/layout/1', layout: 1 },
  });
  const envOk = { ...isolatedEnv(), ...sOk.env, AIPEX_WORKSPACE: sOk.ws, AIPEX_NOW: NOW, AIPEX_LANG: 'en' };
  const rOk = run(['--json', '--no-probe'], envOk);
  assert.equal(rOk.code, 0);
  assert.equal(rOk.json().data.verdict, 'ok');
  assert.equal(run(['--strict', '--no-probe'], envOk).code, 0);
});

test('ST12: account with no reading shows band unknown and no-routed-work note; no plan size inferred from billing', () => {
  const s = fullWorld();
  const r = run(['--no-probe'], s.env);
  assert.equal(r.code, 0);
  const line = r.out.find((l) => l.includes('team credits'));
  assert.ok(line, r.text);
  assert.match(line, /unknown/);
  assert.match(line, /no reading; no routed work/);
});

test('ST13: status.data.cortex equals aipex cortex status --json data recursively', () => {
  const s = fullWorld();
  const st = run(['--json', '--no-probe'], s.env).json().data.cortex;
  const cxOut = [];
  assert.equal(cortexCli(['status', '--json'], { log: (x) => cxOut.push(x), err: () => {}, env: s.env }), 0);
  const cx = JSON.parse(cxOut.join('\n')).data;
  for (const k of Object.keys(cx)) assert.deepEqual(st[k], cx[k], `mismatch in cortex.${k}`);
});

test('ST14: layout migrationPending true before migrate, false after; doctor includes LEGACY_PATH_PRESENT', () => {
  const s = fullWorld({ withLayout: false });
  const before = run(['--json', '--no-probe'], s.env).json().data;
  assert.equal(before.layout.migrationPending, true);

  makeDirGuarded(legacyWsDir(s.ws), [s.ws]);
  const migOut = [];
  assert.equal(migrateCli(['--yes'], { log: (x) => migOut.push(x), err: () => {}, env: s.env }), 0);
  const after = run(['--json', '--no-probe'], s.env).json().data;
  assert.equal(after.layout.migrationPending, false);
  assert.equal(after.layout.legacyPathPresent, true);
});

test('ST15: hint appears once on TTY, respects periodDays, never on --json/--quiet, shared with limits', () => {
  const s = fullWorld();
  const r1 = run(['--no-probe'], s.env, { tty: true });
  assert.ok(r1.out.some((l) => /hints off/.test(l)));
  const r2 = run(['--no-probe'], s.env, { tty: true });
  assert.equal(r2.out.some((l) => /hints off/.test(l)), false);
  assert.equal(run(['--json', '--no-probe'], s.env, { tty: true }).out.some((l) => /hints off/.test(l)), false);
  assert.equal(run(['--quiet', '--no-probe'], s.env, { tty: true }).out.some((l) => /hints off/.test(l)), false);

  // Shared period with limits: limits shows hint -> status on same day does not
  const s2 = fullWorld();
  limitsCli(['--no-probe'], { log: () => {}, err: () => {}, env: s2.env, tty: true });
  const rStatus = run(['--no-probe'], s2.env, { tty: true });
  assert.equal(rStatus.out.some((l) => /hints off/.test(l)), false);
});

test('ST17: invalid --session record exits 3; unknown flag exits 2', () => {
  const s = fullWorld();
  writeGuarded(path.join(wsPath(s.ws, 'roles'), 'bad-rec.json'), '{corrupt', [s.ws]);
  const r3 = run(['--session', 'bad-rec', '--no-probe'], s.env);
  assert.equal(r3.code, 3);

  const r2 = run(['--bogus'], s.env);
  assert.equal(r2.code, 2);
  assert.match(r2.errText, /^usage: aipex status/);

  const r2Json = run(['--bogus', '--json'], s.env);
  assert.equal(r2Json.code, 2);
  assert.equal(r2Json.json().errors[0].id, 'ST_USAGE');
});

test('ST18: 10,000-line ledger completes under 1500 ms (no probe)', () => {
  const s = fullWorld({ withLedger: false });
  const lines = [];
  for (let i = 0; i < 5000; i++) {
    lines.push(JSON.stringify({ t: 'decision', id: `d-${i}`, at: '2026-11-24T12:00:00Z', kind: 'mechanical', class: 'fast', harness: 'h-a', account: ID_A, rung: 'h-a-fast', model: 'm-fast' }));
    lines.push(JSON.stringify({ t: 'outcome', id: `d-${i}`, at: '2026-11-24T12:05:00Z', tokens: 100, cost: 0.001, result: 'ok' }));
  }
  writeGuarded(wsPath(s.ws, 'ledger'), lines.join('\n') + '\n', [s.ws]);
  const t0 = performance.now();
  const r = run(['--json', '--no-probe'], s.env);
  const dt = performance.now() - t0;
  assert.equal(r.code, 0);
  assert.ok(dt < 1500, `expected < 1500ms, got ${dt.toFixed(1)}ms`);
});

test('ST19: ledger file is read at most once per status invocation', () => {
  const s = fullWorld();
  const ledgerFile = wsPath(s.ws, 'ledger');
  const origRead = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = function (file, ...rest) {
    if (String(file) === ledgerFile) reads++;
    return origRead.call(this, file, ...rest);
  };
  try {
    const r = run(['--json', '--no-probe'], s.env);
    assert.equal(r.code, 0);
    assert.equal(reads, 1, `expected 1 ledger read, got ${reads}`);
  } finally {
    fs.readFileSync = origRead;
  }
});

test('Spec 046 F5: the Doctor section lists each finding id once, however many findings carry it', () => {
  const stray = (accountRef) => ({ ...LIMITS_OK.observations[0], accountRef });
  const s = fullWorld({ limits: { schema: 'aipex/limits/1', observations: [...LIMITS_OK.observations, stray(accountId('h-a', 'x')), stray(accountId('h-a', 'y'))] } });
  const d = run(['--json', '--no-probe'], s.env).json().data.doctor;
  assert.ok(d.counts.warn + d.counts.error >= 2, JSON.stringify(d));
  assert.ok(d.ids.includes('ACCOUNT_UNMAPPED'), JSON.stringify(d));
  assert.equal(new Set(d.ids).size, d.ids.length, JSON.stringify(d));
});
