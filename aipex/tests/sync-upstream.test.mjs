// Spec 026: `aipex sync-upstream` tests (U1 to U16).
// Invented harnesses (h-a) and models (model-a) only; temp AIPEX_HOME and workspaces.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { renderUpstreamProposals, parseYamlSubset, unifiedDiff } from '../scripts/lib/upstream-render.mjs';
import { cli as syncCli } from '../scripts/sync-upstream.mjs';
import { aipeDir, stateDir, upstreamDir, wsPath } from '../scripts/lib/paths.mjs';

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function hashTree(dir) {
  if (!fs.existsSync(dir)) return 'ABSENT';
  const entries = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const full = path.join(d, name);
      const st = fs.lstatSync(full);
      const rel = path.relative(dir, full);
      if (st.isSymbolicLink()) entries.push(`L:${rel}:${fs.readlinkSync(full)}`);
      else if (st.isDirectory()) { entries.push(`D:${rel}`); walk(full); }
      else entries.push(`F:${rel}:${sha(fs.readFileSync(full))}`);
    }
  };
  walk(dir);
  return sha(entries.join('\n'));
}

function makeWorld({ withAipe = true, withState = true, layout = 1, wsPolicy = null, userPolicy = null, userAccounts = null, catalogOverride = null, overrides = null } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-sync-'));
  const home = path.join(base, 'home');
  const ws = path.join(base, 'ws');
  fs.mkdirSync(path.join(home, 'state'), { recursive: true });
  fs.mkdirSync(ws, { recursive: true });
  if (withAipe) fs.mkdirSync(aipeDir(ws), { recursive: true });
  if (withState) {
    fs.mkdirSync(stateDir(ws), { recursive: true });
    fs.writeFileSync(wsPath(ws, 'layout'), JSON.stringify({ schema: 'aipex/layout/1', layout }) + '\n');
    fs.writeFileSync(wsPath(ws, 'workspace'), JSON.stringify({ schema: 'aipex/workspace/1', id: 'ws-sync-1', preset: null }) + '\n');
  }
  fs.writeFileSync(path.join(home, 'layout.json'), JSON.stringify({ schema: 'aipex/layout/1', layout: 1 }) + '\n');
  if (wsPolicy) fs.writeFileSync(wsPath(ws, 'policy'), JSON.stringify({ schema: 'aipex/policy/1', ...wsPolicy }) + '\n');
  if (userPolicy) fs.writeFileSync(path.join(home, 'policy.json'), JSON.stringify({ schema: 'aipex/policy/1', ...userPolicy }) + '\n');
  if (userAccounts) fs.writeFileSync(path.join(home, 'accounts.json'), JSON.stringify({ schema: 'aipex/accounts/1', ...userAccounts }) + '\n');
  if (catalogOverride) fs.writeFileSync(path.join(home, 'catalog.json'), JSON.stringify(catalogOverride) + '\n');
  if (overrides) fs.writeFileSync(path.join(home, 'state', 'overrides.json'), JSON.stringify({ schema: 'aipex/overrides/1', overrides }) + '\n');
  const env = { ...process.env, HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws, AIPEX_NOW: '2026-11-25T12:00:00Z', AIPEX_LANG: 'en', TZ: 'UTC' };
  return { base, home, ws, env };
}

function runSync(argv, env) {
  const out = [];
  const err = [];
  const code = syncCli(argv, { log: (s) => out.push(s), err: (s) => err.push(s), env });
  let json = null;
  try { json = JSON.parse(out.join('\n')); } catch {}
  return { code, out: out.join('\n'), err: err.join('\n'), json };
}

test('U1 & U14: idempotent rerun reports changed: false and preserves mtimes; 012 envelope & lang', () => {
  const w = makeWorld({ wsPolicy: { profile: 'frugal' } });
  const r1 = runSync(['--json'], w.env);
  assert.equal(r1.code, 0);
  assert.equal(r1.json.ok, true);
  assert.equal(r1.json.command, 'sync-upstream');
  assert.equal(r1.json.schemaVersion, 1);
  assert.equal(r1.json.needsApproval, null);
  assert.equal(r1.json.data.files[0].written, true);
  assert.equal(r1.json.data.files[0].changed, true);

  const mPath = path.join(upstreamDir(w.ws), 'model-policy.proposed.yaml');
  const ePath = path.join(upstreamDir(w.ws), 'execution-policy.proposed.yaml');
  const dPath = path.join(upstreamDir(w.ws), 'sync.diff');
  const b1 = fs.readFileSync(mPath, 'utf8');
  const t0 = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(mPath, t0, t0);
  fs.utimesSync(ePath, t0, t0);
  fs.utimesSync(dPath, t0, t0);

  const r2 = runSync(['--json'], w.env);
  assert.equal(r2.code, 0);
  assert.equal(r2.json.data.files[0].written, false);
  assert.equal(r2.json.data.files[0].changed, false);
  assert.equal(fs.readFileSync(mPath, 'utf8'), b1);
  assert.equal(fs.statSync(mPath).mtimeMs, t0.getTime());

  const rPt = runSync(['--dry-run', '--lang', 'pt'], w.env);
  assert.equal(rPt.code, 0);
  assert.match(rPt.out, /simularia/);
});

test('U2 & U15: deterministic across AIPEX_NOW, TZ, and key order; YAML subset round-trips', () => {
  const propA = {
    preset: 'moderate',
    policy: {
      profile: 'balanced',
      kinds: { docs: { class: 'standard', effort: 'medium' } },
      harnesses: { prefer: { bulk: ['h-a'] }, disabled: ['h-b'] },
      neverUse: ['h-b:fast'],
      mix: {},
      permissiveness: { subscription: 2, 'api-personal': 1, 'api-company': 1, free: 2, local: 2 },
      caps: { parallel: { max: 3 } },
      brakes: [{ window: 'binding', reserveUnits: 0.3, action: 'limit', maxFronts: 2 }],
      qa: { differentModel: true, preferDifferentHarness: true, depth: 'risk' },
      escalation: { afterFailures: 2, maxStepsUp: 2, preferCrossHarness: true },
      gates: { human: ['h-b:frontier'], reason: [], notify: [] },
      leadership: { mode: 'strongest', harness: null, harnesses: [] },
    },
  };
  const propB = {
    policy: {
      leadership: { harnesses: [], harness: null, mode: 'strongest' },
      gates: { notify: [], reason: [], human: ['h-b:frontier'] },
      escalation: { preferCrossHarness: true, maxStepsUp: 2, afterFailures: 2 },
      qa: { depth: 'risk', preferDifferentHarness: true, differentModel: true },
      brakes: [{ window: 'binding', reserveUnits: 0.3, action: 'limit', maxFronts: 2 }],
      caps: { parallel: { max: 3 } },
      permissiveness: { local: 2, free: 2, 'api-company': 1, 'api-personal': 1, subscription: 2 },
      mix: {},
      neverUse: ['h-b:fast'],
      harnesses: { disabled: ['h-b'], prefer: { bulk: ['h-a'] } },
      kinds: { docs: { effort: 'medium', class: 'standard' } },
      profile: 'balanced',
    },
    preset: 'moderate',
  };
  const cat = { hash: 'sha256:abc', rungs: [{ id: 'r-1', harness: 'h-a', model: 'model-a', class: 'standard', efforts: ['medium'] }] };
  const outA = renderUpstreamProposals(propA, cat);
  const outB = renderUpstreamProposals(propB, cat);
  assert.equal(outA.model.yaml, outB.model.yaml);
  assert.equal(outA.execution.yaml, outB.execution.yaml);
  assert.ok(!outA.model.yaml.includes('\r\n'));
  assert.ok(!outA.model.yaml.startsWith('\uFEFF'));
  assert.deepEqual(parseYamlSubset(outA.model.yaml), outA.model.obj);
  assert.deepEqual(parseYamlSubset(outA.execution.yaml), outA.execution.obj);

  const w1 = makeWorld({ wsPolicy: { profile: 'frugal' } });
  const w2 = makeWorld({ wsPolicy: { profile: 'frugal' } });
  runSync([], { ...w1.env, AIPEX_NOW: '2026-11-20T01:00:00Z', TZ: 'UTC' });
  runSync([], { ...w2.env, AIPEX_NOW: '2026-11-29T23:00:00Z', TZ: 'Asia/Tokyo' });
  assert.equal(
    fs.readFileSync(path.join(upstreamDir(w1.ws), 'model-policy.proposed.yaml'), 'utf8'),
    fs.readFileSync(path.join(upstreamDir(w2.ws), 'model-policy.proposed.yaml'), 'utf8'),
  );
});

test('U3, U7, U8, U9: privacy, --include-user opt-in, null/retired rungs, no prices, session excluded', () => {
  const cat = {
    schema: 'aipex/catalog/1',
    harnesses: { 'h-a': { launch: { command: ['h-a'], model: ['-m', '{model}'], effort: { how: 'none' } } } },
    rungs: [
      { id: 'r-live', harness: 'h-a', model: 'model-a', class: 'standard', efforts: ['medium'], price: [{ from: '2026-11-01', until: null, in: 99, out: 199, unit: 'usd/Mtok' }] },
      { id: 'r-null', harness: 'h-a', model: null, class: 'fast', efforts: ['low'] },
      { id: 'r-ret', harness: 'h-a', model: 'model-old', class: 'fast', efforts: ['low'], retired: true },
    ],
  };
  const w = makeWorld({
    wsPolicy: { profile: 'balanced' },
    userPolicy: { profile: 'frugal' },
    userAccounts: {
      accounts: [{ id: 'UNIQUE-ACCT-ID', harness: 'h-a', label: 'UNIQUE-LABEL', billing: 'subscription', plan: 'UNIQUE-PLAN', answeredBy: 'human' }],
      approvers: { ap1: { label: 'UNIQUE-APPROVER', contact: 'secret@example.com' } },
    },
    catalogOverride: cat,
    overrides: [{ id: 'ov-1', workspace: 'ws-sync-1', expiresAt: '2026-11-26T00:00:00Z', approvedBy: 'human', set: { 'policy.profile': 'max-quality' } }],
  });

  // Default: user policy and session override do not enter
  const rDefault = runSync(['--json'], { ...w.env, AIPEX_POLICY_CAPS_PARALLEL_MAX: '1' });
  assert.equal(rDefault.code, 0);
  const mText = fs.readFileSync(path.join(upstreamDir(w.ws), 'model-policy.proposed.yaml'), 'utf8');
  const eText = fs.readFileSync(path.join(upstreamDir(w.ws), 'execution-policy.proposed.yaml'), 'utf8');
  const both = mText + eText;
  for (const secret of ['UNIQUE-ACCT-ID', 'UNIQUE-LABEL', 'UNIQUE-PLAN', 'UNIQUE-APPROVER', 'secret@example.com', 'r-ret', 'model-old', 'max-quality']) {
    assert.ok(!both.includes(secret), `must not contain ${secret}`);
  }
  assert.match(mText, /"profile": "balanced"/);
  assert.match(mText, /"model": null/);
  assert.ok(!mText.includes('"in": 99'));

  // --include-user brings user policy profile (`frugal` tightens `balanced`)
  const rInc = runSync(['--include-user', '--json'], w.env);
  assert.equal(rInc.code, 0);
  const mInc = fs.readFileSync(path.join(upstreamDir(w.ws), 'model-policy.proposed.yaml'), 'utf8');
  assert.match(mInc, /"profile": "frugal"/);
});

test('U4, U5, U6: absent .aipe/ warns UPSTREAM_ABSENT; .aipe/ stays byte-unchanged; --dry-run writes nothing', () => {
  const wNoAipe = makeWorld({ withAipe: false });
  const r = runSync(['--workspace', wNoAipe.ws, '--json'], wNoAipe.env);
  assert.equal(r.code, 0);
  assert.ok(r.json.warnings.some((x) => x.id === 'UPSTREAM_ABSENT'));
  const diffText = fs.readFileSync(path.join(upstreamDir(wNoAipe.ws), 'sync.diff'), 'utf8');
  assert.match(diffText, /^--- \/dev\/null/m);

  // With .aipe/ present: hash before and after normal, --dry-run, and failing run
  const w = makeWorld({ withAipe: true });
  fs.writeFileSync(path.join(aipeDir(w.ws), 'model-policy.yaml'), 'custom: true\n');
  const beforeHash = hashTree(aipeDir(w.ws));

  const rDry = runSync(['--dry-run'], w.env);
  assert.equal(rDry.code, 0);
  assert.ok(!fs.existsSync(upstreamDir(w.ws)));
  assert.equal(hashTree(aipeDir(w.ws)), beforeHash);

  const rReal = runSync(['--json'], w.env);
  assert.equal(rReal.code, 0);
  assert.equal(hashTree(aipeDir(w.ws)), beforeHash);
  const realDiff = fs.readFileSync(path.join(upstreamDir(w.ws), 'sync.diff'), 'utf8');
  assert.ok(rDry.out.includes('--- upstream/model-policy.yaml'));
  assert.ok(realDiff.includes('--- upstream/model-policy.yaml'));
});

test('U5 equal files give empty sync.diff and inSync: true', () => {
  const w = makeWorld({ withAipe: true });
  runSync(['--json'], w.env);
  const m = fs.readFileSync(path.join(upstreamDir(w.ws), 'model-policy.proposed.yaml'), 'utf8');
  const e = fs.readFileSync(path.join(upstreamDir(w.ws), 'execution-policy.proposed.yaml'), 'utf8');
  fs.writeFileSync(path.join(aipeDir(w.ws), 'model-policy.yaml'), m);
  fs.writeFileSync(path.join(aipeDir(w.ws), 'execution-policy.yaml'), e);
  const r2 = runSync(['--json'], w.env);
  assert.equal(r2.code, 0);
  assert.equal(r2.json.data.inSync, true);
  assert.equal(fs.readFileSync(path.join(upstreamDir(w.ws), 'sync.diff'), 'utf8'), '');
});

test('U10, U11, U12, U13: invalid config (3), symlinked/unreadable upstream (3), .aipex->.aipe (7), missing/layout-0 (2/8)', () => {
  // U10: invalid effective config exits 3 and writes nothing
  const wBad = makeWorld({ wsPolicy: { profile: 'not-a-profile' } });
  const r10 = runSync(['--json'], wBad.env);
  assert.equal(r10.code, 3);
  assert.ok(!fs.existsSync(upstreamDir(wBad.ws)));

  // U11: symlinked .aipe/ escaping workspace exits 3 UPSTREAM_UNREADABLE
  const wEsc = makeWorld({ withAipe: false });
  const outside = path.join(wEsc.base, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'model-policy.yaml'), 'secret: 1\n');
  fs.symlinkSync(outside, aipeDir(wEsc.ws));
  const r11a = runSync(['--json'], wEsc.env);
  assert.equal(r11a.code, 3);
  assert.equal(r11a.json.errors[0].id, 'UPSTREAM_UNREADABLE');
  assert.ok(!fs.existsSync(upstreamDir(wEsc.ws)));

  // U11: directory in place of policy file exits 3 UPSTREAM_UNREADABLE
  const wDir = makeWorld({ withAipe: true });
  fs.mkdirSync(path.join(aipeDir(wDir.ws), 'model-policy.yaml'));
  const r11b = runSync(['--json'], wDir.env);
  assert.equal(r11b.code, 3);
  assert.equal(r11b.json.errors[0].id, 'UPSTREAM_UNREADABLE');

  // U12: .aipex/ symlinked into .aipe/ exits 7
  const wLink = makeWorld({ withAipe: true, withState: false });
  const trap = path.join(aipeDir(wLink.ws), 'trap');
  fs.mkdirSync(trap, { recursive: true });
  fs.writeFileSync(path.join(trap, 'layout.json'), JSON.stringify({ schema: 'aipex/layout/1', layout: 1 }) + '\n');
  fs.symlinkSync(trap, stateDir(wLink.ws));
  const r12 = runSync(['--workspace', wLink.ws, '--json'], wLink.env);
  assert.equal(r12.code, 7);
  assert.ok(!fs.existsSync(path.join(trap, 'upstream')));

  // U13: no .aipex/ exits 2 NO_STATE_DIR; layout 0 exits 8
  const wNoState = makeWorld({ withState: false });
  const r13a = runSync(['--workspace', wNoState.ws, '--json'], wNoState.env);
  assert.equal(r13a.code, 2);
  assert.equal(r13a.json.errors[0].id, 'NO_STATE_DIR');

  const wL0 = makeWorld({ layout: 0 });
  const r13b = runSync(['--workspace', wL0.ws, '--json'], wL0.env);
  assert.equal(r13b.code, 8);
});
