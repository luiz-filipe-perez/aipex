// Spec 011 §3.7 (E15-E18): `aipex spend --week` digest and the `Ledger:` line of `aipex status`.
// Invented data only; temp AIPEX_HOME and workspace; pinned AIPEX_NOW (a Wednesday, 2026-12-02).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cli as spendCli } from '../scripts/spend.mjs';
import { cli as statusCli } from '../scripts/status.mjs';
import { weekDigest } from '../scripts/lib/spend-core.mjs';
import { VALUE_KINDS } from '../scripts/lib/value-core.mjs';
import { wsPath, userPath } from '../scripts/lib/paths.mjs';

const NOW = '2026-12-02T12:00:00Z';

function world({ ledger = null, valueLines = null, enabled = false } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-week-'));
  const home = path.join(base, 'home');
  const ws = path.join(base, 'ws');
  fs.mkdirSync(path.join(home, 'state'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.aipe'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.aipex'), { recursive: true });
  const lay = JSON.stringify({ schema: 'aipex/layout/1', layout: 1 }) + '\n';
  fs.writeFileSync(path.join(home, 'layout.json'), lay);
  fs.writeFileSync(path.join(ws, '.aipex', 'layout.json'), lay);
  fs.writeFileSync(path.join(ws, '.aipex', 'workspace.json'), JSON.stringify({ schema: 'aipex/workspace/1', id: 'ws-test', preset: null }) + '\n');
  fs.writeFileSync(path.join(home, 'accounts.json'), JSON.stringify({ schema: 'aipex/accounts/1', accounts: [], approvers: { self: 'self' } }) + '\n');
  if (enabled) fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ value: { enabled: true } }) + '\n');
  const env = { ...process.env, HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws, AIPEX_NOW: NOW, AIPEX_LANG: 'en', TZ: 'UTC' };
  const write = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  if (ledger !== null) write(wsPath(ws, 'ledger'), typeof ledger === 'string' ? ledger : ledger.map((l) => JSON.stringify(l)).join('\n') + '\n');
  if (valueLines !== null) write(userPath(env, 'value'), valueLines.join('\n') + '\n');
  return { env };
}

function run(fn, argv, env) {
  const out = [];
  const err = [];
  const code = fn(argv, { log: (s) => out.push(s), err: (s) => err.push(s), env, tty: false });
  let json = null;
  try { json = JSON.parse(out.join('\n')); } catch {}
  return { code, out: out.join('\n'), err: err.join('\n'), json };
}

// Week of NOW starts Monday 2026-11-30. d1/d2 inside it, d3 the week before.
const LEDGER = [
  { t: 'decision', id: 'd1', at: '2026-11-30T09:00:00Z', harness: 'h-a', account: 'a1', rung: 'r1', class: 'standard', unit: 'u1' },
  { t: 'outcome', id: 'd1', at: '2026-11-30T09:10:00Z', result: 'ok', tokens: 1000 },
  { t: 'decision', id: 'd2', at: '2026-12-01T09:00:00Z', harness: 'h-b', account: 'a2', rung: 'r2', class: 'strong', unit: 'u2' },
  { t: 'outcome', id: 'd2', at: '2026-12-01T09:10:00Z', result: 'ok', tokens: 400, estimated: true },
  { t: 'decision', id: 'd3', at: '2026-11-24T09:00:00Z', harness: 'h-a', account: 'a1', rung: 'r1', class: 'standard', unit: 'u3' },
  { t: 'outcome', id: 'd3', at: '2026-11-24T09:10:00Z', result: 'ok', tokens: 9999 },
];

test('E15: --week splits reported and estimated, groups by class and harness, ignores other weeks', () => {
  const w = world({ ledger: LEDGER });
  const r = run(spendCli, ['--week', '--json'], w.env);
  assert.equal(r.code, 0);
  const d = r.json.data;
  assert.equal(d.schema, 'aipex/spend-week/1');
  assert.equal(d.since, '2026-11-30');
  assert.equal(d.until, '2026-12-02');
  assert.equal(d.tasks, 2);
  assert.equal(d.tokens, 1400);
  assert.deepEqual(d.reported, { tasks: 1, tokens: 1000 });
  assert.deepEqual(d.estimated, { tasks: 1, tokens: 400 });
  assert.equal(d.reported.tokens + d.estimated.tokens, d.tokens);
  assert.deepEqual(d.byClass.map((x) => [x.key, x.tokens]), [['standard', 1000], ['strong', 400]]);
  assert.deepEqual(d.byHarness.map((x) => [x.key, x.tokens]), [['h-a', 1000], ['h-b', 400]]);
  const h = run(spendCli, ['--week'], w.env);
  assert.equal(h.code, 0);
  assert.match(h.out, /Week 2026-11-30 \.\. 2026-12-02: 2 tasks \| 1400 tok \(1000 reported, 400 estimated\)/);
  assert.match(h.out, /By class:\n  standard: 1000 tok/);
  assert.match(h.out, /By harness:/);
  assert.match(run(spendCli, ['--week', '--lang', 'pt'], w.env).out, /Semana .*informado.*estimado/s);
});

test('E16: missing, empty and corrupt ledgers never break --week', () => {
  for (const ledger of [null, '', '\n\n']) {
    const r = run(spendCli, ['--week', '--json'], world({ ledger }).env);
    assert.equal(r.code, 0);
    assert.equal(r.json.data.tasks, 0);
    assert.equal(r.json.data.skippedLines, 0);
    assert.deepEqual(r.json.data.byClass, []);
    assert.ok(r.json.data.caveats.includes('NO_OUTCOME'));
  }
  const garbage = ['{not json', '[1,2]', '{"no":"t"}', '\u0000\u0001binary', ...LEDGER.map((l) => JSON.stringify(l))].join('\n') + '\n';
  const w = world({ ledger: garbage });
  const r = run(spendCli, ['--week', '--json'], w.env);
  assert.equal(r.code, 0);
  assert.equal(r.json.data.tasks, 2);
  assert.equal(r.json.data.skippedLines, 4);
  assert.match(run(spendCli, ['--week'], w.env).out, /4 unreadable ledger lines skipped/);
});

test('E17: --week JSON is stable and rejects incompatible flags', () => {
  const w = world({ ledger: LEDGER });
  const strip = (j) => { const d = { ...j.data }; delete d.generatedAt; return JSON.stringify(j.data === undefined ? j : { ...j, data: d, }); };
  const a = run(spendCli, ['--week', '--json'], w.env).json;
  const b = run(spendCli, ['--week', '--json'], w.env).json;
  assert.equal(strip(a), strip(b));
  assert.deepEqual(Object.keys(a.data), ['schema', 'since', 'until', 'generatedAt', 'priceDate', 'tasks', 'tokens', 'reported', 'estimated', 'referenceCostByCurrency', 'unpriced', 'skippedLines', 'byClass', 'byHarness', 'caveats']);
  for (const extra of [['--by', 'day'], ['--front', 'unit'], ['--since', '2026-11-01'], ['--until', '2026-12-01']]) {
    assert.equal(run(spendCli, ['--week', ...extra], w.env).code, 2, extra.join(' '));
  }
  assert.equal(run(spendCli, ['report', '--week', '--period', 'week'], w.env).code, 2);
});

const entry = (i, group) => JSON.stringify({
  schema: 'aipex/value-entry/1', id: `v-${String(i).padStart(8, '0')}`, day: '2026-12-01', group, kind: VALUE_KINDS[0],
  activeMinutes: 10, reruns: 0, qaRejects: 0, handoffRounds: 1,
  source: { activeMinutes: 'typed', reruns: 'typed', qaRejects: 'typed', handoffRounds: 'typed' },
});

test('E18: status Ledger line with zero data, partial data, ready reminder, and corrupt files', () => {
  const none = run(statusCli, ['--no-probe'], world().env);
  assert.match(none.out, /^Ledger: 0 tasks, value off \(0 entries: before 0, after 0\)$/m);
  assert.doesNotMatch(none.out, /enough to compare/);
  assert.match(run(statusCli, ['--no-probe', '--lang', 'pt'], world().env).out, /^Registro: 0 tarefas, valor desligado/m);

  const some = world({ ledger: LEDGER, enabled: true, valueLines: [...Array(10).keys()].map((i) => entry(i, 'before')).concat([entry(50, 'after')]) });
  const s1 = run(statusCli, ['--no-probe', '--json'], some.env);
  assert.deepEqual(s1.json.data.ledger, { state: 'ok', reason: null, tasks: 3, value: { enabled: true, entries: 11, before: 10, after: 1 }, ready: false });
  assert.doesNotMatch(run(statusCli, ['--no-probe'], some.env).out, /enough to compare/);

  const ready = world({ ledger: LEDGER, enabled: true, valueLines: [...Array(10).keys()].flatMap((i) => [entry(i, 'before'), entry(i + 20, 'after')]) });
  const s2 = run(statusCli, ['--no-probe', '--json'], ready.env);
  assert.equal(s2.json.data.ledger.ready, true);
  assert.match(run(statusCli, ['--no-probe'], ready.env).out, /^Ledger: 3 tasks, value on \(20 entries: before 10, after 10\); enough to compare: aipex value compare, aipex spend --week$/m);
  assert.equal(s2.json.data.verdict, run(statusCli, ['--no-probe', '--json'], world().env).json.data.verdict, 'ledger never changes the verdict');

  const bad = world({ ledger: '{broken\n', valueLines: ['not json', '{"x":1}'] });
  const s3 = run(statusCli, ['--no-probe', '--json'], bad.env);
  assert.equal(s3.code, 0);
  assert.equal(s3.json.data.ledger.tasks, 0);
  assert.equal(s3.json.data.ledger.value.entries, 0);
});

test('B2: no workspace and no value file -> ledger absent, "not set up"', () => {
  const w = world();
  const env = { ...w.env, AIPEX_WORKSPACE: path.join(os.tmpdir(), 'aipex-nows-nonexistent'), PWD: os.tmpdir() };
  const old = process.cwd();
  process.chdir(os.tmpdir());
  try {
    const j = run(statusCli, ['--no-probe', '--json'], env);
    assert.equal(j.json.data.ledger.state, 'absent');
    assert.equal(j.json.data.ledger.reason, 'NO_LEDGER');
    assert.equal(j.json.data.ledger.ready, false);
    assert.match(run(statusCli, ['--no-probe'], env).out, /^Ledger: not set up$/m);
    assert.match(run(statusCli, ['--no-probe', '--lang', 'pt'], env).out, /^Registro: não configurado$/m);
  } finally { process.chdir(old); }
});

test('N1: status ledger.tasks counts only routed outcomes, not cortex.close', () => {
  const w = world({ ledger: [...LEDGER,
    { t: 'cortex.open', id: 'c1', at: '2026-12-01T09:00:00Z', harness: 'h-a' },
    { t: 'cortex.close', id: 'c1', at: '2026-12-01T09:05:00Z', tokens: 5 }] });
  assert.equal(run(statusCli, ['--no-probe', '--json'], w.env).json.data.ledger.tasks, 3);
});

test('N3: unreadable ledger with --json emits an error envelope', () => {
  const w = world();
  fs.mkdirSync(wsPath(w.env.AIPEX_WORKSPACE, 'ledger'), { recursive: true });
  const r = run(spendCli, ['--week', '--json'], w.env);
  assert.equal(r.code, 3);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.errors[0].id, 'LEDGER_UNREADABLE');
});

test('B1: weekDigest on 50k lines in a far time zone stays fast (formatter reused)', () => {
  const lines = [];
  for (let i = 0; i < 25000; i++) {
    lines.push({ t: 'decision', id: `d${i}`, at: '2026-12-01T09:00:00Z', harness: 'h-a', class: 'standard', unit: 'u' });
    lines.push({ t: 'outcome', id: `d${i}`, at: new Date(Date.UTC(2026, 11, 1, 9, 0, 0) + i * 1000).toISOString(), tokens: 10 });
  }
  // A one-off pause on a loaded machine (full suite, one slow core) must not fail it: take the best of 3 runs. Rebuilding the
  // formatter per line costs far more than the limit, so a real regression still fails every run.
  let ms = Infinity; let d;
  for (let n = 0; n < 3 && ms >= 1000; n++) {
    const t0 = performance.now();
    d = weekDigest(lines, { since: '2026-11-30', until: '2026-12-03', timeZone: 'Pacific/Kiritimati', now: Date.parse(NOW), effective: { accounts: [] }, catalog: { rungs: [] } });
    ms = Math.min(ms, performance.now() - t0);
  }
  assert.equal(d.tasks, 25000);
  assert.ok(ms < 1000, `weekDigest took ${ms} ms (best of up to 3)`);
});

test('N2: an outcome closed without --tokens counts in tasks, not in reported or estimated', () => {
  const lines = [
    ...LEDGER,
    { t: 'decision', id: 'd4', at: '2026-12-01T10:00:00Z', harness: 'h-a', account: 'a1', rung: 'r1', class: 'standard', unit: 'u4' },
    { t: 'outcome', id: 'd4', at: '2026-12-01T10:10:00Z', result: 'ok', tokens: null, estimated: false },
  ];
  const d = run(spendCli, ['--week', '--json'], world({ ledger: lines }).env).json.data;
  assert.equal(d.tasks, 3);
  assert.deepEqual(d.reported, { tasks: 1, tokens: 1000 });
  assert.deepEqual(d.estimated, { tasks: 1, tokens: 400 });
});
