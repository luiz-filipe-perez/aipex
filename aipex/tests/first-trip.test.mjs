// Spec 038 R9-R11: what a first-time user sees after a correct install and `init` (shipped catalog, no AIPe workspace).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cli as init } from '../scripts/init.mjs';

const INSTALLER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'install.mjs');

function world() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-first-')));
  const [home, ws, bin] = ['home', 'project', 'bin'].map((d) => { const p = path.join(root, d); fs.mkdirSync(p); return p; });
  for (const h of ['claude', 'codex', 'gemini']) fs.writeFileSync(path.join(bin, h), '#!/bin/sh\necho 1.0.0\n', { mode: 0o755 });
  const env = { HOME: home, USERPROFILE: home, AIPEX_HOME: path.join(home, '.aipex'), PATH: bin, LANG: 'en_US.UTF-8' };
  const aipex = (...argv) => spawnSync(process.execPath, [INSTALLER, ...argv], { cwd: ws, env, encoding: 'utf8' });
  return { env, ws, aipex, leader: () => JSON.parse(fs.readFileSync(path.join(env.AIPEX_HOME, 'policy.json'), 'utf8')).leadership.harness };
}
// the age of the shipped catalog and plans is another rule, with its own tests
const DATA_AGE = new Set(['CATALOG_STALE', 'PLANS_STALE']);

/** The tester's answers: claude "another plan", codex Plus, gemini "another plan", then yes. */
const quickInit = (w) => {
  const out = [];
  const code = init([], { log: (x) => out.push(x), err: (x) => out.push(x), env: { ...w.env, AIPEX_WORKSPACE: w.ws }, input: ['4', '1', '1', 'y'] });
  assert.equal(code, 0, out.join('\n'));
};

test('038 A10: after a correct init, status and doctor ask for nothing', () => {
  const w = world();
  assert.equal(w.aipex('--workspace', w.ws, '--harness', 'codex').status, 0);
  quickInit(w);
  for (const step of ['before limits', 'after limits']) {
    const s = w.aipex('status', '--no-probe');
    assert.equal(s.status, 0, s.stderr);
    const doctorLine = /^Doctor: .*$/m.exec(s.stdout)[0];
    const warned = [...doctorLine.matchAll(/[A-Z]+(?:_[A-Z]+)+/g)].map((m) => m[0]);
    assert.deepEqual(warned.filter((id) => !DATA_AGE.has(id)), [], `${step}\n${s.stdout}`);
    assert.match(s.stdout, warned.length ? /^Status: attention$/m : /^Status: ok$/m, step);
    assert.doesNotMatch(s.stdout, /not set up|^Next: aipex init/m, step);
    assert.match(s.stdout, /^Role: none \(no role declared yet\)$/m);
    assert.match(s.stdout, /^Router: no routed work yet$/m);
    const d = w.aipex('doctor', '--json');
    const findings = JSON.parse(d.stdout).data.findings;
    assert.deepEqual(findings.filter((f) => f.severity !== 'info' && !DATA_AGE.has(f.id)), [], step);
    assert.equal(d.status, findings.some((f) => f.severity !== 'info') ? 4 : 0, step);
    assert.ok(findings.some((f) => f.id === 'LIMITS_STALE') && findings.some((f) => f.id === 'CAPACITY_UNKNOWN'), 'still said, as notes');
    w.aipex('limits');
  }
});

test('038 A10: before init, status still says to run init', () => {
  const w = world();
  w.aipex('--workspace', w.ws, '--harness', 'codex');
  const s = w.aipex('status', '--no-probe');
  assert.match(s.stdout, /^Limits: not set up$/m);
  assert.match(s.stdout, /^Next: aipex init$/m);
});

test('038 A11: the default leader is the harness AIPEx was installed for', () => {
  const w = world();
  w.aipex('--workspace', w.ws, '--harness', 'codex');
  w.aipex('--workspace', w.ws); // an update without --harness keeps the choice
  quickInit(w);
  assert.equal(w.leader(), 'codex');
});

test('038 A11: uninstalling a harness forgets it', () => {
  const w = world();
  w.aipex('--workspace', w.ws, '--harness', 'codex,gemini');
  w.aipex('--uninstall', '--workspace', w.ws, '--harness', 'codex');
  quickInit(w);
  assert.equal(w.leader(), 'gemini');
});

test('038 A12: a dry run never says it wrote, copied or deleted', () => {
  const past = { en: /\b(wrote|written|copied|deleted|removed)\b/, pt: /\b(gravado|gravados|copiado|apagado|removido)\b/, es: /\b(escrito|escritos|copiado|eliminado)\b/ };
  const would = { en: /would write/, pt: /gravaria/, es: /escribiría/ };
  for (const lang of ['en', 'pt', 'es']) {
    const w = world();
    const flags = ['--workspace', w.ws, '--harness', 'codex', '--lang', lang];
    const dry = w.aipex(...flags, '--install', '--dry-run');
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, would[lang]);
    assert.doesNotMatch(dry.stdout, past[lang]);
    assert.equal(fs.existsSync(w.env.AIPEX_HOME), false);
    w.aipex(...flags, '--install');
    const un = w.aipex('--uninstall', ...flags, '--dry-run');
    assert.doesNotMatch(un.stdout, past[lang], un.stdout);
  }
});
