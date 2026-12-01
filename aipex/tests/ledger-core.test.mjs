// Ledger summary (Spec 010 §5.1, `aipex/ledger-summary/1`) and the Spec 017 `ledger` origin (017 §3.2, A7), with
// Spec 023 §3.7 `cortex.close` usage. Pure; invented accounts, rungs and ids.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLedger, ledgerSummary, ledgerObservations, windowStart } from '../scripts/lib/ledger-core.mjs';
import { selectLimit, band } from '../scripts/lib/limits-core.mjs';
import { route } from '../scripts/lib/route-core.mjs';
import { NOW, catalog, effective, acct } from './fixtures/router/fixture.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOWMS = Date.parse(NOW); // 2026-11-24T14:05:00Z, a Tuesday
const ago = (h) => new Date(NOWMS - h * 3600000).toISOString();
const dec = (id, e, h, rung, at = ago(1)) => ({ t: 'decision', id, at, harness: h, account: e.accounts.find((a) => a.harness === h).id, rung });
const out = (id, o = {}) => ({ t: 'outcome', id, at: o.at || ago(0.5), result: 'ok', qa: null, tokens: o.tokens ?? null, minutes: null, cost: o.cost ?? null, estimated: !!o.estimated });

test('parseLedger keeps valid JSON object lines and drops the rest', () => {
  const lines = parseLedger('{"t":"decision","id":"r-1"}\nnot json\n\n[1]\n{"t":"outcome","id":"r-1"}\n');
  assert.deepEqual(lines.map((l) => l.t), ['decision', 'outcome']);
});

test('windowStart: day, ISO week and month in UTC, plus rolling Nh and Nd', () => {
  assert.equal(new Date(windowStart('day', NOWMS)).toISOString(), '2026-11-24T00:00:00.000Z');
  assert.equal(new Date(windowStart('week', NOWMS)).toISOString(), '2026-11-23T00:00:00.000Z');
  assert.equal(new Date(windowStart('month', NOWMS)).toISOString(), '2026-11-01T00:00:00.000Z');
  assert.equal(new Date(windowStart('5h', NOWMS)).toISOString(), '2026-11-24T09:05:00.000Z');
  assert.equal(new Date(windowStart('14d', NOWMS)).toISOString(), '2026-11-10T14:05:00.000Z');
  assert.equal(windowStart('fortnight', NOWMS), null);
});

test('mix shares per (harness, bucket) by measure inside the window, from outcome and cortex.close usage', () => {
  const e = effective({ accounts: [acct('h-b', 'subscription')], policy: { mix: { 'h-b': { targets: { light: 70, mid: 15, strong: 10, top: 5 }, tolerance: 5, window: 'month', measure: 'cost' } } } });
  const lines = [
    dec('r-1', e, 'h-b', 'h-b-fast'), out('r-1', { cost: 6, tokens: 100 }),
    dec('r-2', e, 'h-b', 'h-b-mid'), out('r-2', { cost: 3, tokens: 900 }),
    dec('r-old', e, 'h-b', 'h-b-mid', '2026-10-30T10:00:00Z'), out('r-old', { cost: 50, at: '2026-10-30T11:00:00Z' }), // last month
    { t: 'cortex.open', id: 'cx-1', at: ago(2), caller: 's-1', account: e.accounts[0].id, rung: 'h-b-strong-2' },
    { t: 'cortex.close', id: 'cx-1', at: ago(1), result: 'adopted', tokens: 5000, cost: 1, unit: 'usd', minutes: 9, estimated: false },
    dec('r-3', e, 'h-b', 'h-b-mid'), // no outcome yet: no usage
  ];
  const s = ledgerSummary(lines, { effective: e, catalog: catalog(), manualCaps: {}, now: NOWMS });
  assert.equal(s.schema, 'aipex/ledger-summary/1');
  assert.deepEqual(s.caveats, ['LEDGER_BLIND_SPOT']);
  assert.deepEqual(s.mix['h-b'].shares, { light: 60, mid: 30, strong: 10 });
  const tok = ledgerSummary(lines, { effective: effective({ accounts: [acct('h-b', 'subscription')], policy: { mix: { 'h-b': { targets: { light: 50, mid: 50 }, tolerance: 5, window: 'month', measure: 'tokens' } } } }), catalog: catalog(), manualCaps: {}, now: NOWMS });
  assert.equal(Math.round(tok.mix['h-b'].shares.strong), 83);
});

test('a second outcome for the same decision counts once', () => {
  const e = effective({ accounts: [acct('h-b', 'subscription')], policy: { mix: { 'h-b': { targets: { light: 50, mid: 50 }, tolerance: 5, window: 'month', measure: 'cost' } } } });
  const lines = [dec('r-1', e, 'h-b', 'h-b-fast'), out('r-1', { cost: 1 }), out('r-1', { cost: 99 }), dec('r-2', e, 'h-b', 'h-b-mid'), out('r-2', { cost: 1 })];
  assert.deepEqual(ledgerSummary(lines, { effective: e, catalog: catalog(), manualCaps: {}, now: NOWMS }).mix['h-b'].shares, { light: 50, mid: 50 });
});

test('spend percent per harness and caps.spend window, from manualCaps (tokens) or hardLimit (cost); none without a denominator', () => {
  const accounts = [acct('h-a', 'subscription'), acct('h-b', 'api-personal', { hardLimit: { per: 'day', amount: 10 } })];
  const e = effective({ accounts, policy: { caps: { spend: { 'h-a': { dayPct: 20, weekPct: 50 }, 'h-b': { dayPct: 30, monthPct: 80 } } } } });
  const ida = e.accounts.find((a) => a.harness === 'h-a').id;
  const lines = [dec('r-1', e, 'h-a', 'h-a-mid'), out('r-1', { tokens: 2500 }), dec('r-2', e, 'h-b', 'h-b-mid'), out('r-2', { cost: 4 })];
  const s = ledgerSummary(lines, { effective: e, catalog: catalog(), manualCaps: { [ida]: { day: 10000 } }, now: NOWMS });
  assert.deepEqual(s.spend['h-a'].day, { tokens: 2500, cost: 0, pct: 25 });
  assert.equal(s.spend['h-a'].week.pct, null); // no week denominator
  assert.equal(s.spend['h-b'].day.pct, 40);
  assert.equal(s.spend['h-b'].month.pct, null); // the hard limit is per day
});

test('live Cortex: open without close; beyondFirst counts each caller\'s extra live consults', () => {
  const e = effective();
  const open = (id, caller) => ({ t: 'cortex.open', id, at: ago(1), caller, account: null, rung: 'h-a-strong' });
  const lines = [open('c1', 's-1'), open('c2', 's-1'), open('c3', 's-1'), open('c4', 's-2'), open('c5', 's-3'),
    { t: 'cortex.close', id: 'c5', at: ago(0.2), result: 'aborted', tokens: 300000, estimated: true }];
  assert.deepEqual(ledgerSummary(lines, { effective: e, catalog: catalog(), manualCaps: {}, now: NOWMS }).cortex, { live: 4, beyondFirst: 2 });
});

test('017 A7: the ledger origin is estimated with LEDGER_BLIND_SPOT; no usage line gives NO_READING', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription', { windows: ['5h', 'week'] })] });
  const a = e.accounts[0];
  const caps = { [a.id]: { '5h': 10000, week: 100000 } };
  const lines = [dec('r-1', e, 'h-a', 'h-a-mid', ago(2)), out('r-1', { tokens: 8000, at: ago(1) }),
    { t: 'cortex.open', id: 'cx-1', at: ago(3), caller: 's-1', account: a.id, rung: 'h-a-strong' },
    { t: 'cortex.close', id: 'cx-1', at: ago(2), result: 'partial', tokens: 1000, estimated: true }];
  const obs = ledgerObservations(lines, { accounts: e.accounts, manualCaps: caps, now: NOWMS });
  assert.equal(obs.length, 1);
  assert.deepEqual([obs[0].origin, obs[0].accountRef, obs[0].confidence], ['ledger', a.id, 'estimated']);
  const w5 = obs[0].windows.find((w) => w.id === '5h');
  assert.deepEqual([w5.used, w5.cap, w5.usedPct, w5.unit], [9000, 10000, 90, 'tokens']);
  const [r] = selectLimit({ observations: obs, accounts: e.accounts, limits: { ...e.limits, manualCaps: caps }, now: NOWMS });
  assert.deepEqual([r.origin, r.confidence, r.freshness], ['ledger', 'estimated', 'fresh']);
  assert.ok(r.caveats.includes('LEDGER_BLIND_SPOT'));
  assert.equal(band(r, e.policy.brakes), 'minimum'); // 90% of the 5h cap on one unit: past the 85% minimum
  const none = ledgerObservations([dec('r-9', e, 'h-a', 'h-a-mid')], { accounts: e.accounts, manualCaps: caps, now: NOWMS });
  assert.deepEqual([none[0].origin, none[0].failure.code], ['ledger', 'NO_READING']);
  const [r2] = selectLimit({ observations: none, accounts: e.accounts, limits: { ...e.limits, manualCaps: caps }, now: NOWMS });
  assert.equal(r2.origin, 'none');
  assert.equal(r2.failure.code, 'NO_READING');
});

test('017 ledger origin: no cap for a window gives usedPct null (NO_CAP), never a brake; a budget window uses hardLimit', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription', { windows: ['5h'] }), acct('h-b', 'api-personal', { hardLimit: { per: 'month', amount: 20 } })] });
  const lines = [dec('r-1', e, 'h-a', 'h-a-mid'), out('r-1', { tokens: 9e9 }), dec('r-2', e, 'h-b', 'h-b-mid'), out('r-2', { cost: 18 })];
  const obs = ledgerObservations(lines, { accounts: e.accounts, manualCaps: {}, now: NOWMS });
  const recs = selectLimit({ observations: obs, accounts: e.accounts, limits: { ...e.limits, manualCaps: {} }, now: NOWMS });
  const ra = recs.find((r) => r.harness === 'h-a');
  assert.equal(ra.windows[0].usedPct, null);
  assert.ok(ra.caveats.includes('NO_CAP'));
  assert.equal(band(ra, e.policy.brakes), 'unknown');
  const rb = recs.find((r) => r.harness === 'h-b');
  assert.deepEqual([rb.windows[0].id, rb.windows[0].kind, rb.windows[0].usedPct], ['month', 'budget', 90]);
});

test('the ledger never brakes harder than the reading it is built from: more usage never loosens the band', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription', { windows: ['5h'] })] });
  const caps = { [e.accounts[0].id]: { '5h': 1000 } };
  const R = { clear: 0, unknown: 1, limit: 1, minimum: 2 };
  let prev = -1;
  for (let tokens = 0; tokens <= 1200; tokens += 50) {
    const obs = ledgerObservations([dec('r-1', e, 'h-a', 'h-a-mid'), out('r-1', { tokens })], { accounts: e.accounts, manualCaps: caps, now: NOWMS });
    const [r] = selectLimit({ observations: obs, accounts: e.accounts, limits: { ...e.limits, manualCaps: caps }, now: NOWMS });
    const b = R[band(r, e.policy.brakes)];
    assert.ok(b >= prev, `tokens ${tokens}`);
    prev = b;
  }
});

test('QA N1: an account with no outcome of its own stays NO_READING and unknown, never clear (old outcome of another account)', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription', { windows: ['5h'] })] });
  const idb = e.accounts.find((a) => a.harness === 'h-b').id;
  const caps = { [idb]: { '5h': 10000 } };
  const lines = [dec('r-1', e, 'h-a', 'h-a-mid', ago(24 * 30)), out('r-1', { tokens: 100, at: ago(24 * 30 - 1) })];
  const obs = ledgerObservations(lines, { accounts: e.accounts, manualCaps: caps, now: NOWMS });
  assert.equal(obs.find((o) => o.accountRef === idb).failure.code, 'NO_READING');
  const recs = selectLimit({ observations: obs, accounts: e.accounts, limits: { ...e.limits, manualCaps: caps }, now: NOWMS });
  const rb = recs.find((r) => r.account === idb);
  assert.deepEqual([rb.origin, band(rb, e.policy.brakes)], ['none', 'unknown']);
  const r = route({ kind: 'docs', signals: [] }, e, recs, catalog(), NOW, null);
  assert.equal(r.decision.quota.find((q) => q.account === idb).band, 'unknown');
});

test('QA N1: a band read only from the ledger is never clear (LEDGER_BLIND_SPOT): at most limit', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription', { windows: ['5h'] })] });
  const a = e.accounts[0];
  const caps = { [a.id]: { '5h': 10000 } };
  const at = (tokens) => {
    const obs = ledgerObservations([dec('r-1', e, 'h-a', 'h-a-mid'), out('r-1', { tokens })], { accounts: e.accounts, manualCaps: caps, now: NOWMS });
    return band(selectLimit({ observations: obs, accounts: e.accounts, limits: { ...e.limits, manualCaps: caps }, now: NOWMS })[0], e.policy.brakes);
  };
  assert.deepEqual([at(0), at(5000), at(7500), at(9000)], ['limit', 'limit', 'limit', 'minimum']);
});

test('the summary feeds route: a share over the mix moves the pick (A23 through the ledger)', () => {
  const e = effective({ accounts: [acct('h-a', 'subscription'), acct('h-b', 'subscription')], policy: { mix: { 'h-b': { targets: { light: 70, mid: 15, strong: 10, top: 5 }, tolerance: 5, window: 'month', measure: 'cost' } } } });
  const lines = [dec('r-1', e, 'h-b', 'h-b-fast'), out('r-1', { cost: 78 }), dec('r-2', e, 'h-b', 'h-b-mid'), out('r-2', { cost: 22 })];
  const s = ledgerSummary(lines, { effective: e, catalog: catalog(), manualCaps: {}, now: NOWMS });
  const r = route({ kind: 'docs', signals: [] }, e, [], catalog(), NOW, s);
  assert.equal(r.decision.harness, 'h-a');
});

test('ledger-core is pure: no fs, child_process, process.env or Date.now', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/lib/ledger-core.mjs'), 'utf8');
  assert.ok(!/from\s+['"](node:)?(fs|child_process)['"]/.test(src));
  assert.ok(!/\bprocess\.env\b|\bDate\.now\b|new Date\(\)/.test(src));
});
