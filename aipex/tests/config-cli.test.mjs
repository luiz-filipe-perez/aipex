// `aipex config show --effective --json` (Spec 012 §1.4, §2.1; Spec 016 §3.1, §6 contract tests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setup } from './config-fixture.mjs';
import { loadEffectiveConfig } from '../scripts/lib/config-core.mjs';
import { validateSchema } from '../scripts/lib/json-schema.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN = path.join(ROOT, 'tests', 'fixtures', 'effective');
const SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'effective.schema.json'), 'utf8'));
const NOW = '2026-11-24T10:00:00Z';

function aipex(s, args) {
  const env = { PATH: process.env.PATH, ...s.env, AIPEX_NOW: NOW, NODE_TEST_CONTEXT: '1' }; // the fake clock only exists under the test runner (N17)
  const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), ...args], { env, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('--json returns the 012 envelope with the 016 object as data, the same object the library builds', () => {
  const s = setup({ 'user:policy': { profile: 'frugal' }, 'ws:workspace': { id: 'ws-1' } });
  const r = aipex(s, ['config', 'show', '--effective', '--json', '--workspace', s.ws]);
  assert.equal(r.code, 0, r.err);
  const env = JSON.parse(r.out);
  assert.deepEqual(Object.keys(env).sort(), ['command', 'data', 'errors', 'needsApproval', 'ok', 'schemaVersion', 'warnings']);
  assert.equal(env.ok, true);
  assert.equal(env.command, 'config show');
  assert.equal(env.needsApproval, null);
  const lib = loadEffectiveConfig({ workspace: s.ws, env: s.env, now: NOW }).effective;
  assert.deepEqual(env.data, JSON.parse(JSON.stringify(lib)));
  assert.deepEqual(validateSchema(SCHEMA, env.data), []);
});

test('a validation error exits 3 with no object and en/pt messages; warnings carry a message', () => {
  const s = setup({ 'user:policy': { profile: 'cheap' } });
  const r = aipex(s, ['config', 'show', '--effective', '--json']);
  assert.equal(r.code, 3);
  const env = JSON.parse(r.out);
  assert.equal(env.ok, false);
  assert.equal(env.data, null);
  assert.equal(env.errors[0].id, 'VAL_ENUM');
  assert.ok(env.errors[0].message_en && env.errors[0].message_pt);
  const ws = setup({ 'ws:policy': { profile: 'max-quality' }, 'user:policy': { profile: 'frugal' } });
  const w = aipex(ws, ['config', 'show', '--effective', '--json', '--lang', 'pt', '--workspace', ws.ws]);
  const ww = JSON.parse(w.out).warnings;
  assert.equal(ww[0].id, 'WORKSPACE_LOOSENS');
  assert.match(ww[0].message, /vale a sua/);
});

test('human output lists keys with their layer; usage errors exit 2', () => {
  const s = setup({ 'user:policy': { profile: 'frugal' } });
  const r = aipex(s, ['config', 'show', '--effective']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /policy\.profile\s+"frugal"\s+user/);
  assert.equal(aipex(s, ['config', 'show']).code, 2);
  assert.equal(aipex(s, ['config', 'show', '--effective', '--bogus']).code, 2);
  assert.equal(aipex(s, ['config', 'nope']).code, 2);
});

// Golden objects (016 §6 contract): the three presets and one account of each billing kind.
const acct = (harness, identifier, billing, extra = {}) => ({ harness, identifier, label: `${billing ?? "unpaid"} account`, billing, answeredBy: 'human', answeredAt: '2026-11-20', approver: 'me', ...extra });
const CASES = {
  conservative: { 'user:policy': { preset: 'conservative' } },
  moderate: {},
  liberal: { 'user:policy': { preset: 'liberal' } },
  billing: {
    'user:plans': { harnesses: { 'h-a': { offers: [{ id: 'plan-m', billing: 'subscription', capacityUnits: 5 }] } } },
    'user:accounts': { approvers: { me: 'self', owner: { label: 'budget owner' } }, accounts: [
      acct('h-a', 'one', 'subscription', { plan: 'plan-m', windows: ['5h', 'week'] }),
      acct('h-b', 'two', 'api-personal', { hardLimit: { per: 'month', amount: 200, currency: 'usd' } }),
      acct('h-b', 'three', 'api-company', { pool: true, approver: 'owner' }),
      acct('h-c', 'four', 'free'),
      acct('h-d', 'five', 'local'),
      acct('h-c', 'six', undefined),
    ] },
  },
};

for (const [name, files] of Object.entries(CASES)) {
  test(`golden effective object: ${name}`, () => {
    const s = setup({ 'ws:workspace': { id: 'ws-golden' }, ...files });
    const r = aipex(s, ['config', 'show', '--effective', '--json']);
    const data = JSON.parse(r.out).data;
    assert.ok(data, r.out);
    assert.deepEqual(validateSchema(SCHEMA, data), []);
    const f = path.join(GOLDEN, `${name}.json`);
    if (process.env.AIPEX_UPDATE_GOLDEN) fs.writeFileSync(f, JSON.stringify(data, null, 2) + '\n');
    assert.deepEqual(data, JSON.parse(fs.readFileSync(f, 'utf8')));
  });
}

test('the schema validator rejects what the schema forbids', () => {
  const s = setup();
  const data = JSON.parse(aipex(s, ['config', 'show', '--effective', '--json']).out).data;
  const bad = (mut) => { const d = structuredClone(data); mut(d); return validateSchema(SCHEMA, d); };
  assert.notDeepEqual(bad((d) => { d.schema = 'aipex/effective/2'; }), []);
  assert.notDeepEqual(bad((d) => { d.policy.permissiveness.subscription = 4; }), []);
  assert.notDeepEqual(bad((d) => { d.accounts.push({ id: 'x' }); }), []);
  assert.notDeepEqual(bad((d) => { d.secret = 'x'; }), []);
  assert.notDeepEqual(bad((d) => { d.policy.brakes.push({ window: 'binding', action: 'limit', atPct: 70 }); }), []);
});
