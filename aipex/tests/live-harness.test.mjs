// Spec 022 §3.6 / 046 (F8): OPTIONAL live proof against the real Codex and Gemini CLIs. It registers no test unless AIPEX_LIVE_HARNESS=1, so
// `npm test` (which finds this file) runs nothing here and keeps 0 skipped. Run it with `npm run test:live`.
// Offline by design: only versions and loading, in a throwaway HOME, no login, no key, no model request. Same observations as the F4 fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadParity } from '../scripts/lib/parity-gate.mjs';
import { cli as packageCli } from '../scripts/package.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIVE = process.env.AIPEX_LIVE_HARNESS === '1';

if (LIVE) {
  const parity = loadParity();
  const real = process.env.AIPEX_TEST_REAL_HOME || process.env.HOME;
  const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  const which = (bin) => { for (const d of String(process.env.PATH || '').split(path.delimiter).filter(Boolean)) { try { const f = path.join(d, bin); fs.accessSync(f, fs.constants.X_OK); return f; } catch { /* next */ } } return null; };
  const home = tmp('aipex-live-home-');
  fs.mkdirSync(path.join(home, '.codex')); // Codex refuses a CODEX_HOME that does not exist
  fs.mkdirSync(path.join(home, '.gemini'));
  fs.writeFileSync(path.join(home, '.gemini', 'settings.json'), '{"privacy":{"usageStatisticsEnabled":false}}\n'); // opt out of Gemini usage telemetry
  process.on('exit', () => { try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* best effort */ } });
  // A throwaway HOME and a closed proxy: no owner account, and nothing leaves the machine (model API or telemetry).
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'), GEMINI_CLI_HOME: home, HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', GEMINI_CLI_NO_RELAUNCH: 'true', CI: '1', NO_COLOR: '1' };
  const exec = (bin, args, cwd = home) => spawnSync(bin, args, { cwd, env, encoding: 'utf8', timeout: 60000 });
  const seen = (out) => (/\d+\.\d+\.\d+[\w.-]*/.exec(out) || [''])[0];
  assert.notEqual(home, real, 'the live proof never runs in the real home');

  // A launcher script may find the real binary through $HOME, which is a throwaway here: AIPEX_LIVE_CODEX_BIN points straight at it.
  const cliBin = (h) => (h === 'codex' && process.env.AIPEX_LIVE_CODEX_BIN) || which(h);
  const startable = (t, h, v) => (v.status === 127 || v.error ? t.skip(`${h} could not start in a throwaway HOME (set AIPEX_LIVE_CODEX_BIN to the real binary)`) : null);
  for (const h of ['codex', 'gemini']) {
    const bin = cliBin(h);
    const recorded = parity.harnesses[h].cliVersion;
    test(`live ${h}: the CLI version is the one the parity record was taken on`, (t) => {
      if (!bin) return t.skip(`${h} CLI not on PATH`);
      const v = exec(bin, ['--version']);
      if (startable(t, h, v)) return;
      assert.equal(v.status, 0, v.stderr);
      assert.equal(seen(v.stdout + v.stderr), recorded, `${h} is ${seen(v.stdout + v.stderr)} here, the parity record was taken on ${recorded}: probe again before trusting any native flag`);
    });
  }

  test('live codex: the plugin and MCP commands the parity record relies on load', (t) => {
    const bin = cliBin('codex'); if (!bin) return t.skip('codex CLI not on PATH');
    for (const args of [['plugin', 'list'], ['mcp', 'list']]) { const r = exec(bin, args); if (startable(t, 'codex', r)) return; assert.equal(r.status, 0, `codex ${args.join(' ')}: ${(r.stderr || r.stdout).split('\n').pop()}`); }
  });

  test('live gemini: the packaged extension validates and installs in a throwaway HOME', (t) => {
    const bin = cliBin('gemini'); if (!bin) return t.skip('gemini CLI not on PATH');
    const out = tmp('aipex-live-pkg-');
    try {
      const msgs = []; const code = packageCli(['package', 'gemini', '--source', REPO, '--out', out, '--smoke', '--json'], { log: (s) => msgs.push(s), err() {}, env: { ...process.env, ...env } });
      assert.equal(code, 0, msgs.join('\n'));
      const j = JSON.parse(msgs.join('')); assert.equal(j.data.smoke.gemini.status, 'passed', JSON.stringify(j.data.smoke.gemini));
      const v = exec(bin, ['extensions', 'validate', path.join(out, 'gemini')]); assert.equal(v.status, 0, (v.stderr || v.stdout).split('\n').pop());
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  });
}
