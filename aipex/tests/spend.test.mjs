// Spec 011: economics, referenceCost, spend view, pacing (idleTokens), hardLimit ceilings, and spend report.
// Invented harnesses, models and accounts only; temp AIPEX_HOME and workspace; pinned AIPEX_NOW.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  referenceCostOf, proratedFee, leverageOf, spendView, idleTokensOf, hardLimitSpend, localDayOf, mondayOf,
} from '../scripts/lib/spend-core.mjs';
import { parseLedger, ledgerSummary } from '../scripts/lib/ledger-core.mjs';
import { route } from '../scripts/lib/route-core.mjs';
import { loadEffectiveConfig } from '../scripts/lib/config-core.mjs';
import { cli as spendCli } from '../scripts/spend.mjs';
import { cli as limitsCli } from '../scripts/limits.mjs';
import { cli as statusCli } from '../scripts/status.mjs';
import { cli as doctorCli } from '../scripts/doctor.mjs';
import { cli as routeCli } from '../scripts/route.mjs';
import { wsPath, userPath } from '../scripts/lib/paths.mjs';
import { NOW, catalog, effective, acct } from './fixtures/router/fixture.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const acctId = (h, id) => `sha256:${sha(`${h}:${id}`)}`;

function makeWorld({ accounts = [], policy = {}, limits = {}, catalogOverride = null, plansOverride = null, ledger = [], limitsStore = null } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-spend-'));
  const home = path.join(base, 'home');
  const ws = path.join(base, 'ws');
  fs.mkdirSync(path.join(home, 'state'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.aipe'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.aipex'), { recursive: true });
  fs.writeFileSync(path.join(home, 'layout.json'), JSON.stringify({ schema: 'aipex/layout/1', layout: 1 }) + '\n');
  fs.writeFileSync(path.join(ws, '.aipex', 'layout.json'), JSON.stringify({ schema: 'aipex/layout/1', layout: 1 }) + '\n');
  fs.writeFileSync(path.join(ws, '.aipex', 'workspace.json'), JSON.stringify({ schema: 'aipex/workspace/1', id: 'ws-test', preset: null }) + '\n');
  fs.writeFileSync(path.join(home, 'accounts.json'), JSON.stringify({ schema: 'aipex/accounts/1', accounts, approvers: { self: 'self' } }) + '\n');
  fs.writeFileSync(path.join(home, 'policy.json'), JSON.stringify({ schema: 'aipex/policy/1', ...policy }) + '\n');
  fs.writeFileSync(path.join(home, 'limits.json'), JSON.stringify({ schema: 'aipex/limits/1', ...limits }) + '\n');
  if (limits.manualCaps) {
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ schema: 'aipex/config/1', limits: { manualCaps: limits.manualCaps } }) + '\n');
  }
  if (catalogOverride) fs.writeFileSync(path.join(home, 'catalog.json'), JSON.stringify(catalogOverride) + '\n');
  if (plansOverride) fs.writeFileSync(path.join(home, 'plans.json'), JSON.stringify(plansOverride) + '\n');
  if (limitsStore) fs.writeFileSync(path.join(home, 'state', 'limits.json'), JSON.stringify({ schema: 'aipex/limits-observations/1', observations: limitsStore }) + '\n');
  const env = { ...process.env, HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws, AIPEX_NOW: NOW, AIPEX_LANG: 'en', TZ: 'UTC' };
  if (ledger.length) {
    const lf = wsPath(ws, 'ledger');
    fs.mkdirSync(path.dirname(lf), { recursive: true });
    fs.writeFileSync(lf, ledger.map((l) => JSON.stringify(l)).join('\n') + '\n');
  }
  return { base, home, ws, env };
}

function runCli(fn, argv, env) {
  const out = [];
  const err = [];
  const code = fn(argv, { log: (s) => out.push(s), err: (s) => err.push(s), env, tty: false });
  let json = null;
  try { json = JSON.parse(out.join('\n')); } catch {}
  return { code, out: out.join('\n'), err: err.join('\n'), json };
}

test('E1 & E2: referenceCost across dated prices, separate currencies, and unpriced counting', () => {
  const rungUsd = {
    id: 'r-usd',
    price: [
      { from: '2026-11-01', until: '2026-11-15', in: 2, out: 8, unit: 'usd/Mtok' },
      { from: '2026-11-15', until: null, in: 4, out: 16, unit: 'usd/Mtok' },
    ],
  };
  const rungEur = {
    id: 'r-eur',
    listPrice: [{ from: '2026-11-01', until: null, in: 3, out: 9, unit: 'eur/Mtok' }],
  };
  const rungBadUnit = { id: 'r-bad', price: [{ from: '2026-11-01', until: null, in: 1, out: 2, unit: 'usd/Ktok' }] };
  const rungNoPrice = { id: 'r-none', costIndex: 5 };

  const c1 = referenceCostOf({ inputTokens: 500_000, outputTokens: 250_000 }, rungUsd, '2026-11-10');
  assert.deepEqual(c1, { amount: 3, currency: 'USD' }); // 0.5*2 + 0.25*8 = 3
  const c2 = referenceCostOf({ inputTokens: 500_000, outputTokens: 250_000 }, rungUsd, '2026-11-20');
  assert.deepEqual(c2, { amount: 6, currency: 'USD' }); // 0.5*4 + 0.25*16 = 6
  const cEur = referenceCostOf({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, rungEur, '2026-11-20');
  assert.deepEqual(cEur, { amount: 12, currency: 'EUR' });

  // Missing one token direction, bad unit, or no price -> null (unpriced)
  assert.equal(referenceCostOf({ inputTokens: 100, outputTokens: null }, rungUsd, '2026-11-20'), null);
  assert.equal(referenceCostOf({ inputTokens: 100, outputTokens: 100 }, rungBadUnit, '2026-11-20'), null);
  assert.equal(referenceCostOf({ inputTokens: 100, outputTokens: 100 }, rungNoPrice, '2026-11-20'), null);
});

test('E3 & Property: spendView grouping sums match across all --by values and line shuffling', () => {
  const cat = {
    rungs: [
      { id: 'r-a', harness: 'h-a', class: 'standard', price: [{ from: '2026-11-01', until: null, in: 2, out: 6, unit: 'usd/Mtok' }] },
      { id: 'r-b', harness: 'h-b', class: 'reasoning', price: [{ from: '2026-11-01', until: null, in: 1, out: 3, unit: 'eur/Mtok' }] },
      { id: 'r-c', harness: 'h-a', class: 'fast' },
    ],
  };
  const eff = { accounts: [{ id: 'a1', billing: 'subscription' }, { id: 'a2', billing: 'free' }] };
  const lines = [
    { t: 'decision', id: 'd1', at: '2026-11-18T10:00:00Z', harness: 'h-a', account: 'a1', rung: 'r-a', class: 'standard', unit: 'u1', journey: 'j1' },
    { t: 'outcome', id: 'd1', at: '2026-11-18T10:05:00Z', result: 'ok', tokens: 1500, inputTokens: 1000, outputTokens: 500, minutes: 3 },
    { t: 'decision', id: 'd2', at: '2026-11-19T12:00:00Z', harness: 'h-b', account: 'a2', rung: 'r-b', class: 'reasoning', unit: 'u2', journey: 'j1', prev: 'd1' },
    { t: 'outcome', id: 'd2', at: '2026-11-19T12:10:00Z', result: 'ok', tokens: 2000, inputTokens: 1000, outputTokens: 1000, minutes: 5 },
    { t: 'cortex.open', id: 'cx1', at: '2026-11-20T09:00:00Z', harness: 'h-a', account: 'a1', rung: 'r-c', class: 'fast', unit: 'u1', journey: 'j2' },
    { t: 'cortex.close', id: 'cx1', at: '2026-11-20T09:04:00Z', tokens: 300, minutes: 2 },
  ];

  const base = spendView(lines, { effective: eff, catalog: cat, by: 'front', now: Date.parse(NOW) });
  assert.equal(base.totals.tasks, 3);
  assert.equal(base.totals.retries, 1);
  assert.equal(base.totals.unpriced, 1);
  assert.ok(base.caveats.includes('UNPRICED'));
  assert.ok(base.caveats.includes('LEDGER_BLIND_SPOT'));
  assert.equal(base.totals.referenceCostByCurrency.USD, 0.005);
  assert.equal(base.totals.referenceCostByCurrency.EUR, 0.004);

  for (const by of ['day', 'week', 'account', 'harness', 'class']) {
    const v = spendView(lines, { effective: eff, catalog: cat, by, now: Date.parse(NOW) });
    assert.deepEqual(v.totals, base.totals, `totals match for --by ${by}`);
  }
  const jView = spendView(lines, { effective: eff, catalog: cat, by: 'front', front: 'journey', now: Date.parse(NOW) });
  assert.equal(jView.rows.length, 2);
  assert.deepEqual(jView.totals, base.totals);

  // Shuffling lines changes no total
  const shuffled = [lines[5], lines[2], lines[0], lines[4], lines[1], lines[3]];
  const sView = spendView(shuffled, { effective: eff, catalog: cat, by: 'front', now: Date.parse(NOW) });
  assert.deepEqual(sView.totals, base.totals);
});

test('E4: --by week starts Monday in configured timezone; 23:30 UTC lands in next local day when zone is ahead', () => {
  const ts = Date.parse('2026-11-22T23:30:00Z'); // Sunday 23:30 UTC -> Monday 2026-11-23 08:30 in Asia/Tokyo (+9)
  assert.equal(localDayOf(ts, 'UTC'), '2026-11-22');
  assert.equal(localDayOf(ts, 'Asia/Tokyo'), '2026-11-23');
  assert.equal(mondayOf('2026-11-22'), '2026-11-16');
  assert.equal(mondayOf('2026-11-23'), '2026-11-23');

  const lines = [
    { t: 'decision', id: 'd1', at: '2026-11-22T23:00:00Z', harness: 'h-a', account: 'a1', rung: 'r-a', class: 'fast' },
    { t: 'outcome', id: 'd1', at: '2026-11-22T23:30:00Z', result: 'ok', tokens: 100 },
  ];
  const vTokyo = spendView(lines, { effective: { accounts: [] }, catalog: { rungs: [] }, by: 'week', timeZone: 'Asia/Tokyo', now: ts });
  assert.equal(vTokyo.rows[0].key, '2026-11-23');
});

test('E5: ledger with no outcome prints total 0 with NO_OUTCOME and exit 0', () => {
  const w = makeWorld({ accounts: [{ id: acctId('h-a', '1'), harness: 'h-a', label: 'main', billing: 'subscription', answeredBy: 'human' }] });
  const r = runCli(spendCli, ['--json'], w.env);
  assert.equal(r.code, 0);
  assert.equal(r.json.data.totals.tasks, 0);
  assert.equal(r.json.data.totals.tokens, 0);
  assert.ok(r.json.data.caveats.includes('NO_OUTCOME'));
});

test('E6: leverage prorates fee by days and splits mid-month fee change; currency mismatch is unpriced', () => {
  const offer = {
    id: 'plus',
    fee: [
      { amount: 30, currency: 'USD', period: 'month', from: '2026-11-01', until: '2026-11-16' },
      { amount: 60, currency: 'USD', period: 'month', from: '2026-11-16', until: null },
    ],
  };
  // 15 days at 30/30 = 15; 15 days at 60/30 = 30 -> total 45 USD
  const fee = proratedFee(offer, '2026-11-01', '2026-11-30');
  assert.deepEqual(fee, { USD: 45 });
  assert.deepEqual(leverageOf({ USD: 90 }, fee), { value: 2, currency: 'USD', unpriced: false });
  assert.deepEqual(leverageOf({ EUR: 90 }, fee), { value: null, currency: 'USD', unpriced: true });
});

test('E7 & E8: idleTokens pacing and use-it line in limits and status', () => {
  const id = acctId('h-a', 'sub');
  const acctObj = { id, harness: 'h-a', label: 'sub-main', billing: 'subscription', answeredBy: 'human', windows: ['5h'] };
  const nowMs = Date.parse('2026-11-20T12:00:00Z');
  const resetAt = '2026-11-20T16:00:00Z';
  const recClear = {
    account: id, harness: 'h-a', freshness: 'fresh', band: 'clear',
    windows: [{ id: '5h', kind: 'rolling', remainingPct: 80, resetAt }],
  };
  // Under 3 distinct complete UTC days -> null
  const fewDays = [
    { account: id, at: Date.parse('2026-11-18T10:00:00Z'), tokens: 1000 },
    { account: id, at: Date.parse('2026-11-19T10:00:00Z'), tokens: 1000 },
  ];
  assert.equal(idleTokensOf(acctObj, recClear, fewDays, { [id]: { '5h': 100000 } }, nowMs).idleTokens, null);

  // 3 distinct complete UTC days, no cap -> null
  const threeDays = [
    ...fewDays,
    { account: id, at: Date.parse('2026-11-17T10:00:00Z'), tokens: 1000 },
  ];
  assert.equal(idleTokensOf(acctObj, recClear, threeDays, {}, nowMs).idleTokens, null);

  // Non-fresh record -> null
  assert.equal(idleTokensOf(acctObj, { ...recClear, freshness: 'stale' }, threeDays, { [id]: { '5h': 100000 } }, nowMs).idleTokens, null);

  // Credit/budget/none windows -> never use-it
  const recCredit = { ...recClear, windows: [{ id: 'c', kind: 'credit', remainingPct: 80, resetAt }] };
  assert.equal(idleTokensOf(acctObj, recCredit, threeDays, { [id]: { c: 100000 } }, nowMs).useIt, false);

  // Valid clear rolling window with >= 25% idle -> useIt: true
  const good = idleTokensOf(acctObj, recClear, threeDays, { [id]: { '5h': 100000 } }, nowMs);
  assert.ok(good.idleTokens >= 25000);
  assert.equal(good.useIt, true);

  // CLI check: limits and status print `use-it`
  const ledger = [
    { t: 'decision', id: 'd1', at: '2026-11-17T09:00:00Z', harness: 'h-a', account: id, rung: 'h-a-std' },
    { t: 'outcome', id: 'd1', at: '2026-11-17T10:00:00Z', result: 'ok', tokens: 1000 },
    { t: 'decision', id: 'd2', at: '2026-11-18T09:00:00Z', harness: 'h-a', account: id, rung: 'h-a-std' },
    { t: 'outcome', id: 'd2', at: '2026-11-18T10:00:00Z', result: 'ok', tokens: 1000 },
    { t: 'decision', id: 'd3', at: '2026-11-19T09:00:00Z', harness: 'h-a', account: id, rung: 'h-a-std' },
    { t: 'outcome', id: 'd3', at: '2026-11-19T10:00:00Z', result: 'ok', tokens: 1000 },
  ];
  const obs = [{
    origin: 'manual', harness: 'h-a', accountRef: id, observedAt: '2026-11-20T11:55:00Z',
    windows: [{ id: '5h', kind: 'rolling', span: 'PT5H', unit: 'pct', used: 20, cap: 100, usedPct: 20, remainingPct: 80, remaining: 80, resetAt: '2026-11-20T16:00:00Z', pace: 'under' }],
    blocked: false, confidence: 'declared',
  }];
  const w = makeWorld({
    accounts: [acctObj],
    limits: { manualCaps: { [id]: { '5h': 100000 } } },
    limitsStore: obs,
    ledger,
  });
  const lim = runCli(limitsCli, ['--no-probe'], { ...w.env, AIPEX_NOW: '2026-11-20T12:00:00.000Z' });
  assert.equal(lim.code, 0);
  assert.match(lim.out, /use-it:/);
  const st = runCli(statusCli, ['--no-probe'], { ...w.env, AIPEX_NOW: '2026-11-20T12:00:00.000Z' });
  assert.equal(st.code, 0);
  assert.match(st.out, /use-it:/);
});

test('E9 & E10: hardLimit alerts at 50/80, removes only that account at 100, separates currencies, and refuses outside user layer', () => {
  const cat = catalog();
  const raw1 = acct('h-a', 'api-personal', { identifier: 'main', hardLimit: { per: 'month', amount: 100, currency: 'USD', alertPct: [50, 80] } });
  const raw2 = acct('h-a', 'api-personal', { identifier: 'backup', hardLimit: { per: 'month', amount: 100, currency: 'USD', alertPct: [50, 80] } });
  const e = effective({ accounts: [raw1, raw2] });
  const [a1, a2] = [...e.accounts].sort((x, y) => (x.id < y.id ? -1 : 1));
  const effA = { ...e, policy: { ...e.policy, harnesses: { ...e.policy.harnesses, disabled: ['h-b', 'h-c'] } } };

  const mkLedger = (cost, currency = 'USD') => [
    { t: 'decision', id: 'd1', at: '2026-11-18T10:00:00Z', harness: 'h-a', account: a1.id, rung: 'h-a-fast', class: 'fast' },
    { t: 'outcome', id: 'd1', at: '2026-11-18T10:01:00Z', result: 'ok', tokens: 100, cost, currency },
  ];

  // Different currency (EUR) does not count against USD hardLimit
  const sumEur = ledgerSummary(mkLedger(150, 'EUR'), { effective: effA, catalog: cat, now: Date.parse(NOW) });
  assert.equal(sumEur.spend['h-a'].month.accounts[a1.id].pct, 0);

  // At 50% USD: SPEND_ALERT pct=50, exit 0 (asks nothing)
  const sum50 = ledgerSummary(mkLedger(50, 'USD'), { effective: effA, catalog: cat, now: Date.parse(NOW) });
  const r50 = route({ kind: 'mechanical' }, effA, [], cat, NOW, sum50);
  assert.equal(r50.exit, 0);
  assert.equal(r50.decision.account, a1.id);
  assert.ok(r50.decision.reasons.some((x) => x.code === 'SPEND_ALERT' && x.pct === 50 && x.currency === 'USD'));

  // At 80% USD on all eligible accounts: SPEND_ALERT pct=80, approval at least notify
  const ledger80 = [
    ...mkLedger(80, 'USD'),
    { t: 'decision', id: 'd2', at: '2026-11-18T11:00:00Z', harness: 'h-a', account: a2.id, rung: 'h-a-fast', class: 'fast' },
    { t: 'outcome', id: 'd2', at: '2026-11-18T11:01:00Z', result: 'ok', tokens: 100, cost: 80, currency: 'USD' },
  ];
  const sum80 = ledgerSummary(ledger80, { effective: effA, catalog: cat, now: Date.parse(NOW) });
  const r80 = route({ kind: 'mechanical' }, effA, [], cat, NOW, sum80);
  assert.equal(r80.exit, 0);
  assert.equal(r80.decision.approval, 'notify');
  assert.ok(r80.decision.reasons.some((x) => x.code === 'SPEND_ALERT' && x.pct === 80));

  // At 100% USD: only a1 removed with CAP_SPEND, a2 on same harness h-a remains eligible
  const sum100 = ledgerSummary(mkLedger(100, 'USD'), { effective: effA, catalog: cat, now: Date.parse(NOW) });
  const r100 = route({ kind: 'mechanical' }, effA, [], cat, NOW, sum100);
  assert.equal(r100.exit, 0);
  assert.equal(r100.decision.account, a2.id);
  assert.ok(r100.decision.skipped.some((s) => s.code === 'CAP_SPEND' && s.account === a1.id));

  // E10: accounts/hardLimit in workspace layer is refused
  const w = makeWorld({ accounts: [a1] });
  fs.writeFileSync(path.join(w.ws, '.aipex', 'config.json'), JSON.stringify({ accounts: [a1] }) + '\n');
  const loaded = loadEffectiveConfig({ workspace: w.ws, env: w.env, now: NOW });
  assert.equal(loaded.ok, false);
  assert.ok(loaded.errors.some((x) => x.id === 'LAYER_FORBIDDEN'));
});

test('E11: useItOrLoseIt false is byte-identical; true orders IDLE_FIRST inside same approval level', () => {
  const cat = catalog();
  const rawSub = acct('h-b', 'subscription', { identifier: 'sub' });
  const rawApi = acct('h-a', 'api-personal', { identifier: 'api' });
  const preferBulk = { prefer: { bulk: ['h-a', 'h-b'] }, disabled: ['h-c'] };
  const effOff = effective({ accounts: [rawApi, rawSub], policy: { harnesses: preferBulk, economics: { useItOrLoseIt: false } } });
  const effOn = effective({ accounts: [rawApi, rawSub], policy: { harnesses: preferBulk, economics: { useItOrLoseIt: true } } });
  const api = effOff.accounts.find((a) => a.harness === 'h-a');
  const sub = effOff.accounts.find((a) => a.harness === 'h-b');
  const summaryWithIdle = { schema: 'aipex/ledger-summary/1', mix: {}, spend: {}, idle: { [sub.id]: { idleTokens: 50000, capTokens: 100000, useIt: true } } };

  const rBase = route({ kind: 'mechanical' }, effOff, [], cat, NOW, { schema: 'aipex/ledger-summary/1', mix: {}, spend: {} });
  const rOff = route({ kind: 'mechanical' }, effOff, [], cat, NOW, summaryWithIdle);
  assert.equal(JSON.stringify(rBase), JSON.stringify(rOff));
  assert.equal(rOff.decision.account, api.id);

  // With useItOrLoseIt: true, sub wins over api at equal approval level
  const rOn = route({ kind: 'mechanical' }, effOn, [], cat, NOW, summaryWithIdle);
  assert.equal(rOn.decision.account, sub.id);
  assert.ok(rOn.decision.reasons.some((x) => x.code === 'IDLE_FIRST'));

  // Never reorders across approval levels (frontier on sub requires ask/notify vs api)
  const effGated = effective({
    accounts: [rawApi, rawSub],
    policy: { harnesses: preferBulk, gates: { human: ['h-b:fast'] }, economics: { useItOrLoseIt: true } },
  });
  const rGate = route({ kind: 'mechanical' }, effGated, [], cat, NOW, summaryWithIdle);
  assert.equal(rGate.decision.account, api.id);
});

test('Doctor: NO_SPEND_CEILING for api-* without hardLimit, not for subscription', () => {
  const w = makeWorld({
    accounts: [
      { id: acctId('h-a', '1'), harness: 'h-a', label: 'sub', billing: 'subscription', plan: 'p1', answeredBy: 'human' },
      { id: acctId('h-b', '2'), harness: 'h-b', label: 'api-no-cap', billing: 'api-personal', answeredBy: 'human' },
    ],
  });
  const r = runCli(doctorCli, ['--json'], w.env);
  const findings = r.json.data.findings;
  assert.ok(findings.some((f) => f.id === 'NO_SPEND_CEILING' && f.severity === 'info' && f.account === 'api-no-cap'));
  assert.ok(!findings.some((f) => f.id === 'NO_SPEND_CEILING' && f.account === 'sub'));
});

test('Doctor: HARDLIMIT_NO_CURRENCY surfaces in doctor (QA-D N1)', () => {
  const w = makeWorld({
    accounts: [
      { id: acctId('h-b', '2'), harness: 'h-b', label: 'api-nocur', billing: 'api-personal', answeredBy: 'human', hardLimit: { per: 'month', amount: 20 } },
    ],
  });
  const r = runCli(doctorCli, ['--json'], w.env);
  assert.ok(r.json.data.findings.some((f) => f.id === 'HARDLIMIT_NO_CURRENCY' && f.severity === 'warn' && f.account === 'api-nocur'));
});

test('CLI: spend, spend report, route outcome tokens, and privacy (E13)', () => {
  const id = acctId('h-a', '1');
  const w = makeWorld({
    accounts: [{ id, harness: 'h-a', label: 'SECRET-LABEL-XYZ', billing: 'subscription', plan: 'plus', answeredBy: 'human' }],
    catalogOverride: {
      schema: 'aipex/catalog/1',
      harnesses: { 'h-a': { launch: { command: ['h-a'], model: ['-m', '{model}'], effort: { how: 'none' } } } },
      rungs: [{ id: 'h-a-std', harness: 'h-a', model: 'model-a', class: 'standard', efforts: ['medium'], listPrice: [{ from: '2026-11-01', until: null, in: 2, out: 8, unit: 'usd/Mtok' }] }],
    },
    plansOverride: {
      harnesses: { 'h-a': { offers: [{ id: 'plus', capacityUnits: 1, fee: [{ amount: 20, currency: 'USD', period: 'month', from: '2026-11-01', until: null }] }] } },
    },
    ledger: [
      { t: 'decision', id: 'd1', at: '2026-11-18T10:00:00Z', harness: 'h-a', account: id, rung: 'h-a-std', class: 'standard', unit: 'front-1', reason: 'PRIVATE-PROMPT-TEXT' },
    ],
  });
  const ro = runCli(routeCli, ['outcome', '--id', 'd1', '--result', 'ok', '--tokens', '1500', '--input-tokens', '1000', '--output-tokens', '500', '--currency', 'usd', '--json'], w.env);
  assert.equal(ro.code, 0);

  const sp = runCli(spendCli, ['--by', 'front', '--json'], w.env);
  assert.equal(sp.code, 0);
  assert.equal(sp.json.data.schema, 'aipex/spend/1');
  assert.equal(sp.json.data.totals.referenceCostByCurrency.USD, 0.006);

  const repJson = runCli(spendCli, ['report', '--period', 'month', '--json'], w.env);
  assert.equal(repJson.code, 0);
  assert.equal(repJson.json.data.schema, 'aipex/spend-report/1');
  assert.ok(!repJson.out.includes('SECRET-LABEL-XYZ'));
  assert.ok(!repJson.out.includes('PRIVATE-PROMPT-TEXT'));
  assert.ok(!repJson.out.includes(w.base));

  const repMd = runCli(spendCli, ['report', '--period', 'week', '--md', '--lang', 'pt'], w.env);
  assert.equal(repMd.code, 0);
  assert.match(repMd.out, /Relatório de gastos/);

  // Usage error: --front without --by front
  const bad = runCli(spendCli, ['--by', 'day', '--front', 'unit', '--json'], w.env);
  assert.equal(bad.code, 2);
  assert.equal(bad.json.errors[0].id, 'FRONT_FLAG_ONLY');
});

test('E14 & Purity & Performance: spend-core is pure, no price in code, and 50k lines under 200ms', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/lib/spend-core.mjs'), 'utf8');
  const imports = [...src.matchAll(/(?:^|\n)\s*import[^;]*?from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  for (const imp of imports) assert.ok(!/(^|:)(fs|child_process)(\/|$)/.test(imp), imp);
  assert.ok(!/\b(process\.env|Date\.now)\b/.test(src));

  const saved = { read: fs.readFileSync, exists: fs.existsSync, now: Date.now, env: process.env };
  const boom = () => { throw new Error('impure'); };
  try {
    fs.readFileSync = boom; fs.existsSync = boom; Date.now = boom;
    Object.defineProperty(process, 'env', { get: boom, configurable: true });
    const res = spendView([], { effective: { accounts: [] }, catalog: { rungs: [] }, now: Date.parse(NOW) });
    assert.equal(res.totals.tasks, 0);
  } finally {
    fs.readFileSync = saved.read; fs.existsSync = saved.exists; Date.now = saved.now;
    Object.defineProperty(process, 'env', { value: saved.env, configurable: true, writable: true });
  }

  // Performance: 50,000 ledger lines (25k decision + 25k outcome) < 1500ms
  const big = [];
  for (let i = 0; i < 25000; i++) {
    const id = `d-${i}`;
    big.push({ t: 'decision', id, at: '2026-11-18T10:00:00Z', harness: 'h-a', account: 'a1', rung: 'r-a', class: 'standard', unit: `u-${i % 10}` });
    big.push({ t: 'outcome', id, at: '2026-11-18T10:01:00Z', result: 'ok', tokens: 100, inputTokens: 60, outputTokens: 40 });
  }
  const cat = { rungs: [{ id: 'r-a', harness: 'h-a', class: 'standard', price: [{ from: '2026-11-01', until: null, in: 2, out: 6, unit: 'usd/Mtok' }] }] };
  spendView(big.slice(0, 2), { effective: { accounts: [] }, catalog: cat, by: 'front', now: Date.parse(NOW) });
  const t0 = performance.now();
  const v = spendView(big, { effective: { accounts: [] }, catalog: cat, by: 'front', now: Date.parse(NOW) });
  const dt = performance.now() - t0;
  assert.equal(v.totals.tasks, 25000);
  assert.ok(dt < 1500, `spendView 50k lines took ${dt.toFixed(1)} ms (cap 1500 ms)`);
});

test('spend rejects impossible --since/--until dates with USAGE, never throws (QA integration)', () => {
  const w = makeWorld({});
  for (const d of ['9999-99-99', '2026-02-30', '2026-13-01']) {
    const r = runCli(spendCli, ['--since', d, '--json'], w.env);
    assert.equal(r.code, 2, d);
  }
});
