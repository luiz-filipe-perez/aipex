// Spec 028: `aipex value` (on, off, record, list, compare, delete, purge, status) and doctor checks (V1-V23).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setup } from './config-fixture.mjs';
import { cli as valueCli } from '../scripts/value.mjs';
import { cli as doctorCli } from '../scripts/doctor.mjs';
import {
  VALUE_SCHEMA, VALUE_KINDS, validateEntry, parseValueLines, deriveFromLedger, median, compare,
} from '../scripts/lib/value-core.mjs';
import { VALUE_MESSAGE_IDS, valueMessage } from '../scripts/lib/value-i18n.mjs';
import { userPath } from '../scripts/lib/paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-11-25T12:00:00Z';

function env0(files = {}) {
  const s = setup(files);
  s.env = { ...s.env, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, LANG: 'en_US.UTF-8', NODE_TEST_CONTEXT: '1' };
  return s;
}

function run(s, argv, { input, terminal } = {}) {
  const out = [];
  const errs = [];
  const code = valueCli(argv, {
    log: (x) => out.push(x),
    err: (x) => errs.push(x),
    env: s.env,
    input,
    terminal,
  });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}

function makeTerminal() {
  const lines = [];
  return {
    lines,
    terminal: () => (text) => lines.push(text),
    token: () => {
      const m = /AIPEX_HUMAN_APPROVAL=([^\s]+)/.exec(lines.join('\n'));
      return m ? m[1] : null;
    },
  };
}

test('V1, V2, V19: off refuses record; workspace value.enabled exits 7; minSample < 10 exits 3; --yes exits 3', () => {
  const s = env0();
  const rOff = run(s, ['record', '--group', 'before', '--kind', 'docs', '--minutes', '10', '--reruns', '0', '--rejects', '0', '--handoffs', '0', '--json']);
  assert.equal(rOff.code, 2);
  assert.equal(rOff.json().errors[0].id, 'VL_OFF');
  assert.ok(!fs.existsSync(userPath(s.env, 'value')));
  assert.ok(!fs.existsSync(userPath(s.env, 'valueLock')));

  // V2: workspace value.enabled -> exit 7
  const sWs = env0({ 'ws:config': { value: { enabled: true } } });
  const rWs = run(sWs, ['status', '--json']);
  assert.equal(rWs.code, 7);

  // V2: minSample < 10 -> exit 3
  const sMin = env0({ 'user:config': { value: { enabled: true, minSample: 5 } } });
  const rMin = run(sMin, ['status', '--json']);
  assert.equal(rMin.code, 3);

  // V19: --yes is refused with exit 3
  const sOn = env0({ 'user:config': { value: { enabled: true } } });
  const rYes = run(sOn, ['record', '--group', 'before', '--kind', 'docs', '--yes', '--json']);
  assert.equal(rYes.code, 3);
});

test('V3, V4, V7, V16, V19, V21: approval token flow, hostile inputs, no defaults, 012 envelope', () => {
  const s = env0({ 'user:config': { value: { enabled: true } } });

  // V7: before with omitted field refused (VL_FIELD_REQUIRED, exit 3)
  const rMiss = run(s, ['record', '--group', 'before', '--kind', 'docs', '--minutes', '15', '--json']);
  assert.equal(rMiss.code, 3);
  assert.equal(rMiss.json().errors[0].id, 'VL_FIELD_REQUIRED');

  // V21: after without --decision and missing field -> exit 3 before any write
  const rAfterMiss = run(s, ['record', '--group', 'after', '--kind', 'docs', '--minutes', '15', '--json']);
  assert.equal(rAfterMiss.code, 3);
  assert.ok(!fs.existsSync(userPath(s.env, 'value')));

  // V4: hostile flag values refused and never echoed
  for (const badKind of ['__proto__', 'evil/path', 'a\nb', '🚀']) {
    const rHostile = run(s, ['record', '--group', 'before', '--kind', badKind, '--minutes', '10', '--reruns', '0', '--rejects', '0', '--handoffs', '0', '--json']);
    assert.equal(rHostile.code, 3);
    assert.ok(!rHostile.out.includes(badKind) && !rHostile.errs.includes(badKind));
  }

  // V19: no terminal and no token -> exit 5 VL_APPROVAL_MISSING
  const args = ['record', '--group', 'before', '--kind', 'docs', '--minutes', '20', '--reruns', '1', '--rejects', '0', '--handoffs', '0', '--json'];
  const rNoAuth = run(s, args);
  assert.equal(rNoAuth.code, 5);
  assert.equal(rNoAuth.json().errors[0].id, 'VL_APPROVAL_MISSING');

  // V19: --dry-run issues token bound to entry without id; record with new random id accepts it once
  const term = makeTerminal();
  const rDry = run(s, [...args, '--dry-run'], { terminal: term.terminal });
  assert.equal(rDry.code, 0);
  const tok = term.token();
  assert.ok(tok);

  // Wrong entry refuses token
  s.env.AIPEX_HUMAN_APPROVAL = tok;
  const rWrong = run(s, ['record', '--group', 'before', '--kind', 'docs', '--minutes', '99', '--reruns', '1', '--rejects', '0', '--handoffs', '0', '--json']);
  assert.equal(rWrong.code, 5);

  // Matching entry accepts token and writes once
  const rOk = run(s, args);
  assert.equal(rOk.code, 0);
  assert.match(rOk.json().data.id, /^v-[0-9a-f]{8}$/);

  // Reusing spent token fails
  const rReuse = run(s, args);
  assert.equal(rReuse.code, 5);
  delete s.env.AIPEX_HUMAN_APPROVAL;
});

test('V5, V6, V20: deriveFromLedger follows prev chain, ignores journey, handles duplicates and dangling prev', () => {
  const ledger = [
    JSON.stringify({ t: 'decision', id: 'd1', prev: null, journey: 'j-1' }),
    JSON.stringify({ t: 'outcome', id: 'd1', result: 'retry', qa: 'pass', minutes: 20 }),
    JSON.stringify({ t: 'decision', id: 'd2', prev: 'd1', journey: 'j-1' }),
    JSON.stringify({ t: 'outcome', id: 'd2', result: 'ok', qa: 'reject', minutes: 30 }),
    JSON.stringify({ t: 'outcome', id: 'd2', result: 'ok', qa: 'reject', minutes: 999 }), // duplicate outcome ignored
    JSON.stringify({ t: 'decision', id: 'd3', prev: 'd2', journey: 'j-1' }),
    JSON.stringify({ t: 'outcome', id: 'd3', result: 'ok', qa: 'pass', minutes: 45 }),
    JSON.stringify({ t: 'decision', id: 'd-unrelated', prev: null, journey: 'j-1' }), // shared journey must not link
    JSON.stringify({ t: 'outcome', id: 'd-unrelated', result: 'retry', qa: 'reject', minutes: 100 }),
  ].join('\n');

  const fromD3 = deriveFromLedger(ledger, ['d3']);
  assert.deepEqual(fromD3, { activeMinutes: 95, reruns: 2, qaRejects: 1 });
  const fromD1 = deriveFromLedger(ledger, ['d1', 'd1']); // duplicate seed
  assert.deepEqual(fromD1, fromD3);

  // Dangling prev makes reruns and qaRejects null (typed-required)
  const dangling = [
    JSON.stringify({ t: 'decision', id: 'd10', prev: 'd-missing' }),
    JSON.stringify({ t: 'outcome', id: 'd10', result: 'ok', qa: 'pass', minutes: 12 }),
  ].join('\n');
  assert.deepEqual(deriveFromLedger(dangling, ['d10']), { activeMinutes: 12, reruns: null, qaRejects: null });

  // Null minutes -> activeMinutes null
  const nullMin = [
    JSON.stringify({ t: 'decision', id: 'd20', prev: null }),
    JSON.stringify({ t: 'outcome', id: 'd20', result: 'ok', qa: 'pass', minutes: null }),
  ].join('\n');
  assert.deepEqual(deriveFromLedger(nullMin, ['d20']), { activeMinutes: null, reruns: 0, qaRejects: 0 });
});

test('V8, V9, V10, V22: median, compare, insufficient sample, --derived-only, caveats without saved or %', () => {
  assert.equal(median([10, 20, 30]), 20);
  assert.equal(median([10, 11, 20, 30]), 15.5);

  const entries = [];
  for (let i = 0; i < 10; i++) {
    entries.push({
      schema: VALUE_SCHEMA,
      id: `v-${String(i).padStart(8, '0')}`,
      day: '2026-11-25',
      group: 'before',
      kind: 'spec-impl',
      activeMinutes: 100 + i,
      reruns: 2,
      qaRejects: 1,
      handoffRounds: 1,
      source: { activeMinutes: 'typed', reruns: 'typed', qaRejects: 'typed', handoffRounds: 'typed' },
    });
    entries.push({
      schema: VALUE_SCHEMA,
      id: `v-${String(i + 100).padStart(8, '0')}`,
      day: '2026-11-25',
      group: 'after',
      kind: 'spec-impl',
      activeMinutes: 50 + i,
      reruns: 1,
      qaRejects: 0,
      handoffRounds: 0,
      source: { activeMinutes: 'ledger', reruns: 'ledger', qaRejects: 'ledger', handoffRounds: 'typed' },
    });
  }

  const c1 = compare(entries, { minSample: 10 });
  const rowMin = c1.rows.find((r) => r.metric === 'activeMinutes');
  assert.equal(rowMin.state, 'ok');
  assert.equal(rowMin.before.median, 104.5);
  assert.equal(rowMin.after.median, 54.5);
  assert.equal(rowMin.delta, -50);

  // V22: --derived-only has 0 typed handoffRounds -> 0 of 10, insufficient sample
  const cDer = compare(entries, { minSample: 10, derivedOnly: true });
  const rowH = cDer.rows.find((r) => r.metric === 'handoffRounds');
  assert.equal(rowH.before.n, 0);
  assert.equal(rowH.after.n, 0);
  assert.equal(rowH.state, 'insufficient sample');
  assert.equal(rowH.delta, null);

  // V10: no message contains "saved" or "%"
  for (const id of VALUE_MESSAGE_IDS) {
    const m = valueMessage(id, { field: 'x', id: 'v-1' });
    for (const txt of [m.message_en, m.message_pt]) {
      assert.ok(!/\bsaved\b/i.test(txt), `${id}: ${txt}`);
      assert.ok(!txt.includes('%'), `${id}: ${txt}`);
    }
  }
});

test('V13, V14, V15, V17, V23: 5000 limit + performance, delete, purge, doctor checks, purity', () => {
  const s = env0({ 'user:config': { value: { enabled: true } } });
  const lines = [];
  for (let i = 0; i < 5000; i++) {
    lines.push(JSON.stringify({
      schema: VALUE_SCHEMA,
      id: `v-${i.toString(16).padStart(8, '0')}`,
      day: '2026-11-25',
      group: i % 2 === 0 ? 'before' : 'after',
      kind: 'docs',
      activeMinutes: 10 + (i % 50),
      reruns: 0,
      qaRejects: 0,
      handoffRounds: 0,
      source: { activeMinutes: 'typed', reruns: 'typed', qaRejects: 'typed', handoffRounds: 'typed' },
    }));
  }
  fs.mkdirSync(path.dirname(userPath(s.env, 'value')), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'value'), `${lines.join('\n')}\n`);

  // Performance: compare over 5,000 lines under 100ms
  const parsed = parseValueLines(fs.readFileSync(userPath(s.env, 'value'), 'utf8'));
  const t0 = performance.now();
  compare(parsed.entries, { minSample: 10 });
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 100, `compare 5k lines took ${elapsed.toFixed(1)} ms`);

  // V13: 5,001st line refused with VL_FULL
  const rFull = run(s, ['record', '--group', 'before', '--kind', 'docs', '--minutes', '10', '--reruns', '0', '--rejects', '0', '--handoffs', '0', '--json'], { input: ['y'] });
  assert.equal(rFull.code, 3);
  assert.equal(rFull.json().errors[0].id, 'VL_FULL');

  // V14: delete --id removes exactly one line
  const rDel = run(s, ['delete', '--id', 'v-00000001', '--json']);
  assert.equal(rDel.code, 0);
  const afterDel = parseValueLines(fs.readFileSync(userPath(s.env, 'value'), 'utf8'));
  assert.equal(afterDel.total, 4999);

  // V14: purge requires typed "purge"
  const rPurgeNo = run(s, ['purge', '--json'], { input: ['no'] });
  assert.equal(rPurgeNo.code, 2);
  assert.ok(fs.existsSync(userPath(s.env, 'value')));

  const rPurgeOk = run(s, ['purge', '--json'], { input: ['purge'] });
  assert.equal(rPurgeOk.code, 0);
  assert.ok(!fs.existsSync(userPath(s.env, 'value')));

  // V23: VALUE_ON_NO_ENTRIES fires when journal has value.enabled: true >= 30 days before AIPEX_NOW
  const sDoc = env0({
    'user:catalog': { schema: 'aipex/catalog/1', version: 1, updated: '2026-12-20' },
    'user:plans': { schema: 'aipex/plans/1', updated: '2026-12-20' },
  });
  const rOn = run(sDoc, ['on', '--json'], { input: ['y'] });
  assert.equal(rOn.code, 0);
  sDoc.env.AIPEX_NOW = '2026-12-26T12:00:00Z';
  const docOut = [];
  const docCode = doctorCli(['--json'], { log: (x) => docOut.push(x), env: sDoc.env });
  assert.equal(docCode, 0); // info alone exits 0
  const docFindings = JSON.parse(docOut.join('\n')).data.findings;
  assert.ok(docFindings.some((f) => f.id === 'VALUE_ON_NO_ENTRIES' && f.severity === 'info'));

  // V17: VALUE_FILE_INVALID when >10% unreadable
  fs.mkdirSync(path.dirname(userPath(sDoc.env, 'value')), { recursive: true });
  fs.writeFileSync(userPath(sDoc.env, 'value'), 'bad-line\n');
  const docOut2 = [];
  const docCode2 = doctorCli(['--json'], { log: (x) => docOut2.push(x), env: sDoc.env });
  assert.equal(docCode2, 4);
  assert.ok(JSON.parse(docOut2.join('\n')).data.findings.some((f) => f.id === 'VALUE_FILE_INVALID'));
});

test('V13 concurrency: two child processes record at once without losing a line', async () => {
  const s = env0({ 'user:config': { value: { enabled: true } } });
  const args = ['value', 'record', '--group', 'before', '--kind', 'docs', '--minutes', '12', '--reruns', '0', '--rejects', '0', '--handoffs', '0', '--json'];
  const term1 = makeTerminal();
  const term2 = makeTerminal();
  run(s, [...args.slice(1), '--dry-run'], { terminal: term1.terminal });
  run(s, [...args.slice(1), '--dry-run'], { terminal: term2.terminal });

  const spawnRec = (tok) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'install.mjs'), ...args], {
      env: { ...process.env, ...s.env, AIPEX_HUMAN_APPROVAL: tok },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.on('exit', (code) => resolve(code));
  });

  const [c1, c2] = await Promise.all([spawnRec(term1.token()), spawnRec(term2.token())]);
  assert.equal(c1, 0);
  assert.equal(c2, 0);
  const parsed = parseValueLines(fs.readFileSync(userPath(s.env, 'value'), 'utf8'));
  assert.equal(parsed.total, 2);
});

test('V11 & V15: value-core is pure and only value.mjs touches user value path', () => {
  const coreSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'value-core.mjs'), 'utf8');
  assert.ok(!coreSrc.includes('node:fs') && !coreSrc.includes('process.env') && !coreSrc.includes('Date.now'));
  const valHits = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'scripts'), { recursive: true })) {
    if (!f.endsWith('.mjs')) continue;
    const txt = fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8');
    if (txt.includes("userPath(env, 'value')") || txt.includes('userPath(env, "value")')) valHits.push(f);
  }
  assert.deepEqual(valHits, ['value.mjs']);
});
