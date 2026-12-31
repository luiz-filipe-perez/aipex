// Spec 046 F4 part 2: the native hook items go in through the REAL install.mjs (`run`), in a throwaway HOME and workspace, and come out
// byte for byte. Ownership is the stable id in the manifest, never a word in the command text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run, InstallError } from '../install.mjs';
import { applyNativeHooks, hookStatus, hookStatusLines, folderTrust, hookItems } from '../scripts/lib/native-hooks.mjs';
import { ADAPTERS } from '../scripts/lib/harness-adapters.mjs';
import { removeJsonItem } from '../scripts/lib/adapter-files.mjs';
import { cli as doctorCli } from '../scripts/doctor.mjs';
import { WIN, sysPath, skipWin } from './_platform.mjs';
// The runtime path the installer writes carries this tree's own version (a release bump must not break the collision tests).
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const real = (p) => fs.realpathSync(p);
const HOME = real(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-nhi-home-')));
const BIN = real(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-nhi-bin-')));
const gitBin = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
fs.writeFileSync(path.join(BIN, 'git'), `#!/bin/sh\ncase " $* " in *" tag --points-at "*) exit 0;; esac\nexec "${gitBin}" "$@"\n`, { mode: 0o755 });
Object.assign(process.env, { HOME, USERPROFILE: HOME, AIPEX_HOME: path.join(HOME, '.aipex'), PATH: WIN ? sysPath() : BIN, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(HOME, 'gitconfig'), AIPEX_NOW: '2026-12-10T12:00:00Z', AIPEX_LANG: 'en' });
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '');

const made = [];
const ws = ({ aipe = true } = {}) => {
  const d = real(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-nhi-ws-'))); made.push(d);
  if (aipe) fs.mkdirSync(path.join(d, '.aipe'));
  spawnSync('git', ['init', '-q'], { cwd: d });
  return d;
};
process.on('exit', () => { for (const d of [HOME, BIN, ...made]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });
const q = () => { const l = []; return { l, log: (s) => l.push(s) }; };
const args = (d, h, extra = []) => ['--workspace', d, '--harness', h, ...extra];
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
/** Every file and symlink of the workspace (not .git) as relative path -> hash or link target. */
function snap(d) {
  const out = {};
  const walk = (dir) => {
    for (const n of fs.readdirSync(dir).sort()) {
      const f = path.join(dir, n); const rel = path.relative(d, f);
      if (rel === '.git') continue;
      const st = fs.lstatSync(f);
      if (st.isSymbolicLink()) out[rel] = `-> ${fs.readlinkSync(f)}`;
      else if (st.isDirectory()) { out[rel + '/'] = 'dir'; walk(f); } else out[rel] = sha(fs.readFileSync(f));
    }
  };
  walk(d); return out;
}
const read = (d, rel) => fs.readFileSync(path.join(d, rel), 'utf8');
const FILE = { codex: '.codex/hooks.json', gemini: '.gemini/settings.json' };
const fail = (fn) => { try { fn(); } catch (e) { return e; } assert.fail('expected a refusal'); };

test('install writes both hook items per harness, rendered with a shell runtime path; reinstall keeps the bytes; uninstall gives the bytes back', () => {
  for (const h of ['codex', 'gemini']) {
    const d = ws(); const before = snap(d); const { l, log } = q();
    assert.equal(run(args(d, h), log), 0);
    const j = JSON.parse(read(d, FILE[h]));
    const cmds = Object.values(j.hooks).flat().flatMap((x) => x.hooks.map((y) => y.command));
    assert.equal(cmds.length, 2, h);
    for (const c of cmds) { assert.ok(c.includes('${AIPEX_HOME:-$HOME/.aipex}/runtime/'), c); assert.ok(!c.includes('~') && !c.includes('{{'), c); assert.match(c, new RegExp(`${h}-hook\\.mjs" (session-start|pre-tool)$`)); }
    assert.ok(l.some((x) => x.includes('2 native hook(s) written')), h);
    assert.ok(l.some((x) => /never|until|Until/.test(x) && x.includes(h === 'codex' ? 'Codex' : 'Gemini')), 'the manual trust notice is printed');
    const once = snap(d);
    const again = q();
    assert.equal(run(args(d, h), again.log), 0);
    assert.ok(!again.l.some((x) => /native hook\(s\) written/.test(x)) && again.l.some((x) => /native hooks already in place/.test(x)), `${h}: a no-change reinstall does not claim a write`);
    assert.deepEqual(snap(d), once, `${h}: reinstall keeps every byte`);
    assert.equal(run(args(d, h, ['--uninstall']), q().log), 0);
    assert.ok(!fs.existsSync(path.join(d, FILE[h])), `${h}: the file AIPEx created is gone`);
    assert.ok(!fs.existsSync(path.join(d, path.dirname(FILE[h]))), `${h}: and the folder it created`);
    const after = snap(d);
    for (const k of Object.keys(before)) assert.equal(after[k], before[k], `${h}: ${k}`);
  }
});

test('the hook runtime path expands in a shell and reaches the installed script (no tilde inside double quotes)', { skip: skipWin('the command uses POSIX shell expansion; how Windows harness shells read it is not verified') }, () => {
  const d = ws(); run(args(d, 'codex'), q().log);
  const cmd = JSON.parse(read(d, FILE.codex)).hooks.SessionStart[0].hooks[0].command;
  const r = spawnSync('/bin/sh', ['-c', cmd.replace(/^node /, 'test -f ').replace(/ session-start$/, '')], { env: { ...process.env } });
  assert.equal(r.status, 0, 'the script path named in the command exists in the installed runtime');
});

test('a user item and other keys beside ours stay intact; uninstall returns the exact original bytes', () => {
  for (const h of ['codex', 'gemini']) {
    const d = ws(); fs.mkdirSync(path.join(d, path.dirname(FILE[h])), { recursive: true });
    const mine = h === 'codex'
      ? '{\n  "note": "mine",\n  "hooks": {\n    "SessionStart": [\n      {\n        "hooks": [\n          {\n            "type": "command",\n            "command": "echo user-start"\n          }\n        ]\n      }\n    ]\n  }\n}\n'
      : '{\n  "theme": "dark",\n  "hooks": {\n    "BeforeTool": [\n      {\n        "matcher": "x",\n        "hooks": [\n          {\n            "type": "command",\n            "command": "echo user-tool"\n          }\n        ]\n      }\n    ]\n  }\n}\n';
    fs.writeFileSync(path.join(d, FILE[h]), mine);
    const before = snap(d);
    assert.equal(run(args(d, h), q().log), 0);
    const j = JSON.parse(read(d, FILE[h]));
    assert.ok(JSON.stringify(j).includes(h === 'codex' ? 'echo user-start' : 'echo user-tool'), 'the user item is still there');
    assert.equal(j.note ?? j.theme, h === 'codex' ? 'mine' : 'dark');
    assert.equal(run(args(d, h, ['--uninstall']), q().log), 0);
    assert.equal(read(d, FILE[h]), mine, `${h}: the user's bytes are back`);
    const after = snap(d);
    for (const k of Object.keys(before)) assert.equal(after[k], before[k], `${h}: ${k}`);
  }
});

test('a collision refuses before anything is written, and the sentence is true (also when only the SECOND item collides)', () => {
  for (const h of ['codex', 'gemini']) {
    for (const which of [0, 1]) {
      const d = ws(); fs.mkdirSync(path.join(d, path.dirname(FILE[h])), { recursive: true });
      const item = hookItems(h, `${'${AIPEX_HOME:-$HOME/.aipex}'}/runtime/${VERSION}`)[which];
      const doc = { hooks: { [item.at[1]]: [item.item] } };
      fs.writeFileSync(path.join(d, FILE[h]), JSON.stringify(doc, null, 2) + '\n');
      const before = snap(d); const { l, log } = q();
      const e = fail(() => run(args(d, h), log));
      assert.ok(e instanceof InstallError, String(e));
      assert.match(e.message, /Nothing was written/);
      assert.deepEqual(snap(d), before, `${h}/${which}: the tree is byte-identical, Markdown block and role files included`);
      assert.ok(!fs.existsSync(path.join(HOME, '.aipex', 'runtime', VERSION, 'never')), 'sanity');
    }
  }
});

test('a symlinked .codex or .gemini: install refuses and writes nothing through it; with no record, uninstall leaves it alone; with a record, uninstall refuses', () => {
  for (const h of ['codex', 'gemini']) {
    const dir = path.dirname(FILE[h]);
    // install over a link
    const d = ws(); const out = real(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-nhi-out-'))); made.push(out);
    fs.writeFileSync(path.join(out, 'keep.txt'), 'x'); fs.symlinkSync(out, path.join(d, dir));
    const before = snap(d); const outBefore = snap(out);
    const e = fail(() => run(args(d, h), q().log));
    assert.ok(e instanceof InstallError); assert.match(e.message, /Nothing was written/);
    assert.deepEqual(snap(d), before); assert.deepEqual(snap(out), outBefore);
    // uninstall with no record: not ours, so untouched, and no refusal either
    assert.equal(run(args(d, h, ['--uninstall']), q().log), 0);
    assert.deepEqual(snap(d), before); assert.deepEqual(snap(out), outBefore);
    // a record exists (installed normally), then the folder is swapped for a link
    const d2 = ws(); run(args(d2, h), q().log);
    const moved = real(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-nhi-mv-'))); made.push(moved);
    fs.rmSync(moved, { recursive: true }); fs.renameSync(path.join(d2, dir), moved); fs.symlinkSync(moved, path.join(d2, dir));
    const b2 = snap(d2); const m2 = snap(moved);
    const e2 = fail(() => run(args(d2, h, ['--uninstall']), q().log));
    assert.ok(e2 instanceof InstallError);
    assert.deepEqual(snap(d2), b2); assert.deepEqual(snap(moved), m2, 'nothing was removed through the link');
  }
});

test('both harnesses together and separately: each uninstall removes only its own file', () => {
  const d = ws(); const empty = snap(d);
  assert.equal(run(args(d, 'codex,gemini'), q().log), 0);
  assert.ok(fs.existsSync(path.join(d, FILE.codex)) && fs.existsSync(path.join(d, FILE.gemini)));
  assert.equal(run(args(d, 'codex', ['--uninstall']), q().log), 0);
  assert.ok(!fs.existsSync(path.join(d, FILE.codex)) && fs.existsSync(path.join(d, FILE.gemini)), 'gemini hooks stay');
  assert.equal(run(args(d, 'gemini', ['--uninstall']), q().log), 0);
  const after = snap(d); for (const k of Object.keys(empty)) assert.equal(after[k], empty[k], k);
  assert.ok(!fs.existsSync(path.join(d, '.codex')) && !fs.existsSync(path.join(d, '.gemini')));
  assert.equal(run(args(d, 'gemini'), q().log), 0); assert.equal(run(args(d, 'codex'), q().log), 0);
  assert.equal(run(args(d, 'codex,gemini', ['--uninstall']), q().log), 0);
  assert.ok(!fs.existsSync(path.join(d, '.codex')) && !fs.existsSync(path.join(d, '.gemini')));
});

test('a plain folder without .aipe gets no hooks (the Markdown block only); dry-run writes nothing', () => {
  const d = ws({ aipe: false }); const before = snap(d);
  assert.equal(run(args(d, 'codex'), q().log), 0);
  assert.ok(!fs.existsSync(path.join(d, '.codex')));
  const d2 = ws(); const b2 = snap(d2);
  assert.equal(run(args(d2, 'codex,gemini', ['--dry-run']), q().log), 0);
  assert.deepEqual(snap(d2), b2);
  assert.notDeepEqual(snap(d), before);
});

test('ownership is the stable id, not the text: a runtime path with no "aipex" in it installs, reinstalls and uninstalls', () => {
  for (const h of ['codex', 'gemini']) {
    const d = ws(); const rt = '/opt/rt/9.9.9';
    // The workspace needs its state folder for the manifest; the helper is the same one install.mjs calls.
    const start = snap(d);
    const r = applyNativeHooks(d, h, { runtime: rt });
    assert.ok(r.changed === 2);
    const text = read(d, FILE[h]);
    if (h === 'codex') assert.ok(!/aipex/i.test(text), 'the codex item carries no "aipex" word at all');
    const once = snap(d);
    assert.equal(applyNativeHooks(d, h, { runtime: rt }).changed, 0, 'same bytes, no change');
    assert.deepEqual(snap(d), once);
    // The user edits one of our commands: it is no longer ours to remove, and the uninstall says so and removes nothing.
    const edited = text.replace('session-start', 'session-start --my-flag');
    fs.writeFileSync(path.join(d, FILE[h]), edited);
    const e = fail(() => applyNativeHooks(d, h, { uninstall: true, runtime: rt }));
    assert.equal(e.kind, 'edited'); assert.match(e.messages.en, /nothing was removed/i);
    assert.equal(read(d, FILE[h]), edited, 'the half-done uninstall wrote nothing');
    fs.writeFileSync(path.join(d, FILE[h]), text);
    assert.equal(applyNativeHooks(d, h, { uninstall: true, runtime: rt }).changed, 2);
    const after = snap(d); for (const k of Object.keys(start)) assert.equal(after[k], start[k], k);
    assert.ok(!fs.existsSync(path.join(d, path.dirname(FILE[h]))));
  }
});

test('the item the user still has but AIPEx never installed is never removed (no record: removeJsonItem does nothing)', () => {
  const d = ws(); fs.mkdirSync(path.join(d, '.codex'));
  const item = hookItems('codex', '/opt/rt/1')[0];
  const doc = JSON.stringify({ hooks: { [item.at[1]]: [item.item] } }, null, 2) + '\n';
  fs.writeFileSync(path.join(d, FILE.codex), doc);
  assert.equal(removeJsonItem(d, FILE.codex, { id: item.id }).changed, false);
  assert.equal(applyNativeHooks(d, 'codex', { uninstall: true, runtime: '/opt/rt/1' }).changed, 0);
  assert.equal(read(d, FILE.codex), doc);
});

test('the shipped flags: Gemini sessionStart is proven by a real fired hook; preToolHook is off for both (no real BeforeTool/PreToolUse firing without a model)', () => {
  assert.equal(ADAPTERS.gemini.sessionStart, true); assert.equal(ADAPTERS.codex.sessionStart, false);
  assert.equal(ADAPTERS.gemini.preToolHook, false); assert.equal(ADAPTERS.codex.preToolHook, false);
});

test('status of installed hooks: one line per harness, trust read from the harness trust file, proof live or not, in en/pt/es', () => {
  const d = ws(); const env = { HOME: path.join(HOME, 'h2') };
  fs.mkdirSync(path.join(env.HOME, '.gemini'), { recursive: true }); fs.mkdirSync(path.join(env.HOME, '.codex'), { recursive: true });
  assert.deepEqual(hookStatus(d, env), [], 'nothing installed, nothing reported');
  run(args(d, 'codex,gemini'), q().log);
  let s = hookStatus(d, env);
  assert.deepEqual(s.map((x) => [x.harness, x.trust, x.sessionStart, x.preTool]), [['codex', 'not-trusted', 'not-proven', 'not-proven'], ['gemini', 'not-trusted', 'live', 'not-proven']]);
  fs.writeFileSync(path.join(env.HOME, '.gemini', 'trustedFolders.json'), JSON.stringify({ [d]: 'TRUST_FOLDER' }));
  fs.writeFileSync(path.join(env.HOME, '.codex', 'config.toml'), `[projects.'${d}']\ntrust_level = "trusted"\n`);
  s = hookStatus(d, env);
  assert.deepEqual(s.map((x) => x.trust), ['trusted', 'trusted']);
  assert.match(hookStatusLines(s, 'en')[0], /^codex: native hooks installed, not proven live; folder trusted; Codex still asks you to review each hook\.$/);
  assert.match(hookStatusLines(s, 'en')[1], /^gemini: native hooks installed, session start proven live, shell guard not proven live; folder trusted\.$/);
  assert.match(hookStatusLines(s, 'pt')[0], /hooks nativos instalados, não provados ao vivo/);
  assert.match(hookStatusLines(s, 'es')[1], /inicio de sesión probado en vivo/);
  // an invalid or absent trust file is "not trusted"/"unknown", never a crash and never a write
  fs.writeFileSync(path.join(env.HOME, '.gemini', 'trustedFolders.json'), '{ nope');
  assert.equal(folderTrust('gemini', d, env.HOME), 'unknown');
  fs.writeFileSync(path.join(env.HOME, '.gemini', 'trustedFolders.json'), JSON.stringify({ [d]: 'DO_NOT_TRUST', [path.dirname(d)]: 'TRUST_FOLDER' }));
  assert.equal(folderTrust('gemini', d, env.HOME), 'not-trusted', 'the closest rule wins');
});

test('doctor reports the hook line (info, exit unchanged) and never writes', () => {
  const d = ws(); run(args(d, 'gemini'), q().log);
  const before = snap(d); const l = [];
  const code = doctorCli(['--lang', 'en'], { log: (s) => l.push(s), err: () => {}, env: { ...process.env, AIPEX_WORKSPACE: d } });
  assert.ok(l.some((x) => /NATIVE_HOOKS/.test(x) && /gemini: native hooks installed/.test(x)), l.join('\n'));
  assert.ok(code === 0 || code === 4);
  assert.deepEqual(snap(d), before);
});

test('status prints one hooks line per installed harness and carries nativeHooks in the JSON; nothing is written', async () => {
  const { cli: statusCli } = await import('../scripts/status.mjs');
  const d = ws(); run(args(d, 'codex'), q().log);
  const before = snap(d); const out = [];
  await statusCli(['--no-probe', '--lang', 'en'], { log: (s) => out.push(s), env: { ...process.env, AIPEX_WORKSPACE: d } });
  assert.ok(out.some((x) => /^Hooks: codex: native hooks installed, not proven live; folder not trusted; Codex still asks/.test(x)), out.join('\n'));
  const js = []; await statusCli(['--no-probe', '--json'], { log: (s) => js.push(s), env: { ...process.env, AIPEX_WORKSPACE: d } });
  assert.deepEqual(JSON.parse(js.join('\n')).data.nativeHooks.map((x) => x.harness), ['codex']);
  assert.deepEqual(snap(d), before);
});

test('trust file that is unreadable or a folder is "unknown", only a missing file is "not-trusted" (P3: a FIFO never hangs)', () => {
  const d = ws();
  for (const [h, rel] of [['gemini', '.gemini/trustedFolders.json'], ['codex', '.codex/config.toml']]) {
    const home = real(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-nhi-th-'))); made.push(home);
    const f = path.join(home, rel); fs.mkdirSync(path.dirname(f), { recursive: true });
    assert.equal(folderTrust(h, d, home), 'not-trusted', `${h}: ENOENT`);
    fs.mkdirSync(f); assert.equal(folderTrust(h, d, home), 'unknown', `${h}: a folder`); fs.rmdirSync(f);
    const mk = spawnSync('mkfifo', [f]);
    if (mk.status === 0) { assert.equal(folderTrust(h, d, home), 'unknown', `${h}: a FIFO`); fs.unlinkSync(f); }
    if (process.getuid && process.getuid() !== 0) { fs.writeFileSync(f, '{}', { mode: 0o000 }); assert.equal(folderTrust(h, d, home), 'unknown', `${h}: EACCES`); fs.rmSync(f); }
  }
});

test('Gemini with security.folderTrust.enabled=false trusts every folder (0.65.0); malformed settings fall back to the default (on)', () => {
  const d = ws(); const home = real(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-nhi-th-'))); made.push(home);
  fs.mkdirSync(path.join(home, '.gemini'));
  const set = path.join(home, '.gemini', 'settings.json');
  fs.writeFileSync(set, JSON.stringify({ security: { folderTrust: { enabled: false } } }));
  assert.equal(folderTrust('gemini', d, home), 'trusted');
  fs.writeFileSync(set, JSON.stringify({ security: { folderTrust: { enabled: true } } }));
  assert.equal(folderTrust('gemini', d, home), 'not-trusted');
  fs.writeFileSync(set, '{ nope');
  assert.equal(folderTrust('gemini', d, home), 'not-trusted');
});

test('P2: with codex,gemini and a collision only on gemini, NOTHING is written for either harness (the check pass covers the hooks)', () => {
  const d = ws(); fs.mkdirSync(path.join(d, '.gemini'));
  const item = hookItems('gemini', `${'${AIPEX_HOME:-$HOME/.aipex}'}/runtime/${VERSION}`)[0];
  fs.writeFileSync(path.join(d, FILE.gemini), JSON.stringify({ hooks: { [item.at[1]]: [item.item] } }, null, 2) + '\n');
  const before = snap(d);
  const e = fail(() => run(['--workspace', d, '--harness', 'codex,gemini'], q().log));
  assert.ok(e instanceof InstallError); assert.match(e.message, /Nothing was written/);
  assert.ok(!fs.existsSync(path.join(d, FILE.codex)), 'codex hooks.json was not written');
  assert.deepEqual(snap(d), before);
});
