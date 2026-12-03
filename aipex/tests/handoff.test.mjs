// Spec 018 §6 adapter layer: `aipex agentistics handoff` driven against a fake Agentistics (S1-S14, A2-A11, A15).
// Temp HOME and workspace per test; no real agentop (isolated PATH); liveness comes from a user liveSessionsCommand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aipeDir, wsPath } from '../scripts/lib/paths.mjs';
import { cli } from '../scripts/agentistics.mjs';
import { normalizeResult, ackFor } from '../scripts/lib/agentistics-core.mjs';
import { buildPlan, ack } from '../scripts/lib/handoff-core.mjs';
import { isolatedEnv } from './fixtures/agentistics/env.mjs';
import { FakeAgentistics } from './fixtures/agentistics/fake-adapter.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROLE = path.join(ROOT, 'scripts', 'role.mjs');
const OLD = 'lead-a1';
const NEW = 'lead-b2';

/** Workspace with role records written directly; `live` feeds a user liveSessionsCommand. */
function setup({ records, live }) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-ws-'));
  fs.mkdirSync(aipeDir(ws));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-home-'));
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ liveSessionsCommand: [process.execPath, '-e', `console.log(${JSON.stringify(live.join(' '))})`] }));
  const roles = wsPath(ws, 'roles');
  fs.mkdirSync(roles, { recursive: true });
  for (const r of records) fs.writeFileSync(path.join(roles, `${r.id}.json`), JSON.stringify({ product: '', front: '', superior: '', since: '2026-11-01T00:00:00.000Z', ...r }, null, 2) + '\n');
  const base = { ...isolatedEnv(), AIPEX_HOME: home, HOME: home, AIPEX_WORKSPACE: ws, AIPEX_LANG: 'en' };
  const agentistics = { ...base, AGENTOP_MANAGED_ID: NEW };
  const run = (to, from, args = [], env = agentistics) => {
    const out = [];
    const errs = [];
    const exit = cli(['handoff', '--session', to, '--from', from, ...args], { env, log: (s) => out.push(s), err: (s) => errs.push(s) });
    return { exit, text: out.join('\n'), json: JSON.parse(out.join('\n')), stderr: errs.join('\n') };
  };
  const h = { ws, home, base, agentistics, run: (...args) => run(NEW, OLD, args), runAs: run };
  h.record = (id) => JSON.parse(fs.readFileSync(path.join(roles, `${id}.json`), 'utf8'));
  h.snap = () => Object.fromEntries(fs.readdirSync(roles).sort().map((n) => [n, fs.readFileSync(path.join(roles, n), 'utf8')]));
  h.role = (args, env = base) => spawnSync(process.execPath, [ROLE, ...args], { cwd: ws, env, encoding: 'utf8' });
  return h;
}

const front = () => [
  { id: 'mgr-01', role: 'manager', product: 'Demo' },
  { id: OLD, role: 'leader', product: 'Demo', front: 'Billing', superior: 'mgr-01', task: 'T-42' },
  { id: 'wrk-7', role: 'worker', superior: OLD },
  { id: 'wrk-8', role: 'worker', superior: OLD },
];
const fakeFront = (extra = {}) => new FakeAgentistics({
  live: [OLD, 'wrk-7', 'wrk-8', 'mgr-01'], roles: { [OLD]: 'leader' }, links: { [OLD]: 'T-42' },
  groups: [{ id: 'g1', sessions: [OLD, 'wrk-7'] }], parents: { 'wrk-7': OLD, 'wrk-8': OLD }, ...extra,
});

/** The runner: run the engine, execute `next`, ack its result, until complete or needsApproval (018 §6). */
const readBack = (role) => ({ role, title: role === 'leader' ? '[ LEADER ] - n' : 'n' });
function drive(h, fake, { out = h.run(), retryOnce = false, skipExec = new Set(), stopAt = () => false } = {}) {
  for (let i = 0; i < 100; i++) {
    assert.equal(out.exit, 0, out.text);
    const d = out.json.data;
    if (out.json.needsApproval || d.complete || stopAt(out)) return out;
    const failed = d.steps.find((s) => s.status === 'failed');
    if (failed && retryOnce) { out = h.run('--retry', failed.id); continue; }
    if (!d.next) return out;
    const step = d.steps.find((s) => s.id === d.next);
    let a = { result: 'ok', code: 'ok' };
    if (step.kind === 'adapter' && !skipExec.delete(step.id)) a = ackFor(normalizeResult(step.op, fake.call(step.op, step.args)));
    // Spec 033: the `role` ack carries a read-back of the fake's role for NEW (the skipped first pass pretends it is leader).
    // Close ack carries a read-back confirming the predecessor is no longer live (~10 min after retire).
    const rb = step.id === 'role'
      ? ['--readback', JSON.stringify(a.code === 'ok' || a.code === 'already' ? readBack(fake.roles[NEW] || 'leader') : readBack('worker'))]
      : step.id === 'close' ? ['--readback', JSON.stringify({ alive: false })] : [];
    out = h.run('--ack', step.id, '--result', a.result, '--code', a.code, ...rb);
  }
  throw new Error('driver did not finish');
}
const ids = (out) => out.json.data.steps.map((s) => s.id);
const step = (out, id) => out.json.data.steps.find((s) => s.id === id);
const warnIds = (out) => out.json.warnings.map((w) => w.id);

test('S1/A3: without Agentistics, core changes only, live flags, no steps, AGENTISTICS_ABSENT', () => {
  const h = setup({ records: front(), live: ['wrk-7'] });
  const r = h.runAs(NEW, OLD, [], h.base);
  assert.equal(r.exit, 0, r.text);
  assert.equal(r.json.command, 'agentistics.handoff');
  assert.ok(warnIds(r).includes('AGENTISTICS_ABSENT'));
  assert.equal(r.json.data.steps, undefined);
  assert.deepEqual(r.json.data.subordinates, [{ id: 'wrk-7', role: 'worker', live: true }, { id: 'wrk-8', role: 'worker', live: false }]);
  assert.equal(h.record('wrk-7').superior, NEW);
  assert.deepEqual(Object.keys(h.record(NEW).inherited), ['from', 'at']);
  // mode off also means absent, even inside a managed session.
  fs.writeFileSync(path.join(h.home, 'config.json'), JSON.stringify({ agentistics: { mode: 'off' } }));
  assert.ok(warnIds(h.run()).includes('AGENTISTICS_ABSENT'));
  // there is no --transport flag
  assert.equal(h.run('--transport', 'agentistics').exit, 2);
});

test('S2/A4/A5: happy path in the D5 order, each adapter call once; order guard; byte-identical rerun', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8', 'mgr-01'] });
  const fake = fakeFront();
  const first = h.run();
  assert.deepEqual(ids(first), ['announce', 'clear', 'role', 'link', 'group', 'adopt:wrk-7', 'adopt:wrk-8', 'notify:wrk-7', 'notify:wrk-8', 'retire', 'close']);
  assert.equal(first.json.data.next, 'announce');
  assert.equal(first.json.data.handoff.transport, 'agentistics');
  assert.deepEqual(step(first, 'link').args, { task: 'T-42', session: NEW, role: 'leader' });
  // order guard and unknown step: exit 2, nothing written
  const before = h.snap();
  const ooo = h.run('--ack', 'link', '--result', 'ok');
  assert.equal(ooo.exit, 2);
  assert.equal(ooo.json.errors[0].id, 'OUT_OF_ORDER');
  assert.equal(h.run('--ack', 'nope', '--result', 'ok').json.errors[0].id, 'UNKNOWN_STEP');
  assert.deepEqual(h.snap(), before);
  // rerun with no ack: no file changes, and every rerun prints the same output
  const again = h.run();
  assert.deepEqual(h.snap(), before);
  assert.equal(h.run().text, again.text);
  assert.deepEqual(again.json.data.local.map((c) => c.status), ['unchanged', 'unchanged']);
  assert.deepEqual(again.json.data.steps, first.json.data.steps);

  const end = drive(h, fake, { out: first });
  assert.equal(end.json.data.complete, true);
  assert.equal(end.json.data.closeAllowed, true);
  assert.deepEqual(fake.ops(), ['session.setRole', 'task.linkSession', 'group.join', 'session.adopt', 'session.adopt', 'retire']);
  assert.ok(end.json.data.steps.every((s) => s.status === 'done'));
  assert.equal(h.record(NEW).inherited.transport, 'agentistics');
  const done = h.snap();
  assert.equal(h.run().json.data.complete, true);
  assert.deepEqual(h.snap(), done);
  // --status is read-only and tells the predecessor it may close
  const st = h.run('--status');
  assert.equal(st.json.data.closeAllowed, true);
  assert.deepEqual(st.json.data.local, []);
  assert.deepEqual(h.snap(), done);
});

test('S3/A6 F1: link before role answers leader_only, role is reset, the second loop completes', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = fakeFront();
  const end = drive(h, fake, { skipExec: new Set(['role']) });
  assert.equal(end.json.data.complete, true);
  assert.deepEqual(fake.ops().slice(0, 3), ['task.linkSession', 'session.setRole', 'task.linkSession']);
  assert.equal(step(end, 'role').attempts, 2);
  assert.equal(step(end, 'link').attempts, 2);
});

test('S4/A6 F2: no_task on retire resets link; the rerun completes', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = fakeFront({ script: { retire: [{ code: 'no_task', status: 422 }] } });
  const end = drive(h, fake);
  assert.equal(end.json.data.complete, true);
  assert.deepEqual(fake.ops().slice(-3), ['retire', 'task.linkSession', 'retire']);
  assert.equal(step(end, 'link').code, 'already');
});

test('S5 F3: no task in the record; the adapter resolves { ledBy } and the spawn already linked: no warning', () => {
  const recs = front();
  delete recs[1].task;
  const h = setup({ records: recs, live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = fakeFront({ links: { [OLD]: 'T-42', [NEW]: 'T-42' } });
  const end = drive(h, fake);
  assert.deepEqual(step(end, 'link').args.task, { ledBy: OLD });
  assert.equal(step(end, 'link').code, 'already');
  assert.equal(end.json.data.complete, true);
  assert.deepEqual(end.json.warnings, []);
});

test('S6 F4: dead predecessor; retire not_live tolerated, close tolerated, workers adopted', () => {
  const h = setup({ records: front(), live: ['wrk-7', 'wrk-8'] });
  const fake = fakeFront({ live: ['wrk-7', 'wrk-8'] });
  const end = drive(h, fake);
  assert.equal(end.json.data.complete, true);
  assert.deepEqual([step(end, 'retire').status, step(end, 'retire').code], ['tolerated', 'not_live']);
  assert.deepEqual([step(end, 'close').status, step(end, 'close').code], ['tolerated', 'not_live']);
  assert.equal(fake.parents['wrk-7'], NEW);
});

test('S7/A7 F5: no native reparent; WORKER_PARENT_STALE per worker and close still needs every notify', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = fakeFront({ adopt: false });
  const mid = drive(h, fake, { stopAt: (o) => (o.json.data.next || '').startsWith('notify:') });
  assert.equal(mid.json.data.closeAllowed, false);
  assert.deepEqual(warnIds(mid).filter((w) => w === 'WORKER_PARENT_STALE').length, 2);
  assert.equal(step(mid, 'adopt:wrk-7').status, 'tolerated');
  const end = drive(h, fake, { out: mid });
  assert.equal(end.json.data.complete, true);
  assert.equal(end.json.data.closeAllowed, true);
  assert.equal(fake.parents['wrk-7'], OLD); // never edited behind Agentistics
});

test('S8 F7: a child known only to the adapter is registered by the runner; the rerun adds its steps', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8', 'wrk-9'] });
  const fake = fakeFront({ live: [OLD, 'wrk-7', 'wrk-8', 'wrk-9'], parents: { 'wrk-7': OLD, 'wrk-8': OLD, 'wrk-9': OLD } });
  const first = h.run();
  assert.ok(!ids(first).includes('adopt:wrk-9'));
  for (const c of fake.listChildren(OLD)) {
    if (!fs.existsSync(path.join(wsPath(h.ws, 'roles'), `${c.id}.json`))) {
      assert.equal(h.role(['set', '--session', c.id, '--role', 'worker', '--superior', OLD]).status, 0);
    }
  }
  const second = h.run();
  assert.ok(ids(second).includes('adopt:wrk-9') && ids(second).includes('notify:wrk-9'));
  assert.equal(step(second, 'adopt:wrk-9').status, 'pending');
  assert.equal(h.record('wrk-9').superior, NEW);
  const end = drive(h, fake, { out: second });
  assert.equal(end.json.data.complete, true);
  assert.equal(fake.parents['wrk-9'], NEW);
});

test('S9/A8: unavailable at group: method close rule; after recovery role and link are not repeated', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = fakeFront({ script: { 'group.join': [null] } });
  const mid = drive(h, fake, { stopAt: (o) => warnIds(o).includes('ADAPTER_PENDING') });
  assert.equal(step(mid, 'group').status, 'pending');
  assert.equal(step(mid, 'group').attempts, 1);
  assert.equal(mid.json.data.closeAllowed, false);
  let out = mid;
  for (const id of ['notify:wrk-7', 'notify:wrk-8']) out = h.run('--ack', id, '--result', 'ok');
  assert.equal(out.json.data.closeAllowed, true);
  const end = drive(h, fake, { out });
  assert.equal(end.json.data.complete, true);
  assert.deepEqual(fake.ops().filter((o) => o === 'session.setRole' || o === 'task.linkSession'), ['session.setRole', 'task.linkSession']);
  assert.ok(!warnIds(end).includes('ADAPTER_PENDING'));
});

test('S9b: degraded with an adopt pending: notify may go first, retire is refused until every adopt resolves', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = fakeFront({ script: { 'session.adopt': [null] } });
  const mid = drive(h, fake, { stopAt: (o) => warnIds(o).includes('ADAPTER_PENDING') });
  assert.deepEqual([step(mid, 'adopt:wrk-7').status, step(mid, 'adopt:wrk-7').code], ['pending', 'unavailable']);
  let out = mid;
  for (const id of ['notify:wrk-7', 'notify:wrk-8']) out = h.run('--ack', id, '--result', 'ok');
  assert.equal(out.exit, 0);
  assert.notEqual(out.json.data.next, 'retire');
  const before = h.snap();
  const r = h.run('--ack', 'retire', '--result', 'ok');
  assert.equal(r.exit, 2);
  assert.equal(r.json.errors[0].id, 'OUT_OF_ORDER');
  assert.match(r.json.errors[0].message_en, /adopt:wrk-7/);
  assert.deepEqual(h.snap(), before);
  const end = drive(h, fake);
  assert.equal(end.json.data.complete, true);
  assert.equal(fake.parents['wrk-7'], NEW);
});

test('S10: crash after executing retire, before its ack: the rerun re-executes, gets already, completes', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = fakeFront();
  const mid = drive(h, fake, { stopAt: (o) => o.json.data.next === 'retire' });
  const s = step(mid, 'retire');
  fake.call(s.op, s.args); // executed, never acked
  const end = drive(h, fake);
  assert.equal(end.json.data.complete, true);
  assert.equal(step(end, 'retire').code, 'already');
  assert.equal(fake.stateChanging.filter((c) => c.args.retirePredecessor).length, 1);
});

test('S11/A9: denied twice on link is HANDOFF_STUCK; a further retry exits 5', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = fakeFront({ script: { 'task.linkSession': ['forbidden', 'forbidden'] } });
  const end = drive(h, fake, { retryOnce: true });
  assert.equal(end.json.needsApproval.id, 'HANDOFF_STUCK');
  assert.match(end.json.needsApproval.summary, /^BLOCKED handoff: link denied \| tried: 2/);
  assert.equal(step(end, 'link').status, 'failed');
  const before = h.snap();
  const again = h.run('--retry', 'link');
  assert.equal(again.exit, 5);
  assert.equal(again.json.needsApproval.id, 'HANDOFF_STUCK');
  assert.deepEqual(h.snap(), before);
});

test('S12/A10: a second successor of the same predecessor exits 5 and writes nothing', () => {
  const h = setup({ records: front(), live: [OLD] });
  assert.equal(h.run().exit, 0);
  const before = h.snap();
  const r = h.runAs('lead-c3', OLD, [], { ...h.agentistics, AGENTOP_MANAGED_ID: 'lead-c3' });
  assert.equal(r.exit, 5);
  assert.equal(r.json.errors[0].id, 'ALREADY_INHERITED');
  assert.equal(r.json.command, 'agentistics.handoff');
  assert.deepEqual(h.snap(), before);
});

test('S13: manager handoff with three leaders: superiors re-pointed, adopt and notify per leader', () => {
  const recs = [{ id: 'mgr-01', role: 'manager', product: 'Demo', task: 'M-1' },
    ...['l1', 'l2', 'l3'].map((id) => ({ id, role: 'leader', product: 'Demo', front: id, superior: 'mgr-01' }))];
  const h = setup({ records: recs, live: ['mgr-01', 'l1', 'l2', 'l3'] });
  const fake = new FakeAgentistics({ live: ['mgr-01', 'l1', 'l2', 'l3'], roles: { 'mgr-01': 'leader' }, links: { 'mgr-01': 'M-1' },
    parents: { l1: 'mgr-01', l2: 'mgr-01', l3: 'mgr-01' } });
  const first = h.runAs('mgr-02', 'mgr-01', [], { ...h.agentistics, AGENTOP_MANAGED_ID: 'mgr-02' });
  assert.deepEqual(first.json.data.local.filter((c) => c.change === 'subordinate.superior').map((c) => c.id), ['l1', 'l2', 'l3']);
  assert.equal(step(first, 'role').args.role, 'manager');
  const hm = { ...h, run: (...a) => h.runAs('mgr-02', 'mgr-01', a, { ...h.agentistics, AGENTOP_MANAGED_ID: 'mgr-02' }) };
  const end = drive(hm, fake, { out: first });
  assert.equal(end.json.data.complete, true);
  for (const l of ['l1', 'l2', 'l3']) {
    assert.equal(step(end, `adopt:${l}`).status, 'done');
    assert.equal(step(end, `notify:${l}`).status, 'done');
    assert.equal(h.record(l).superior, 'mgr-02');
  }
});

test('S14/A15: a handoff Agentistics already did natively completes with every adapter step already', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = new FakeAgentistics({ live: [OLD, 'wrk-7', 'wrk-8'], roles: { [NEW]: 'leader' }, links: { [OLD]: 'T-42', [NEW]: 'T-42' },
    groups: [{ id: 'g1', sessions: [OLD, NEW] }], parents: { 'wrk-7': NEW, 'wrk-8': NEW } });
  const end = drive(h, fake);
  assert.equal(end.json.data.complete, true);
  assert.ok(end.json.data.steps.filter((s) => s.kind === 'adapter').every((s) => s.code === 'already'));
  assert.equal(fake.calls.length, 6);
  assert.deepEqual(fake.stateChanging, []);
});

test('A11: core inherit first, then the adapter: core changes unchanged, steps appended; never removed later', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7'] });
  const core = JSON.parse(h.role(['inherit', '--session', NEW, '--from', OLD]).stdout);
  assert.equal(core.ok, true);
  const up = h.run();
  assert.deepEqual(up.json.data.local.map((c) => c.status), ['unchanged', 'unchanged']);
  assert.ok(up.json.data.steps.every((s) => s.status === 'pending' || s.status === 'skipped'));
  assert.equal(step(up, 'adopt:wrk-8').status, 'skipped'); // not live
  const steps = h.record(NEW).inherited.steps;
  assert.equal(Object.keys(steps).length, 11);
  h.runAs(NEW, OLD, [], h.base); // absent again
  assert.equal(h.role(['inherit', '--session', NEW, '--from', OLD]).status, 0);
  assert.deepEqual(h.record(NEW).inherited.steps, steps);
  assert.equal(h.record(NEW).inherited.transport, 'agentistics');
});

test('A13 (018 §3.8): the SessionStart line appears only while an adapter handoff is incomplete', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const ctx = (env = h.agentistics) => JSON.parse(h.role(['context'], { ...env, AIPEX_SESSION_ID: NEW }).stdout).hookSpecificOutput.additionalContext;
  assert.equal(h.role(['inherit', '--session', NEW, '--from', OLD]).status, 0);
  assert.doesNotMatch(ctx(), /Handoff from/); // core-only inherited: no line
  h.run();
  assert.match(ctx(), new RegExp(`Handoff from ${OLD} is incomplete: 11 steps open, next "announce"\\.`));
  h.run('--ack', 'announce', '--result', 'ok');
  assert.match(ctx(), /10 steps open, next "clear"/);
  assert.match(JSON.parse(h.role(['context'], { ...h.agentistics, AIPEX_SESSION_ID: NEW, AIPEX_LANG: 'pt' }).stdout).hookSpecificOutput.additionalContext,
    /A passagem de lead-a1 esta incompleta: 10 passos abertos, proximo "clear"\./);
  fs.writeFileSync(path.join(h.home, 'config.json'), JSON.stringify({ agentistics: { mode: 'off' } }));
  assert.doesNotMatch(ctx(), /Handoff from/);
  fs.writeFileSync(path.join(h.home, 'config.json'), '{}');
  drive(h, fakeFront());
  assert.doesNotMatch(ctx(), /Handoff from/); // complete
});

test('usage: --status before any handoff exits 4; bad flags exit 2; the installer dispatches the command', () => {
  const h = setup({ records: front(), live: [] });
  assert.equal(h.run('--status').json.errors[0].id, 'HANDOFF_NOT_STARTED');
  assert.equal(h.run('--status').exit, 4);
  assert.equal(h.run('--ack', 'role').exit, 2); // no --result
  assert.equal(h.run('--ack', 'announce', '--result', 'ok', '--code', 'NOPE').exit, 2);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), 'agentistics', 'handoff', '--session', NEW, '--from', OLD],
    { cwd: h.ws, env: h.base, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout).warnings.some((w) => w.id === 'AGENTISTICS_ABSENT'));
});

test('033: role step resolves only after a verified read-back; mismatch fails, retry once, then HANDOFF_STUCK', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  h.run();
  h.run('--ack', 'announce', '--result', 'ok');
  const ack = (...rb) => h.run('--ack', 'role', '--result', 'ok', '--code', 'ok', ...rb);
  const none = ack();
  assert.equal(none.exit, 3, none.text);
  assert.equal(step(none, 'role').code, 'ROLE_UNVERIFIED');
  assert.equal(step(none, 'role').status, 'failed');
  assert.equal(h.run('--retry', 'role').exit, 0);
  const bad = ack('--readback', JSON.stringify({ role: 'leader', title: 'no prefix' }));
  assert.equal(bad.exit, 3);
  assert.equal(step(bad, 'role').code, 'ROLE_MISMATCH');
  const stuck = h.run('--retry', 'role');
  assert.equal(stuck.exit, 5);
  assert.equal(stuck.json.needsApproval.id, 'HANDOFF_STUCK');
});

test('033: a verified read-back (also for already) lets role resolve; unverified setter answer never does', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  h.run();
  h.run('--ack', 'announce', '--result', 'ok');
  const ok = h.run('--ack', 'role', '--result', 'ok', '--code', 'already', '--readback', JSON.stringify(readBack('leader')));
  assert.equal(ok.exit, 0, ok.text);
  assert.equal(step(ok, 'role').status, 'done');
});

test('033/N2: --ack role with a bad --code and no read-back is USAGE and costs no attempt', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  h.run();
  h.run('--ack', 'announce', '--result', 'ok');
  assert.equal(h.run('--ack', 'role', '--result', 'ok', '--code', 'foo').exit, 2);
  const st = h.run('--status');
  assert.equal(step(st, 'role').status, 'pending');
  assert.equal(step(st, 'role').attempts, 0);
});

test('close: requires readback proving predecessor is gone; still running fails (PREDECESSOR_ALIVE), retry once then HANDOFF_STUCK', () => {
  const h = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  const fake = fakeFront();
  const mid = drive(h, fake, { stopAt: (o) => o.json.data.next === 'close' });
  const missing = h.run('--ack', 'close', '--result', 'ok');
  assert.equal(missing.exit, 3, missing.text);
  assert.equal(step(missing, 'close').status, 'failed');
  assert.equal(step(missing, 'close').code, 'CLOSE_UNVERIFIED');
  assert.equal(h.run('--retry', 'close').exit, 0);
  const alive = h.run('--ack', 'close', '--result', 'ok', '--readback', JSON.stringify({ sessions: [{ id: NEW, status: 'running' }, { id: OLD, status: 'running' }] }));
  assert.equal(alive.exit, 3, alive.text);
  assert.equal(step(alive, 'close').status, 'failed');
  assert.equal(step(alive, 'close').code, 'PREDECESSOR_ALIVE');
  const stuck = h.run('--retry', 'close');
  assert.equal(stuck.exit, 5);
  assert.equal(stuck.json.needsApproval.id, 'HANDOFF_STUCK');
});

test('close: accepts sessions readback without OLD, stopped status, or tolerated killed; bad --code is USAGE', () => {
  const h1 = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  drive(h1, fakeFront(), { stopAt: (o) => o.json.data.next === 'close' });
  assert.equal(h1.run('--ack', 'close', '--result', 'ok', '--code', 'bad_code').exit, 2);
  assert.equal(step(h1.run('--status'), 'close').attempts, 0);
  const done1 = h1.run('--ack', 'close', '--result', 'ok', '--readback', JSON.stringify({ sessions: [{ id: NEW, status: 'running' }] }));
  assert.equal(done1.exit, 0, done1.text);
  assert.equal(step(done1, 'close').status, 'done');
  assert.equal(done1.json.data.complete, true);

  const h2 = setup({ records: front(), live: [OLD, 'wrk-7', 'wrk-8'] });
  drive(h2, fakeFront(), { stopAt: (o) => o.json.data.next === 'close' });
  const killed = h2.run('--ack', 'close', '--result', 'failed', '--code', 'killed');
  assert.equal(killed.exit, 0, killed.text);
  assert.deepEqual([step(killed, 'close').status, step(killed, 'close').code], ['tolerated', 'killed']);
  assert.equal(killed.json.data.complete, true);
});

test('QA-HANDOFF-CLOSE B1: close ack rejects empty, forged or successor-less lists', () => {
  const steps = buildPlan({ from: 'old-1', to: 'new-1', role: 'leader', task: null, subs: [] });
  for (const s of steps) if (s.id !== 'close') s.status = 'done';
  for (const rb of [[], { sessions: [] }, [{ id: 'other', status: 'running' }]]) {
    const st = JSON.parse(JSON.stringify(steps));
    ack(st, 'close', 'ok', 'ok', 1, rb);
    assert.equal(st.find((x) => x.id === 'close').status, 'failed', JSON.stringify(rb));
  }
  const st = JSON.parse(JSON.stringify(steps));
  ack(st, 'close', 'ok', 'ok', 1, [{ id: 'new-1', status: 'running' }]);
  assert.equal(st.find((x) => x.id === 'close').status, 'done');
});
