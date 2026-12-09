// Spec 044 R2/R3: a state file written by a NEWER AIPEx (schema aipex/<name>/2) is refused and never touched.
// Each reader/writer below is given a simulated "version 2" file; the check is the refusal, the exit code (3) and an identical hash.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SchemaNewerError, isNewer, newerIn, schemaVersion, SUPPORTED_SCHEMA, supportedFor } from '../scripts/lib/state-schema.mjs';
import { writeGuarded } from '../scripts/lib/safe-fs.mjs';
import { issueApproval, checkApproval, consumeApproval } from '../scripts/lib/approvals.mjs';
import { maybeHint } from '../scripts/lib/hints-io.mjs';
import { writeNay } from '../scripts/lib/nay-io.mjs';
import { userPath, wsPath, userDir, stateDir } from '../scripts/lib/paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = path.join(ROOT, 'install.mjs');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const v2 = (name, extra = {}) => `${JSON.stringify({ schema: `aipex/${name}/2`, ...extra }, null, 2)}\n`;

function sandbox() {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aipex-down-'));
  const home = path.join(tmp, 'home');
  const ws = path.join(tmp, 'ws');
  fs.mkdirSync(home); fs.mkdirSync(ws);
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(tmp, 'xdg'), AIPEX_HOME: '', AIPEX_LANG: 'en',
    GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', PATH: path.dirname(process.execPath) };
  delete env.AGENTOP_MANAGED_ID;
  const aipex = (args, over = {}) => {
    const r = spawnSync(process.execPath, [INSTALL, ...args], { cwd: ws, env: { ...env, ...over }, encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  fs.mkdirSync(path.join(ws, '.aipe'));
  spawnSync('git', ['init', '-q'], { cwd: ws, env });
  const r = aipex(['--harness', 'codex', '--workspace', ws]);
  assert.equal(r.code, 0, r.out);
  return { tmp, home, ws, env, aipex, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

test('helper: version parsing and detection', () => {
  assert.equal(schemaVersion('aipex/limits-observations/2'), 2);
  assert.equal(schemaVersion('other/1'), null);
  assert.equal(isNewer({ schema: 'aipex/hints/2' }), true);
  assert.equal(isNewer({ schema: 'aipex/hints/1' }), false);
  assert.equal(isNewer([]), false);
  assert.ok(newerIn(`${JSON.stringify({ schema: 'aipex/journal/1' })}\n${JSON.stringify({ schema: 'aipex/journal/2' })}\n`));
  assert.equal(newerIn('not json'), null);
  const e = new SchemaNewerError('x.json');
  assert.match(e.text('en'), /newer AIPEx/);
  assert.match(e.text('pt'), /mais novo/);
  assert.match(e.text('es'), /más nuevo/);
  assert.equal(e.code, 3);
});

// Every state file a writer can touch: the central guard in writeGuarded refuses to replace or append to it.
const FILES = [
  ['user', 'limits', 'limits-observations'], ['user', 'hints', 'hints'], ['user', 'approvals', 'approvals'],
  ['user', 'overrides', 'overrides'], ['user', 'accounts', 'accounts'], ['user', 'catalog', 'catalog'], ['user', 'plans', 'plans'],
  ['user', 'journal', 'journal', true], ['user', 'value', 'value-entry', true], ['user', 'runtimePins', 'runtime-pins'],
  ['ws', 'learned', 'learned-floors'], ['ws', 'journal', 'journal', true], ['ws', 'workspace', 'workspace'], ['ws', 'manifest', 'manifest'],
];
for (const [layer, row, name, jsonl] of FILES) {
  test(`writeGuarded refuses a version-2 ${layer}/${row} and leaves it byte-identical`, () => {
    const { ws, env, cleanup } = sandbox();
    try {
      const file = layer === 'user' ? userPath(env, row) : wsPath(ws, row);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, jsonl ? `${JSON.stringify({ schema: `aipex/${name}/1`, id: 'a' })}\n${JSON.stringify({ schema: `aipex/${name}/2`, id: 'b' })}\n` : v2(name));
      const before = sha(file);
      const roots = [userDir(env), stateDir(ws)];
      assert.throws(() => writeGuarded(file, '{"schema":"x"}\n', roots), (e) => e instanceof SchemaNewerError);
      assert.throws(() => writeGuarded(file, '{"schema":"x"}\n', roots, { append: true }), (e) => e instanceof SchemaNewerError);
      assert.equal(sha(file), before);
    } finally { cleanup(); }
  });
}

test('writeGuarded still writes a version-1 file and a plain file', () => {
  const { ws, env, cleanup } = sandbox();
  try {
    const file = userPath(env, 'limits');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, v2('limits-observations').replace('/2', '/1'));
    writeGuarded(file, '{"schema":"aipex/limits-observations/1","observations":[]}\n', [userDir(env)]);
    writeGuarded(path.join(stateDir(ws), 'notes.txt'), 'hello\n', [stateDir(ws)]);
  } finally { cleanup(); }
});

test('approvals: a version-2 store issues no token, approves nothing, stays intact', () => {
  const { home, env, cleanup } = sandbox();
  try {
    const file = userPath(env, 'approvals');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, v2('approvals', { version: 2, tokens: [] }));
    const before = sha(file);
    const isNewerErr = (e) => e instanceof SchemaNewerError && e.code === 3;
    assert.throws(() => issueApproval('chg-1', { env, terminal: () => () => {} }), isNewerErr);
    assert.throws(() => checkApproval('chg-1', 'tok', { env }), isNewerErr);
    assert.throws(() => consumeApproval('chg-1', 'tok', { env }), isNewerErr);
    assert.equal(sha(file), before);
    assert.ok(home);
  } finally { cleanup(); }
});

// A1: a caller used to read a refusal as "no terminal" or "bad token" (exit 5); the error now reaches the command and ends it with exit 3.
test('approvals v2: pause --dry-run with a terminal ends with SCHEMA_NEWER, not OWNER_ORDER_REQUIRED', async () => {
  const { env, cleanup } = sandbox();
  try {
    const file = userPath(env, 'approvals');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, v2('approvals', { version: 2, tokens: [] }));
    const before = sha(file);
    const { cli } = await import('../scripts/pause.mjs');
    assert.throws(() => cli(['pause', '--dry-run'], { env, log: () => {}, err: () => {}, terminal: () => () => {} }), (e) => e instanceof SchemaNewerError && e.code === 3);
    assert.equal(sha(file), before);
  } finally { cleanup(); }
});

test('approvals v2: the command line exits 3 with a token in hand (check path)', () => {
  const { env, aipex, cleanup } = sandbox();
  try {
    const file = userPath(env, 'approvals');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, v2('approvals', { version: 2, tokens: [] }));
    const before = sha(file);
    const r = aipex(['pause', '--reason', 'x'], { AIPEX_HUMAN_APPROVAL: 'sometoken' });
    assert.equal(r.code, 3, r.out);
    assert.match(r.out, /SCHEMA_NEWER/);
    assert.equal(sha(file), before);
  } finally { cleanup(); }
});

test('hints: a version-2 state shows nothing and is not rewritten', () => {
  const { env, cleanup } = sandbox();
  try {
    const file = userPath(env, 'hints');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, v2('hints', { agentistics: { lastShownAt: '2020-01-01T00:00:00.000Z', lastTextId: null, count: 0 } }));
    const before = sha(file);
    const lines = [];
    const effective = { agentistics: { mode: 'auto' }, hints: { agentistics: true } };
    const shown = maybeHint({ env: { ...env, AIPEX_NOW: '2030-01-01T00:00:00Z' }, effective, tty: true, noProbe: true, detected: false, log: (s) => lines.push(s) });
    assert.equal(shown, false);
    assert.deepEqual(lines, []);
    assert.equal(sha(file), before);
  } finally { cleanup(); }
});

test('nay roster: a version-2 roster is not overwritten', () => {
  const { ws, cleanup } = sandbox();
  try {
    const file = path.join(wsPath(ws, 'nay'), 'roster.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, v2('nay-roster', { updatedAt: 'x' }));
    const before = sha(file);
    assert.throws(() => writeNay({ ws, records: [], live: [], now: Date.now() }), (e) => e instanceof SchemaNewerError);
    assert.equal(sha(file), before);
  } finally { cleanup(); }
});

// The command line: exit code 3, SCHEMA_NEWER in the message in all three languages, file intact.
const CLI = [
  ['limits (reads limits.json)', 'user', 'limits', 'limits-observations', ['limits']],
  ['value list (reads value.jsonl)', 'user', 'value', 'value-entry', ['value', 'list'], true],
  ['config set (appends to the journal)', 'user', 'journal', 'journal', ['config', 'set', 'hints.agentistics', 'false', '--layer', 'user'], true],
  ['handoff show (reads a packet)', 'ws', 'handoffs/h-1.json', 'handoff-packet', ['handoff', 'show', '--id', 'h-1']],
  ['learn status (reads learned.json)', 'ws', 'learned', 'learned-floors', ['learn', 'status']],
];
for (const [label, layer, row, name, args, jsonl] of CLI) {
  test(`CLI refuses a version-2 file: ${label}`, () => {
    const { ws, env, aipex, cleanup } = sandbox();
    try {
      let file;
      if (layer === 'user') file = userPath(env, row);
      else file = row.includes('/') ? path.join(wsPath(ws, 'handoffs'), path.basename(row)) : wsPath(ws, row);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, jsonl ? `${JSON.stringify({ schema: `aipex/${name}/2`, id: 'b' })}\n` : v2(name));
      const before = sha(file);
      for (const [lang, re] of [['en', /newer AIPEX/i], ['pt', /mais (novo|nova)/], ['es', /más (nuevo|nueva)/]]) {
        const r = aipex(args, { AIPEX_LANG: lang });
        assert.equal(r.code, 3, `${lang}: ${r.out}`);
        assert.match(r.out, /SCHEMA_NEWER/);
        assert.match(r.out, re);
      }
      assert.equal(sha(file), before);
    } finally { cleanup(); }
  });
}

// A2: the guard's read must not hang on a FIFO standing where a state file goes (the write replaces it, as before 044).
test('writeGuarded does not hang on a FIFO at the target path', { skip: process.platform === 'win32' }, () => {
  const { ws, cleanup } = sandbox();
  try {
    const file = path.join(stateDir(ws), 'fifo-target.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const mk = spawnSync('mkfifo', [file]);
    assert.equal(mk.status, 0);
    const code = `import { writeGuarded } from ${JSON.stringify(path.join(ROOT, 'scripts/lib/safe-fs.mjs'))}; writeGuarded(${JSON.stringify(file)}, 'ok\\n', [${JSON.stringify(stateDir(ws))}]);`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 8000 });
    assert.equal(r.error, undefined, `timed out (hung on the FIFO)? ${r.error}`);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(file, 'utf8'), 'ok\n');
  } finally { cleanup(); }
});

// N1: one table of supported versions per state file; a name not in it supports 1.
test('SUPPORTED_SCHEMA is the single source of the supported version', () => {
  assert.equal(supportedFor('unknown-file'), 1);
  assert.ok(Object.values(SUPPORTED_SCHEMA).every((n) => Number.isInteger(n) && n >= 1));
  assert.equal(isNewer({ schema: 'aipex/unknown-file/2' }), true);
  SUPPORTED_SCHEMA.hints = 2; // a future release raising one file to /2 changes this table only
  try {
    assert.equal(isNewer({ schema: 'aipex/hints/2' }), false);
    assert.equal(isNewer({ schema: 'aipex/hints/3' }), true);
    assert.equal(isNewer({ schema: 'aipex/limits-observations/2' }), true); // other files unaffected
  } finally { delete SUPPORTED_SCHEMA.hints; }
});

// N4: the JSON error carries each language's own text, not the environment's language three times.
test('handoff --json: SCHEMA_NEWER gives message_en, message_pt and message_es each in its language', () => {
  const { ws, env, aipex, cleanup } = sandbox();
  try {
    const file = path.join(wsPath(ws, 'handoffs'), 'h-1.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, v2('handoff-packet'));
    const r = aipex(['handoff', 'show', '--id', 'h-1', '--json'], { AIPEX_LANG: 'en' });
    assert.equal(r.code, 3, r.out);
    const e = JSON.parse(r.out.slice(r.out.indexOf('{'), r.out.lastIndexOf('}') + 1)).errors[0];
    assert.match(e.message_en, /newer AIPEx/);
    assert.match(e.message_pt, /mais novo/);
    assert.match(e.message_es, /más nuevo/);
    assert.ok(env);
  } finally { cleanup(); }
});
