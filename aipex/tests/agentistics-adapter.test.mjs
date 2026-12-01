// Spec 019 §6 unit layer: detection, result normalizer, plan-limits mapper, Nay roster builder, hint gate.
// No test reaches the real Agentistics: the probe runs only against a stub on a temp PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aipeDir } from '../scripts/lib/paths.mjs';
import {
  detect, probeAgentop, liveFromSessions, normalizeResult, ackFor, OPERATIONS, mapPlanLimits, buildNayRoster,
  hintDecision, hintText, HINT_IDS,
} from '../scripts/lib/agentistics-core.mjs';
import { isolatedEnv, fakeAgentop } from './fixtures/agentistics/env.mjs';

const NOW = Date.parse('2026-11-24T14:00:00Z');
const DAY = 86400000;

test('detection: off never probes; auto/on x S1/S2/S3', () => {
  let probes = 0;
  const probe = (ans) => () => { probes++; return ans; };
  const s1 = { AGENTOP_MANAGED_ID: 'abc' };
  assert.deepEqual(detect({ mode: 'off', env: s1, s3: true, probe: probe([]) }),
    { mode: 'off', active: false, cli: false, s1: false, s2: false, s3: false, warnings: [] });
  assert.equal(probes, 0);
  // S1 alone: active, no probe started.
  let d = detect({ mode: 'auto', env: s1, probe: probe(null) });
  assert.equal(d.active, true); assert.equal(d.cli, true); assert.equal(d.s2, null); assert.equal(probes, 0);
  // S2 alone.
  d = detect({ mode: 'auto', env: {}, probe: probe([]) });
  assert.deepEqual([d.active, d.cli, d.s1, d.s2], [true, true, false, true]);
  // S3 alone: MCP mirroring only, no CLI engine.
  d = detect({ mode: 'auto', env: {}, s3: true, probe: probe(null) });
  assert.deepEqual([d.active, d.cli, d.s3], [true, false, true]);
  // Nothing.
  d = detect({ mode: 'auto', env: {}, probe: probe(null) });
  assert.deepEqual([d.active, d.cli, d.warnings], [false, false, []]);
  // "on" without signals warns and falls back.
  d = detect({ mode: 'on', env: {}, probe: probe(null) });
  assert.equal(d.active, false);
  assert.deepEqual(d.warnings.map((w) => w.id), ['AGENTISTICS_UNAVAILABLE']);
  assert.deepEqual(detect({ mode: 'on', env: s1 }).warnings, []);
});

test('probe: runs only "agentop session ls --json" without a shell; null on missing binary, exit != 0, timeout', () => {
  assert.equal(probeAgentop(isolatedEnv()), null); // no agentop on PATH
  const f = fakeAgentop({ sessions: [{ id: 'a1', status: 'running' }, { id: 'b2', status: 'exited' }, { nope: 1 }] });
  const s = probeAgentop(f.env());
  assert.deepEqual(s.map((x) => x.id), ['a1', 'b2']);
  assert.deepEqual([...liveFromSessions(s)], ['a1']);
  assert.deepEqual(f.calls(), [['session', 'ls', '--json']]);
  assert.equal(probeAgentop(fakeAgentop({ exit: 3 }).env()), null);
  assert.equal(probeAgentop(fakeAgentop({ sleepMs: 3000 }).env(), { timeoutMs: 300 }), null);
});

test('normalizer: every code of 018 §3.5 per operation', () => {
  const n = normalizeResult;
  for (const op of OPERATIONS) {
    assert.equal(n(op, null), 'unavailable');
    assert.equal(n(op, { error: 'timeout' }), 'unavailable');
    assert.equal(n(op, { ok: true }), 'ok');
    assert.equal(n(op, { ok: true, already: true }), 'already');
    assert.equal(n(op, { error: 'boom' }), 'error');
  }
  assert.equal(n('session.setRole', { changed: true }), 'ok');
  assert.equal(n('session.setRole', { changed: false }), 'already');
  assert.equal(n('session.setRole', { error: { code: 'no_task', status: 422 } }), 'no_task');
  assert.equal(n('session.setRole', { error: 'not_found' }), 'not_live');
  assert.equal(n('session.setRole', { error: { code: 'x', status: 403 } }), 'denied');
  assert.equal(n('task.linkSession', { error: { code: 'leader_only', status: 422 } }), 'leader_only');
  assert.equal(n('task.linkSession', { error: 'no_such_task' }), 'no_such_task');
  assert.equal(n('task.linkSession', { error: 'forbidden' }), 'denied');
  assert.equal(n('group.join', { group: null }), 'no_group');
  assert.equal(n('group.join', { error: 'forbidden' }), 'error');
  assert.equal(n('session.adopt', { error: 'unsupported' }), 'unsupported');
  assert.equal(n('session.adopt', { error: 'not_live' }), 'not_live');
  assert.equal(n('session.adopt', { error: 'leader_only' }), 'error'); // not in its vocabulary
  assert.throws(() => n('session.close', {}), /unknown operation/);
  assert.deepEqual(ackFor('already'), { result: 'ok', code: 'already' });
  assert.deepEqual(ackFor('leader_only'), { result: 'failed', code: 'leader_only' });
});

const ref = (h, a) => `sha256:${crypto.createHash('sha256').update(`${h}:${a}`).digest('hex')}`;

test('plan-limits mapper: windows, pace, hold, stale, unmapped, no reading; labels and recommendation discarded', () => {
  const input = {
    budgets: [
      { harness: 'h-a', plan: 'Plan Big', account: 'acc_1', accountLabel: 'Mine', fiveHourPct: 62, weekPct: 41,
        weekResetsAt: Date.parse('2026-11-27T00:00:00Z'), updatedAt: NOW - 60000, stale: false, paceStatus: 'over',
        status: 'hold', note: 'x', suggestedParallel: 0 },
      { harness: 'h-b', account: 'acc_2', fiveHourPct: 120, stale: true, paceStatus: 'weird', status: 'ok' },
      { harness: 'h-c', account: 'acc_3', fiveHourPct: 10 },
      { harness: 'h-d', account: 'acc_4', fiveHourPct: null, weekPct: 3 },
    ],
    recommendation: { harness: 'h-a', model: 'm', cadence: { parallel: 3 } },
  };
  const accounts = [{ id: ref('h-a', 'acc_1') }, { id: ref('h-b', 'acc_2') }, { id: ref('h-d', 'acc_4') }];
  const r = mapPlanLimits(input, { accounts, ttlMinutes: 30, now: NOW });
  assert.deepEqual(r.failures.map((f) => [f.harness, f.code]), [['h-c', 'ACCOUNT_UNMAPPED'], ['h-d', 'NO_READING']]);
  const [a, b] = r.observations;
  assert.deepEqual(a, {
    origin: 'agentistics', harness: 'h-a', accountRef: ref('h-a', 'acc_1'), observedAt: '2026-11-24T13:59:00.000Z',
    windows: [
      { id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used: 62, cap: 100, usedPct: 62, remainingPct: 38, remaining: 38, resetAt: null, pace: 'over' },
      { id: 'week', kind: 'fixed', span: 'P7D', unit: 'pct', used: 41, cap: 100, usedPct: 41, remainingPct: 59, remaining: 59, resetAt: '2026-11-27T00:00:00.000Z', pace: 'over' },
    ],
    blocked: true, confidence: 'measured',
  });
  assert.equal(b.blocked, false);
  assert.equal(b.windows.length, 1);
  assert.equal(b.windows[0].usedPct, 100);
  assert.equal(b.windows[0].pace, 'unknown');
  assert.equal(b.sourceStale, true); // the tool's stale flag is kept, observedAt is not faked
  const text = JSON.stringify(r);
  for (const banned of ['Plan Big', 'Mine', 'recommendation', 'cadence', 'acc_1', 'suggestedParallel']) assert.ok(!text.includes(banned), banned);
  assert.deepEqual(mapPlanLimits(null), { observations: [], failures: [] });
});

test('Nay roster builder: arrangement, fronts, workers; replaced and dead sessions left out', () => {
  const records = [
    { id: 'mgr-01', role: 'manager', product: 'Demo', front: '', superior: '' },
    { id: 'lead-b2', role: 'leader', product: 'Demo', front: 'Billing', superior: 'mgr-01', task: 't-101', handoffDoc: 'h.md' },
    { id: 'lead-a1', role: 'leader', product: 'Demo', front: 'Billing', superior: 'mgr-01', replaced_by: 'lead-b2' },
    { id: 'wrk-7', role: 'worker', superior: 'lead-b2' },
    { id: 'wrk-8', role: 'worker', superior: 'lead-b2' },
  ];
  const r = buildNayRoster({ records, live: new Set(['mgr-01', 'lead-b2', 'wrk-7']), workspaceId: 'ws-7f2c', now: NOW });
  assert.deepEqual(r, {
    schema: 'aipex/nay-roster/1', updatedAt: '2026-11-24T14:00:00.000Z', workspaceId: 'ws-7f2c', arrangement: 'B',
    manager: 'mgr-01', fronts: [{ product: 'Demo', front: 'Billing', leader: 'lead-b2', task: 't-101', handoffDoc: 'h.md', workers: ['wrk-7'] }],
  });
  const a = buildNayRoster({ records: records.slice(1), now: NOW });
  assert.equal(a.arrangement, 'A');
  assert.equal(a.manager, null);
  assert.deepEqual(a.fronts[0].workers, ['wrk-7', 'wrk-8']);
});

test('hint gate: on by default, TTY only, never with --json/--quiet/off/detected; 7-day cadence; rotation', () => {
  const base = { hints: { agentistics: true, periodDays: 7 }, tty: true, now: NOW };
  const first = hintDecision(base);
  assert.equal(first.show, true);
  assert.equal(first.textId, 'HINT_AGENTISTICS_1');
  assert.deepEqual(first.state, { schema: 'aipex/hints/1', agentistics: { lastShownAt: '2026-11-24T14:00:00.000Z', lastTextId: 'HINT_AGENTISTICS_1', count: 1 } });
  assert.equal(hintDecision({ ...base, hints: {} }).show, true); // default on
  for (const off of [{ tty: false }, { json: true }, { quiet: true }, { mode: 'off' }, { detected: true }, { hints: { agentistics: false } }]) {
    assert.equal(hintDecision({ ...base, ...off }).show, false, JSON.stringify(off));
  }
  // +6 days suppressed, +8 days shown with the next text; three showings, three texts.
  assert.equal(hintDecision({ ...base, state: first.state, now: NOW + 6 * DAY }).show, false);
  let state = first.state;
  const seen = [first.textId];
  for (let i = 1; i <= 3; i++) {
    const d = hintDecision({ ...base, state, now: NOW + i * 8 * DAY });
    assert.equal(d.show, true);
    assert.notEqual(d.textId, seen[seen.length - 1]);
    seen.push(d.textId);
    state = d.state;
  }
  assert.deepEqual(seen, ['HINT_AGENTISTICS_1', 'HINT_AGENTISTICS_2', 'HINT_AGENTISTICS_3', 'HINT_AGENTISTICS_1']);
  assert.equal(state.agentistics.count, 4);
  // periodDays below 7 never makes it more frequent; above 7 makes it rarer.
  assert.equal(hintDecision({ ...base, hints: { periodDays: 1 }, state: first.state, now: NOW + 6 * DAY }).show, false);
  assert.equal(hintDecision({ ...base, hints: { periodDays: 30 }, state: first.state, now: NOW + 8 * DAY }).show, false);
  // Texts: at least three, en and pt, two lines max, the off command, no exclamation.
  assert.ok(HINT_IDS.length >= 3);
  for (const id of HINT_IDS) for (const l of ['en', 'pt']) {
    const t = hintText(id, l);
    assert.match(t, /aipex hints off$/);
    assert.ok(!t.includes('!') && t.split('\n').length <= 2);
  }
});

// --- role.mjs fallbacks (019 §3.1-3.2, 018 A12): temp HOME and workspace, stub agentop on a temp PATH ---
const ROLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'role.mjs');
function sandbox(userConfig) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'agx-ws-'));
  fs.mkdirSync(aipeDir(ws));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agx-home-'));
  if (userConfig) fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(userConfig));
  const role = (args, env = isolatedEnv(), input = '') => spawnSync(process.execPath, [ROLE, ...args],
    { cwd: ws, encoding: 'utf8', input, env: { ...env, AIPEX_HOME: home, HOME: home, AIPEX_LANG: 'en', AIPEX_WORKSPACE: ws } });
  return { ws, home, role };
}
const ctx = (r) => JSON.parse(r.stdout).hookSpecificOutput.additionalContext;

test('sessionId: AGENTOP_MANAGED_ID is the last fallback, after the hook session_id; ignored when off', () => {
  const s = sandbox();
  const env = { ...isolatedEnv(), AGENTOP_MANAGED_ID: 'mgd1' };
  // A phase-1 role registered under the conversation id still matches inside Agentistics.
  assert.equal(s.role(['set', '--session', 'conv1', '--role', 'leader', '--front', 'F']).status, 0);
  const c = ctx(s.role(['context', '--stdin'], env, '{"session_id":"conv1"}'));
  assert.match(c, /session id is conv1/);
  assert.match(c, /This session is leader of front "F"/);
  // No other id: the managed id answers (CLI calls without --session or hook stdin).
  assert.equal(s.role(['set', '--role', 'worker'], env).status, 0);
  assert.equal(JSON.parse(s.role(['get', '--session', 'mgd1']).stdout).role, 'worker');
  assert.match(ctx(s.role(['context'], env)), /session id is mgd1/);
  assert.match(ctx(s.role(['context'], { ...env, AIPEX_SESSION_ID: 'aip1' })), /session id is aip1/);
  const off = sandbox({ agentistics: { mode: 'off' } });
  assert.match(ctx(off.role(['context'], env)), /No session id was visible/);
});

test('A12: role.mjs starts agentop only as "session ls --json", never with mode off or a user liveSessionsCommand', () => {
  const f = fakeAgentop({ sessions: [{ id: 'w1', status: 'running', label: 'x' }, { id: 'w2', status: 'exited' }] });
  const s = sandbox();
  s.role(['set', '--session', 'l1', '--role', 'leader', '--product', 'P', '--front', 'F'], f.env());
  s.role(['set', '--session', 'w1', '--role', 'worker', '--superior', 'l1'], f.env());
  s.role(['set', '--session', 'w2', '--role', 'worker', '--superior', 'l1'], f.env());
  const roster = s.role(['roster'], f.env()).stdout;
  assert.match(roster, /w1\s+l1\s+live/);
  assert.doesNotMatch(roster, /w2/);
  const inh = JSON.parse(s.role(['inherit', '--session', 'l2', '--from', 'l1'], f.env()).stdout);
  assert.deepEqual(inh.data.subordinates, [{ id: 'w1', role: 'worker', live: true }, { id: 'w2', role: 'worker', live: false }]);
  assert.ok(f.calls().length >= 2);
  for (const c of f.calls()) assert.deepEqual(c, ['session', 'ls', '--json']);

  const g = fakeAgentop({ sessions: [] });
  const off = sandbox({ agentistics: { mode: 'off' } });
  off.role(['set', '--session', 'l1', '--role', 'leader'], g.env());
  off.role(['roster'], g.env());
  off.role(['inherit', '--session', 'l2', '--from', 'l1'], g.env());
  off.role(['context'], g.env({ AIPEX_SESSION_ID: 'l2' }));
  assert.deepEqual(g.calls(), []);
  // With a user liveSessionsCommand liveness never comes from agentop; only the Nay roster detection may probe (019 §3.1).
  const h = fakeAgentop({ sessions: [{ id: 'zz', status: 'running' }] });
  const own = sandbox({ liveSessionsCommand: [process.execPath, '-e', "console.log('l1')"] });
  own.role(['set', '--session', 'l1', '--role', 'leader'], h.env());
  own.role(['set', '--session', 'zz', '--role', 'worker', '--superior', 'l1'], h.env());
  assert.doesNotMatch(own.role(['roster'], h.env()).stdout, /zz/);
  own.role(['inherit', '--session', 'l2', '--from', 'l1'], h.env());
  for (const c of h.calls()) assert.deepEqual(c, ['session', 'ls', '--json']);
});

test('ROLE_MISMATCH: a coordinator whose Agentistics label lacks the leader tag gets one line; never without the probe', () => {
  const sessions = [
    { id: 'l1', status: 'running', label: 'Billing front' },
    { id: 'l2', status: 'running', label: '[ LÍDER ] - Billing' },
    { id: 'm1', status: 'running', label: '[ LEADER ] Management' },
    { id: 'w1', status: 'running', label: 'worker' },
  ];
  const f = fakeAgentop({ sessions });
  const s = sandbox();
  for (const [id, r] of [['l1', 'leader'], ['l2', 'leader'], ['m1', 'manager'], ['w1', 'worker']]) s.role(['set', '--session', id, '--role', r], f.env());
  const line = /ROLE_MISMATCH: registered as leader, but the Agentistics label lacks \[ LEADER \]\. Nothing was changed\./;
  assert.match(ctx(s.role(['context'], f.env({ AIPEX_SESSION_ID: 'l1' }))), line);
  for (const id of ['l2', 'm1', 'w1']) assert.doesNotMatch(ctx(s.role(['context'], f.env({ AIPEX_SESSION_ID: id }))), /ROLE_MISMATCH/);
  assert.doesNotMatch(ctx(s.role(['context'], { ...isolatedEnv(), AIPEX_SESSION_ID: 'l1' })), /ROLE_MISMATCH/);
  assert.ok(JSON.parse(s.role(['get', '--session', 'l1']).stdout).role === 'leader'); // never mutated
  const pt = ctx(s.role(['context'], f.env({ AIPEX_SESSION_ID: 'l1', AIPEX_LANG: 'pt' })));
  const ptLine = pt.split('\n').find((l) => l.startsWith('ROLE_MISMATCH'));
  for (const l of [ptLine, ctx(s.role(['context'], f.env({ AIPEX_SESSION_ID: 'l1' }))).split('\n').at(-1)]) assert.ok(l.length <= 120, l);
});
