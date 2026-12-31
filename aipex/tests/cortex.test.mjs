// Spec 023 (Cortex) §5-§6: caps, approval modes, brakes, day ceiling, CX14, report shape, snapshot check, ledger lines,
// rollups, nudge, personas, transports. Temp HOME and workspace, fake clock AIPEX_NOW, invented harnesses, models, repos,
// accounts and sessions. No network, no real harness, no Agentistics or agentop.
process.env.TZ = 'Etc/GMT+3'; // local time is UTC-3: local midnight is 03:00Z, so the day ceiling is tested off UTC days

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { world, run, open, ledger, clearObs, REPORT, NOW } from './fixtures/cortex/fixture.mjs';
import { cli as routeCli } from '../scripts/route.mjs';
import { wsPath, aipeDir, stateDir } from '../scripts/lib/paths.mjs';
import { evaluate, capState, managerMayApprove, nudge, checkReport, rollups, canonOf } from '../scripts/lib/cortex-core.mjs';
import { usageOf } from '../scripts/lib/ledger-core.mjs';
import { run as resolveRun } from '../scripts/lib/resolve-core.mjs';
import { term } from '../scripts/lib/config-i18n.mjs';
import { CORTEX_ROLE, loadEffectiveConfig } from '../scripts/lib/config-core.mjs';
import { WIN } from './_platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TREE = [{ id: 'm1', role: 'manager' }, { id: 'l1', role: 'leader', superior: 'm1' }, { id: 'l2', role: 'leader', superior: 'm1' }, { id: 'w1', role: 'worker', superior: 'l1' }];
const both = (s) => [clearObs(s, 'h-a'), clearObs(s, 'h-b')];
const idOf = (r) => r.json().data?.id ?? r.json().errors[0].consult;
const errId = (r) => r.json().errors[0].id;
const pendingFile = (s, id) => path.join(wsPath(s.ws, 'cortex'), id, 'pending.json');
const closeOk = (s, id, as, extra = []) => run(s, ['close', '--id', id, '--json', '--report', '-', '--tokens', '1000', ...extra], { as, stdin: REPORT });
const at = (h, m = 0) => `2026-11-24T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`;

// ---- safety first

test('A1: a worker or a session with no role exits 2 CORTEX_COORDINATOR_ONLY and writes nothing', () => {
  const s = world({ roles: TREE, live: ['m1', 'l1'] });
  for (const as of ['w1', 'nobody']) {
    const r = open(s, as);
    assert.deepEqual([r.code, errId(r)], [2, 'CORTEX_COORDINATOR_ONLY']);
  }
  assert.equal(fs.existsSync(wsPath(s.ws, 'ledger')), false);
  assert.equal(fs.existsSync(wsPath(s.ws, 'cortex')), false);
  assert.match(open(s, 'w1').json().errors[0].message_pt, /Córtex/);
});

test('A2: arrangement B, the manager alone approves one more while the tree is below perManager; at perManager only the user yes opens one more', () => {
  const leaders = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'];
  const s = world({ roles: [{ id: 'm1', role: 'manager' }, ...leaders.map((id) => ({ id, role: 'leader', superior: 'm1' }))], live: ['m1', ...leaders], config: { cortex: { caps: { perManager: 5 } } } });
  s.setLimits(both(s));
  assert.equal(open(s, 'l1').code, 0);
  const second = open(s, 'l1');
  assert.deepEqual([second.code, errId(second), second.json().needsApproval.gate], [5, 'CORTEX_OVER_CAP', 'overCap']);
  const id = idOf(second);
  assert.ok(fs.existsSync(pendingFile(s, id)));
  assert.equal(run(s, ['open', '--id', id, '--json'], { as: 'l1' }).code, 5, 'no approval yet');
  assert.equal(run(s, ['approve', '--id', id, '--by-manager', 'l2', '--json']).code, 2, 'not its manager');
  assert.equal(run(s, ['approve', '--id', id, '--quote', 'yes go', '--json']).code, 2, 'B: the manager decides');
  assert.equal(run(s, ['approve', '--id', id, '--by-manager', 'm1', '--json']).code, 0);
  assert.equal(run(s, ['open', '--id', id, '--json'], { as: 'l1' }).code, 0);
  assert.equal(fs.existsSync(pendingFile(s, id)), false);
  for (const l of ['l2', 'l3', 'l4']) assert.equal(open(s, l).code, 0, l);
  // tree: l1 x2, l2, l3, l4 = 5 live = perManager; l5's first is over the tree cap: the manager cannot approve it, the user's own yes can
  const sixth = open(s, 'l5');
  assert.deepEqual([sixth.code, errId(sixth)], [5, 'CORTEX_OVER_CAP']);
  const sid = idOf(sixth);
  assert.equal(run(s, ['approve', '--id', sid, '--by-manager', 'm1', '--json']).code, 2, 'the manager cannot pass the tree cap');
  assert.equal(run(s, ['open', '--id', sid, '--json'], { as: 'l5' }).code, 5, 'still pending');
  assert.equal(run(s, ['approve', '--id', sid, '--quote', 'yes, one more', '--json']).code, 0, 'the user, in arrangement B, may');
  assert.equal(run(s, ['open', '--id', sid, '--away', '--json'], { as: 'l5' }).code, 11, 'away: the configured value is the ceiling');
  assert.equal(run(s, ['open', '--id', sid, '--json'], { as: 'l5' }).code, 0);
  assert.equal(ledger(s).filter((l) => l.t === 'cortex.open').length, 6);
  // away from the start: no ask, nothing pending
  const before = fs.readdirSync(wsPath(s.ws, 'cortex')).length;
  const away = open(s, 'l6', ['--away']);
  assert.deepEqual([away.code, errId(away)], [11, 'CORTEX_OVER_CAP_AWAY']);
  assert.equal(fs.readdirSync(wsPath(s.ws, 'cortex')).length, before);
  const appr = ledger(s).find((l) => l.t === 'cortex.approval');
  assert.deepEqual([appr.caller, appr.kind, appr.by, appr.quote], ['l1', 'overCap', 'manager:m1', null]);
});

test('A3: arrangement A asks the user; away exits 11 without a pending consult; an offline manager means A with MANAGER_OFFLINE', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  assert.equal(open(s, 'l1').code, 0);
  const away = open(s, 'l1', ['--away']);
  assert.deepEqual([away.code, errId(away)], [11, 'CORTEX_OVER_CAP_AWAY']);
  assert.equal(fs.readdirSync(wsPath(s.ws, 'cortex')).length, 1, 'no pending consult written in away mode');
  const ask = open(s, 'l1');
  assert.equal(ask.code, 5);
  const id = idOf(ask);
  assert.equal(run(s, ['approve', '--id', id, '--quote', 'ok, one more', '--json']).code, 0);
  assert.equal(run(s, ['open', '--id', id, '--away', '--json'], { as: 'l1' }).code, 11, 'away re-check keeps the cap at perLeader');
  assert.equal(run(s, ['open', '--id', id, '--json'], { as: 'l1' }).code, 0);

  const t = world({ roles: TREE, live: ['l1'] }); // m1 not live
  t.setLimits(both(t));
  assert.equal(open(t, 'l1').code, 0);
  const r = open(t, 'l1');
  assert.equal(r.code, 5);
  assert.ok(r.json().warnings.some((w) => w.id === 'MANAGER_OFFLINE'));
  assert.equal(run(t, ['approve', '--id', idOf(r), '--by-manager', 'm1', '--json']).code, 2, 'an offline manager cannot approve');
  assert.equal(run(t, ['approve', '--id', idOf(r), '--quote', 'yes', '--json']).code, 0);
  assert.equal(run(t, ['open', '--id', idOf(r), '--json'], { as: 'l1' }).code, 0);
});

test('A4: ask-first asks once per session and class; leader-choice never asks; a Spec 010 ask still exits 10 in both modes', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  const heavy = ['--coordinator-rung', 'h-a-mid'];
  const a = open(s, 'l1', heavy);
  assert.deepEqual([a.code, errId(a)], [10, 'CORTEX_HEAVIER_ASK']);
  const id = idOf(a);
  assert.equal(run(s, ['approve', '--id', id, '--quote', 'yes, heavier is fine', '--json']).code, 0);
  const o = run(s, ['open', '--id', id, '--json'], { as: 'l1' });
  assert.equal(o.code, 0);
  assert.equal(o.json().data.heavierThanLeader, true);
  assert.equal(closeOk(s, id, 'l1').code, 0);
  assert.equal(open(s, 'l1', heavy).code, 0, 'the same session does not ask again for that class');
  assert.equal(open(s, 'l9', heavy).code, 2, 'no role, no consult');

  const lc = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'], config: { cortex: { approval: 'leader-choice' } } });
  lc.setLimits(both(lc));
  assert.equal(open(lc, 'l1', heavy).code, 0, 'leader-choice: free within the budget');

  for (const cfg of [{}, { cortex: { approval: 'leader-choice' } }]) {
    const g = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'], config: cfg, policy: { permissiveness: { subscription: 0 } } });
    g.setLimits(both(g));
    const r = open(g, 'l1');
    assert.equal(r.code, 10, JSON.stringify(cfg));
    assert.ok(r.json().errors[0].gates.includes('rung'));
  }
});

test('A5: a provider block on every account waits; band limit or unknown keeps one live Cortex per coordinator whatever the approvals', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits([clearObs(s, 'h-a', { blocked: true }), clearObs(s, 'h-b', { blocked: true })]);
  const r = open(s, 'l1');
  assert.deepEqual([r.code, errId(r)], [11, 'BLOCKED']); // a wait for the reset, not a refusal (owner decision 2026-11-25)
  assert.equal(ledger(s).filter((l) => l.t === 'cortex.open').length, 0);

  const u = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] }); // no limits: band unknown, no Agentistics
  assert.equal(open(u, 'l1').code, 0, 'the first consult still opens on band unknown (exempt from LEADER_RESERVE)');
  const second = open(u, 'l1');
  assert.deepEqual([second.code, errId(second)], [11, 'BRAKE_LIMIT']);
  assert.equal(fs.readdirSync(wsPath(u.ws, 'cortex')).length, 1, 'no pending consult under a brake');
});

const minObs = (s, h) => ({ origin: 'manual', harness: h, accountRef: s.accountId(h), observedAt: NOW, confidence: 'declared', blocked: false,
  windows: [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used: 90, cap: 100, usedPct: 90, resetAt: null, pace: 'on' }] });

test('A5: band minimum decelerates: the first Cortex opens one class down with half the budget, a second one waits', () => {
  const c = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  c.setLimits(both(c));
  const normal = open(c, 'l1').json().data;
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits([minObs(s, 'h-a'), minObs(s, 'h-b')]);
  const r = open(s, 'l1');
  assert.equal(r.code, 0, 'the band formerly stop opens a consult (owner decision 2026-11-25)');
  const d = r.json().data;
  const CL = ['fast', 'standard', 'reasoning', 'frontier'];
  assert.equal(CL.indexOf(d.class), CL.indexOf(normal.class) - 1);
  assert.equal(d.budget, normal.budget / 2);
  assert.ok(r.json().warnings.some((w) => w.id === 'DECELERATE_BUDGET'));
  const second = open(s, 'l1');
  assert.deepEqual([second.code, errId(second)], [11, 'BRAKE_LIMIT']);
  assert.equal(fs.readdirSync(wsPath(s.ws, 'cortex')).length, 1, 'the wait writes no pending consult');
});

const limitObs = (s, h) => ({ origin: 'manual', harness: h, accountRef: s.accountId(h), observedAt: NOW, confidence: 'declared', blocked: false,
  windows: [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used: 80, cap: 100, usedPct: 80, resetAt: null, pace: 'on' }] });

test('A5: under a limit brake maxFronts counts live Cortex beyond each first, not workers; the manager cannot approve off a clear band', () => {
  const s = world({ roles: TREE, live: ['m1', 'l1', 'l2'] });
  s.setLimits([limitObs(s, 'h-a'), limitObs(s, 'h-b')]);
  const first = open(s, 'l1', ['--parallel-live', '5']);
  assert.equal(first.code, 0, 'five live workers do not stop the first Cortex under band limit');
  s.setLimits(both(s));
  const p = open(s, 'l2');
  assert.equal(p.code, 0);
  const pend = open(s, 'l2');
  assert.equal(pend.code, 5);
  s.setLimits([limitObs(s, 'h-a'), limitObs(s, 'h-b')]);
  assert.deepEqual([run(s, ['approve', '--id', idOf(pend), '--by-manager', 'm1', '--json']).code], [2], 'band limit: no manager yes');
  assert.equal(ledger(s).filter((l) => l.t === 'cortex.approval').length, 0);
});

test('core: a manager line never clears the day ceiling or the heavier gate', () => {
  const roles = new Map([['m', { id: 'm', role: 'manager' }], ['l', { id: 'l', role: 'leader', superior: 'm' }]]);
  const cfg = { approval: 'ask-first', caps: { perLeader: 1, perManager: 5, perDayTokens: 10 }, budget: { tokens: 100, cost: null } };
  const lines = [{ t: 'cortex.open', id: 'o', caller: 'l', at: NOW }, { t: 'cortex.close', id: 'o', at: NOW, tokens: 50 },
    { t: 'cortex.approval', id: 'p', caller: 'l', kind: 'dayCap', by: 'manager:m', at: NOW },
    { t: 'cortex.approval', id: 'p', caller: 'l', kind: 'heavier', class: 'frontier', by: 'manager:m', at: NOW }];
  const ev = evaluate({ id: 'p', roles, live: new Set(['m', 'l']), lines, caller: 'l', cfg, band: 'clear', budgetTokens: 100, dayStart: Date.parse(NOW) - 1000,
    decision: { class: 'reasoning', approval: 'auto', consult: { heavierThanLeader: true } } });
  assert.deepEqual(ev.open.map((g) => g.kind), ['heavier', 'dayCap']);
});

test('A7 / CX14: the first live Cortex of a coordinator takes no parallel slot; a second one counts', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  const route = (extra) => {
    const out = [];
    const code = routeCli(['--kind', 'docs', '--json', ...extra], { log: (x) => out.push(x), err: () => {}, env: s.env });
    return { code, json: JSON.parse(out.join('\n')) };
  };
  const first = open(s, 'l1', ['--parallel-live', '3']);
  assert.equal(first.code, 0, 'three live workers at caps.parallel.max 3: the first Cortex still opens');
  assert.equal(route(['--parallel-live', '3']).code, 11, 'a further worker exits 11');
  assert.equal(route(['--parallel-live', '2']).code, 0, 'the first Cortex is not counted');
  const ask = open(s, 'l1', ['--parallel-live', '2']);
  assert.equal(ask.code, 5);
  assert.equal(run(s, ['approve', '--id', idOf(ask), '--quote', 'one more, ok', '--json']).code, 0);
  assert.equal(run(s, ['open', '--id', idOf(ask), '--json'], { as: 'l1' }).code, 0);
  const w = route(['--parallel-live', '2']);
  assert.deepEqual([w.code, w.json.data.brake.code], [11, 'CAP_PARALLEL'], 'two workers plus the second Cortex fill the 3 slots');
  const third = open(s, 'l1', ['--parallel-live', '3', '--budget-tokens', '300000']);
  assert.equal(third.code, 11, 'a further Cortex with every slot busy hits CAP_PARALLEL');
  assert.equal(third.json().errors[0].id, 'CAP_PARALLEL');
});

test('A8: close refuses a report without the six headings, and flags tracked and untracked changes outside cortex/<id>/', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'], git: true });
  s.setLimits(both(s));
  const id = open(s, 'l1').json().data.id;
  const bad = run(s, ['close', '--id', id, '--report', '-', '--json'], { stdin: '# Recommendation\nx\n# Risks\n- y\n' });
  assert.deepEqual([bad.code, errId(bad)], [3, 'CORTEX_REPORT_SHAPE']);
  assert.equal(ledger(s).filter((l) => l.t === 'cortex.close').length, 0);
  fs.writeFileSync(path.join(s.ws, 'app.txt'), 'changed\n');
  fs.writeFileSync(path.join(s.ws, 'new.txt'), 'new\n');
  fs.mkdirSync(path.join(wsPath(s.ws, 'cortex'), id, 'drafts'), { recursive: true });
  fs.writeFileSync(path.join(wsPath(s.ws, 'cortex'), id, 'drafts', 'plan.md'), 'draft\n');
  const ok = closeOk(s, id, 'l1');
  assert.equal(ok.code, 0);
  const w = ok.json().warnings.find((x) => x.id === 'CORTEX_WROTE_CODE');
  assert.deepEqual(w.files, ['app.txt', 'new.txt']);
  assert.deepEqual(ledger(s).at(-1).warnings, ['CORTEX_WROTE_CODE']);

  const t = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] }); // outside git: file-tree snapshot
  t.setLimits(both(t));
  fs.writeFileSync(path.join(t.ws, 'keep.txt'), 'a\n');
  const id2 = open(t, 'l1').json().data.id;
  fs.writeFileSync(path.join(t.ws, 'keep.txt'), 'b\n');
  assert.deepEqual(closeOk(t, id2, 'l1').json().warnings.find((x) => x.id === 'CORTEX_WROTE_CODE').files, ['keep.txt']);
});

test('A18: the day ceiling asks the user once per full day budget; a manager cannot clear it; away decelerates; local midnight resets', () => {
  const day = [
    { t: 'cortex.open', id: 'old1', at: at(4), caller: 'l0', budget: 300000 },
    { t: 'cortex.close', id: 'old1', at: at(5), result: 'adopted', tokens: 1200000, estimated: false },
    { t: 'cortex.open', id: 'old0', at: at(1), caller: 'l1', budget: 300000 }, // closed before local midnight (22:00 local on the 23rd)
    { t: 'cortex.close', id: 'old0', at: at(2), result: 'adopted', tokens: 900000, estimated: false },
  ];
  const roles = [{ id: 'm1', role: 'manager' }, { id: 'l0', role: 'leader', superior: 'm1', replaced_by: 'l1' }, { id: 'l1', role: 'leader', superior: 'm1' }];
  const s = world({ roles, live: ['m1', 'l1'], ledger: day });
  s.setLimits(both(s));
  // away: no ask and no refusal; the consult opens decelerated, and a second one waits (owner decision 2026-11-25)
  const sa = world({ roles, live: ['m1', 'l1'], ledger: day });
  sa.setLimits(both(sa));
  const away = open(sa, 'l1', ['--away']);
  assert.equal(away.code, 0);
  const wids = away.json().warnings.map((w) => w.id);
  assert.ok(wids.includes('CORTEX_DAY_CAP_AWAY') && wids.includes('DECELERATE_BUDGET'), wids.join());
  assert.equal(away.json().data.budget, 150000, 'half the moderate budget');
  const plain = world({ roles, live: ['m1', 'l1'] });
  plain.setLimits(both(plain));
  const CL = ['fast', 'standard', 'reasoning', 'frontier'];
  assert.equal(CL.indexOf(away.json().data.class), CL.indexOf(open(plain, 'l1', ['--away']).json().data.class) - 1, 'one class down');
  const again = open(sa, 'l1', ['--away']);
  assert.equal(again.code, 11, 'one decelerated consult at a time');
  assert.ok(['DECELERATE_FRONTS', 'CORTEX_OVER_CAP_AWAY'].includes(errId(again)), errId(again));
  assert.equal(fs.readdirSync(wsPath(sa.ws, 'cortex')).length, 1, 'the wait writes no pending consult');
  assert.equal(fs.existsSync(wsPath(s.ws, 'cortex')), false);
  const ask = open(s, 'l1');
  assert.deepEqual([ask.code, errId(ask)], [10, 'CORTEX_DAY_CAP_ASK'], 'the predecessor l0 spent the day budget (replaced_by)');
  const id = idOf(ask);
  assert.equal(run(s, ['approve', '--id', id, '--by-manager', 'm1', '--json']).code, 2, 'a manager cannot approve the day ceiling');
  assert.equal(run(s, ['approve', '--id', id, '--quote', 'yes, one more today', '--json']).code, 0);
  assert.equal(run(s, ['open', '--id', id, '--json'], { as: 'l1' }).code, 0);
  assert.equal(closeOk(s, id, 'l1').code, 0);
  assert.equal(open(s, 'l1').code, 0, 'the yes raised the ceiling by one more day budget');
  // next local day (03:00Z is local midnight): the sum resets
  const s2 = world({ roles, live: ['m1', 'l1'], ledger: [...day, { t: 'cortex.open', id: 'x', at: at(6), caller: 'l1', budget: 300000 }, { t: 'cortex.close', id: 'x', at: at(7), result: 'aborted', tokens: 300000, estimated: true }] });
  s2.setLimits(both(s2));
  assert.equal(open(s2, 'l1', [], { now: '2026-11-25T02:59:00Z' }).code, 10, 'still the 24th locally');
  const s3 = world({ roles, live: ['m1', 'l1'], ledger: day });
  s3.setLimits(both(s3).map((o) => ({ ...o, observedAt: '2026-11-25T03:01:00Z' })));
  assert.equal(open(s3, 'l1', [], { now: '2026-11-25T03:01:00Z' }).code, 0, 'a new local day');
  const e = (preset) => loadEffectiveConfig({ env: { AIPEX_HOME: path.join(s.root, 'none'), AIPEX_POLICY_PRESET: JSON.stringify(preset) } });
  assert.deepEqual(['conservative', 'moderate', 'liberal'].map((p) => e(p).effective.cortex.caps.perDayTokens), [600000, 1200000, 2400000]);
});

test('A15: overCap and heavier keep one id until both approvals exist; two manager approvals at 4 of 5 cannot both open', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  assert.equal(open(s, 'l1').code, 0);
  const r = open(s, 'l1', ['--coordinator-rung', 'h-a-mid']);
  assert.equal(r.code, 5);
  const id = idOf(r);
  assert.deepEqual(r.json().errors[0].gates, ['overCap', 'heavier']);
  assert.equal(run(s, ['approve', '--id', id, '--quote', 'one more', '--json']).json().data.gate, 'overCap');
  const mid = run(s, ['open', '--id', id, '--json'], { as: 'l1' });
  assert.deepEqual([mid.code, errId(mid), idOf(mid)], [10, 'CORTEX_HEAVIER_ASK', id]);
  assert.equal(run(s, ['approve', '--id', id, '--quote', 'heavier ok', '--json']).json().data.gate, 'heavier');
  assert.equal(run(s, ['open', '--id', id, '--json'], { as: 'l1' }).code, 0);
  assert.equal(run(s, ['open', '--id', id, '--json'], { as: 'l1' }).code, 2, 'a used id');

  const L = ['l1', 'l2', 'l3', 'l4', 'l5'];
  const t = world({ roles: [{ id: 'm1', role: 'manager' }, ...L.map((id2) => ({ id: id2, role: 'leader', superior: 'm1' }))], live: ['m1', ...L], config: { cortex: { caps: { perManager: 5 } } } });
  t.setLimits(both(t));
  for (const l of ['l1', 'l2', 'l3', 'l4']) assert.equal(open(t, l).code, 0);
  const p1 = idOf(open(t, 'l1'));
  const p2 = idOf(open(t, 'l2'));
  assert.equal(run(t, ['approve', '--id', p1, '--by-manager', 'm1', '--json']).code, 0);
  assert.equal(run(t, ['approve', '--id', p2, '--by-manager', 'm1', '--json']).code, 0);
  assert.equal(run(t, ['open', '--id', p1, '--json'], { as: 'l1' }).code, 0);
  const again = run(t, ['open', '--id', p2, '--json'], { as: 'l2' });
  assert.deepEqual([again.code, errId(again)], [5, 'CORTEX_OVER_CAP'], 'the second re-check exits 5');
});

test('A16: close --result aborted without a report frees the slot and records the whole budget as estimated', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  const id = open(s, 'l1', ['--budget-tokens', '200000']).json().data.id;
  const r = run(s, ['close', '--id', id, '--result', 'aborted', '--json']);
  assert.equal(r.code, 0);
  assert.ok(r.json().warnings.some((w) => w.id === 'CORTEX_NO_REPORT'));
  const c = ledger(s).at(-1);
  assert.deepEqual([c.t, c.result, c.tokens, c.estimated], ['cortex.close', 'aborted', 200000, true]);
  assert.equal(open(s, 'l1').code, 0, 'the slot is free again');
  assert.equal(run(s, ['close', '--id', 'cx-nope', '--json']).code, 2);
});

test('A17: after inherit the successor owns the cap slot and the pending id, and a heavier consult asks it again', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  const heavy = ['--coordinator-rung', 'h-a-mid'];
  const a = open(s, 'l1', heavy);
  run(s, ['approve', '--id', idOf(a), '--quote', 'heavier ok', '--json']);
  assert.equal(run(s, ['open', '--id', idOf(a), '--json'], { as: 'l1' }).code, 0);
  const pend = open(s, 'l1');
  assert.equal(pend.code, 5);
  s.setRole({ id: 'l1', role: 'leader', replaced_by: 'l1b' });
  s.setRole({ id: 'l1b', role: 'leader', inherited: { from: 'l1', at: NOW } });
  s.setLive(['l1b']);
  const rolesBefore = fs.readdirSync(wsPath(s.ws, 'roles')).sort();
  assert.equal(open(s, 'l1b').code, 5, 'the predecessor\'s live consult counts for the successor');
  assert.equal(run(s, ['approve', '--id', idOf(pend), '--quote', 'yes', '--json']).code, 0);
  assert.equal(run(s, ['open', '--id', idOf(pend), '--json'], { as: 'l1b' }).code, 0, 'the successor resumes the pending id');
  assert.equal(run(s, ['open', '--id', idOf(pend), '--json'], { as: 'l1' }).code, 2);
  for (const l of ledger(s).filter((x) => x.t === 'cortex.open')) closeOk(s, l.id, 'l1b');
  const h = open(s, 'l1b', heavy);
  assert.deepEqual([h.code, errId(h)], [10, 'CORTEX_HEAVIER_ASK'], 'CX5: session approvals stay with the session that got them');
  assert.deepEqual(fs.readdirSync(wsPath(s.ws, 'roles')).sort(), rolesBefore, 'open writes no role record');
});

test('budget gate: a budget above the preset needs the user\'s yes (exit 10 CORTEX_BUDGET_ASK), and more than twice the preset is out of range', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  const preset = loadEffectiveConfig({ workspace: s.ws, env: s.env }).effective.cortex.budget.tokens;
  const r = open(s, 'l1', ['--budget-tokens', String(preset + 1)]);
  assert.deepEqual([r.code, errId(r)], [10, 'CORTEX_BUDGET_ASK']);
  assert.equal(ledger(s).some((l) => l.t === 'cortex.open'), false, 'not live while it waits');
  assert.equal(run(s, ['open', '--id', idOf(r), '--json'], { as: 'l1' }).code, 10, 'no yes yet');
  assert.equal(run(s, ['approve', '--id', idOf(r), '--quote', 'yes, more budget', '--json']).code, 0);
  assert.equal(run(s, ['open', '--id', idOf(r), '--json'], { as: 'l1' }).code, 0);
  assert.equal(ledger(s).find((l) => l.t === 'cortex.open').budget, preset + 1);
  assert.equal(open(s, 'l1', ['--budget-tokens', String(preset)]).json().errors?.[0]?.id, 'CORTEX_OVER_CAP', 'at the preset it does not ask for budget');
  const s2 = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s2.setLimits(both(s2));
  const big = open(s2, 'l1', ['--budget-tokens', String(2 * preset + 1)]);
  assert.deepEqual([big.code, errId(big)], [2, 'CORTEX_BUDGET_RANGE']);
});

test('property (fixed seed): over a generated space of opens, approvals and closes, live Cortex never exceed the caps', () => {
  let seed = 20261124;
  const rnd = (n) => { // mulberry32: every bit is usable, so the space is real (an LCG's low bits cycle with period 4)
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) % n);
  };
  let maxLive = 0;
  let overCapOpens = 0;
  let decelOpens = 0;
  const cfg = { approval: 'ask-first', caps: { perLeader: 1, perManager: 3, perDayTokens: 500000 }, budget: { tokens: 100000, cost: null } };
  for (let world2 = 0; world2 < 40; world2++) {
    const roles = new Map([['m', { id: 'm', role: 'manager' }]]);
    const leaders = ['a', 'b', 'c', 'd'];
    for (const l of leaders) roles.set(l, { id: l, role: 'leader', superior: rnd(4) ? 'm' : '' });
    const live = rnd(3) ? new Set(['m', ...leaders]) : new Set(leaders);
    const bands = ['clear', 'clear', 'limit', 'unknown', 'minimum'];
    const lines = [];
    let n = 0;
    for (let step = 0; step < 60; step++) {
      const caller = [...leaders, 'm'][rnd(5)];
      const band = bands[rnd(bands.length)];
      const op = rnd(4);
      const openIds = new Set(lines.filter((l) => l.t === 'cortex.open').map((l) => l.id));
      const liveIds = [...openIds].filter((id) => !lines.some((l) => l.t === 'cortex.close' && l.id === id));
      if (op === 0 && liveIds.length) {
        lines.push({ t: 'cortex.close', id: liveIds[rnd(liveIds.length)], at: NOW, tokens: rnd(200000), result: 'adopted' });
        continue;
      }
      const id = `p${n++}`;
      const decision = { class: 'reasoning', approval: 'auto', consult: { heavierThanLeader: !!rnd(2) } };
      const away = !rnd(3);
      const args = { id, roles, live, lines, caller, cfg, decision, band, away, budgetTokens: 100000, dayStart: Date.parse(NOW) - 3600000 };
      let ev = evaluate(args);
      // approve every open gate the rules allow, the way approve does, then re-check
      for (const g of ev.open) {
        if (g.kind === 'overCap' && ev.state.arrangement === 'B' && !ev.state.treeFull) {
          if (managerMayApprove(ev.state, ev.state.superiorManager, band)) lines.push({ t: 'cortex.approval', id, caller, kind: 'overCap', by: `manager:${ev.state.superiorManager}`, at: NOW });
        } else if (!away || g.kind === 'overCap') lines.push({ t: 'cortex.approval', id, caller, kind: g.kind, class: 'reasoning', by: 'self', at: NOW });
      }
      ev = evaluate(args);
      if (ev.refuse || ev.open.length) continue;
      lines.push({ t: 'cortex.open', id, caller, at: NOW, budget: 100000 });
      // invariants after each open
      const st = capState({ roles, live, lines, caller, cfg });
      const approved = (cid) => lines.some((l) => l.t === 'cortex.approval' && l.id === cid && l.kind === 'overCap');
      const mineLive = lines.filter((l) => l.t === 'cortex.open' && l.caller === caller && !lines.some((c) => c.t === 'cortex.close' && c.id === l.id));
      maxLive = Math.max(maxLive, mineLive.length);
      if (approved(id)) overCapOpens++;
      assert.ok(mineLive.length <= cfg.caps.perLeader || approved(id), `world ${world2} step ${step}: over perLeader without an overCap yes`);
      if (['limit', 'unknown', 'minimum'].includes(band)) assert.ok(mineLive.length <= 1, `world ${world2} step ${step}: brake lets a second one through`);
      if (ev.decelerated) { decelOpens++; assert.ok(mineLive.length <= 1, `world ${world2} step ${step}: a second decelerated consult`); }
      if (st.manager && st.treeLive > cfg.caps.perManager) assert.ok(!away && lines.some((l) => l.t === 'cortex.approval' && l.id === id && l.kind === 'overCap' && l.by === 'self'), `world ${world2} step ${step}: tree ${st.treeLive} over perManager without the user's yes`);
      if (away) assert.ok(mineLive.length <= cfg.caps.perLeader || st.arrangement === 'B', 'away in A stays at perLeader');
      const opened = lines.filter((l) => l.t === 'cortex.open' && l.caller === caller).length;
      assert.ok(opened >= 1);
    }
  }
  assert.ok(maxLive > 1, `the run never had a second live Cortex of one coordinator (max ${maxLive})`);
  assert.ok(overCapOpens > 0, 'the run never opened with an overCap approval');
  assert.ok(decelOpens > 0, 'the run never opened a decelerated consult at the day ceiling in away mode');
});

// ---- routing, ledger, status, personas, transports

test('A6 and the open line: effort at least high, read-only launch, another provider first; cortex.open carries account and transport', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  const d = open(s, 'l1', ['--context', 'specs/023-cortex.md §3.3', '--drafts', 'plan']).json().data;
  assert.deepEqual([d.harness, d.crossProvider, d.effort, d.transport, d.launch.agent], ['h-b', true, 'high', 'native', CORTEX_ROLE]);
  const line = ledger(s).find((l) => l.t === 'cortex.open');
  assert.deepEqual(Object.keys(line).sort(), ['account', 'at', 'budget', 'caller', 'crossProvider', 'decision', 'effort', 'heavierThanLeader', 'id', 'manager', 'routed', 'rung', 'schema', 't', 'transport', 'trigger'].sort());
  assert.equal(line.account, s.accountId('h-b'));
  assert.ok(!JSON.stringify(ledger(s)).includes('queue design'), 'no prompt text in the ledger');
  assert.ok(ledger(s).find((l) => l.t === 'decision').consult === 'T2');
  const brief = fs.readFileSync(path.join(s.ws, d.brief), 'utf8');
  assert.equal(brief.split('\n')[0], `Role: cortex for l1. Read-only on code; one question; report at cortex/${d.id}/report.md.`);
  assert.match(brief, /question: Which queue design\?/);
  assert.match(brief, /specs\/023-cortex.md §3.3/);
  assert.equal(open(s, 'l1', ['--trigger', 'T5']).code, 2, 'T5 needs --kind');
  assert.equal(run(s, ['open', '--question', 'x'.repeat(301), '--trigger', 'T1', '--json'], { as: 'l1' }).code, 2);
  assert.equal(run(s, ['open', '--question', 'q', '--trigger', 'T2', '--kind', 'docs', '--json'], { as: 'l1' }).code, 2, '--kind only with T5');
  assert.equal(open(s, 'l1', Array.from({ length: 11 }, (_, i) => ['--context', `f${i}`]).flat()).code, 2);
});

test('A9: every consult writes open and close; status rolls up per coordinator and manager; the ledger adapter counts cortex.close', () => {
  const s = world({ roles: TREE, live: ['m1', 'l1', 'l2'] });
  s.setLimits(both(s));
  const a = open(s, 'l1').json().data.id;
  const b = open(s, 'l2').json().data.id;
  assert.equal(closeOk(s, a, 'l1', ['--cost', '0.4', '--minutes', '5']).code, 0);
  const c = ledger(s).find((l) => l.t === 'cortex.close');
  assert.deepEqual([c.tokens, c.cost, c.unit, c.minutes, c.estimated], [1000, 0.4, 'usd', 5, false]);
  const st = run(s, ['status', '--json']).json().data;
  assert.deepEqual(st.rows.map((r) => [r.id, r.live, r.consults, r.tokens]), [['l1', 0, 1, 1000], ['l2', 1, 1, 0]]);
  const m = run(s, ['status', '--manager', 'm1', '--json']).json().data.rows[0];
  assert.deepEqual([m.id, m.live, m.consults, m.cap], ['m1', 1, 2, 8]);
  assert.match(run(s, ['status', '--leader', 'l1']).out, /^Cortex l1: 0 live of 1 · 1 consults in 14 days · 1k tokens \(0.40 usd\) · band clear · nudge none$/);
  assert.match(run(s, ['status', '--leader', 'l1', '--lang', 'pt']).out, /^Córtex l1: 0 ativo/);
  const use = usageOf(ledger(s));
  assert.equal(use.length, 1);
  assert.equal(use[0].tokens, 1000);
  assert.ok(b);
});

test('A10: the nudge says underused or overused in status only and never changes an exit code', () => {
  const ago = (d) => new Date(Date.parse(NOW) - d * 86400000).toISOString();
  const ev = (i, kind) => ({ t: 'decision', id: `d${i}`, at: ago(i), kind, signals: [], matchedRule: 'x' });
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'], ledger: [ev(1, 'hard-bug'), ev(2, 'design'), ev(3, 'design'), ev(20, 'design')] });
  const r = run(s, ['status', '--json']);
  assert.equal(r.code, 0);
  assert.deepEqual([r.json().data.nudge.code, r.json().data.nudge.events], ['CORTEX_UNDERUSED', 3]);
  assert.match(run(s, ['status']).out, /Heavy work passed with no Cortex: 3 events/);
  const lines = [...Array.from({ length: 5 }, (_, i) => ev(i + 1, 'hard-bug')), ...Array.from({ length: 4 }, (_, i) => ({ t: 'cortex.open', id: `c${i}`, at: ago(1), caller: 'l1' }))];
  assert.equal(nudge({ lines, now: Date.parse(NOW), preset: 'moderate' }).code, 'CORTEX_OVERUSED');
  const merge = [{ t: 'decision', id: 'm', at: ago(1), kind: 'merge', signals: ['conflict'] }, { t: 'decision', id: 'cx', at: ago(1), kind: 'design', consult: 'T2' }];
  assert.equal(nudge({ lines: merge, now: Date.parse(NOW), preset: 'moderate' }).events, 1, 'a consult\'s own route is not an event');
  const t5 = [{ t: 'decision', id: 'u1', at: ago(2), kind: 'docs', unit: 'U' }, { t: 'outcome', id: 'u1', at: ago(2), result: 'retry' }, { t: 'decision', id: 'u2', at: ago(1), kind: 'docs', unit: 'U' }, { t: 'outcome', id: 'u2', at: ago(1), result: 'failed' }];
  assert.equal(nudge({ lines: t5, now: Date.parse(NOW), preset: 'moderate' }).events, 1, 'T5: a second failure on one unit');
});

test('A11 and hire: the repo persona, the general fallback, byte-equal reference copies, nothing under .aipe/', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  fs.cpSync(path.join(ROOT, 'tests', 'fixtures', 'registry'), s.ws, { recursive: true });
  const before = JSON.stringify(fs.readdirSync(aipeDir(s.ws), { recursive: true }).sort());
  const ask = run(s, ['hire', '--repo', 'repo-a', '--json']);
  assert.deepEqual([ask.code, errId(ask)], [5, 'CORTEX_NAME']);
  assert.equal(run(s, ['hire', '--repo', 'nope', '--name', 'Atlas', '--json']).code, 2);
  const g = run(s, ['hire', '--general', '--name', 'Tycho', '--json']);
  assert.equal(g.code, 0);
  const a = run(s, ['hire', '--repo', 'repo-a', '--name', 'Atlas', '--json']);
  assert.equal(a.code, 0);
  assert.equal(run(s, ['hire', '--repo', 'repo-a', '--name', 'Other', '--json']).code, 2, 'one Cortex per repo');
  const d = a.json().data;
  assert.equal(fs.readFileSync(path.join(s.ws, d.skill), 'utf8'), fs.readFileSync(path.join(s.ws, d.reference), 'utf8'));
  assert.equal(d.reference, '.aipex/personas/repo-a/atlas/SKILL.md');
  assert.equal(g.json().data.reference, '.aipex/personas/_general/tycho/SKILL.md');
  const res = (args) => JSON.parse(resolveRun(args, { cwd: s.ws, env: { ...s.env } }).stdout);
  assert.equal(res(['--repo', 'repo-a', '--role', 'cortex']).persona, 'Atlas');
  const fb = res(['--repo', 'repo-b', '--role', 'cortex']);
  assert.deepEqual([fb.persona, fb.warnings[0].id], ['Tycho', 'CORTEX_GENERAL_FALLBACK']);
  assert.equal(res(['--role', 'cortex']).persona, 'Tycho');
  assert.equal(JSON.stringify(fs.readdirSync(aipeDir(s.ws), { recursive: true }).sort()), before, 'nothing written under .aipe/');
  // A14 persona sample within Spec 014 §5 caps; --repo puts the persona first in the brief
  const body = fs.readFileSync(path.join(s.ws, d.skill), 'utf8');
  const desc = /description: (.*)/.exec(body)[1];
  assert.ok(desc.length <= 300 && body.split('\n').length <= 120);
  s.setLimits(both(s));
  const o = open(s, 'l1', ['--repo', 'repo-b']);
  assert.equal(o.code, 0);
  assert.ok(o.json().warnings.some((w) => w.id === 'CORTEX_GENERAL_FALLBACK'));
  assert.match(fs.readFileSync(path.join(s.ws, o.json().data.brief), 'utf8'), /context:\n {2}- \.claude\/skills\/tycho\/SKILL\.md \(persona: read first\)/);
});

test('A12: without Agentistics the flow is native; with the adapter active the session goes on a subtask, never the task root', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  assert.equal(open(s, 'l1').json().data.transport, 'native');
  const t = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'], config: { agentistics: { mode: 'auto' } } });
  t.setLimits(both(t));
  const d = open(t, 'l1', [], { env: { AGENTOP_MANAGED_ID: 'l1' } }).json().data;
  assert.deepEqual([d.transport, d.agentistics.fileOn, d.agentistics.label, d.agentistics.nativeRole], ['agentistics', 'subtask', 'aipex:cortex', 'worker']);
  assert.match(d.agentistics.subtask, /^Cortex: Which queue design\?/);
  assert.equal(ledger(t).find((l) => l.t === 'cortex.open').transport, 'agentistics');
});

test('A13: user-facing message tables hold no hardcoded Cortex label outside term.cortex', () => {
  const files = ['scripts/cortex.mjs', 'scripts/lib/config-i18n.mjs', 'scripts/lib/resolve-core.mjs', 'scripts/role.mjs', 'scripts/route.mjs'];
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)) // comments
      .filter((l) => !l.includes("'term.cortex': ['Cortex', 'Córtex']")) // the one place the labels live
      .join('\n')
      .replace(/agents\/cortex\.md|CORTEX\?|aipex cortex|cortex\.[a-z]+|CORTEX_[A-Z_]+|aipex:cortex|personas\.cortex\.yaml/g, '');
    assert.ok(!/\bC[oó]rtex\b/.test(text), `${f} spells a Cortex label`);
  }
  assert.deepEqual([term('term.cortex', 'en'), term('term.cortex', 'pt'), CORTEX_ROLE], ['Cortex', 'Córtex', 'cortex']);
});

test('report shape parser: headings in order, caps per section, a confidence level', () => {
  assert.equal(checkReport(REPORT).ok, true);
  assert.equal(checkReport(REPORT.replace('## Risks', '## Dangers')).ok, false);
  assert.equal(checkReport(REPORT.replace('- polling: slower', '- a\n- b\n- c\n- d')).ok, false);
  assert.equal(checkReport(REPORT.replace('medium, one run only', 'pretty sure')).ok, false);
  assert.equal(checkReport(`${REPORT}\n${'x\n'.repeat(60)}`).ok, false);
});

test('config: cortex keys tighten only from the workspace, keep hard bounds, and leader-choice from a session needs a human yes', () => {
  const s = world({ roles: [] });
  fs.writeFileSync(wsPath(s.ws, 'config'), JSON.stringify({ cortex: { approval: 'leader-choice', caps: { perLeader: 2, perManager: 3 } } }));
  const e = loadEffectiveConfig({ workspace: s.ws, env: s.env });
  assert.equal(e.ok, true);
  assert.deepEqual([e.effective.cortex.approval, e.effective.cortex.caps.perLeader, e.effective.cortex.caps.perManager], ['ask-first', 1, 3]);
  assert.ok(e.warnings.some((w) => w.id === 'WORKSPACE_LOOSENS'));
  for (const bad of [{ caps: { perLeader: 4 } }, { caps: { perManager: 17 } }, { caps: { perDayTokens: 0 } }, { caps: { perDayTokens: 9999 } }, { budget: { tokens: 1200001 } }]) {
    const t = world({ roles: [], config: { cortex: bad } });
    assert.equal(loadEffectiveConfig({ workspace: t.ws, env: t.env }).ok, false, JSON.stringify(bad));
  }
  const raise = world({ roles: [] });
  const ovFile = path.join(raise.env.AIPEX_HOME, 'state', 'overrides.json');
  fs.mkdirSync(path.dirname(ovFile), { recursive: true });
  fs.writeFileSync(ovFile, JSON.stringify({ overrides: [{ id: 'o1', workspace: null, expiresAt: '2026-11-25T00:00:00Z', set: { 'cortex.approval': 'leader-choice' } }] }));
  const r = loadEffectiveConfig({ workspace: raise.ws, env: raise.env, now: raise.env.AIPEX_NOW });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((x) => x.id === 'OVERRIDE_UNAPPROVED'));
});

test('rollups follow replaced_by and stay computed, never stored', () => {
  const roles = new Map([['a', { id: 'a', role: 'leader', replaced_by: 'b' }], ['b', { id: 'b', role: 'leader' }]]);
  const lines = [{ t: 'cortex.open', id: 'x', caller: 'a', at: NOW }, { t: 'cortex.open', id: 'y', caller: 'b', at: NOW }];
  const R = rollups({ roles, lines, now: Date.parse(NOW) });
  assert.deepEqual(R.coordinators.map((c) => [c.id, c.live]), [['b', 2]]);
  assert.equal(canonOf(roles)('a'), 'b');
});

// ---- slice 12: QA note 3, a caller cannot approve its own consult (023 §3.3, A19)

test('A19: approve refuses when the approving session is the consult caller or its successor; a manager, a person with no session, or another session still approve', () => {
  const s = world({ roles: [{ id: 'm1', role: 'manager' }, { id: 'l1', role: 'leader', superior: 'm1' }, { id: 'l2', role: 'leader', superior: 'm1' }], live: ['m1', 'l1', 'l2'] });
  s.setLimits(both(s));
  assert.equal(open(s, 'l1').code, 0);
  const id = idOf(open(s, 'l1'));
  const ledgerBefore = ledger(s).length;
  const self = run(s, ['approve', '--id', id, '--by-manager', 'm1', '--json'], { as: 'l1' });
  assert.deepEqual([self.code, errId(self)], [2, 'CORTEX_SELF_APPROVE']);
  const viaFlag = run(s, ['approve', '--id', id, '--by-manager', 'm1', '--session', 'l1', '--json']);
  assert.deepEqual([viaFlag.code, errId(viaFlag)], [2, 'CORTEX_SELF_APPROVE']);
  assert.equal(ledger(s).length, ledgerBefore, 'nothing written');
  assert.equal(run(s, ['approve', '--id', id, '--by-manager', 'm1', '--json'], { as: 'l2' }).code, 0, 'another session (a sibling) is not the caller');
  assert.equal(ledger(s).length, ledgerBefore + 1);
  assert.equal(run(s, ['open', '--id', id, '--json'], { as: 'l1' }).code, 0);

  // the live manager itself approves: not blocked
  const t = world({ roles: [{ id: 'm1', role: 'manager' }, { id: 'l1', role: 'leader', superior: 'm1' }], live: ['m1', 'l1'] });
  t.setLimits(both(t));
  open(t, 'l1');
  const id2 = idOf(open(t, 'l1'));
  assert.equal(run(t, ['approve', '--id', id2, '--by-manager', 'm1', '--json'], { as: 'm1' }).code, 0, 'a legitimate manager is not blocked');

  // arrangement A, the user's quote: the caller's own session is refused, a session-less terminal is not
  const u = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  u.setLimits(both(u));
  open(u, 'l1');
  const id3 = idOf(open(u, 'l1'));
  assert.equal(run(u, ['approve', '--id', id3, '--quote', 'yes', '--json'], { as: 'l1' }).code, 2);
  assert.equal(run(u, ['approve', '--id', id3, '--quote', 'yes', '--json']).code, 0);

  // a successor of the caller is the caller too (replaced_by)
  const v = world({ roles: [{ id: 'l1', role: 'leader', replaced_by: 'l1b' }, { id: 'l1b', role: 'leader' }], live: ['l1b'] });
  v.setLimits(both(v));
  open(v, 'l1b');
  const id4 = idOf(open(v, 'l1b'));
  assert.equal(run(v, ['approve', '--id', id4, '--quote', 'yes', '--json'], { as: 'l1' }).code, 2, 'the predecessor is the same coordinator');
  assert.equal(run(v, ['approve', '--id', id4, '--quote', 'yes', '--json'], { as: 'l1b' }).code, 2);
});

// ---- slice 12: drafts limit and adoption (023 §3.6, A20)

const draftsDir = (s, id) => path.join(wsPath(s.ws, 'cortex'), id, 'drafts');
function withDrafts(s, id, names) {
  fs.mkdirSync(draftsDir(s, id), { recursive: true });
  for (const n of names) fs.writeFileSync(path.join(draftsDir(s, id), n), `draft ${n}\n`);
}

test('A20: close refuses more than 3 drafts (nested count) on adopted/partial and warns on discarded/aborted; 3 pass', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  const id = open(s, 'l1').json().data.id;
  withDrafts(s, id, ['a.md', 'b.md', 'c.md']);
  fs.mkdirSync(path.join(draftsDir(s, id), 'sub'));
  fs.writeFileSync(path.join(draftsDir(s, id), 'sub', 'd.md'), 'nested\n');
  const bad = closeOk(s, id, 'l1');
  assert.deepEqual([bad.code, errId(bad)], [3, 'CORTEX_DRAFTS_LIMIT']);
  assert.equal(ledger(s).filter((l) => l.t === 'cortex.close').length, 0, 'nothing closed: the consult stays live until the extras go');
  const part = closeOk(s, id, 'l1', ['--result', 'partial']);
  assert.equal(part.code, 3);
  fs.rmSync(path.join(draftsDir(s, id), 'sub'), { recursive: true });
  const ok = closeOk(s, id, 'l1');
  assert.equal(ok.code, 0, 'exactly 3 files are allowed');

  const t = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  t.setLimits(both(t));
  const id2 = open(t, 'l1').json().data.id;
  withDrafts(t, id2, ['a.md', 'b.md', 'c.md', 'd.md']);
  const dead = run(t, ['close', '--id', id2, '--result', 'aborted', '--json'], { as: 'l1' });
  assert.equal(dead.code, 0, 'a dead consult still closes');
  assert.ok(dead.json().warnings.some((w) => w.id === 'CORTEX_DRAFTS_LIMIT'));
  assert.equal(ledger(t).filter((l) => l.t === 'cortex.close').length, 1);
});

test('A20: adopt copies one draft of a closed adopted/partial consult to a new path inside the workspace, and refuses everything else', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'], git: true });
  s.setLimits(both(s));
  const id = open(s, 'l1').json().data.id;
  withDrafts(s, id, ['plan.md']);
  const adopt = (draft, to, extra = []) => run(s, ['adopt', '--id', id, '--draft', draft, '--to', to, '--json', ...extra], { as: 'l1' });
  assert.deepEqual([adopt('plan.md', 'docs/plan.md').code, errId(adopt('plan.md', 'docs/plan.md'))], [2, 'CORTEX_ADOPT_REFUSED'], 'a live consult is not adopted from');
  assert.equal(closeOk(s, id, 'l1').code, 0);
  const wsBefore = fs.readdirSync(s.ws).sort().join('|');
  for (const [draft, to] of [
    ['plan.md', 'app.txt'], // exists
    ['plan.md', '../outside.md'], ['plan.md', '/tmp/abs.md'], ['plan.md', 'a/../../x.md'],
    ['plan.md', '.aipe/x.md'], ['plan.md', '.aipex/x.md'], ['plan.md', 'docs/.aipex/x.md'],
    ['../brief.md', 'docs/b.md'], ['sub/plan.md', 'docs/b.md'], ['nope.md', 'docs/n.md'], ['plan.md', ''],
  ]) {
    const r = adopt(draft, to);
    assert.deepEqual([r.code, errId(r)], [2, 'CORTEX_ADOPT_REFUSED'], `${draft} -> ${to}`);
  }
  assert.equal(fs.readdirSync(s.ws).sort().join('|'), wsBefore, 'nothing written by the refusals');
  assert.equal(fs.readFileSync(path.join(s.ws, 'app.txt'), 'utf8'), 'one\n', 'an existing file is never overwritten');
  const ok = adopt('plan.md', 'docs/new/plan.md');
  assert.equal(ok.code, 0, ok.out);
  assert.equal(fs.readFileSync(path.join(s.ws, 'docs', 'new', 'plan.md'), 'utf8'), 'draft plan.md\n');
  assert.equal(adopt('plan.md', 'docs/new/plan.md').code, 2, 'a second adopt to the same place is refused');
  assert.ok(fs.existsSync(path.join(draftsDir(s, id), 'plan.md')), 'the draft stays');
  // never commits
  assert.match(spawnSync('git', ['-C', s.ws, 'log', '--oneline'], { encoding: 'utf8' }).stdout, /^[0-9a-f]+ init\n$/);

  // a discarded consult has nothing to adopt
  const t = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  t.setLimits(both(t));
  const id2 = open(t, 'l1').json().data.id;
  withDrafts(t, id2, ['plan.md']);
  run(t, ['close', '--id', id2, '--result', 'discarded', '--json'], { as: 'l1' });
  assert.equal(run(t, ['adopt', '--id', id2, '--draft', 'plan.md', '--to', 'x.md', '--json'], { as: 'l1' }).code, 2);
  assert.ok(!fs.existsSync(path.join(t.ws, 'x.md')));
});

// ---- slice 12: prune (023 §3.6, A21). The silent-failure risk is deleting a live or pending consult, or anything outside cortex/.

test('A21: prune removes only folders of consults closed more than N days ago; live, pending, unknown, recent, ledger and outside stay', () => {
  const s = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  s.setLimits(both(s));
  const cortexDir = wsPath(s.ws, 'cortex');
  const mk = (id, files = ['report.md']) => { fs.mkdirSync(path.join(cortexDir, id, 'drafts'), { recursive: true }); for (const f of files) fs.writeFileSync(path.join(cortexDir, id, f), 'x\n'); };
  const line = (o) => JSON.stringify({ caller: 'l1', budget: 1000, ...o });
  const days = (n) => new Date(Date.parse(NOW) - n * 86400000).toISOString();
  const lines = [
    line({ t: 'cortex.open', id: 'old-closed', at: days(40) }), line({ t: 'cortex.close', id: 'old-closed', at: days(31), result: 'adopted', tokens: 1 }),
    line({ t: 'cortex.open', id: 'recent-closed', at: days(5) }), line({ t: 'cortex.close', id: 'recent-closed', at: days(2), result: 'adopted', tokens: 1 }),
    line({ t: 'cortex.open', id: 'old-live', at: days(90) }), // opened long ago, never closed: live
    line({ t: 'cortex.close', id: 'close-without-open', at: days(60), result: 'aborted', tokens: 1 }), // a close the ledger cannot tie to an open
  ];
  fs.mkdirSync(path.dirname(wsPath(s.ws, 'ledger')), { recursive: true });
  fs.writeFileSync(wsPath(s.ws, 'ledger'), lines.join('\n') + '\n');
  for (const id of ['old-closed', 'recent-closed', 'old-live', 'pending-old', 'unknown-dir', 'close-without-open']) mk(id);
  fs.writeFileSync(path.join(cortexDir, 'stray-file.txt'), 'keep\n');
  fs.writeFileSync(path.join(cortexDir, 'old-closed', 'pending.json'), '{}'); // even a leftover file inside goes with its closed consult
  fs.mkdirSync(path.join(s.ws, 'src'), { recursive: true });
  fs.writeFileSync(path.join(s.ws, 'src', 'keep.js'), 'a\n');
  const outside = path.join(s.root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'precious.txt'), 'p\n');
  fs.symlinkSync(outside, path.join(cortexDir, 'old-closed', 'link-out')); // a link inside a removed folder: removed as a link, never followed
  const ledgerText = fs.readFileSync(wsPath(s.ws, 'ledger'), 'utf8');
  const tree = () => fs.readdirSync(cortexDir).sort().join('|');

  const before = tree();
  const dry = run(s, ['prune', '--older-than', '30', '--dry-run', '--json']);
  assert.equal(dry.code, 0);
  assert.deepEqual(dry.json().data.removed, ['old-closed']);
  assert.equal(tree(), before, 'dry run removes nothing');

  const r = run(s, ['prune', '--older-than', '30', '--json']);
  assert.equal(r.code, 0);
  assert.deepEqual(r.json().data.removed, ['old-closed']);
  assert.equal(tree(), 'close-without-open|old-live|pending-old|recent-closed|stray-file.txt|unknown-dir');
  assert.equal(fs.readFileSync(wsPath(s.ws, 'ledger'), 'utf8'), ledgerText, 'the ledger is never edited');
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'p\n', 'a symlink out of the folder is not followed');
  assert.equal(fs.readFileSync(path.join(s.ws, 'src', 'keep.js'), 'utf8'), 'a\n');
  assert.equal(run(s, ['prune', '--older-than', '1', '--json']).json().data.removed.join(), 'recent-closed', 'a smaller N takes the recent one, still never the live or pending');
  assert.equal(fs.existsSync(path.join(cortexDir, 'old-live')), true);
  assert.equal(fs.existsSync(path.join(cortexDir, 'pending-old')), true);

  for (const bad of [[], ['--older-than', '0'], ['--older-than', '-3'], ['--older-than', 'x'], ['--older-than', '1.5']]) {
    const e = run(s, ['prune', ...bad, '--json']);
    assert.equal(e.code, 2, bad.join(' '));
  }
  // a cortex/ that is itself a link out, or an id that is a link: nothing outside is touched
  const t = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  const out2 = path.join(t.root, 'out2');
  fs.mkdirSync(out2);
  fs.writeFileSync(path.join(out2, 'keep.txt'), 'k\n');
  fs.mkdirSync(wsPath(t.ws, 'cortex'), { recursive: true });
  fs.symlinkSync(out2, path.join(wsPath(t.ws, 'cortex'), 'linked'));
  fs.mkdirSync(path.dirname(wsPath(t.ws, 'ledger')), { recursive: true });
  fs.writeFileSync(wsPath(t.ws, 'ledger'), [line({ t: 'cortex.open', id: 'linked', at: days(50) }), line({ t: 'cortex.close', id: 'linked', at: days(49), result: 'adopted', tokens: 1 })].join('\n') + '\n');
  assert.equal(run(t, ['prune', '--older-than', '30', '--json']).code, 0);
  assert.equal(fs.readFileSync(path.join(out2, 'keep.txt'), 'utf8'), 'k\n');
  assert.equal(fs.existsSync(path.join(wsPath(t.ws, 'cortex'), 'linked')), true, 'a link is not a consult folder');
  // the cortex/ base itself a link to a folder outside the workspace holding a closed consult: the sentinel survives, clear error
  {
    const u = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
    const ext = path.join(u.root, 'ext-cortex');
    const sentinel = path.join(ext, 'old-closed', 'sentinel.txt');
    fs.mkdirSync(path.dirname(sentinel), { recursive: true });
    fs.writeFileSync(sentinel, 's\n');
    const base = wsPath(u.ws, 'cortex');
    fs.mkdirSync(path.dirname(base), { recursive: true });
    fs.symlinkSync(ext, base);
    const led = wsPath(u.ws, 'ledger');
    fs.mkdirSync(path.dirname(led), { recursive: true });
    fs.writeFileSync(led, [line({ t: 'cortex.open', id: 'old-closed', at: days(50) }), line({ t: 'cortex.close', id: 'old-closed', at: days(49), result: 'adopted', tokens: 1 })].join('\n') + '\n');
    const r = run(u, ['prune', '--older-than', '30', '--json']);
    assert.notEqual(r.code, 0, 'prune through a linked cortex/ fails');
    assert.match(JSON.stringify(r.json()), /symlink/);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 's\n', 'the folder outside the workspace is untouched');
  }
});

test('A21b: prune with the workspace .aipex/ folder itself a link to a folder outside the workspace: sentinel survives, CORTEX_LINK', () => {
  const u = world({ roles: [{ id: 'l1', role: 'leader' }], live: ['l1'] });
  const days = (n) => new Date(Date.parse(NOW) - n * 86400000).toISOString();
  const line = (o) => JSON.stringify({ caller: 'l1', budget: 1000, ...o });
  const led = wsPath(u.ws, 'ledger');
  fs.mkdirSync(path.dirname(led), { recursive: true });
  fs.writeFileSync(led, [line({ t: 'cortex.open', id: 'old-closed', at: days(50) }), line({ t: 'cortex.close', id: 'old-closed', at: days(49), result: 'adopted', tokens: 1 })].join('\n') + '\n');
  const sentinel = path.join(wsPath(u.ws, 'cortex'), 'old-closed', 'sentinel.txt');
  fs.mkdirSync(path.dirname(sentinel), { recursive: true });
  fs.writeFileSync(sentinel, 's\n');
  // move the whole, valid .aipex/ outside the workspace and leave a link in its place
  const moved = path.join(u.root, 'ext-state');
  fs.renameSync(stateDir(u.ws), moved);
  fs.symlinkSync(moved, stateDir(u.ws));
  const r = run(u, ['prune', '--older-than', '30', '--json']);
  assert.notEqual(r.code, 0, 'prune through a linked .aipex/ fails');
  assert.equal(errId(r), 'CORTEX_LINK', r.out);
  assert.equal(fs.readFileSync(path.join(moved, path.relative(stateDir(u.ws), sentinel)), 'utf8'), 's\n', 'the folder outside the workspace is untouched');
});

test('A22: perDayTokens below 10,000 (0 included) is refused at every layer; 10,000 and the default 8 for perManager hold', () => {
  for (const bad of [0, 1, 9999]) {
    const t = world({ roles: [], config: { cortex: { caps: { perDayTokens: bad } } } });
    assert.equal(loadEffectiveConfig({ workspace: t.ws, env: t.env }).ok, false, String(bad));
  }
  const ok = world({ roles: [], config: { cortex: { caps: { perDayTokens: 10000 } } } });
  const e = loadEffectiveConfig({ workspace: ok.ws, env: ok.env });
  assert.equal(e.ok, true);
  assert.deepEqual([e.effective.cortex.caps.perDayTokens, e.effective.cortex.caps.perManager], [10000, 8]);
  const w = world({ roles: [] });
  fs.writeFileSync(wsPath(w.ws, 'config'), JSON.stringify({ cortex: { caps: { perDayTokens: 5 } } }));
  assert.equal(loadEffectiveConfig({ workspace: w.ws, env: w.env }).ok, false, 'the workspace layer cannot go below the bound either');
  const d = world({ roles: [] });
  assert.equal(loadEffectiveConfig({ workspace: d.ws, env: d.env }).effective.cortex.caps.perManager, 8);
});

test('A23: status lists the last approvals (temporary view) for the coordinator or the tree asked; --json carries them; the ledger stays the record', () => {
  const s = world({ roles: [{ id: 'm1', role: 'manager' }, { id: 'l1', role: 'leader', superior: 'm1' }, { id: 'l2', role: 'leader', superior: 'm1' }, { id: 'x1', role: 'leader' }], live: ['m1', 'l1', 'l2', 'x1'] });
  s.setLimits(both(s));
  for (const l of ['l1', 'x1']) open(s, l);
  const a = idOf(open(s, 'l1'));
  run(s, ['approve', '--id', a, '--by-manager', 'm1', '--json']);
  const b = idOf(open(s, 'x1'));
  run(s, ['approve', '--id', b, '--quote', 'ok for x1', '--json']);
  const all = run(s, ['status', '--json']).json().data.approvals;
  assert.deepEqual(all.map((x) => [x.caller, x.kind, x.by]), [['l1', 'overCap', 'manager:m1'], ['x1', 'overCap', 'self']]);
  assert.equal(all[1].quote, 'ok for x1');
  assert.deepEqual(run(s, ['status', '--leader', 'l1', '--json']).json().data.approvals.map((x) => x.caller), ['l1']);
  assert.deepEqual(run(s, ['status', '--manager', 'm1', '--json']).json().data.approvals.map((x) => x.caller), ['l1'], 'the tree of m1 only');
  const text = run(s, ['status']);
  assert.match(text.out, /manager:m1/);
  assert.match(text.out, /ok for x1/);
  assert.equal(run(world({ roles: [] }), ['status', '--json']).json().data.approvals.length, 0);
});

test('A24: install.mjs dispatches cortex as a subprocess', () => {
  const s = world({ roles: [] });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), 'cortex', 'status', '--json'], { env: s.env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /unknown option/);
  const body = JSON.parse(r.stdout);
  assert.equal(body.ok, true);
  assert.equal(body.command, 'cortex status');
});

test('A15: the CLI runs from a copy in a folder with space, quote and percent in its name', () => {
  const s = world({ roles: [] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), WIN ? 'aipex a b%25c ' : 'aipex a"b%25c '));
  const copy = path.join(dir, 'aipex');
  fs.cpSync(ROOT, copy, { recursive: true, filter: (f) => !/[\\/](tests|node_modules|\.git)([\\/]|$)/.test(f) });
  for (const argv of [['install.mjs', 'cortex', 'status', '--json'], [path.join('scripts', 'cortex.mjs'), 'status', '--json']]) {
    const r = spawnSync(process.execPath, [path.join(copy, ...argv.slice(0, 1)), ...argv.slice(1)], { env: s.env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).command, 'cortex status');
  }
});

test('usage errors with --json return a 012 envelope', () => {
  const s = world({ roles: [] });
  for (const argv of [['bogus', '--json'], ['status', '--bogus', '--json']]) {
    const r = run(s, argv);
    assert.equal(r.code, 2);
    assert.equal(r.errs, '');
    const j = r.json();
    assert.equal(j.ok, false);
    assert.equal(j.schemaVersion, 1);
    assert.equal(j.errors[0].id, 'USAGE');
  }
});
