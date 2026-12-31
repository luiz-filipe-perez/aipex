// Spec 043: AIPEx speaks English, Spanish and Brazilian Portuguese from the first run. The core stays English.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lang, langOf, pick, L } from '../scripts/lib/common-i18n.mjs';
import { limitsMessage, LIMITS_CODES } from '../scripts/lib/limits-i18n.mjs';
import { messages, MESSAGE_IDS, term, syncText } from '../scripts/lib/config-i18n.mjs';
import { learnMessage, LEARN_MESSAGE_IDS } from '../scripts/lib/learn-i18n.mjs';
import { packageMessage, PACKAGE_CODES } from '../scripts/lib/package-i18n.mjs';
import { adoptMessage, ADOPT_IDS } from '../scripts/lib/adopt-i18n.mjs';
import { spendMessage, SPEND_IDS } from '../scripts/lib/spend-i18n.mjs';
import { valueMessage, VALUE_MESSAGE_IDS } from '../scripts/lib/value-i18n.mjs';
import { onboardMessages, ONBOARD_IDS } from '../scripts/lib/onboard-i18n.mjs';
import { stMessages, ST_IDS } from '../scripts/lib/status-i18n.mjs';
import { HINT_IDS, hintText } from '../scripts/lib/agentistics-core.mjs';
import { KEY_DOCS, KEY_DOCS_ES } from '../scripts/lib/config-keys.mjs';
import { I18N_TABLES as ROUTE } from '../scripts/route.mjs';
import { I18N_TABLES as CORTEX } from '../scripts/cortex.mjs';
import { I18N_TABLES as CATALOG } from '../scripts/catalog.mjs';
import { I18N_TABLES as ADJUST } from '../scripts/adjust.mjs';
import { I18N_TABLES as GC } from '../scripts/runtime-gc.mjs';
import { I18N_TABLES as GUARD } from '../scripts/guard.mjs';
import { I18N_TABLES as MIGRATE } from '../scripts/migrate.mjs';
import { I18N_TABLES as CONFIGCMD } from '../scripts/config-cmd.mjs';
import { I18N_TABLES as INSTALL, helpText, pickLang } from '../install.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AIPEX = path.join(ROOT, 'install.mjs');

// ---- parity: every key has en, pt and es -------------------------------------------------------------------------
// A column that is empty, or that equals English while pt is translated, is a gap.
function tupleGap(name, tuple, cols = [0, 1, 2]) {
  const [en, pt, es] = cols.map((i) => tuple[i]);
  for (const [lbl, v] of [['en', en], ['pt', pt], ['es', es]]) assert.ok(typeof v === 'string' && v.length > 0, `${name}: empty ${lbl}`);
  if (pt !== en && en.length > 12) assert.notEqual(es, en, `${name}: es is still the English text`);
}

test('043 parity: message tables with a function per language have en, pt and es for every id', () => {
  const vars = new Proxy({}, { get: () => 'xxxxxxxx' }); // every {placeholder} gets a value
  const sets = [
    ['limits', LIMITS_CODES, (id) => limitsMessage(id, vars)], ['config', MESSAGE_IDS, (id) => messages(id, 'k', vars)],
    ['learn', LEARN_MESSAGE_IDS, (id) => learnMessage(id, vars)], ['package', PACKAGE_CODES, (id) => packageMessage(id, vars)],
    ['spend', SPEND_IDS, (id) => spendMessage(id)], ['adopt', ADOPT_IDS, (id) => adoptMessage(id, vars)], ['value', VALUE_MESSAGE_IDS, (id) => valueMessage(id, vars)],
    ['onboard', ONBOARD_IDS, (id) => onboardMessages(id, vars)], ['status', ST_IDS, (id) => stMessages(id, vars)],
  ];
  for (const [name, ids, fn] of sets) {
    assert.ok(ids.length > 5, name);
    for (const id of ids) {
      const m = fn(id);
      tupleGap(`${name}.${id}`, [m.message_en, m.message_pt, m.message_es]);
    }
  }
});

test('043 parity: tuple tables hold en, pt and es', () => {
  const tables = { route: ROUTE.TEXT, cortexText: CORTEX.TEXT, cortexWarn: CORTEX.W, catalog: CATALOG.TEXT, catalogH: CATALOG.HSTATUS, catalogK: CATALOG.KIND, adjust: ADJUST.M, gc: GC.T, guard: GUARD.MSG };
  for (const [name, t] of Object.entries(tables)) for (const [k, v] of Object.entries(t)) tupleGap(`${name}.${k}`, v);
  for (const [k, v] of Object.entries(CONFIGCMD.M)) tupleGap(`configCmd.${k}`, v, [1, 2, 3]);
  for (const id of HINT_IDS) tupleGap(`hint.${id}`, [hintText(id, 'en'), hintText(id, 'pt'), hintText(id, 'es')]);
  for (const [k, v] of Object.entries(KEY_DOCS)) tupleGap(`keyDoc.${k}`, v, [1, 2, 3]);
  assert.deepEqual(Object.keys(KEY_DOCS_ES).sort(), Object.keys(KEY_DOCS).sort());
  assert.equal(syncText('SY_WRITTEN', 'es'), 'escrito');
  assert.equal(term('term.cortex', 'es'), 'Cortex');
});

test('043 parity: per-language blocks (install, migrate) have the same keys in en, pt and es', () => {
  for (const [name, t] of Object.entries({ install: INSTALL.T, migrate: MIGRATE.T })) {
    assert.deepEqual(Object.keys(t.es).sort(), Object.keys(t.en).sort(), `${name} es keys`);
    assert.deepEqual(Object.keys(t.pt).sort(), Object.keys(t.en).sort(), `${name} pt keys`);
    for (const [k, v] of Object.entries(t.es)) assert.ok(v && v.length, `${name}.${k}`);
  }
});

test('043 parity: every message_pt data field has a message_es sibling (and every rule_pt a rule_es)', () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (p.endsWith('.mjs')) files.push(p); } };
  walk(path.join(ROOT, 'scripts')); files.push(AIPEX);
  const bad = [];
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)).join('\n'); // comments do not count
    for (const suffix of ['message', 'rule', 'question']) {
      if (new RegExp(`\\b${suffix}_pt\\b`).test(s) && !new RegExp(`\\b${suffix}_es\\b`).test(s)) bad.push(`${path.relative(ROOT, f)} ${suffix}`);
    }
  }
  assert.deepEqual(bad, []);
});

// ---- language choice ----------------------------------------------------------------------------------------------
test('043 R2: language choice, --lang wins, then AIPEX_LANG, then LANG / LC_ALL', () => {
  assert.equal(lang({ AIPEX_LANG: 'es' }), 'es');
  assert.equal(lang({ LANG: 'es_MX.UTF-8' }), 'es');
  assert.equal(lang({ LANG: 'es_ES.UTF-8' }), 'es');
  assert.equal(lang({ LC_ALL: 'es_AR.UTF-8' }), 'es');
  assert.equal(lang({ LANG: 'pt_BR.UTF-8' }), 'pt');
  assert.equal(lang({ AIPEX_LANG: 'pt', LANG: 'es_MX.UTF-8' }), 'pt');
  for (const v of ['en_US.UTF-8', 'fr_FR.UTF-8', 'de_DE', 'C', 'POSIX', '', 'xx']) assert.equal(lang({ LANG: v }), 'en', v);
  assert.equal(lang({}), 'en');
  assert.equal(langOf('ES'), 'es');
  assert.equal(pickLang('es', { LANG: 'pt_BR' }), 'es');
  assert.equal(pickLang(undefined, { LANG: 'es_MX.UTF-8' }), 'es');
  assert.equal(pickLang('fr', { LANG: 'fr' }), 'en');
});

test('043 R3: a missing Spanish text falls back to English, never to a key or to Portuguese', () => {
  assert.equal(pick(['Hello', 'Olá'], 'es'), 'Hello');
  assert.equal(pick(['Hello', 'Olá', ''], 'es'), 'Hello');
  assert.equal(L('es', 'Hello', 'Olá'), 'Hello');
  assert.equal(L('es', 'Hello', 'Olá', 'Hola'), 'Hola');
  assert.equal(L('pt', 'Hello', 'Olá', 'Hola'), 'Olá');
  assert.equal(stMessages('NO_SUCH_ID').message_es, 'NO_SUCH_ID');
});

const env = (home, extra = {}) => ({ PATH: process.env.PATH, HOME: home, USERPROFILE: home, NO_COLOR: '1', ...extra });
function sh(args, home, extra = {}, cwd = home, input = '') {
  const r = spawnSync(process.execPath, [AIPEX, ...args], { cwd, env: env(home, extra), encoding: 'utf8', input });
  return { code: r.status, out: r.stdout, err: r.stderr, all: `${r.stdout}\n${r.stderr}` };
}
const tmp = (p) => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), p));

test('043 R3: every command that takes --lang accepts es', () => {
  const home = tmp('aipex-3l-home-'); const ws = tmp('aipex-3l-ws-'); fs.mkdirSync(path.join(ws, '.aipe'));
  for (const args of [['status', '--lang', 'es'], ['limits', '--lang', 'es'], ['spend', '--lang', 'es'], ['learn', 'status', '--lang', 'es'],
    ['value', 'status', '--lang', 'es'], ['catalog', 'show', '--lang', 'es'], ['config', 'show', '--effective', '--lang', 'es'],
    ['adjust', 'list', '--lang', 'es'], ['cortex', 'status', '--lang', 'es'], ['runtime', 'gc', '--lang', 'es'], ['migrate', '--dry-run', '--lang', 'es'],
    ['route', '--kind', 'design', '--dry-run', '--lang', 'es'], ['init', '--answers-template', '--lang', 'es'], ['pause', '--dry-run', '--lang', 'es'],
    ['account', 'add', '--harness', 'claude', '--dry-run', '--lang', 'es'], ['sync-upstream', '--lang', 'es'], ['package', 'all', '--check', '--lang', 'es'], ['doctor', '--lang', 'es']]) {
    const r = sh(args, home, {}, ws);
    assert.ok(!/(^|\n)(usage|uso): aipex (?!status|learn|doctor)/.test(r.err) || r.code !== 2, `${args.join(' ')} rejected --lang es:\n${r.all}`);
    assert.notEqual(r.code, null, args.join(' '));
  }
  assert.equal(sh(['status', '--lang', 'fr'], home, {}, ws).code, 2, 'an unknown language is still a usage error');
});

// ---- end to end in Spanish (temp HOME) -------------------------------------------------------------------------
const PT_WORDS = /\b(não|nao|você|voce|pasta|nenhum|ainda|então|rode|Pronto|gravado|simulação|configuração|Próximo)\b/i;
const EN_SENTENCE = /\b(Next:|Done\.|Nothing to|No accounts|is not|not found|Run |Fixed per-session|usage:|needs your|Approval needs)\b/;
function clean(label, text) {
  assert.ok(!PT_WORDS.test(text), `${label} has a Portuguese word:\n${text}`);
  assert.ok(!EN_SENTENCE.test(text), `${label} has an English sentence:\n${text}`);
}

test('043 e2e es: install --dry-run, --help, unknown command', () => {
  const home = tmp('aipex-3l-home-'); const ws = tmp('aipex-3l-ws-');
  const inst = sh(['--workspace', ws, '--harness', 'claude,codex', '--dry-run'], home, { AIPEX_LANG: 'es' }, ws);
  assert.equal(inst.code, 0, inst.all);
  assert.match(inst.out, /Listo\./); assert.match(inst.out, /simulacro/); assert.match(inst.out, /guarda de modelo/);
  clean('install', inst.out);
  const help = sh(['--help'], home, { LANG: 'es_MX.UTF-8' }, ws);
  assert.match(help.out, /^uso: aipex \[--lang en\|es\|pt\] <comando>/m); assert.match(help.out, /primera configuración/);
  assert.match(help.out, /¿No tienes `aipex` en el PATH\?/);
  assert.equal(help.out, sh(['--lang', 'es', '--help'], home, {}, ws).out, '--lang es --help is the same help');
  assert.match(helpText('es'), /uso: aipex/); assert.match(helpText(), /^usage: aipex \[--lang en\|es\|pt\] <command>/);
  const bad = sh(['statu'], home, { AIPEX_LANG: 'es' }, ws);
  assert.equal(bad.code, 2); assert.match(bad.err, /comando desconocido: statu\..*¿Quisiste decir: status\?/);
});

test('043 e2e es: status before and after init, init without a terminal, an approval message', () => {
  const home = tmp('aipex-3l-home-'); const ws = tmp('aipex-3l-ws-'); fs.mkdirSync(path.join(ws, '.aipe'));
  const x = { AIPEX_LANG: 'es' };
  assert.equal(sh(['migrate', '--workspace', ws], home, x, ws).code, 0);
  const before = sh(['status', '--workspace', ws], home, x, ws);
  assert.match(before.out, /^Estado: /m); assert.match(before.out, /Siguiente paso: aipex init/); assert.match(before.out, /Enrutador: /);
  clean('status before', before.out);
  const noTerm = sh(['init'], home, x, ws);
  assert.equal(noTerm.code, 5, noTerm.all);
  assert.match(noTerm.err, /^NO_TERMINAL: La aprobación necesita una terminal/m); clean('init', noTerm.err);
  // The template's help depends on what is on PATH: pin PATH so the test is the same on every machine.
  const withClaude = tmp('aipex-3l-bin-'); const noBin = tmp('aipex-3l-nobin-');
  const fake = path.join(withClaude, process.platform === 'win32' ? 'claude.cmd' : 'claude');
  fs.writeFileSync(fake, process.platform === 'win32' ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n'); fs.chmodSync(fake, 0o755);
  const tpl = sh(['init', '--answers-template'], home, { ...x, PATH: withClaude }, ws);
  assert.match(tpl.out, /Completa \\"billing\\"/);
  const none = sh(['init', '--answers-template'], home, { ...x, PATH: noBin }, ws);
  assert.match(none.out, /No se detectó ningún asistente/);
  const answers = path.join(ws, 'a.json');
  fs.writeFileSync(answers, JSON.stringify({ schema: 'aipex/answers/1', accounts: [{ harness: 'claude', billing: 'subscription' }] }));
  const dry = sh(['init', '--answers', answers, '--dry-run'], home, { ...x, PATH: withClaude }, ws);
  assert.match(dry.out, /^Cambios$/m); assert.match(dry.out, /Lidera: claude, modelo más fuerte/); assert.match(dry.out, /Suscripción/);
  clean('init dry-run', dry.out);
  // Windows always has a console to write the token to, even in CI, so the no-terminal message cannot be provoked there.
  if (process.platform !== 'win32') {
    // an approval message: config set that needs a yes, no terminal
    const cfg = sh(['config', 'set', 'policy.preset', 'liberal', '--dry-run'], home, x, ws);
    assert.match(cfg.out, /La aprobación necesita una terminal/); assert.doesNotMatch(cfg.out, /A aprovação|Approval needs/);
    const pause = sh(['pause', '--dry-run'], home, x, ws);
    assert.match(pause.err + pause.out, /OWNER_ORDER_REQUIRED: La aprobación necesita una terminal/); assert.match(pause.err + pause.out, /Solo el dueño pausa o reanuda AIPEx/);
  }
});

test('043 e2e es: one usage error per command family, Spanish and with the real flags', () => {
  const home = tmp('aipex-3l-home-'); const ws = tmp('aipex-3l-ws-'); fs.mkdirSync(path.join(ws, '.aipe'));
  const x = { AIPEX_LANG: 'es' };
  assert.match(sh(['status', '--bogus'], home, x, ws).err, /^uso: aipex status /m);
  assert.match(sh(['init', '--bogus'], home, x, ws).err, /^uso: aipex init /m);
  assert.match(sh(['account', 'list'], home, x, ws).err, /account list no existe: mira las cuentas/);
  assert.match(sh(['role', 'x'], home, x, ws).err, /^uso: aipex role assert/m);
  assert.match(sh(['runtime', 'gc', '--bogus'], home, x, ws).err, /^uso: aipex runtime gc/m);
  const route = sh(['route', '--kind', 'design'], home, x, ws);
  assert.match(route.err + route.out, /(LAYOUT_OLD|NO_WORKSPACE|EFFECTIVE_INVALID)/);
});

test('043 e2e es: the JSON of an error carries message_es beside message_pt, and the core stays English', () => {
  const home = tmp('aipex-3l-home-'); const ws = tmp('aipex-3l-ws-'); fs.mkdirSync(path.join(ws, '.aipe'));
  const r = sh(['init', '--json'], home, { AIPEX_LANG: 'es' }, ws);
  const j = JSON.parse(r.out);
  const e = j.errors[0];
  assert.equal(e.id, 'NO_TERMINAL');
  assert.match(e.message_en, /^Approval needs a terminal/); assert.match(e.message_pt, /^A aprovação precisa/); assert.match(e.message_es, /^La aprobación necesita/);
  assert.equal(j.command, 'init');
});

test('043 e2e es: the SessionStart text and the model guard speak Spanish', () => {
  const home = tmp('aipex-3l-home-'); const ws = tmp('aipex-3l-ws-'); fs.mkdirSync(path.join(ws, '.aipe'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'role.mjs'), 'context'], { cwd: ws, env: env(home, { AIPEX_LANG: 'es', AIPEX_SESSION_ID: 'abc' }), encoding: 'utf8' });
  const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  assert.match(ctx, /AIPEx está activo en este workspace/); assert.match(ctx, /Esta sesión no tiene rol registrado/);
  const g = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'guard.mjs')], { cwd: ws, env: env(home, { AIPEX_LANG: 'es' }), encoding: 'utf8', input: JSON.stringify({ tool_name: 'Agent', tool_input: { prompt: 'x' } }) });
  assert.ok(g.stdout === '{}\n' || /sin|modelo/.test(g.stdout), g.stdout);
});

test('043 e2e en and pt are unchanged', () => {
  const home = tmp('aipex-3l-home-'); const ws = tmp('aipex-3l-ws-'); fs.mkdirSync(path.join(ws, '.aipe'));
  assert.match(sh(['status', '--workspace', ws, '--lang', 'en'], home, {}, ws).out, /Next: /);
  const pt = sh(['status', '--workspace', ws, '--lang', 'pt'], home, {}, ws).out;
  assert.match(pt, /Próximo passo: /); assert.doesNotMatch(pt, /Siguiente paso/);
  assert.match(sh(['init'], home, { LANG: 'pt_BR.UTF-8' }, ws).err, /A aprovação precisa de um terminal/);
});
