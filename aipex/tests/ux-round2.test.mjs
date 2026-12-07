// Round 2 of specs 038, 039, 040, 041 (QA-UX N1-N8): one test per item.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './config-fixture.mjs';
import { world } from './onboard-fixture.mjs';
import { run as aipex, hoistGlobals, UsageError, COMMANDS } from '../install.mjs';
import { cli as statusCli } from '../scripts/status.mjs';
import { cli as routeCli } from '../scripts/route.mjs';
import { cli as syncCli } from '../scripts/sync-upstream.mjs';
import { cli as adjustCli } from '../scripts/adjust.mjs';
import { cli as configCli } from '../scripts/config-cmd.mjs';
import { cli as showCli } from '../scripts/config.mjs';
import { cli as agentisticsCli } from '../scripts/agentistics.mjs';
import { cli as packageCli } from '../scripts/package.mjs';
import { cli as pauseCli } from '../scripts/pause.mjs';
import { onboardMessages } from '../scripts/lib/onboard-i18n.mjs';
import { messages } from '../scripts/lib/config-i18n.mjs';
import { NO_TERMINAL_EN, NO_TERMINAL_PT } from '../scripts/lib/common-i18n.mjs';
import { wsPath, userPath, stateDir, legacyWsDir } from '../scripts/lib/paths.mjs';
import { cli as initCli } from '../scripts/init.mjs';
import { cli as accountCli } from '../scripts/account.mjs';
import { cli as catalogCli } from '../scripts/catalog.mjs';
import { CATALOG, NOW as ROUTE_NOW, acct } from './fixtures/router/fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cap = (cli, argv, env, extra = {}) => {
  const out = []; const errs = [];
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: { LANG: 'en_US.UTF-8', ...env }, ...extra });
  return { code, out: out.join('\n'), errs: errs.join('\n') };
};
const withEnv = (vars, fn) => {
  const old = {}; for (const k of Object.keys(vars)) { old[k] = process.env[k]; process.env[k] = vars[k]; }
  try { return fn(); } finally { for (const k of Object.keys(vars)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
};
const layoutNum = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).layout; } catch { return null; } };

// ---- 038 R6 / A6 ---------------------------------------------------------------------------------------------------
test('038 R6: the installer migrates the workspace layer too', () => {
  const s = setup();
  fs.mkdirSync(legacyWsDir(s.ws), { recursive: true });
  fs.writeFileSync(path.join(legacyWsDir(s.ws), 'config.json'), '{"language":"en"}\n');
  const out = [];
  withEnv({ ...s.env, PATH: '/nonexistent' }, () => aipex(['--workspace', s.ws, '--harness', 'claude'], (x) => out.push(x)));
  assert.equal(layoutNum(wsPath(s.ws, 'layout')), 1, out.join('\n'));
  assert.equal(layoutNum(userPath(s.env, 'layout')), 1, out.join('\n')); // 038 A6: version 1 in both trees
});
test('038 R6: when the layout step cannot finish, the installer says the command', () => {
  const s = setup({ 'ws:layout': 'not json' });
  const out = [];
  const code = withEnv({ ...s.env, PATH: '/nonexistent' }, () => aipex(['--workspace', s.ws, '--harness', 'claude'], (x) => out.push(x)));
  assert.equal(code, 3);
  assert.ok(out.some((l) => l.startsWith(`Next: aipex migrate --workspace ${s.ws}`)), out.join('\n'));
});

// ---- 038 R7 / A7 ---------------------------------------------------------------------------------------------------
test('038 R7: a missing --workspace is a usage error for every command; status Next carries the flag', () => {
  assert.throws(() => aipex(['--workspace', '/definitely/not/here', 'status'], () => {}), (e) => e instanceof UsageError && /workspace folder not found/.test(e.message));
  assert.throws(() => aipex(['status', '--workspace', '/definitely/not/here'], () => {}), UsageError);
  const s = setup();
  const r = cap(statusCli, ['--workspace', s.ws, '--no-probe'], s.env);
  assert.equal(r.out.split('\n').at(-1), `Next: aipex migrate --workspace ${s.ws}`);
  const plain = cap(statusCli, ['--no-probe'], { ...s.env, AIPEX_WORKSPACE: s.ws });
  assert.equal(plain.out.split('\n').at(-1), 'Next: aipex migrate');
  // N5 M7: only the workspace given by flag has layout 1, so the layout line proves which workspace was read
  const t = setup({ 'ws:layout': { layout: 1 }, 'user:layout': { layout: 1 } });
  const j = JSON.parse(cap(statusCli, ['--workspace', t.ws, '--no-probe', '--json'], t.env).out);
  assert.equal(j.data.layout.workspace, 1);
});

// ---- 039 -----------------------------------------------------------------------------------------------------------
const agree = (s) => {
  const env = { ...s.env, AIPEX_WORKSPACE: s.ws };
  const st = JSON.parse(cap(statusCli, ['--no-probe', '--json'], env).out).data.layout;
  const gated = [cap(routeCli, ['--kind', 'spec-impl'], env), cap(syncCli, ['--dry-run'], env)];
  return { pending: st.migrationPending, wsPending: st.workspace < 1, old: gated.map((g) => /LAYOUT_OLD/.test(g.errs + g.out)) };
};
test('039 R1: with one workspace, status and the layout-gated commands agree before and after migrate', () => {
  const s = setup({ 'user:layout': { layout: 1 } });
  const before = agree(s);
  assert.equal(before.wsPending, true);
  assert.equal(before.pending, true);
  fs.mkdirSync(path.dirname(wsPath(s.ws, 'layout')), { recursive: true });
  fs.writeFileSync(wsPath(s.ws, 'layout'), JSON.stringify({ schema: 'aipex/layout/1', layout: 1 }));
  const after = agree(s);
  assert.equal(after.pending, false);
  assert.deepEqual(after.old, [false, false]);
});
test('039 R1: a layout file the gated commands cannot read is pending in status too (one reader)', () => {
  const s = setup({ 'ws:layout': 'garbage', 'user:layout': { layout: 1 } });
  assert.equal(agree(s).pending, true);
});
test('039 cause 1: two workspaces make status and route disagree, exactly as F10 did', () => {
  const a = setup({ 'user:layout': { layout: 1 } });
  const b = setup({ 'ws:layout': { layout: 1 }, 'user:layout': { layout: 1 } });
  const viaFlag = JSON.parse(cap(statusCli, ['--workspace', b.ws, '--no-probe', '--json'], { ...a.env, AIPEX_WORKSPACE: a.ws }).out).data.layout;
  assert.equal(viaFlag.migrationPending, false); // status looked at B
  assert.equal(cap(routeCli, ['--kind', 'spec-impl'], { ...a.env, AIPEX_WORKSPACE: a.ws }).errs.includes('LAYOUT_OLD'), true); // route looked at A
});
test('039 R3: LAYOUT_OLD always carries the message and the command', () => {
  const s = setup({ 'user:layout': { layout: 1 } });
  fs.mkdirSync(stateDir(s.ws), { recursive: true });
  const env = { ...s.env, AIPEX_WORKSPACE: s.ws };
  for (const r of [cap(routeCli, ['--kind', 'spec-impl'], env), cap(syncCli, ['--dry-run'], env)]) {
    assert.match(r.errs, /LAYOUT_OLD: .*aipex migrate --workspace/s);
  }
  assert.match(messages('LAYOUT_OLD', '').message_pt, /aipex migrate --workspace/);
});

// ---- 040 R3, R4, R5 ------------------------------------------------------------------------------------------------
test('040 R3: the six commands share one first sentence when there is no terminal', () => {
  for (const id of ['NO_TERMINAL', 'OWNER_ORDER_REQUIRED']) {
    const m = onboardMessages(id);
    assert.ok(m.message_en.startsWith(NO_TERMINAL_EN) && m.message_pt.startsWith(NO_TERMINAL_PT), id);
  }
  for (const f of ['scripts/route.mjs', 'scripts/catalog.mjs', 'scripts/config-cmd.mjs']) assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /NO_TERMINAL_EN/, f);
  const w = world();
  const p = cap(pauseCli, ['pause', '--dry-run'], w.env, { terminal: () => null });
  assert.equal(p.code, 5); assert.ok(p.errs.includes(NO_TERMINAL_EN), p.errs);
});
// 040 A4, run for real: every command that can need a terminal, with none attached, starts with the shared sentence.
const noTty = (fn) => {
  const had = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
  try { return fn(); } finally { if (had) Object.defineProperty(process.stdin, 'isTTY', had); else delete process.stdin.isTTY; }
};
const NT = { terminal: () => null };
const NO_TERMINAL_CASES = {
  config: () => { const s = setup({ 'user:policy': { permissiveness: 1 } }); return cap(configCli, ['config', 'set', 'policy.permissiveness', '3', '--dry-run'], { ...s.env, AIPEX_WORKSPACE: s.ws }, NT); },
  pause: () => cap(pauseCli, ['pause', '--dry-run'], world().env, NT),
  resume: () => cap(pauseCli, ['resume', '--dry-run'], world({ files: { 'user:policy': { schema: 'aipex/policy/1', version: 1, pause: true } } }).env, NT),
  init: () => noTty(() => cap(initCli, [], world().env)),
  account: () => noTty(() => cap(accountCli, ['add', '--harness', 'h-a'], world().env)),
  catalog: () => {
    const s = setup({ 'user:policy': { schema: 'aipex/policy/1', version: 1, neverUse: ['haiku'] } });
    const read = (h) => (h === 'claude' ? { status: 'ok', models: [{ model: 'Nova 9', efforts: ['medium'], price: { in: 9, out: 40, unit: 'usd/Mtok' } }] } : { status: 'no-listing' });
    const env = { ...s.env, AIPEX_NOW: '2026-11-24T10:00:00Z' };
    const review = JSON.parse(cap(catalogCli, ['refresh', '--review', '--json'], env, { read }).out).data.reviewId;
    return cap(catalogCli, ['apply', review, '--dry-run'], env, { read, ...NT });
  },
  route: () => {
    const s = setup({ 'user:accounts': { accounts: [acct('h-a', 'api-company', { approver: 'flagship' })], approvers: { flagship: { label: 'budget owner' } } }, 'user:catalog': CATALOG, 'user:policy': { kinds: { design: { class: 'frontier' } } }, 'ws:layout': { layout: 1 } });
    const env = { ...s.env, AIPEX_NOW: ROUTE_NOW, AIPEX_WORKSPACE: s.ws };
    const id = JSON.parse(cap(routeCli, ['--kind', 'design', '--json'], env).out).data.id;
    return cap(routeCli, ['approve', '--id', id, '--quote', 'ok'], env, NT);
  },
};
for (const [name, fn] of Object.entries(NO_TERMINAL_CASES)) {
  test(`040 A4: ${name} with no terminal exits 5 and its message starts with the shared sentence`, () => {
    const r = fn();
    assert.equal(r.code, 5, r.errs + r.out);
    const lines = (r.errs + '\n' + r.out).split('\n').map((l) => l.replace(/^[A-Z_]+: /, ''));
    assert.ok(lines.some((l) => l.startsWith(NO_TERMINAL_EN)), r.errs + r.out);
  });
}
test('040 R4: a gated dry run with no terminal says so in the JSON warnings and stores no token', () => {
  const s = setup({ 'user:policy': { permissiveness: 1 } });
  const r = cap(configCli, ['config', 'set', 'policy.permissiveness', '3', '--dry-run', '--json'], { ...s.env, AIPEX_WORKSPACE: s.ws }, { terminal: () => null });
  assert.equal(r.code, 5);
  const j = JSON.parse(r.out);
  assert.equal(j.warnings[0].id, 'NO_TERMINAL'); assert.equal(j.data.tokenIssued, false);
  assert.equal(fs.existsSync(path.join(s.env.AIPEX_HOME, 'approvals')), false);
  assert.match(fs.readFileSync(path.join(ROOT, 'skills/config-chat/SKILL.md'), 'utf8'), /exit code \*\*5\*\*/);
});
test('040 R5: NEEDS_YES in pt carries the reason in pt', () => {
  const w = world();
  const r = cap(adjustCli, ['add', 'answer in Portuguese please', '--why', 'x', '--lang', 'pt'], w.env, { terminal: () => null });
  assert.equal(r.code, 5);
  assert.match(r.errs, /Motivo: a regra é texto livre/);
});

// ---- 041 R5 to R9 --------------------------------------------------------------------------------------------------
test('041 R5: SIGNAL_UNKNOWN and FAILURE_UNKNOWN list the valid values', () => {
  const s = setup({ 'ws:layout': { layout: 1 } }); const env = { ...s.env, AIPEX_WORKSPACE: s.ws };
  assert.match(cap(routeCli, ['--signals', 'nonsense'], env).errs, /SIGNAL_UNKNOWN: .*Valid signals: silent.*Sizes: small, medium, large/);
  assert.match(cap(routeCli, ['--kind', 'spec-impl', '--last-failure', 'x'], env).errs, /FAILURE_UNKNOWN: .*Valid values: qa-reject/);
});
test('041 R6: agentistics prints its usage once', () => {
  const r = cap(agentisticsCli, [], {});
  assert.equal(r.code, 2);
  const j = JSON.parse(r.out);
  assert.equal(j.errors[0].hint, '');
  assert.equal((r.errs.match(/usage: aipex agentistics/g) || []).length, 1);
});
test('041 R7: config show --effective is grouped under one heading per section', () => {
  const s = setup({ 'user:policy': { profile: 'frugal' } });
  const r = cap(showCli, ['show', '--effective'], s.env);
  assert.equal(r.code, 0);
  assert.match(r.out, /^\[policy\]\npolicy\./m);
  for (const h of ['[limits]', '[agentistics]', '[hints]']) assert.ok(r.out.includes(h), h);
  assert.match(r.out, /policy\.profile\s+"frugal"\s+user/);
});
test('041 R8: package --check says what was checked', () => {
  const r = cap(packageCli, ['gemini', '--check', '--source', ROOT], {});
  assert.equal(r.code, 0, r.errs);
  assert.match(r.out, /Checked gemini: .*scratch folder.*nothing was written/);
});
test('041 R9: global flags go after the command path; config-cmd commands are routed; install is not "unknown"', () => {
  assert.deepEqual(hoistGlobals(['--lang', 'pt', 'adjust', 'list']), ['adjust', 'list', '--lang', 'pt']);
  assert.deepEqual(hoistGlobals(['--lang', 'pt', 'undo']), ['undo', '--lang', 'pt']);
  for (const c of ['undo', 'history', 'profile', 'explain', 'overrides', 'export']) assert.ok(Object.hasOwn(COMMANDS, c), c);
  const e = (() => { try { aipex(['zzzzzz'], () => {}); } catch (x) { return x; } })();
  assert.ok(e instanceof UsageError);
  assert.doesNotMatch(String(e.message), /Did you mean: install/);
  assert.throws(() => aipex(['install'], () => {}), (x) => x instanceof UsageError && !/Did you mean: install/.test(x.message) && /run `aipex` with no command/.test(x.message));
});
