// Durable limit-driven handoff tests (Spec 018 §3.9, Spec 019 §3.3).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  PACKET_SCHEMA, PacketError, createPacket, claimPacket,
  checkElection, detectGitDrift, renderMarkdown,
} from '../scripts/lib/handoff-packet-core.mjs';
import { normalizeResult, ackFor } from '../scripts/lib/agentistics-core.mjs';
import { wsPath } from '../scripts/lib/paths.mjs';
import { isolatedEnv, fakeAgentop } from './fixtures/agentistics/env.mjs';
import { FakeAgentistics } from './fixtures/agentistics/fake-adapter.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HANDOFF_CLI = path.join(ROOT, 'scripts', 'handoff.mjs');
const AGENTISTICS_CLI = path.join(ROOT, 'scripts', 'agentistics.mjs');
const ROLE_CLI = path.join(ROOT, 'scripts', 'role.mjs');

const tmp = (p = 'aipex-hd-') => fs.mkdtempSync(path.join(os.tmpdir(), p));

function gitRepo(dir) {
  const g = (args) => execFileSync('git', ['-C', dir, ...args], {
    env: { ...isolatedEnv(), GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.invalid' },
    encoding: 'utf8',
  });
  g(['init', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'README.md'), 'init\n');
  g(['add', 'README.md']);
  g(['commit', '-m', 'init']);
  return g;
}

function makeWorkspace({ withGit = false } = {}) {
  const ws = tmp('aipex-ws-');
  const home = tmp('aipex-home-');
  fs.mkdirSync(path.join(ws, '.aipe'), { recursive: true });
  let git = null;
  if (withGit) git = gitRepo(ws);
  const baseEnv = { ...isolatedEnv(), HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws, AIPEX_NOW: '2026-11-25T12:00:00Z' };
  return { ws, home, baseEnv, git };
}

function runJson(script, args, env, cwd) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

// ---- Pure unit tests ----

test('handoff-packet-core: validation, email/secret rejection, claim idempotency, ALREADY_CLAIMED exit 5', () => {
  const now = '2026-11-25T12:00:00Z';
  assert.throws(() => createPacket({ id: '../bad' }, now), (e) => e instanceof PacketError && e.id === 'INVALID_ID' && e.exit === 2);
  assert.throws(() => createPacket({ id: 'p1', from: { accountRef: 'user@example.com' } }, now), (e) => e.id === 'INVALID_ACCOUNT_REF' && e.exit === 2);
  assert.throws(() => createPacket({ id: 'p1', from: { accountRef: 'sk-1234567890abcdef' } }, now), (e) => e.id === 'INVALID_ACCOUNT_REF' && e.exit === 2);

  const pkt = createPacket({
    id: 'pkt-1',
    kind: 'leader',
    reason: 'limit',
    from: { session: 'lead-1', harness: 'harness-a', model: 'model-x', accountRef: 'acct-a' },
    limit: { window: '5h', usedPct: 92, resetAt: '2026-11-25T15:00:00Z', blocked: true },
    work: { product: 'Demo', front: 'Core', summary: 'Paused at 92%', done: ['step 1'], next: 'step 2' },
    governance: { autonomous: true, authorizations: ['commit'], deferred: ['push'] },
  }, now);
  assert.equal(pkt.schema, PACKET_SCHEMA);
  assert.equal(pkt.status, 'open');

  const c1 = claimPacket(pkt, { session: 'lead-2', harness: 'harness-b', model: 'model-y', accountRef: 'acct-b' }, '2026-11-25T12:05:00Z');
  assert.equal(c1.idempotent, false);
  assert.equal(c1.packet.status, 'claimed');
  assert.equal(c1.packet.to.session, 'lead-2');

  const c2 = claimPacket(c1.packet, { session: 'lead-2' }, '2026-11-25T12:06:00Z');
  assert.equal(c2.idempotent, true);

  assert.throws(
    () => claimPacket(c1.packet, { session: 'lead-rival' }, '2026-11-25T12:07:00Z'),
    (e) => e instanceof PacketError && e.id === 'ALREADY_CLAIMED' && e.exit === 5,
  );
});

test('handoff-packet-core: checkElection, resetReady, detectGitDrift, renderMarkdown <= 80 lines', () => {
  const pkt = createPacket({
    id: 'pkt-reset',
    kind: 'leader',
    reason: 'limit',
    limit: { window: '5h', usedPct: 95, resetAt: '2026-11-25T15:00:00Z' },
    work: { product: 'Demo', front: 'Billing', done: Array.from({ length: 12 }, (_, i) => `d${i}`), traps: ['t1', 't2'] },
    governance: { autonomous: true, authorizations: ['test'], deferred: ['release'] },
  }, '2026-11-25T12:00:00Z');

  const before = checkElection([pkt], { product: 'Demo', front: 'Billing', nowMs: Date.parse('2026-11-25T14:59:59Z') });
  assert.equal(before.claimable, true);
  assert.equal(before.resetReady, false);
  assert.equal(before.activeHolder, null);

  const after = checkElection([pkt], { product: 'Demo', front: 'Billing', nowMs: Date.parse('2026-11-25T15:00:00Z') });
  assert.equal(after.resetReady, true);

  const drift = detectGitDrift(
    { branch: 'main', head: 'aaa111', dirty: false },
    { branch: 'feat/x', head: 'bbb222', dirty: true },
  );
  assert.deepEqual(drift.map((d) => d.id), ['GIT_BRANCH_CHANGED', 'GIT_HEAD_MOVED', 'GIT_DIRTY']);

  const md = renderMarkdown(pkt);
  assert.ok(md.trimEnd().split('\n').length <= 80);
  assert.match(md, /Autonomous: ON/);
  assert.match(md, /## 7\. Subagents & background tasks/);
  assert.match(md, /- Subagents: none live/);
  assert.match(md, /- Background tasks \/ Monitors: unknown \(not declared/);

  const pktWithBg = createPacket({
    ...pkt,
    work: { ...pkt.work, subagents: ['sub-1'], backgroundTasks: ['monitor-1'] },
  }, '2026-12-03T10:00:00.000Z');
  const mdBg = renderMarkdown(pktWithBg);
  assert.ok(mdBg.trimEnd().split('\n').length <= 80);
  assert.match(mdBg, /- Subagents: sub-1/);
  assert.match(mdBg, /- Background tasks \/ Monitors: monitor-1/);
});

// ---- E2E WITHOUT Agentistics ----

test('E2E without Agentistics: save, check (resetReady false->true), resume, rival exit 5, idempotent rerun, git drift', () => {
  const { ws, baseEnv, git } = makeWorkspace({ withGit: true });

  // Register predecessor leader & worker in local role registry
  assert.equal(runJson(ROLE_CLI, ['set', '--session', 'lead-old', '--role', 'leader', '--product', 'Demo', '--front', 'Core'], baseEnv, ws).status, 0);
  assert.equal(runJson(ROLE_CLI, ['set', '--session', 'wrk-1', '--role', 'worker', '--product', 'Demo', '--front', 'Core', '--superior', 'lead-old'], baseEnv, ws).status, 0);

  const save = runJson(HANDOFF_CLI, [
    'save', '--id', 'lim-01', '--kind', 'leader', '--reason', 'limit',
    '--from-session', 'lead-old', '--from-harness', 'harness-a', '--from-model', 'model-x', '--from-account', 'acct-1',
    '--product', 'Demo', '--front', 'Core',
    '--summary', 'Quota hit at 91%', '--done', 'spec updated', '--next', 'run final suite',
    '--autonomous', '--until', '2026-11-25T18:00:00Z', '--auth', 'commit', '--defer', 'push',
    '--limit-window', '5h', '--limit-pct', '91', '--limit-reset', '2026-11-25T15:00:00Z', '--limit-blocked',
    '--render-md', '--json',
  ], baseEnv, ws);
  assert.equal(save.status, 0, save.stderr);
  assert.ok(fs.existsSync(path.join(wsPath(ws, 'handoffs'), 'lim-01.json')));
  assert.ok(fs.existsSync(path.join(wsPath(ws, 'handoffs'), 'lim-01.md')));

  // check before reset -> claimable: true, resetReady: false
  const chkBefore = runJson(HANDOFF_CLI, ['check', '--id', 'lim-01', '--json'], baseEnv, ws);
  assert.equal(chkBefore.status, 0);
  assert.equal(chkBefore.json.data.claimable, true);
  assert.equal(chkBefore.json.data.resetReady, false);

  // check at/after reset -> resetReady: true
  const chkAfter = runJson(HANDOFF_CLI, ['check', '--id', 'lim-01', '--json'], { ...baseEnv, AIPEX_NOW: '2026-11-25T15:00:00Z' }, ws);
  assert.equal(chkAfter.status, 0);
  assert.equal(chkAfter.json.data.resetReady, true);

  // Resume from new session on another harness/model/account
  const res = runJson(HANDOFF_CLI, [
    'resume', '--id', 'lim-01', '--session', 'lead-new',
    '--harness', 'harness-b', '--model', 'model-y', '--account', 'acct-2', '--json',
  ], baseEnv, ws);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.data.status, 'resumed');
  assert.equal(res.json.data.governance.autonomous, true);
  assert.deepEqual(res.json.data.governance.authorizations, ['commit']);
  assert.deepEqual(res.json.data.governance.deferred, ['push']);
  assert.equal(res.json.data.limit.window, '5h');
  assert.equal(res.json.data.work.next, 'run final suite');
  assert.equal(res.json.data.agentistics.active, false);
  assert.equal(res.json.data.coreInherit.handoff.to, 'lead-new');

  // Subordinate re-pointed to lead-new
  const wrk = JSON.parse(fs.readFileSync(path.join(wsPath(ws, 'roles'), 'wrk-1.json'), 'utf8'));
  assert.equal(wrk.superior, 'lead-new');

  // Rival session claim/resume -> exit 5 ALREADY_CLAIMED, file untouched
  const beforeRival = fs.readFileSync(path.join(wsPath(ws, 'handoffs'), 'lim-01.json'), 'utf8');
  const rival = runJson(HANDOFF_CLI, ['claim', '--id', 'lim-01', '--session', 'lead-rival', '--json'], baseEnv, ws);
  assert.equal(rival.status, 5);
  assert.equal(rival.json.errors[0].id, 'ALREADY_CLAIMED');
  assert.equal(rival.json.needsApproval.id, 'ALREADY_CLAIMED');
  assert.equal(fs.readFileSync(path.join(wsPath(ws, 'handoffs'), 'lim-01.json'), 'utf8'), beforeRival);

  // Same successor reruns resume -> idempotent exit 0
  const rerun = runJson(HANDOFF_CLI, ['resume', '--id', 'lim-01', '--session', 'lead-new', '--json'], baseEnv, ws);
  assert.equal(rerun.status, 0);
  assert.equal(rerun.json.data.idempotent, true);

  // Add commit -> GIT_HEAD_MOVED drift warning
  fs.writeFileSync(path.join(ws, 'extra.txt'), 'change\n');
  git(['add', 'extra.txt']);
  git(['commit', '-m', 'second']);
  const showDrift = runJson(HANDOFF_CLI, ['show', '--id', 'lim-01', '--json'], baseEnv, ws);
  assert.equal(showDrift.status, 0);
  assert.ok(showDrift.json.warnings.some((w) => w.id === 'GIT_HEAD_MOVED'));
});

// ---- E2E WITH Agentistics ----

test('E2E with Agentistics: leader resume drives D5 handoff, switchAccount normalizer, worker handoff skips leader inherit', () => {
  const { ws, baseEnv } = makeWorkspace({ withGit: true });
  const fake = new FakeAgentistics({
    live: ['lead-a', 'lead-b', 'wrk-9'],
    roles: { 'lead-a': 'leader' },
    links: { 'lead-a': 't-42' },
    groups: [{ id: 'g-1', sessions: ['lead-a'] }],
    parents: { 'wrk-9': 'lead-a' },
  });
  const ag = fakeAgentop({ sessions: fake.sessions() });
  const env = { ...baseEnv, ...ag.env({ AGENTOP_MANAGED_ID: 'lead-b' }) };

  assert.equal(runJson(ROLE_CLI, ['set', '--session', 'lead-a', '--role', 'leader', '--product', 'Demo', '--front', 'Api', '--task', 't-42'], env, ws).status, 0);
  assert.equal(runJson(ROLE_CLI, ['set', '--session', 'wrk-9', '--role', 'worker', '--product', 'Demo', '--front', 'Api', '--superior', 'lead-a'], env, ws).status, 0);

  const save = runJson(HANDOFF_CLI, [
    'save', '--id', 'ag-lim-1', '--kind', 'leader', '--reason', 'limit',
    '--from-session', 'lead-a', '--from-harness', 'harness-a', '--from-model', 'model-x',
    '--product', 'Demo', '--front', 'Api', '--task', 't-42', '--group', 'Demo/Api', '--leads', 't-42,t-43',
    '--next', 'finish QA', '--json',
  ], env, ws);
  assert.equal(save.status, 0);

  const res = runJson(HANDOFF_CLI, [
    'resume', '--id', 'ag-lim-1', '--session', 'lead-b', '--harness', 'harness-b', '--model', 'model-y', '--json',
  ], env, ws);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.json.data.agentistics.active, true);
  assert.equal(res.json.data.agentistics.recommendSwitchAccount, true);
  assert.equal(res.json.data.agentistics.group, 'Demo/Api');
  assert.deepEqual(res.json.data.agentistics.leads, ['t-42', 't-43']);
  assert.ok(res.json.data.agentistics.adapterPlan.steps.length > 0);

  // Drive the returned plan to completion in D5 order
  let plan = res.json.data.agentistics.adapterPlan;
  while (!plan.complete) {
    const step = plan.steps.find((s) => s.id === plan.next);
    let code = 'ok';
    if (step.kind === 'adapter') {
      const raw = fake.call(step.op, step.args);
      code = normalizeResult(step.op, raw);
    }
    const { result, code: c } = ackFor(code);
    const ack = runJson(AGENTISTICS_CLI, ['handoff', '--session', 'lead-b', '--from', 'lead-a', '--ack', step.id, '--result', result, '--code', c,
      ...(step.id === 'role' ? ['--readback', JSON.stringify({ role: 'leader', title: '[ LEADER ] - n' })] : step.id === 'close' ? ['--readback', JSON.stringify({ alive: false })] : [])], env, ws);
    assert.equal(ack.status, 0, ack.stderr);
    plan = ack.json.data;
  }
  assert.deepEqual(fake.ops(), ['session.setRole', 'task.linkSession', 'group.join', 'session.adopt', 'retire']);

  // Verify normalizeResult('session.switchAccount', ...)
  assert.equal(normalizeResult('session.switchAccount', { ok: true }), 'ok');
  assert.equal(normalizeResult('session.switchAccount', { already: true }), 'already');
  assert.equal(normalizeResult('session.switchAccount', { error: 'no_account' }), 'no_account');
  assert.equal(normalizeResult('session.switchAccount', { error: 'not_live' }), 'not_live');
  assert.equal(normalizeResult('session.switchAccount', { error: 'denied' }), 'denied');
  assert.equal(normalizeResult('session.switchAccount', { error: 'unsupported' }), 'unsupported');
  assert.equal(normalizeResult('session.switchAccount', null), 'unavailable');

  // Worker limit handoff saves and resumes preserving task/subtask/done/next without calling leader inherit
  const wSave = runJson(HANDOFF_CLI, [
    'save', '--id', 'wrk-lim-1', '--kind', 'worker', '--reason', 'limit',
    '--from-session', 'wrk-9', '--task', 't-42', '--subtask', 's-99',
    '--done', 'wrote module', '--next', 'run unit tests', '--json',
  ], env, ws);
  assert.equal(wSave.status, 0);

  const wRes = runJson(HANDOFF_CLI, ['resume', '--id', 'wrk-lim-1', '--session', 'wrk-10', '--json'], env, ws);
  assert.equal(wRes.status, 0, wRes.stderr);
  assert.equal(wRes.json.data.work.task, 't-42');
  assert.equal(wRes.json.data.work.subtask, 's-99');
  assert.deepEqual(wRes.json.data.work.done, ['wrote module']);
  assert.equal(wRes.json.data.work.next, 'run unit tests');
  assert.equal(wRes.json.data.coreInherit, null);
  assert.equal(wRes.json.data.agentistics.adapterPlan, null);
});

// ---- QA non-blocking notes regression tests ----

test('handoff CLI: --input nonexistent file, invalid JSON, and null/non-object JSON exit 2 with INVALID_INPUT', () => {
  const { ws, baseEnv } = makeWorkspace();

  const missing = runJson(HANDOFF_CLI, ['save', '--id', 'in-missing', '--input', 'does-not-exist.json', '--json'], baseEnv, ws);
  assert.equal(missing.status, 2);
  assert.equal(missing.json.ok, false);
  assert.equal(missing.json.errors[0].id, 'INVALID_INPUT');

  const nullFile = path.join(ws, 'null.json');
  fs.writeFileSync(nullFile, 'null');
  const nullRes = runJson(HANDOFF_CLI, ['save', '--id', 'in-null', '--input', nullFile, '--json'], baseEnv, ws);
  assert.equal(nullRes.status, 2);
  assert.equal(nullRes.json.ok, false);
  assert.equal(nullRes.json.errors[0].id, 'INVALID_INPUT');

  const arrFile = path.join(ws, 'arr.json');
  fs.writeFileSync(arrFile, '[1, 2, 3]');
  const arrRes = runJson(HANDOFF_CLI, ['save', '--id', 'in-arr', '--input', arrFile, '--json'], baseEnv, ws);
  assert.equal(arrRes.status, 2);
  assert.equal(arrRes.json.ok, false);
  assert.equal(arrRes.json.errors[0].id, 'INVALID_INPUT');
});

test('handoff-packet-core: checkElection treats resumed packet as activeClaim/activeHolder', () => {
  const openOld = createPacket({
    id: 'pkt-old-open',
    kind: 'leader',
    reason: 'limit',
    work: { product: 'Demo', front: 'Core' },
  }, '2026-11-25T11:00:00Z');
  const pkt = createPacket({
    id: 'pkt-resumed',
    kind: 'leader',
    reason: 'limit',
    work: { product: 'Demo', front: 'Core' },
  }, '2026-11-25T12:00:00Z');
  const claimed = claimPacket(pkt, { session: 'lead-2', harness: 'harness-b' }, '2026-11-25T12:05:00Z').packet;
  const resumed = { ...claimed, status: 'resumed', to: { ...claimed.to, resumedAt: '2026-11-25T12:06:00Z' } };

  const single = checkElection([resumed], { id: 'pkt-resumed' });
  assert.equal(single.claimable, false);
  assert.equal(single.activeHolder, 'lead-2');
  assert.equal(single.claimedBy, 'lead-2');
  assert.equal(single.activeClaim.id, 'pkt-resumed');
  assert.equal(single.activeClaim.session, 'lead-2');

  const scoped = checkElection([openOld, resumed], { product: 'Demo', front: 'Core' });
  assert.equal(scoped.claimable, false);
  assert.equal(scoped.activeHolder, 'lead-2');
  assert.equal(scoped.activeClaim.id, 'pkt-resumed');
});

test('handoff CLI & core: --limit-pct non-numeric or outside 0..100 exits 2', () => {
  const { ws, baseEnv } = makeWorkspace();

  for (const bad of ['notanumber', '', '-1', '101', 'Infinity']) {
    const res = runJson(HANDOFF_CLI, ['save', '--id', 'pct-bad', '--limit-pct', bad, '--json'], baseEnv, ws);
    assert.equal(res.status, 2, `expected exit 2 for --limit-pct=${JSON.stringify(bad)}, got ${res.status}`);
    assert.equal(res.json.ok, false);
    assert.equal(res.json.errors[0].id, 'INVALID_LIMIT_PCT');
  }

  assert.throws(
    () => createPacket({ id: 'pct-core', limit: { usedPct: 120 } }, '2026-11-25T12:00:00Z'),
    (e) => e instanceof PacketError && e.id === 'INVALID_LIMIT_PCT' && e.exit === 2,
  );
  assert.throws(
    () => createPacket({ id: 'pct-core-nan', limit: { usedPct: NaN } }, '2026-11-25T12:00:00Z'),
    (e) => e instanceof PacketError && e.id === 'INVALID_LIMIT_PCT' && e.exit === 2,
  );

  const ok = runJson(HANDOFF_CLI, ['save', '--id', 'pct-ok', '--limit-pct', '0', '--json'], baseEnv, ws);
  assert.equal(ok.status, 0);
  assert.equal(ok.json.data.packet.limit.usedPct, 0);
});

test('handoff auto without Agentistics: composes save, lists registry workers, reads queue/state text & files, prints successor line', () => {
  const { ws, home, baseEnv } = makeWorkspace({ withGit: true });
  const regDir = wsPath(ws, 'roles');
  fs.mkdirSync(regDir, { recursive: true });
  fs.writeFileSync(path.join(regDir, 'lead-1.json'), JSON.stringify({ id: 'lead-1', role: 'leader', product: 'Demo', front: 'Core' }));
  fs.writeFileSync(path.join(regDir, 'wrk-1.json'), JSON.stringify({ id: 'wrk-1', role: 'worker', superior: 'lead-1' }));
  fs.writeFileSync(path.join(regDir, 'wrk-2.json'), JSON.stringify({ id: 'wrk-2', role: 'worker', superior: 'lead-1' }));
  fs.writeFileSync(path.join(regDir, 'wrk-old.json'), JSON.stringify({ id: 'wrk-old', role: 'worker', superior: 'lead-1', replaced_by: 'wrk-2' }));

  const res = runJson(HANDOFF_CLI, [
    'auto', '--from-session', 'lead-1', '--product', 'Demo', '--front', 'Core',
    '--queue', 'task A', '--queue', 'task B', '--state', 'paused at 85%', '--json',
  ], baseEnv, ws);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.command, 'handoff.auto');
  assert.equal(res.json.schemaVersion, 1);
  const d = res.json.data;
  assert.match(d.packet.id, /^auto-/);
  assert.ok(d.path.startsWith(ws) && fs.existsSync(d.path));
  assert.deepEqual(d.liveWorkers, [
    { id: 'wrk-1', role: 'worker', live: null, source: 'registry' },
    { id: 'wrk-2', role: 'worker', live: null, source: 'registry' },
  ]);
  assert.deepEqual(d.queue, ['task A', 'task B']);
  assert.deepEqual(d.packet.work.queue, ['task A', 'task B']);
  assert.equal(d.state, 'paused at 85%');
  assert.equal(d.packet.work.summary, 'paused at 85%');
  assert.equal(d.successorCommand, `aipex handoff resume --id ${d.packet.id} --session <NEW>`);
  assert.equal(d.successorLine, `${d.successorCommand} (packet: ${d.path})`);
  assert.equal(d.agentistics.active, false);

  // Queue & state from workspace files + human-mode output
  fs.writeFileSync(path.join(ws, 'queue.txt'), 'q-file-1\nq-file-2\n');
  fs.writeFileSync(path.join(ws, 'state.txt'), 'state from file\n');
  const human = spawnSync(process.execPath, [
    HANDOFF_CLI, 'auto', '--id', 'auto-file', '--from-session', 'lead-1',
    '--queue', 'queue.txt', '--state', 'state.txt',
  ], { cwd: ws, env: baseEnv, encoding: 'utf8' });
  assert.equal(human.status, 0, human.stderr);
  assert.equal(human.stdout.trim(), `aipex handoff resume --id auto-file --session <NEW> (packet: ${path.join(wsPath(ws, 'handoffs'), 'auto-file.json')})`);
  const savedFile = JSON.parse(fs.readFileSync(path.join(wsPath(ws, 'handoffs'), 'auto-file.json'), 'utf8'));
  assert.deepEqual(savedFile.work.queue, ['q-file-1', 'q-file-2']);
  assert.equal(savedFile.work.summary, 'state from file');

  // Outside-workspace file is refused (exit 2) and writes nothing
  const outside = path.join(home, 'outside.txt');
  fs.writeFileSync(outside, 'secret\n');
  const relOutside = path.relative(ws, outside);
  const bad = runJson(HANDOFF_CLI, ['auto', '--id', 'auto-bad', '--queue', relOutside, '--json'], baseEnv, ws);
  assert.equal(bad.status, 2);
  assert.equal(bad.json.ok, false);
  assert.equal(bad.json.errors[0].id, 'INVALID_INPUT');
  assert.equal(fs.existsSync(path.join(wsPath(ws, 'handoffs'), 'auto-bad.json')), false);
});

test('handoff auto with Agentistics: probes only agentop session ls --json, merges live workers, never opens/closes/adopts', () => {
  const { ws, home, baseEnv } = makeWorkspace();
  const regDir = wsPath(ws, 'roles');
  fs.mkdirSync(regDir, { recursive: true });
  fs.writeFileSync(path.join(regDir, 'lead-1.json'), JSON.stringify({ id: 'lead-1', role: 'leader' }));
  fs.writeFileSync(path.join(regDir, 'wrk-1.json'), JSON.stringify({ id: 'wrk-1', role: 'worker', superior: 'lead-1' }));
  fs.writeFileSync(path.join(regDir, 'wrk-dead.json'), JSON.stringify({ id: 'wrk-dead', role: 'worker', superior: 'lead-1' }));

  const fake = fakeAgentop({
    sessions: [
      { id: 'lead-1', status: 'running', role: 'leader' },
      { id: 'wrk-1', status: 'running', role: 'worker' },
      { id: 'wrk-extra', status: 'running', role: 'worker' },
      { id: 'wrk-dead', status: 'stopped', role: 'worker' },
    ],
  });
  const env = { ...fake.env(), HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws, AIPEX_NOW: '2026-11-25T12:00:00Z' };

  const res = runJson(HANDOFF_CLI, ['auto', '--id', 'auto-ag', '--from-session', 'lead-1', '--json'], env, ws);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.json.ok, true);
  assert.deepEqual(fake.calls(), [['session', 'ls', '--json']]);
  assert.deepEqual(res.json.data.liveWorkers, [
    { id: 'wrk-1', role: 'worker', live: true, source: 'registry' },
    { id: 'wrk-extra', role: 'worker', live: true, source: 'agentistics' },
  ]);
  assert.equal(res.json.data.agentistics.active, true);
  assert.equal(res.json.data.agentistics.cli, true);

  // With agentistics.mode: off, agentop is never called
  fs.writeFileSync(wsPath(ws, 'config'), JSON.stringify({ agentistics: { mode: 'off' } }));
  const fake2 = fakeAgentop({ sessions: [{ id: 'wrk-1', status: 'running' }] });
  const envOff = { ...fake2.env(), HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws, AIPEX_NOW: '2026-11-25T12:00:00Z' };
  const offRes = runJson(HANDOFF_CLI, ['auto', '--id', 'auto-off', '--from-session', 'lead-1', '--json'], envOff, ws);
  assert.equal(offRes.status, 0, offRes.stderr);
  assert.deepEqual(fake2.calls(), []);
  assert.equal(offRes.json.data.agentistics.active, false);
  assert.deepEqual(offRes.json.data.liveWorkers, [
    { id: 'wrk-1', role: 'worker', live: null, source: 'registry' },
    { id: 'wrk-dead', role: 'worker', live: null, source: 'registry' },
  ]);
});

test('handoff auto (018 §3.10 N1-N3): rejects --queue/--state files over 1 MiB and directories with exit 2; non-existent path is inline text', () => {
  const { ws, baseEnv } = makeWorkspace();
  const bigFile = path.join(ws, 'big.txt');
  fs.writeFileSync(bigFile, Buffer.alloc(1024 * 1024 + 1, 'a'));

  for (const flag of ['--queue', '--state']) {
    const res = runJson(HANDOFF_CLI, ['auto', '--id', 'auto-big', flag, 'big.txt', '--json'], baseEnv, ws);
    assert.equal(res.status, 2);
    assert.equal(res.json.ok, false);
    assert.equal(res.json.errors[0].id, 'INVALID_INPUT');
    assert.match(res.json.errors[0].message_en, /exceeds 1048576 bytes/);
    assert.equal(fs.existsSync(path.join(wsPath(ws, 'handoffs'), 'auto-big.json')), false);
  }

  fs.mkdirSync(path.join(ws, 'subdir'), { recursive: true });
  const dirRes = runJson(HANDOFF_CLI, ['auto', '--id', 'auto-dir', '--queue', 'subdir', '--json'], baseEnv, ws);
  assert.equal(dirRes.status, 2);
  assert.equal(dirRes.json.errors[0].id, 'INVALID_INPUT');
  assert.equal(fs.existsSync(path.join(wsPath(ws, 'handoffs'), 'auto-dir.json')), false);

  const missingRes = runJson(HANDOFF_CLI, ['auto', '--id', 'auto-missing', '--queue', '../nope.txt', '--state', 'missing/state.txt', '--json'], baseEnv, ws);
  assert.equal(missingRes.status, 0, missingRes.stderr);
  assert.deepEqual(missingRes.json.data.queue, ['../nope.txt']);
  assert.equal(missingRes.json.data.state, 'missing/state.txt');
});
