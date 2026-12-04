// Spec 012 §3, §4.3, §4.4, §7.1: undo of account and catalog changes, and generated accounts/catalog/plans schemas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { world, readJson } from './onboard-fixture.mjs';
const tokenOf = (s) => [...s.terminal.join('').matchAll(/AIPEX_HUMAN_APPROVAL=(\S+)/g)].at(-1)?.[1] || null;
import { cli } from '../scripts/config-cmd.mjs';
import { cli as accountCli } from '../scripts/account.mjs';
import { cli as catalogCli } from '../scripts/catalog.mjs';
import { userPath } from '../scripts/lib/paths.mjs';
import { buildSchemas } from '../scripts/lib/schema-gen.mjs';
import { validateSchema } from '../scripts/lib/json-schema.mjs';

const NOW = '2026-12-04T12:00:00Z';
const mk = (files = {}) => world({ files, env: { AIPEX_NOW: NOW } });

function runCfg(s, argv, { input, env, terminal = true } = {}) {
  const out = []; const errs = [];
  const writer = terminal ? () => (t) => s.terminal.push(t) : () => null;
  const e = { ...s.env, ...(env || {}) };
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: e, input, terminal: writer });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}

function runAccount(s, argv, { input, env, terminal = true } = {}) {
  const out = []; const errs = [];
  const writer = terminal ? () => (t) => s.terminal.push(t) : () => null;
  const e = { ...s.env, ...(env || {}) };
  const code = accountCli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: e, input, terminal: writer });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}

function runCatalog(s, argv, { read, env, terminal = true } = {}) {
  const out = []; const errs = [];
  const writer = terminal ? () => (t) => s.terminal.push(t) : () => null;
  const e = { ...s.env, ...(env || {}) };
  const code = catalogCli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: e, read, terminal: writer });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}

const journal = (s) => {
  try { return fs.readFileSync(userPath(s.env, 'journal'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
};

test('schemas: accounts, catalog and plans schemas match generator and validate shipped/sample files', () => {
  const built = buildSchemas();
  for (const name of ['accounts.schema.json', 'catalog.schema.json', 'plans.schema.json']) {
    const onDisk = JSON.parse(fs.readFileSync(new URL(`../schemas/${name}`, import.meta.url), 'utf8'));
    assert.deepEqual(onDisk, built[name], `${name} matches buildSchemas()`);
  }
  const catData = JSON.parse(fs.readFileSync(new URL('../scripts/data/catalog.json', import.meta.url), 'utf8'));
  const plansData = JSON.parse(fs.readFileSync(new URL('../scripts/data/plans.json', import.meta.url), 'utf8'));
  const sampleAccounts = {
    schema: 'aipex/accounts/1',
    version: 1,
    accounts: [
      { id: 'sha256:0000', harness: 'claude', label: 'claude', billing: 'subscription', plan: 'claude-pro', pool: false, windows: ['5h', 'week'], hardLimit: null, approver: 'self', answeredAt: NOW, answeredBy: 'human' },
    ],
    approvers: { self: 'self' },
  };
  assert.deepEqual(validateSchema(built['catalog.schema.json'], catData), []);
  assert.deepEqual(validateSchema(built['plans.schema.json'], plansData), []);
  assert.deepEqual(validateSchema(built['accounts.schema.json'], sampleAccounts), []);
});

test('undo account add: reverts added account, appends revertOf entry, and is idempotent', () => {
  const s = mk();
  // h-a offers 2 plans (1-2), 3 subscription other, 4 company API, 5 own API, 6 free, 7 local, 8 unknown
  const add = runAccount(s, ['add', '--harness', 'h-a', '--json'], { input: ['1', '', '', 'y'] });
  assert.equal(add.code, 0, add.errs + add.out);
  const changeId = add.json().data.changeId;
  assert.ok(changeId);
  assert.equal(readJson(userPath(s.env, 'accounts')).accounts.length, 1);

  const beforeLen = journal(s).length;
  // --yes alone is never human for billing/account undo
  const noYes = runCfg(s, ['undo', changeId, '--yes', '--json'], { terminal: false });
  assert.equal(noYes.code, 5);
  assert.equal(noYes.json().errors[0].id, 'APPROVAL_REQUIRED');

  const u = runCfg(s, ['undo', changeId, '--json'], { input: ['y'] });
  assert.equal(u.code, 0, u.errs + u.out);
  assert.equal(u.json().data.changed, true);
  assert.deepEqual(readJson(userPath(s.env, 'accounts')).accounts, []);

  const j = journal(s);
  assert.ok(j.length > beforeLen, 'journal is append-only');
  assert.ok(j.slice(beforeLen).every((e) => e.revertOf === changeId));

  // Second undo finds nothing open (idempotent)
  assert.equal(runCfg(s, ['undo', changeId, '--json']).code, 6);
});

test('undo account billing update: reverts billing without inferring it; reverting subscription->free raises spend and requires token', () => {
  const s = mk();
  // 1. Add account as subscription (option 1 for h-a)
  const addSub = runAccount(s, ['add', '--harness', 'h-a', '--json'], { input: ['1', '', '', 'y'] });
  assert.equal(addSub.code, 0, addSub.errs + addSub.out);
  const id = readJson(userPath(s.env, 'accounts')).accounts[0].id;

  // 2. Update same account to unknown (option 8 for h-a)
  const toUnknown = runAccount(s, ['add', '--id', id, '--json'], { input: ['8', '', '', 'y'] });
  assert.equal(toUnknown.code, 0, toUnknown.errs + toUnknown.out);
  assert.equal(readJson(userPath(s.env, 'accounts')).accounts[0].billing, 'unknown');

  // 3. Undo unknown -> restores subscription (raises spend) -> needs human approval token, --yes alone refused
  const chUnknown = toUnknown.json().data.changeId;
  const dry = runCfg(s, ['undo', chUnknown, '--dry-run', '--json']);
  assert.equal(dry.code, 0, dry.errs + dry.out);
  assert.equal(dry.json().needsApproval.raisesSpend, true);
  const token = tokenOf(s);
  assert.ok(token);

  assert.equal(runCfg(s, ['undo', chUnknown, '--yes', '--json'], { terminal: false }).code, 5);

  const uPaid = runCfg(s, ['undo', chUnknown, '--json'], { env: { AIPEX_HUMAN_APPROVAL: token } });
  assert.equal(uPaid.code, 0, uPaid.errs + uPaid.out);
  assert.equal(readJson(userPath(s.env, 'accounts')).accounts[0].billing, 'subscription');

  // 4. Update to free (option 6), then undo addSub -> wait: add a fresh unknown account, update to free, undo -> back to unknown (never inferred)
  const s2 = mk();
  const a1 = runAccount(s2, ['add', '--harness', 'h-b', '--json'], { input: ['6', '', '', 'y'] }); // unknown
  assert.equal(a1.code, 0, a1.errs + a1.out);
  const id2 = readJson(userPath(s2.env, 'accounts')).accounts[0].id;
  const a2 = runAccount(s2, ['add', '--id', id2, '--json'], { input: ['4', '', '', 'y'] }); // free
  assert.equal(a2.code, 0, a2.errs + a2.out);
  assert.equal(readJson(userPath(s2.env, 'accounts')).accounts[0].billing, 'free');
  const u2 = runCfg(s2, ['undo', a2.json().data.changeId, '--json'], { input: ['y'] });
  assert.equal(u2.code, 0, u2.errs + u2.out);
  assert.equal(readJson(userPath(s2.env, 'accounts')).accounts[0].billing, 'unknown');
});

test('undo account conflict: later change on same account warns UNDO_CONFLICT and refuses without human yes', () => {
  const s = mk();
  const c1 = runAccount(s, ['add', '--harness', 'h-b', '--json'], { input: ['4', '', '', 'y'] }); // free
  assert.equal(c1.code, 0, c1.errs + c1.out);
  const firstId = c1.json().data.changeId;
  const id = readJson(userPath(s.env, 'accounts')).accounts[0].id;

  const c2 = runAccount(s, ['add', '--id', id, '--json'], { input: ['6', '', '', 'y'] }); // unknown
  assert.equal(c2.code, 0, c2.errs + c2.out);

  const conflict = runCfg(s, ['undo', firstId, '--yes', '--json'], { terminal: false });
  assert.equal(conflict.code, 5);
  assert.ok(conflict.json().warnings.some((w) => w.id === 'UNDO_CONFLICT'));
});

test('undo catalog apply: reverts added rung, appends revertOf, and conflict on same rung refuses without human yes', () => {
  const s = mk();
  const reader1 = (h) => (h === 'claude' ? { status: 'ok', models: [{ model: 'haiku' }, { model: 'sonnet' }, { model: 'opus' }, { model: 'claude-test-1', efforts: ['medium'] }] } : { status: 'no-listing' });
  const ref1 = runCatalog(s, ['refresh', '--review', '--json'], { read: reader1 });
  assert.equal(ref1.code, 0, ref1.errs + ref1.out);
  const rev1 = ref1.json().data.reviewId;

  assert.equal(runCatalog(s, ['apply', rev1, '--dry-run', '--json']).code, 0);
  const app1 = runCatalog(s, ['apply', rev1, '--json'], { env: { AIPEX_HUMAN_APPROVAL: tokenOf(s) } });
  assert.equal(app1.code, 0, app1.errs + app1.out);
  const ch1 = app1.json().data.changeId;
  const rungId = app1.json().data.applied[0].rung;
  assert.ok(readJson(userPath(s.env, 'catalog')).rungs.some((r) => r.id === rungId));

  // Undo catalog apply
  const u1 = runCfg(s, ['undo', ch1, '--json'], { input: ['y'] });
  assert.equal(u1.code, 0, u1.errs + u1.out);
  assert.equal(u1.json().data.changed, true);
  assert.equal(readJson(userPath(s.env, 'catalog')).rungs.some((r) => r.id === rungId), false);
  assert.ok(journal(s).some((e) => e.revertOf === ch1 && e.key === `catalog.rungs.${rungId}`));

  // Apply rung again, then retire it (omitting from listing), then undo retirement (raisesSpend: true -> needs human yes)
  const ref2 = runCatalog(s, ['refresh', '--review', '--json'], { read: reader1 });
  const rev2 = ref2.json().data.reviewId;
  assert.equal(runCatalog(s, ['apply', rev2, '--dry-run', '--json']).code, 0);
  const app2 = runCatalog(s, ['apply', rev2, '--json'], { env: { AIPEX_HUMAN_APPROVAL: tokenOf(s) } });
  assert.equal(app2.code, 0, app2.errs + app2.out);
  const ch2 = app2.json().data.changeId;

  const ref3 = runCatalog(s, ['refresh', '--review', '--json'], { read: (h) => (h === 'claude' ? { status: 'ok', models: [{ model: 'haiku' }, { model: 'sonnet' }, { model: 'opus' }] } : { status: 'no-listing' }) });
  const rev3 = ref3.json().data.reviewId;
  const app3 = runCatalog(s, ['apply', rev3, '--json']);
  assert.equal(app3.code, 0, app3.errs + app3.out);
  const ch3 = app3.json().data.changeId;

  // Trying to undo ch2 (before ch3 on the same rung) -> UNDO_CONFLICT, exit 5 without human yes
  const conf = runCfg(s, ['undo', ch2, '--yes', '--json'], { terminal: false });
  assert.equal(conf.code, 5);
  assert.ok(conf.json().warnings.some((w) => w.id === 'UNDO_CONFLICT'));

  // Undoing ch3 (un-retiring the rung) raisesSpend -> needs human approval token, --yes alone refused
  assert.equal(runCfg(s, ['undo', ch3, '--yes', '--json'], { terminal: false }).code, 5);
  const dry = runCfg(s, ['undo', ch3, '--dry-run', '--json']);
  assert.equal(dry.code, 0);
  assert.equal(dry.json().needsApproval.raisesSpend, true);
  const u3 = runCfg(s, ['undo', ch3, '--json'], { env: { AIPEX_HUMAN_APPROVAL: tokenOf(s) } });
  assert.equal(u3.code, 0, u3.errs + u3.out);
  const restored = readJson(userPath(s.env, 'catalog')).rungs.find((r) => r.id === rungId);
  assert.equal(Boolean(restored.retired), false);
});
