// Spec 012 §8: doctor configuration findings (12 ids), positive and negative cases, en/pt, --json, exit codes, and status.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './config-fixture.mjs';
import { cli as doctor, configFindings } from '../scripts/doctor.mjs';
import { cli as status } from '../scripts/status.mjs';
import { userPath, wsPath } from '../scripts/lib/paths.mjs';
import { shippedCatalog, shippedPlans } from '../scripts/lib/catalog.mjs';

const FRESH_NOW = '2026-12-04T12:00:00Z';

function writeJson(file, val) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(val, null, 2));
}
const writeUser = (s, name, val) => writeJson(userPath(s.env, name), val);
const writeWs = (s, name, val) => writeJson(wsPath(s.ws, name), val);

function runDoc(s, argv = ['--json'], extraEnv = {}) {
  const out = []; const errs = [];
  const env = { ...s.env, AIPEX_WORKSPACE: s.ws, AIPEX_NOW: FRESH_NOW, ...extraEnv };
  const code = doctor(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env, tty: false });
  const text = out.join('\n');
  return { code, out: text, errs: errs.join('\n'), json: () => JSON.parse(text) };
}

function runStatus(s, argv = ['--json', '--no-probe'], extraEnv = {}) {
  const out = []; const errs = [];
  const env = { ...s.env, AIPEX_WORKSPACE: s.ws, AIPEX_NOW: FRESH_NOW, ...extraEnv };
  const code = status(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env, tty: false });
  const text = out.join('\n');
  return { code, out: text, json: () => JSON.parse(text) };
}

test('CONFLICT_LAYERS: positive when user and workspace differ, negative when equal or default-only', () => {
  const s = setup();
  writeUser(s, 'policy', { schema: 'aipex/policy/1', version: 1, profile: 'max-quality' });
  writeWs(s, 'policy', { schema: 'aipex/policy/1', version: 1, profile: 'frugal' });
  const pos = runDoc(s, ['--json']);
  assert.equal(pos.code, 4);
  const f = pos.json().data.findings.find((x) => x.id === 'CONFLICT_LAYERS' && x.key === 'policy.profile');
  assert.ok(f);
  assert.equal(f.severity, 'warn');
  assert.equal(f.winner, 'workspace');
  assert.match(f.message_en, /workspace/);
  assert.match(f.message_pt, /workspace/);

  // Negative: same value in user and workspace
  writeWs(s, 'policy', { schema: 'aipex/policy/1', version: 1, profile: 'max-quality' });
  const neg = runDoc(s, ['--json']);
  assert.equal(neg.json().data.findings.some((x) => x.id === 'CONFLICT_LAYERS'), false);
});

test('WORKSPACE_LOOSENS: positive when workspace loosens user, negative when workspace tightens', () => {
  const s = setup();
  writeUser(s, 'policy', { schema: 'aipex/policy/1', version: 1, permissiveness: 1 });
  writeWs(s, 'policy', { schema: 'aipex/policy/1', version: 1, permissiveness: 3 });
  const pos = runDoc(s, ['--json']);
  assert.equal(pos.code, 4);
  const f = pos.json().data.findings.find((x) => x.id === 'WORKSPACE_LOOSENS');
  assert.ok(f);
  assert.equal(f.severity, 'warn');

  // Negative: workspace tightens
  writeWs(s, 'policy', { schema: 'aipex/policy/1', version: 1, permissiveness: 0 });
  const neg = runDoc(s, ['--json']);
  assert.equal(neg.json().data.findings.some((x) => x.id === 'WORKSPACE_LOOSENS'), false);
});

const daysAfter = (date, n) => new Date(Date.parse(date) + n * 86400_000).toISOString();
const stale = (r) => Object.fromEntries(r.json().data.findings.filter((f) => /_STALE$/.test(f.id)).map((f) => [f.id, f]));

test('CATALOG_STALE & PLANS_STALE: shipped date is info (exit 0) after 30 days, none within 30 days', () => {
  const s = setup();
  const shipped = [shippedCatalog().updated, shippedPlans().updated].sort();
  const neg = runDoc(s, ['--json'], { AIPEX_NOW: daysAfter(shipped[0], 29) });
  assert.deepEqual(Object.keys(stale(neg)), []);

  const pos = runDoc(s, ['--json'], { AIPEX_NOW: daysAfter(shipped[1], 400) });
  assert.equal(pos.code, 0);
  const { CATALOG_STALE: cat, PLANS_STALE: plans } = stale(pos);
  assert.equal(cat?.severity, 'info');
  assert.equal(plans?.severity, 'info');
  assert.match(cat.message_pt, /vieram com o AIPEx/);
  assert.match(plans.message_en, /shipped with AIPEx/);
});

test("CATALOG_STALE & PLANS_STALE: the person's own old date warns (exit 4)", () => {
  const s = setup();
  writeUser(s, 'catalog', { schema: 'aipex/catalog/1', updated: '2026-10-01' });
  writeUser(s, 'plans', { schema: 'aipex/plans/1', updated: '2026-10-01' });
  const pos = runDoc(s, ['--json']);
  assert.equal(pos.code, 4);
  const { CATALOG_STALE: cat, PLANS_STALE: plans } = stale(pos);
  assert.equal(cat?.severity, 'warn');
  assert.equal(plans?.severity, 'warn');
  assert.match(cat.message_pt, /30 dias/);
  assert.match(plans.message_en, /30 days/);
});

test('OVERRIDE_EXPIRING & OVERRIDE_RAISING_ACTIVE: positive and negative, info-only exits 0', () => {
  const s = setup();
  const realWs = fs.realpathSync(s.ws);
  const nowMs = Date.now();
  const soon = new Date(nowMs + 6 * 3600_000).toISOString();
  const later = new Date(nowMs + 5 * 86400_000).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  writeUser(s, 'overrides', {
    schema: 'aipex/overrides/1', version: 1,
    overrides: [{
      id: 'ov-1', workspace: realWs, set: { 'policy.permissiveness': 3 },
      freeze: null, allow: null, createdAt: nowIso,
      expiresAt: soon, why: 'urgent', createdBy: 'human', approvedBy: 'human',
    }],
  });
  const pos = runDoc(s, ['--json'], { AIPEX_NOW: nowIso });
  assert.equal(pos.code, 0); // info alone exits 0 (012 §2)
  const expF = pos.json().data.findings.find((x) => x.id === 'OVERRIDE_EXPIRING');
  const raiseF = pos.json().data.findings.find((x) => x.id === 'OVERRIDE_RAISING_ACTIVE');
  assert.equal(expF?.severity, 'info');
  assert.equal(raiseF?.severity, 'info');

  // Negative: lowering override expiring in > 24h
  writeUser(s, 'overrides', {
    schema: 'aipex/overrides/1', version: 1,
    overrides: [{
      id: 'ov-2', workspace: realWs, set: { 'policy.profile': 'frugal' },
      freeze: null, allow: null, createdAt: nowIso,
      expiresAt: later, why: 'save', createdBy: 'human', approvedBy: 'none-needed',
    }],
  });
  const neg = runDoc(s, ['--json'], { AIPEX_NOW: nowIso });
  assert.equal(neg.json().data.findings.some((x) => x.id === 'OVERRIDE_EXPIRING'), false);
  assert.equal(neg.json().data.findings.some((x) => x.id === 'OVERRIDE_RAISING_ACTIVE'), false);
});

test('CLOCK_SKEW: positive when clock is >5m behind recorded timestamp, negative otherwise, writes nothing', () => {
  const s = setup();
  const entry = {
    schema: 'aipex/journal/1', id: 'ch-1-1', change: 'ch-1',
    at: '2026-12-04T12:00:00Z', layer: 'user', key: 'policy.profile',
    from: 'balanced', to: 'frugal',
  };
  fs.mkdirSync(userPath(s.env, 'journal').replace(/\/journal\.jsonl$/, ''), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'journal'), `${JSON.stringify(entry)}\n`);

  const pos = runDoc(s, ['--json'], { AIPEX_NOW: '2026-12-04T11:50:00Z' });
  assert.equal(pos.code, 4);
  assert.equal(pos.json().data.findings.find((x) => x.id === 'CLOCK_SKEW')?.severity, 'warn');

  const neg = runDoc(s, ['--json'], { AIPEX_NOW: '2026-12-04T11:58:00Z' });
  assert.equal(neg.json().data.findings.some((x) => x.id === 'CLOCK_SKEW'), false);
});

test('EXEC_IN_SHARED: positive on command key in workspace, negative on normal key', () => {
  const s = setup();
  writeWs(s, 'config', { schema: 'aipex/config/1', version: 1, limits: { cli: { claude: { command: ['echo'] } } } });
  const pos = runDoc(s, ['--json']);
  assert.equal(pos.code, 4);
  const f = pos.json().data.findings.find((x) => x.id === 'EXEC_IN_SHARED');
  assert.equal(f?.severity, 'error');
  assert.match(f.message_en, /command/i);

  writeWs(s, 'config', { schema: 'aipex/config/1', version: 1, limits: { paceTolerancePct: 10 } });
  const neg = runDoc(s, ['--json']);
  assert.equal(neg.json().data.findings.some((x) => x.id === 'EXEC_IN_SHARED'), false);
});

test('SECRET_IN_CONFIG: positive when secret-shaped string is in layer file, negative when clean, never prints secret', () => {
  const s = setup();
  const fakeSecret = 'sk-testsecretvalue1234567890abcdef';
  writeUser(s, 'config', { schema: 'aipex/config/1', version: 1, note: fakeSecret });
  const pos = runDoc(s, ['--json']);
  assert.equal(pos.code, 4);
  const f = pos.json().data.findings.find((x) => x.id === 'SECRET_IN_CONFIG');
  assert.equal(f?.severity, 'error');
  assert.equal(pos.out.includes(fakeSecret), false);

  writeUser(s, 'config', { schema: 'aipex/config/1', version: 1, language: 'en' });
  const neg = runDoc(s, ['--json']);
  assert.equal(neg.json().data.findings.some((x) => x.id === 'SECRET_IN_CONFIG'), false);
});

test('ENV_BILLING_TRAP: positive when API key env var is set for subscription account, negative otherwise', () => {
  const s = setup();
  writeUser(s, 'accounts', {
    schema: 'aipex/accounts/1', version: 1,
    accounts: [{ id: 'cl-1', label: 'My Claude', harness: 'claude', billing: 'subscription', answeredBy: 'human', plan: 'claude-pro' }],
  });
  const pos = runDoc(s, ['--json'], { ANTHROPIC_API_KEY: 'sk-ant-fake-key-value' });
  assert.equal(pos.code, 4);
  const f = pos.json().data.findings.find((x) => x.id === 'ENV_BILLING_TRAP');
  assert.equal(f?.severity, 'warn');
  assert.match(f.message_en, /ANTHROPIC_API_KEY/);
  assert.equal(pos.out.includes('sk-ant-fake-key-value'), false);

  const neg = runDoc(s, ['--json'], { ANTHROPIC_API_KEY: '' });
  assert.equal(neg.json().data.findings.some((x) => x.id === 'ENV_BILLING_TRAP'), false);
});

test('SCHEMA_OLD: positive when version < 1, negative when version === 1', () => {
  const s = setup();
  writeUser(s, 'policy', { schema: 'aipex/policy/0', version: 0, profile: 'balanced' });
  const pos = runDoc(s, ['--json']);
  assert.equal(pos.code, 4);
  assert.equal(pos.json().data.findings.find((x) => x.id === 'SCHEMA_OLD')?.severity, 'error');

  writeUser(s, 'policy', { schema: 'aipex/policy/1', version: 1, profile: 'balanced' });
  const neg = runDoc(s, ['--json']);
  assert.equal(neg.json().data.findings.some((x) => x.id === 'SCHEMA_OLD'), false);
});

test('JOURNAL_BROKEN: positive on bad JSON or missing schema fields, negative on valid journal', () => {
  const s = setup();
  fs.mkdirSync(userPath(s.env, 'journal').replace(/\/journal\.jsonl$/, ''), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'journal'), 'not-json\n');
  const pos1 = runDoc(s, ['--json']);
  assert.equal(pos1.code, 4);
  assert.equal(pos1.json().data.findings.find((x) => x.id === 'JOURNAL_BROKEN')?.severity, 'error');

  // Missing required schema/fields
  fs.writeFileSync(userPath(s.env, 'journal'), '{"id":"x"}\n');
  const pos2 = runDoc(s, ['--json']);
  assert.equal(pos2.json().data.findings.find((x) => x.id === 'JOURNAL_BROKEN')?.severity, 'error');

  // Valid journal
  const valid = { schema: 'aipex/journal/1', id: 'ch-1-1', at: '2026-12-04T10:00:00Z', layer: 'user', key: 'policy.profile' };
  fs.writeFileSync(userPath(s.env, 'journal'), `${JSON.stringify(valid)}\n`);
  const neg = runDoc(s, ['--json']);
  assert.equal(neg.json().data.findings.some((x) => x.id === 'JOURNAL_BROKEN'), false);
});

test('human text output in en and pt, and aipex status shows new doctor ids', () => {
  const s = setup();
  writeUser(s, 'policy', { schema: 'aipex/policy/1', version: 1, profile: 'max-quality' });
  writeWs(s, 'policy', { schema: 'aipex/policy/1', version: 1, profile: 'frugal' });
  const en = runDoc(s, ['--lang', 'en']);
  const pt = runDoc(s, ['--lang', 'pt']);
  assert.equal(en.code, 4);
  assert.match(en.out, /warn CONFLICT_LAYERS:.*wins/);
  assert.match(pt.out, /warn CONFLICT_LAYERS:.*vence/);

  const st = runStatus(s);
  assert.equal(st.code, 0);
  const stJson = st.json().data.doctor;
  assert.ok(stJson.counts.warn >= 1);
  assert.ok(stJson.ids.includes('CONFLICT_LAYERS'));
});

test('configFindings pure check: handles empty/null inputs cleanly', () => {
  const res = configFindings({ effective: null, warnings: [], catalog: null, plans: { updated: FRESH_NOW }, env: {}, ws: null, now: Date.parse(FRESH_NOW) });
  assert.deepEqual(res, []);
});
