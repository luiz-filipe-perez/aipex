// QA-UX-r2 N1, N3, N4: status and the gated commands agree on a newer layout; gaps in the R7 / LAYOUT_OLD tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './config-fixture.mjs';
import { run as aipex, UsageError } from '../install.mjs';
import { cli as statusCli } from '../scripts/status.mjs';
import { cli as routeCli } from '../scripts/route.mjs';
import { cli as spendCli } from '../scripts/spend.mjs';
import { cli as syncCli } from '../scripts/sync-upstream.mjs';
import { cli as showCli } from '../scripts/config.mjs';
import { wsPath, stateDir } from '../scripts/lib/paths.mjs';

const cap = (cli, argv, env) => {
  const out = []; const errs = [];
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: { LANG: 'en_US.UTF-8', ...env } });
  return { code, out: out.join('\n'), errs: errs.join('\n') };
};
const newerWs = () => {
  const s = setup({ 'ws:layout': { layout: 2 }, 'user:layout': { layout: 1 } });
  return { s, env: { ...s.env, AIPEX_WORKSPACE: s.ws } };
};

test('N1: a newer layout is not "current" in status, and route refuses it with the same word (exit 3)', () => {
  const { env } = newerWs();
  const j = JSON.parse(cap(statusCli, ['--no-probe', '--json'], env).out).data;
  assert.equal(j.layout.newer, true);
  assert.equal(j.layout.migrationPending, false);
  assert.equal(j.verdict, 'attention');
  const h = cap(statusCli, ['--no-probe'], env).out;
  assert.match(h, /Layout: written by a newer AIPEx/);
  assert.doesNotMatch(h, /Layout: current/);
  assert.match(h.split('\n').at(-1), /^Next: update AIPEx/);
  assert.doesNotMatch(h, /Next: aipex migrate/);
  for (const r of [cap(routeCli, ['--kind', 'spec-impl'], env), cap(syncCli, ['--dry-run'], env), cap(spendCli, [], env)]) {
    assert.equal(r.code, 3, r.errs);
    assert.match(r.errs, /LAYOUT_NEWER: .*newer AIPEx/s);
    assert.doesNotMatch(r.errs, /LAYOUT_OLD/);
  }
});
test('N1: a newer user layout alone is also reported (one reader for both layers)', () => {
  const s = setup({ 'ws:layout': { layout: 1 }, 'user:layout': { layout: 2 } });
  const j = JSON.parse(cap(statusCli, ['--no-probe', '--json'], { ...s.env, AIPEX_WORKSPACE: s.ws }).out).data;
  assert.deepEqual([j.layout.newer, j.layout.migrationPending], [true, false]);
});
test('N3: spend on layout 0 says LAYOUT_OLD with the command, exit 8', () => {
  const s = setup({ 'user:layout': { layout: 1 } });
  fs.mkdirSync(stateDir(s.ws), { recursive: true });
  const r = cap(spendCli, [], { ...s.env, AIPEX_WORKSPACE: s.ws });
  assert.equal(r.code, 8);
  assert.match(r.errs, /LAYOUT_OLD: .*aipex migrate --workspace/s);
  assert.equal(fs.existsSync(wsPath(s.ws, 'layout')), false);
});
test('N3: R7 holds for gated commands, not only status (nothing is created)', () => {
  const nope = path.join(setup().ws, 'nope');
  for (const argv of [['--workspace', nope, 'route', '--kind', 'x'], ['route', '--kind', 'x', '--workspace', nope],
    ['--workspace', nope, 'config', 'set', 'policy.profile', 'frugal', '--yes'], ['--workspace', nope, 'adjust', 'add', 'x']]) {
    assert.throws(() => aipex(argv, () => {}), (e) => e instanceof UsageError && /workspace folder not found/.test(e.message), argv.join(' '));
  }
  assert.equal(fs.existsSync(nope), false);
});
test('N4: a repeated --workspace is refused (the check and the parser would read different folders)', () => {
  const a = setup(); const b = setup();
  for (const argv of [['--workspace', a.ws, '--workspace', b.ws, 'status'], ['status', '--workspace', a.ws, '--workspace', '/nope'], ['status', '--workspace', a.ws, '--workspace', a.ws]]) {
    assert.throws(() => aipex(argv, () => {}), (e) => e instanceof UsageError && /more than once/.test(e.message), argv.join(' '));
  }
});
test('N3: config show --effective prints the [accounts] heading when there are accounts', () => {
  const s = setup({ 'user:accounts': { accounts: [{ id: 'h-a:1', harness: 'h-a', label: 'main', billing: 'subscription', answeredBy: 'human' }] } });
  assert.match(cap(showCli, ['show', '--effective'], s.env).out, /^\[accounts\]$/m);
});
