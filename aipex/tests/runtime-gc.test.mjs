// Spec 025 `aipex runtime gc` tests (G1 to G15). Isolated temp HOME, AIPEX_HOME, and workspaces; sentinel file outside runtime base.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cli as gcCli } from '../scripts/runtime-gc.mjs';
import { cli as doctorCli } from '../scripts/doctor.mjs';
import { run as installRun } from '../install.mjs';
import { userDir, userPath, runtimeDir, legacyUserDir } from '../scripts/lib/paths.mjs';
import { writeGuarded } from '../scripts/lib/safe-fs.mjs';
import { readPins, writePins, PIN_SCHEMA } from '../scripts/lib/runtime-pins.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG_VER = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

function setupWorld() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-gc-'));
  const home = path.join(base, 'home');
  const aipexHome = path.join(base, 'aipex-home');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(aipexHome, { recursive: true });
  const sentinel = path.join(aipexHome, 'config.json');
  writeGuarded(sentinel, JSON.stringify({ sentinel: true }) + '\n', [aipexHome]);
  const env = { ...process.env, HOME: home, AIPEX_HOME: aipexHome, AIPEX_LANG: 'en' };
  return { base, home, aipexHome, sentinel, env, checkSentinel: () => assert.equal(JSON.parse(fs.readFileSync(sentinel, 'utf8')).sentinel, true) };
}

function makeRuntime(env, ver, { files = ['scripts/a.mjs', 'method/b.md'], unlisted = [], badManifest = false, noManifest = false } = {}) {
  const dir = runtimeDir(env, ver);
  const manifestEntries = [];
  for (const rel of files) {
    const f = path.join(dir, rel);
    writeGuarded(f, `// ${ver} ${rel}\n`, [userDir(env)]);
    manifestEntries.push({ path: rel, kind: 'runtime', sha256: 'abc' });
  }
  for (const rel of unlisted) {
    writeGuarded(path.join(dir, rel), `unlisted ${rel}\n`, [userDir(env)]);
  }
  if (badManifest) {
    writeGuarded(path.join(dir, 'manifest.json'), '{not-json', [userDir(env)]);
  } else if (!noManifest) {
    writeGuarded(path.join(dir, 'manifest.json'), JSON.stringify({ schema: 'aipex/manifest/1', version: ver, files: manifestEntries }), [userDir(env)]);
  }
  return dir;
}

function runGc(argv, env, opts = {}) {
  const out = [];
  const err = [];
  const code = gcCli(argv, { log: (s) => out.push(String(s)), err: (s) => err.push(String(s)), env, ...opts });
  const text = out.join('\n');
  let json = null;
  if (argv.includes('--json') && text.trim()) json = JSON.parse(text);
  return { code, out, err, text, json };
}

test('G1: dry run by default removes nothing and first line says dry run (en and pt)', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.1.0');
  makeRuntime(w.env, '0.2.0');
  makeRuntime(w.env, '0.3.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [], '0.2.0': [], '0.3.0': [] }, guard: [] });

  const en = runGc(['--keep', '1', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(en.code, 0);
  assert.equal(en.json.ok, true);
  assert.equal(en.json.command, 'runtime gc');
  assert.equal(en.json.data.dryRun, true);
  assert.deepEqual(en.json.data.candidates.map((c) => c.version), ['0.2.0', '0.1.0']);
  assert.equal(en.json.data.removed.length, 0);
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.1.0')));

  const humanEn = runGc(['--keep', '1'], w.env, { runningVersion: '0.9.0' });
  assert.equal(humanEn.code, 0);
  assert.match(humanEn.out[0], /dry run/i);

  const humanPt = runGc(['--keep', '1', '--lang', 'pt'], w.env, { runningVersion: '0.9.0' });
  assert.equal(humanPt.code, 0);
  assert.match(humanPt.out[0], /simula/i);
  w.checkSentinel();
});

test('G2: running version is never a candidate even with --keep 1 and newer version present', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.1.0');
  makeRuntime(w.env, '0.5.0');
  makeRuntime(w.env, '0.9.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [], '0.5.0': [], '0.9.0': [] }, guard: [] });

  const r = runGc(['--keep', '1', '--yes', '--json'], w.env, { runningVersion: '0.1.0' });
  assert.equal(r.code, 0);
  assert.ok(r.json.data.kept.some((k) => k.version === '0.1.0' && k.reason === 'RUNNING_VERSION'));
  assert.deepEqual(r.json.data.removed.map((x) => x.version), ['0.5.0']);
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.1.0')));
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.9.0')));
  assert.ok(!fs.existsSync(runtimeDir(w.env, '0.5.0')));
  w.checkSentinel();
});

test('G3: non-empty pin list protects version; moving pin to newer version makes old a candidate', () => {
  const w = setupWorld();
  const ws = path.join(w.base, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  makeRuntime(w.env, '0.1.0');
  makeRuntime(w.env, '0.2.0');
  makeRuntime(w.env, '0.3.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [fs.realpathSync(ws)], '0.2.0': [], '0.3.0': [] }, guard: [] });

  const r1 = runGc(['--keep', '1', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.ok(r1.json.data.kept.some((k) => k.version === '0.1.0' && k.reason === 'PINNED'));
  assert.ok(!r1.json.data.candidates.some((c) => c.version === '0.1.0'));

  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [], '0.2.0': [], '0.3.0': [fs.realpathSync(ws)] }, guard: [] });
  const r2 = runGc(['--keep', '1', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.deepEqual(r2.json.data.candidates.map((c) => c.version), ['0.1.0']);
  w.checkSentinel();
});

test('G4: missing or malformed manifest is kept and reported RUNTIME_GC_NO_MANIFEST', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.1.0', { noManifest: true });
  makeRuntime(w.env, '0.2.0', { badManifest: true });
  makeRuntime(w.env, '0.3.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [], '0.2.0': [], '0.3.0': [] }, guard: [] });

  const r = runGc(['--keep', '1', '--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r.code, 0);
  assert.ok(r.json.data.kept.some((k) => k.version === '0.1.0' && k.reason === 'RUNTIME_GC_NO_MANIFEST'));
  assert.ok(r.json.data.kept.some((k) => k.version === '0.2.0' && k.reason === 'RUNTIME_GC_NO_MANIFEST'));
  assert.equal(r.json.data.removed.length, 0);
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.1.0')));
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.2.0')));
  w.checkSentinel();
});

test('G5: --keep N orders by semver (0.10.0 is newer than 0.9.0)', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.2.0');
  makeRuntime(w.env, '0.9.0');
  makeRuntime(w.env, '0.10.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.2.0': [], '0.9.0': [], '0.10.0': [] }, guard: [] });

  const r = runGc(['--keep', '2', '--yes', '--json'], w.env, { runningVersion: '9.9.9' });
  assert.equal(r.code, 0);
  assert.deepEqual(r.json.data.removed.map((x) => x.version), ['0.2.0']);
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.9.0')));
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.10.0')));
  assert.ok(!fs.existsSync(runtimeDir(w.env, '0.2.0')));
  w.checkSentinel();
});

test('G6: unreadable pin file exits 1; malformed exits 3; newer schema exits 8; nothing removed', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.1.0');
  const pinFile = userPath(w.env, 'runtimePins');

  // Unreadable (directory at pinFile path)
  fs.mkdirSync(pinFile, { recursive: true });
  const r1 = runGc(['--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r1.code, 1);
  assert.equal(r1.json.ok, false);
  fs.rmSync(pinFile, { recursive: true, force: true });

  // Malformed JSON
  writeGuarded(pinFile, '{bad json', [w.aipexHome]);
  const r3 = runGc(['--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r3.code, 3);
  assert.equal(r3.json.ok, false);

  // Newer schema -> exit 8
  writeGuarded(pinFile, JSON.stringify({ schema: 'aipex/runtime-pins/2', pins: {}, guard: [] }), [w.aipexHome]);
  const r8 = runGc(['--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r8.code, 8);
  assert.equal(r8.json.errors[0].id, 'SCHEMA_NEWER');
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.1.0')));
  w.checkSentinel();
});

test('G7: stale pin protects version and appears in stale; --forget <path> --yes drops it', () => {
  const w = setupWorld();
  const gone = path.join(w.base, 'missing-parent', 'gone-ws');
  makeRuntime(w.env, '0.1.0');
  makeRuntime(w.env, '0.2.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [gone], '0.2.0': [] }, guard: [] });

  const r1 = runGc(['--keep', '1', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r1.code, 0);
  assert.deepEqual(r1.json.data.stale, [{ version: '0.1.0', path: gone, reason: 'STALE_PIN' }]);
  assert.equal(r1.json.data.candidates.length, 0);

  // Dry run with --forget previews without writing
  const rDry = runGc(['--keep', '1', '--forget', gone, '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(rDry.json.data.forgotten.length, 1);
  assert.equal(readPins(w.env).data.pins['0.1.0'].length, 1);

  // With --yes, drops pin and removes 0.1.0
  const rYes = runGc(['--keep', '1', '--forget', gone, '--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(rYes.code, 0);
  assert.equal(rYes.json.data.forgotten.length, 1);
  assert.deepEqual(rYes.json.data.removed.map((x) => x.version), ['0.1.0']);
  assert.ok(!fs.existsSync(runtimeDir(w.env, '0.1.0')));
  w.checkSentinel();
});

test('G8: symlinked version, runtime/, or userDir is refused and target untouched', () => {
  const w = setupWorld();
  const realTarget = path.join(w.base, 'real-target');
  fs.mkdirSync(realTarget, { recursive: true });
  writeGuarded(path.join(realTarget, 'keep.txt'), 'safe\n', [w.base]);
  writeGuarded(path.join(realTarget, 'manifest.json'), JSON.stringify({ schema: 'aipex/manifest/1', files: [{ path: 'keep.txt' }] }), [w.base]);

  // Symlinked version folder
  const rBase = userPath(w.env, 'runtime');
  fs.mkdirSync(rBase, { recursive: true });
  fs.symlinkSync(realTarget, path.join(rBase, '0.1.0'));
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [] }, guard: [] });

  const r1 = runGc(['--keep', '1', '--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r1.code, 0);
  assert.ok(r1.json.data.skipped.some((s) => s.version === '0.1.0' && s.reason === 'SYMLINK_REFUSED'));
  assert.ok(fs.existsSync(path.join(realTarget, 'keep.txt')));

  // Symlinked runtime/ folder
  const w2 = setupWorld();
  const realRuntime = path.join(w2.base, 'real-runtime');
  fs.mkdirSync(path.join(realRuntime, '0.1.0'), { recursive: true });
  writeGuarded(path.join(realRuntime, '0.1.0', 'keep.txt'), 'safe\n', [w2.base]);
  writeGuarded(path.join(realRuntime, '0.1.0', 'manifest.json'), JSON.stringify({ schema: 'aipex/manifest/1', files: [{ path: 'keep.txt' }] }), [w2.base]);
  fs.symlinkSync(realRuntime, userPath(w2.env, 'runtime'));
  writePins(w2.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [] }, guard: [] });

  const r2 = runGc(['--keep', '1', '--yes', '--json'], w2.env, { runningVersion: '0.9.0' });
  assert.equal(r2.code, 0);
  assert.ok(r2.json.data.skipped.some((s) => s.version === '0.1.0' && s.reason === 'SYMLINK_REFUSED'));
  assert.ok(fs.existsSync(path.join(realRuntime, '0.1.0', 'keep.txt')));

  // Symlinked userDir (AIPEX_HOME)
  const w3 = setupWorld();
  const realUser = path.join(w3.base, 'real-user');
  fs.mkdirSync(path.join(realUser, 'runtime', '0.1.0'), { recursive: true });
  fs.mkdirSync(path.join(realUser, 'state'), { recursive: true });
  writeGuarded(path.join(realUser, 'layout.json'), JSON.stringify({ schema: 'aipex/layout/1', layout: 1 }), [w3.base]);
  writeGuarded(path.join(realUser, 'state', 'runtime-pins.json'), JSON.stringify({ schema: PIN_SCHEMA, pins: { '0.1.0': [] }, guard: [] }), [w3.base]);
  writeGuarded(path.join(realUser, 'runtime', '0.1.0', 'keep.txt'), 'safe\n', [w3.base]);
  writeGuarded(path.join(realUser, 'runtime', '0.1.0', 'manifest.json'), JSON.stringify({ schema: 'aipex/manifest/1', files: [{ path: 'keep.txt' }] }), [w3.base]);
  fs.rmSync(w3.env.AIPEX_HOME, { recursive: true, force: true });
  fs.symlinkSync(realUser, w3.env.AIPEX_HOME);

  const r3 = runGc(['--keep', '1', '--yes', '--json'], w3.env, { runningVersion: '0.9.0' });
  assert.equal(r3.code, 0);
  assert.ok(r3.json.data.skipped.some((s) => s.version === '0.1.0' && s.reason === 'SYMLINK_REFUSED'));
  assert.ok(fs.existsSync(path.join(realUser, 'runtime', '0.1.0', 'keep.txt')));
  w.checkSentinel();
});

test('G9: unlisted files in a candidate version folder are not removed and folder stays', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.1.0', { files: ['scripts/a.mjs'], unlisted: ['extra.txt'] });
  makeRuntime(w.env, '0.2.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [], '0.2.0': [] }, guard: [] });

  const r = runGc(['--keep', '1', '--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r.code, 0);
  assert.ok(!fs.existsSync(path.join(runtimeDir(w.env, '0.1.0'), 'scripts', 'a.mjs')));
  assert.ok(fs.existsSync(path.join(runtimeDir(w.env, '0.1.0'), 'extra.txt')));
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.1.0')));
  assert.ok(r.json.data.skipped.some((s) => s.version === '0.1.0' && s.reason === 'UNLISTED_FILES_REMAIN'));
  w.checkSentinel();
});

test('G10: install pins plain folder without .aipe/, dry-run writes no pin or guard, uninstall removes pin', () => {
  const w = setupWorld();
  const plainWs = path.join(w.base, 'plain-ws');
  fs.mkdirSync(plainWs, { recursive: true });

  // Dry-run install writes no pin
  const dry = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', plainWs, '--dry-run'], { env: w.env, encoding: 'utf8' });
  assert.equal(dry.status, 0);
  assert.equal(readPins(w.env).present, false);

  // Real install on plain folder (no .aipe/) pins PKG_VER
  const inst = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', plainWs], { env: w.env, encoding: 'utf8' });
  assert.equal(inst.status, 0);
  const pinsAfter = readPins(w.env).data;
  assert.deepEqual(pinsAfter.pins[PKG_VER], [fs.realpathSync(plainWs)]);

  // Simulate another workspace pinning PKG_VER, then uninstall plainWs -> runtime stays because other pin remains (n6)
  const otherWs = path.join(w.base, 'other-ws');
  fs.mkdirSync(otherWs, { recursive: true });
  spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', otherWs], { env: w.env, encoding: 'utf8' });
  const un1 = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', plainWs, '--uninstall'], { env: w.env, encoding: 'utf8' });
  assert.equal(un1.status, 0);
  assert.ok(fs.existsSync(runtimeDir(w.env, PKG_VER)));
  assert.deepEqual(readPins(w.env).data.pins[PKG_VER], [fs.realpathSync(otherWs)]);

  // Uninstall last workspace -> pin empty and runtime removed
  const un2 = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', otherWs, '--uninstall'], { env: w.env, encoding: 'utf8' });
  assert.equal(un2.status, 0);
  assert.deepEqual(readPins(w.env).data.pins[PKG_VER], []);
  assert.ok(!fs.existsSync(runtimeDir(w.env, PKG_VER)));

  // Global core.hooksPath: dry-run writes no guard, real install writes guard (n8)
  const gitWs = path.join(w.base, 'git-ws');
  fs.mkdirSync(gitWs, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: gitWs, env: w.env });
  const globalCfg = path.join(w.base, 'gitconfig');
  writeGuarded(globalCfg, '[core]\n\thooksPath = /tmp/global-hooks\n', [w.base]);
  const gitEnv = { ...w.env, GIT_CONFIG_GLOBAL: globalCfg };
  spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', gitWs, '--dry-run'], { env: gitEnv, encoding: 'utf8' });
  assert.deepEqual(readPins(gitEnv).data.guard, []);
  spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', gitWs], { env: gitEnv, encoding: 'utf8' });
  assert.ok(readPins(gitEnv).data.guard.includes(PKG_VER));
  w.checkSentinel();
});

test('G11: aipex doctor reports RUNTIME_OLD as info only and removes nothing', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.0.1');
  makeRuntime(w.env, '0.7.0');
  makeRuntime(w.env, '0.8.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.0.1': [], '0.7.0': [], '0.8.0': [] }, guard: [] });

  const out = [];
  const code = doctorCli(['--json'], { log: (s) => out.push(s), err: () => {}, env: w.env });
  assert.equal(code, 0);
  const j = JSON.parse(out.join('\n'));
  const f = j.data.findings.find((x) => x.id === 'RUNTIME_OLD');
  assert.ok(f);
  assert.equal(f.severity, 'info');
  assert.equal(f.count, 1);
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.0.1')));
  w.checkSentinel();
});

test('G12: with --yes, unprotected candidate is removed and listed in data.removed', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.1.0');
  makeRuntime(w.env, '0.2.0');
  makeRuntime(w.env, '0.3.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [], '0.2.0': [], '0.3.0': [] }, guard: [] });

  const r = runGc(['--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r.code, 0);
  assert.equal(r.json.data.dryRun, false);
  assert.deepEqual(r.json.data.removed, [{ version: '0.1.0', reason: 'REMOVED' }]);
  assert.ok(!fs.existsSync(runtimeDir(w.env, '0.1.0')));
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.2.0')));
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.3.0')));
  w.checkSentinel();
});

test('G13: version absent from pin file is kept and reported unknown', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.0.1');
  makeRuntime(w.env, '0.2.0');
  makeRuntime(w.env, '0.3.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.2.0': [], '0.3.0': [] }, guard: [] });

  const r = runGc(['--keep', '1', '--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r.code, 0);
  assert.deepEqual(r.json.data.unknown, [{ version: '0.0.1', reason: 'UNKNOWN_VERSION' }]);
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.0.1')));
  w.checkSentinel();
});

test('G14: version in guard is kept until --forget-guard <version> --yes', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.1.0');
  makeRuntime(w.env, '0.2.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [], '0.2.0': [] }, guard: ['0.1.0'] });

  const r1 = runGc(['--keep', '1', '--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r1.code, 0);
  assert.ok(r1.json.data.kept.some((k) => k.version === '0.1.0' && k.reason === 'GUARD_LINE_PRINTED'));
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.1.0')));

  const r2 = runGc(['--keep', '1', '--forget-guard', '0.1.0', '--yes', '--json'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r2.code, 0);
  assert.deepEqual(r2.json.data.removed.map((x) => x.version), ['0.1.0']);
  assert.ok(!fs.existsSync(runtimeDir(w.env, '0.1.0')));
  w.checkSentinel();
});

test('G15: pin file change mid-run stops with exit 9 and leaves that candidate on disk', () => {
  const w = setupWorld();
  makeRuntime(w.env, '0.1.0');
  makeRuntime(w.env, '0.2.0');
  makeRuntime(w.env, '0.3.0');
  writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': [], '0.2.0': [], '0.3.0': [] }, guard: [] });

  const r = runGc(['--keep', '1', '--yes', '--json'], w.env, {
    runningVersion: '0.9.0',
    beforeRemove: (ver) => {
      if (ver === '0.1.0') {
        writePins(w.env, { schema: PIN_SCHEMA, pins: { '0.1.0': ['/tmp/new-ws'], '0.2.0': [], '0.3.0': [] }, guard: [] });
      }
    },
  });
  assert.equal(r.code, 9);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.errors[0].id, 'PIN_FILE_CHANGED');
  assert.ok(fs.existsSync(runtimeDir(w.env, '0.1.0')));
  assert.ok(!fs.existsSync(runtimeDir(w.env, '0.2.0')));
  w.checkSentinel();
});

test('usage errors: bad --keep or unknown flag exits 2 with 012 envelope on --json', () => {
  const w = setupWorld();
  for (const argv of [['--keep', '0', '--json'], ['--keep', 'abc', '--json'], ['--unknown', '--json']]) {
    const r = runGc(argv, w.env);
    assert.equal(r.code, 2);
    assert.equal(r.json.ok, false);
    assert.equal(r.json.errors[0].id, 'USAGE');
  }
});

test('G16: with a legacy user dir and no layout, gc stops with exit 8 and names `--layer user` (QA-UX-r2 N3)', () => {
  const w = setupWorld();
  fs.mkdirSync(legacyUserDir(w.env), { recursive: true });
  const r = runGc(['--keep', '1'], w.env, { runningVersion: '0.9.0' });
  assert.equal(r.code, 8);
  assert.match(r.err.join('\n'), /aipex migrate --layer user/);
});
