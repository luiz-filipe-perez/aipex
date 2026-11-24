// Spec 019 §6 unit layer: detection, result normalizer, plan-limits mapper, Nay roster builder, hint gate.
// No test reaches the real Agentistics: the probe runs only against a stub on a temp PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
  assert.equal(b.observedAt, new Date(NOW - 31 * 60000).toISOString()); // stale: backdated past the TTL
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
