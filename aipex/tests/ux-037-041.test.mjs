// Specs 037, 038, 040, 041: discoverability, next step and empty states, approval wording, usable errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './config-fixture.mjs';
import { world, runInit } from './onboard-fixture.mjs';
import { run as aipex, parseArgs, hoistGlobals, helpText, COMMANDS, UsageError } from '../install.mjs';
import { cli as statusCli } from '../scripts/status.mjs';
import { cli as reportCli } from '../scripts/report.mjs';
import { cli as routeCli } from '../scripts/route.mjs';
import { cli as accountCli } from '../scripts/account.mjs';
import { cli as limitsCli } from '../scripts/limits.mjs';
import { cli as adjustCli } from '../scripts/adjust.mjs';
import { cli as configCli } from '../scripts/config-cmd.mjs';
import { gates } from '../scripts/release-check.mjs';
import { makeReport } from '../scripts/lib/report-core.mjs';

const cap = (cli, argv, env, extra = {}) => {
  const out = []; const errs = [];
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: { LANG: 'en_US.UTF-8', ...env }, ...extra });
  return { code, out: out.join('\n'), errs: errs.join('\n') };
};

// ---- 037 -----------------------------------------------------------------------------------------------------------
test('037 R2: --help, -h and help list every routed command, exit 0', () => {
  for (const f of ['--help', '-h', 'help']) {
    const out = []; assert.equal(aipex([f], (x) => out.push(x)), 0);
    for (const c of ['status', 'init', 'route', 'release-check', 'role', 'report']) assert.match(out.join('\n'), new RegExp(`\\b${c}\\b`));
  }
  assert.match(helpText(), /No `aipex` on your PATH\?/);
});
test('037 R2: an unknown command says so and suggests the closest one', () => {
  assert.throws(() => aipex(['statu'], () => {}), (e) => e instanceof UsageError && /unknown command: statu\. Did you mean: status/.test(e.message));
  assert.throws(() => aipex(['zzzzzz'], () => {}), (e) => /unknown command: zzzzzz\. Run `aipex --help`/.test(e.message));
});
test('037 R3: release-check and a bare role are routed', () => {
  assert.equal(aipex(['release-check', '--bogus'], () => {}), 2);
  assert.ok(Object.hasOwn(COMMANDS, 'release-check') && Object.hasOwn(COMMANDS, 'role'));
  assert.equal(aipex(['role'], () => {}), 2);
});
test('037 R4: global flags may come before the command; status accepts --workspace', () => {
  assert.deepEqual(hoistGlobals(['--lang', 'pt', 'status']), ['status', '--lang', 'pt']);
  assert.deepEqual(hoistGlobals(['--workspace', '/x', '--lang', 'en', 'doctor', '--json']), ['doctor', '--json', '--workspace', '/x', '--lang', 'en']);
  assert.deepEqual(hoistGlobals(['--workspace', '/x', '--dry-run']), ['--workspace', '/x', '--dry-run']); // installer flags untouched
  const s = setup({ 'ws:layout': { layout: 1 } });
  const r = cap(statusCli, ['--workspace', s.ws, '--no-probe', '--json'], s.env);
  assert.equal(r.code === 0 || r.code === 4, true, r.errs);
  assert.equal(JSON.parse(r.out).data.config.state === 'absent', false); // found the workspace given by flag, not the cwd
});

// ---- 038 -----------------------------------------------------------------------------------------------------------
test('038 R1: a fresh status ends with one Next line; the verdict is unchanged', () => {
  const s = setup();
  const r = cap(statusCli, ['--no-probe'], { ...s.env, AIPEX_WORKSPACE: s.ws });
  assert.match(r.out.split('\n').at(-1), /^Next: aipex (init|migrate)$/);
  // the verdict is the one the data computes: the Next line changes no word of the Status line (038 A1)
  const j = cap(statusCli, ['--no-probe', '--json'], { ...s.env, AIPEX_WORKSPACE: s.ws });
  const verdict = JSON.parse(j.out).data.verdict;
  assert.equal(verdict, 'attention'); // a fresh install has its layout pending
  assert.equal(r.out.split('\n')[0], `Status: ${verdict}`);
  assert.equal(r.out.split('\n').filter((l) => l.startsWith('Status:')).length, 1);
});
test('038 R1 (amendment 2026-12-09): after init, a router absent only for NO_LEDGER does not send the person back to init', () => {
  const w = world({ files: { 'user:layout': { layout: 1 } } }); // layout current, so the Next line is about init or nothing
  assert.equal(runInit(w, [], { input: ['8', '6', 'y'] }).code, 0);
  const env = { ...w.env, AIPEX_WORKSPACE: w.ws };
  const r = cap(statusCli, ['--no-probe'], env);
  assert.doesNotMatch(r.out, /Next: aipex init/);
  assert.match(r.out, /^Router: no routed work yet$/m);
  assert.doesNotMatch(r.out, /^Router: not set up/m);
  assert.match(r.out, /^Limits: /m); // accounts exist after init: limits is not "not set up"
  assert.doesNotMatch(r.out, /^Limits: not set up/m);
  const j = JSON.parse(cap(statusCli, ['--no-probe', '--json'], env).out).data;
  assert.equal(j.router.state, 'absent'); // JSON unchanged
  assert.equal(j.router.reason, 'NO_LEDGER');
  const pt = cap(statusCli, ['--no-probe', '--lang', 'pt'], env);
  assert.match(pt.out, /^Roteador: nenhum trabalho roteado ainda$/m);
  assert.doesNotMatch(pt.out, /Próximo passo: aipex init/);
});
test('038 R1: with no accounts (limits absent) the Next line is still init', () => {
  const s = setup({ 'user:layout': { layout: 1 }, 'ws:layout': { layout: 1 } });
  const r = cap(statusCli, ['--no-probe'], { ...s.env, AIPEX_WORKSPACE: s.ws });
  assert.match(r.out, /^Limits: not set up$/m);
  assert.equal(r.out.split('\n').at(-1), 'Next: aipex init');
});
test('038 R3: empty lists say how to fill them; report list shows the summary', () => {
  const w = world();
  const a = cap(adjustCli, ['list'], w.env, { terminal: () => null });
  assert.match(a.out, /No adjustments yet\. Add one: aipex adjust add/);
  const s = setup();
  const env = { ...s.env, AIPEX_WORKSPACE: s.ws };
  assert.match(cap(reportCli, ['list'], env).out, /No reports yet\. Draft one: aipex report draft/);
  cap(reportCli, ['draft', '--class', 'friction', '--confidence', 'likely', '--summary', 'dogfood test'], env);
  assert.match(cap(reportCli, ['list'], env).out, /friction {2}likely {2}dogfood test$/);
});
test('038 R4: a --workspace that does not exist is a usage error (exit 2 through the entry point)', () => {
  assert.throws(() => parseArgs(['--workspace', '/definitely/not/here']), (e) => e instanceof UsageError && /workspace folder not found/.test(e.message));
});
test('038 R4: a missing claude CLI ends with a pending line, not a bare Done', () => {
  const s = setup(); const out = [];
  const path0 = process.env.PATH; process.env.PATH = '/nonexistent';
  try { aipex(['--workspace', s.ws, '--harness', 'claude'], (x) => out.push(x)); } finally { process.env.PATH = path0; }
  assert.match(out.at(-1), /^Done, but the plugin step is pending/);
});
test('038 R5: --purge with no workspace state says there is nothing to purge', () => {
  const s = setup(); const out = [];
  aipex(['--workspace', s.root, '--uninstall', '--purge', '--harness', 'codex'], (x) => out.push(x));
  assert.ok(out.some((l) => /nothing to purge/.test(l)), out.join('\n'));
});
test('038: limits with no account prints an empty state', () => {
  const s = setup();
  assert.match(cap(limitsCli, [], { ...s.env, AIPEX_WORKSPACE: s.ws }).out, /No accounts yet\. Run: aipex init/);
});

// ---- 040 -----------------------------------------------------------------------------------------------------------
test('040 R1: a gated config --dry-run with no terminal exits 5 and says the approval needs a terminal', () => {
  const s = setup({ 'user:policy': { permissiveness: 1 } });
  const r = cap(configCli, ['config', 'set', 'policy.permissiveness', '3', '--dry-run'], { ...s.env, AIPEX_WORKSPACE: s.ws }, { terminal: () => null });
  assert.equal(r.code, 5);
  assert.match(r.out, /Approval needs a terminal/);
});
test('040 R2: NEEDS_YES names the reason', () => {
  const w = world();
  const r = cap(adjustCli, ['add', 'answer in Portuguese please', '--why', 'x'], w.env, { terminal: () => null });
  assert.equal(r.code, 5);
  assert.match(r.errs, /Reason: the rule is free text\./);
});

// ---- 041 -----------------------------------------------------------------------------------------------------------
test('041 R1: report draft names the missing flag and prints the usage; report show without id exits 2', () => {
  assert.throws(() => makeReport({}), /missing --class/);
  assert.throws(() => makeReport({ cls: 'friction' }), /missing --confidence/);
  const s = setup(); const env = { ...s.env, AIPEX_WORKSPACE: s.ws };
  const a = cap(reportCli, ['draft'], env);
  assert.equal(a.code, 2); assert.match(a.errs, /missing --class[\s\S]*usage: aipex report draft/);
  assert.equal(cap(reportCli, ['show'], env).code, 2);
});
test('041 R2: KIND_UNKNOWN lists the valid kinds', () => {
  const s = setup({ 'ws:layout': { layout: 1 } });
  const r = cap(routeCli, ['route', '--kind', 'nonsense'].slice(1), { ...s.env, AIPEX_WORKSPACE: s.ws });
  assert.match(r.errs, /KIND_UNKNOWN: Unknown kind\. Valid kinds: .*spec-impl/);
});
test('041 R3: account list points to the commands that exist', () => {
  const r = cap(accountCli, ['list'], {});
  assert.equal(r.code, 2); assert.match(r.errs, /aipex limits/);
});
test('041 R4: a claude wrapper that cannot run the tool is SKIPPED (tool missing), never a failed gate', () => {
  const run = (cmd) => cmd === 'claude' ? { code: 127, out: '/x/.local/bin/claude: No such file or directory', missing: false } : { code: 0, out: '' };
  const g4 = gates('/nonexistent-root', { run }).find((g) => g.id === 'G4');
  assert.equal(g4.status, 'skipped'); assert.match(g4.note, /tool missing: claude/);
});
