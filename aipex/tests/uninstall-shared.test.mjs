// PARITY-F5 round 3: `aipex --uninstall --harness X` removes only what is X's. The shared pieces (the `aipex` command, the runtime and the
// pre-commit guard) stay while another harness here still uses them. Every step runs through the REAL shim on PATH, as a person would.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { integrationCheck } from '../scripts/lib/integration-check.mjs';
import { cli as doctorCli } from '../scripts/doctor.mjs';
import { skipWin } from './_platform.mjs';
const WHY_SHIM = 'Windows has no aipex shim (the installer says so): the person runs node install.mjs';

const INSTALL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'install.mjs');
const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

function world() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-un-')));
  made.push(base);
  const home = path.join(base, 'h'); const ws = path.join(base, 'proj');
  fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.aipe'), { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: ws });
  const env = { PATH: `${path.join(home, '.local', 'bin')}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, AIPEX_HOME: path.join(home, '.aipex'), AIPEX_LANG: 'en', LANG: 'en_US.UTF-8', GIT_CONFIG_NOSYSTEM: '1' };
  const sh = (cmd) => spawnSync('sh', ['-c', cmd], { cwd: ws, env, encoding: 'utf8' });
  return { base, home, ws, env, sh, shim: path.join(home, '.local', 'bin', 'aipex'), rt: path.join(home, '.aipex', 'runtime'), pre: path.join(ws, '.git', 'hooks', 'pre-commit') };
}
const first = (w, h) => { const r = spawnSync(process.execPath, [INSTALL, '--install', '--harness', h, '--workspace', w.ws], { cwd: w.ws, env: w.env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stdout + r.stderr); };
const rep = (w, h) => integrationCheck({ ws: w.ws, env: w.env, git: false }).harnesses[h];
const guard = (w) => fs.existsSync(w.pre) && fs.readFileSync(w.pre, 'utf8').includes('aipex');
const jf = (w, rel) => path.join(w.ws, rel);

test('(a) codex and gemini installed: uninstalling codex keeps the aipex command, the runtime and the pre-commit; gemini stays complete and its hooks run', { skip: skipWin(WHY_SHIM) }, () => {
  const w = world();
  first(w, 'codex'); first(w, 'gemini');
  assert.ok(fs.existsSync(w.shim) && guard(w));
  const r = w.sh('aipex --uninstall --harness codex');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /another harness here still uses them/);
  assert.ok(fs.existsSync(w.shim), 'shim stays');
  assert.ok(fs.readdirSync(w.rt).length > 0, 'runtime stays');
  assert.ok(guard(w), 'pre-commit guard stays');
  assert.equal(rep(w, 'gemini').state, 'complete');
  assert.equal(rep(w, 'codex').state, 'absent');
  // The gemini hook command still points at a script that exists.
  const hooks = JSON.parse(fs.readFileSync(jf(w, '.gemini/settings.json'), 'utf8'));
  const cmd = JSON.stringify(hooks).match(/runtime\/[^/\s"\\]+\/scripts\/[\w.-]+\.mjs/)[0];
  assert.ok(fs.existsSync(path.join(w.home, '.aipex', cmd)), cmd);
  // Now the last one: everything goes, as before.
  const r2 = w.sh('aipex --uninstall --harness gemini');
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.ok(!fs.existsSync(w.shim) && !guard(w));
});

test('(b) only codex installed: the same command removes everything, as before', { skip: skipWin(WHY_SHIM) }, () => {
  const w = world();
  first(w, 'codex');
  const r = w.sh('aipex --uninstall --harness codex');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(w.shim));
  assert.ok(!fs.existsSync(path.join(w.rt, fs.existsSync(w.rt) ? (fs.readdirSync(w.rt)[0] || 'x') : 'x')) || fs.readdirSync(w.rt).length === 0);
  assert.ok(!guard(w));
  assert.equal(rep(w, 'codex').state, 'absent');
});

test('(c) the two printed steps, run through the real shim exactly as printed, reach complete (hook file deleted, and a hook edited)', { skip: skipWin(WHY_SHIM) }, () => {
  for (const h of ['codex', 'gemini']) for (const how of ['deleted', 'edited']) {
    const w = world();
    first(w, 'codex'); first(w, 'gemini');
    const rel = h === 'codex' ? '.codex/hooks.json' : '.gemini/settings.json';
    if (how === 'deleted') fs.rmSync(jf(w, rel));
    else {
      const j = JSON.parse(fs.readFileSync(jf(w, rel), 'utf8'));
      const ev = Object.keys(j.hooks)[0];
      j.hooks[ev][0].hooks[0].timeout = 99;
      fs.writeFileSync(jf(w, rel), JSON.stringify(j, null, 2));
    }
    const x = rep(w, h);
    assert.notEqual(x.state, 'complete', `${h} ${how}`);
    if (how === 'edited') { const j = JSON.parse(fs.readFileSync(jf(w, rel), 'utf8')); j.hooks[Object.keys(j.hooks)[0]] = []; fs.writeFileSync(jf(w, rel), JSON.stringify(j, null, 2)); }
    for (const c of x.next[0].cmds) { const r = w.sh(c); assert.equal(r.status, 0, `${h} ${how}: ${c}\n${r.stdout}${r.stderr}`); }
    assert.equal(rep(w, h).state, 'complete', `${h} ${how}`);
    assert.equal(rep(w, h === 'codex' ? 'gemini' : 'codex').state, 'complete', 'the neighbour is untouched');
    assert.ok(fs.existsSync(w.shim) && guard(w));
    const out = []; assert.equal(doctorCli(['--integration'], { log: (s) => out.push(s), err: () => {}, env: w.env, tty: false }), 0);
  }
});

test('(c2) one harness only, through the real shim: the printed steps (with --keep-shared) still reach complete, and --keep-shared needs --uninstall', { skip: skipWin(WHY_SHIM) }, () => {
  for (const h of ['codex', 'gemini']) {
    const w = world();
    first(w, h);
    const rel = h === 'codex' ? '.codex/hooks.json' : '.gemini/settings.json';
    fs.rmSync(jf(w, rel));
    const n = rep(w, h).next[0];
    assert.equal(n.cmds[0], `aipex --uninstall --harness ${h} --keep-shared`);
    for (const c of n.cmds) { const r = w.sh(c); assert.equal(r.status, 0, `${h}: ${c}\n${r.stdout}${r.stderr}`); }
    assert.equal(rep(w, h).state, 'complete');
    assert.ok(fs.existsSync(w.shim) && guard(w) && fs.readdirSync(w.rt).length > 0);
  }
  const w = world();
  const r = w.sh('node ' + JSON.stringify(INSTALL) + ' --keep-shared --workspace ' + JSON.stringify(w.ws));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--keep-shared/);
});

test('(d) claude (a plugin, nothing in the workspace) + codex: uninstalling codex keeps the aipex command, the runtime, the pin and the guard', { skip: skipWin(WHY_SHIM) }, () => {
  const w = world();
  first(w, 'codex');
  fs.mkdirSync(path.join(w.home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(w.home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'aipex@aipex': true } }));
  const r = w.sh('aipex --uninstall --harness codex');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /another harness here still uses them/);
  assert.ok(fs.existsSync(w.shim) && guard(w) && fs.readdirSync(w.rt).length > 0);
  assert.equal(rep(w, 'claude').state, 'complete');
  // A plugin that is installed but switched off does not count: the last real harness takes everything with it.
  fs.writeFileSync(path.join(w.home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'aipex@aipex': false } }));
  first(w, 'codex');
  const r2 = w.sh('aipex --uninstall --harness codex');
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.ok(!fs.existsSync(w.shim) && !guard(w));
});

test('(e) --keep-shared on the last harness says it was the flag, in en, pt and es; the es usage error is Spanish', { skip: skipWin(WHY_SHIM) }, () => {
  const want = { en: /because --keep-shared asked for it/, pt: /porque --keep-shared pediu/, es: /porque --keep-shared lo pidió/ };
  for (const lang of ['en', 'pt', 'es']) {
    const w = world();
    first(w, 'codex');
    const r = w.sh(`aipex --uninstall --harness codex --keep-shared --lang ${lang}`);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, want[lang]);
    assert.doesNotMatch(r.stdout, /another harness|outro harness|otro harness/);
    assert.ok(fs.existsSync(w.shim) && guard(w));
  }
  const w = world();
  const r = w.sh(`node ${JSON.stringify(INSTALL)} --keep-shared --lang es --workspace ${JSON.stringify(w.ws)}`);
  assert.match(r.stderr, /requieren --uninstall/);
});
