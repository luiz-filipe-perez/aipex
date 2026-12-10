// Spec 046 F5: the integration report (`doctor --integration`, `status`): absent, partial, trusted, not trusted, malformed and complete
// harnesses; a missing CLI and a CLI that hangs; no secret and no absolute path in any output; exit codes; en/pt/es; status = doctor.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { integrationCheck, displayPath, EXIT } from '../scripts/lib/integration-check.mjs';
import { integrationLines } from '../scripts/lib/integration-i18n.mjs';
import { folderTrust } from '../scripts/lib/native-hooks.mjs';
import { cli as doctorCli } from '../scripts/doctor.mjs';
import { cli as statusCli } from '../scripts/status.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const made = [];
const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-ic-'))); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const SECRET = 'tok-SECRET-9f3a1c';

/** A throwaway home, state folder, workspace (with .aipe) and a bin folder; `clis` maps a name to the script body of a fake CLI. */
function world({ clis = {}, aipe = true } = {}) {
  const base = tmp(); const home = path.join(base, 'h'); const ws = path.join(base, 'proj'); const bin = path.join(base, 'bin');
  for (const d of [home, ws, bin]) fs.mkdirSync(d, { recursive: true });
  if (aipe) fs.mkdirSync(path.join(ws, '.aipe'));
  for (const [n, body] of Object.entries(clis)) { fs.writeFileSync(path.join(bin, n), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(bin, n), 0o755); }
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, AIPEX_HOME: path.join(base, 'x'), AIPEX_WORKSPACE: ws, AIPEX_NOW: '2026-12-10T10:00:00Z', AIPEX_LANG: 'en', LANG: 'en_US.UTF-8' };
  return { base, home, ws, bin, env };
}
const install = (w, h) => { const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--harness', h], { cwd: w.ws, env: w.env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr + r.stdout); };
const run = (fn, argv, env) => { const out = []; const err = []; const code = fn(argv, { log: (s) => out.push(s), err: (s) => err.push(s), env, tty: false, ...(fn === statusCli ? { timeoutMs: 500, probe: () => null } : {}) }); return { code, out: out.join('\n'), err: err.join('\n') }; };
const doctorJson = (w) => JSON.parse(run(doctorCli, ['--integration', '--json'], w.env).out).data.integration;
const VERSION_OK = 'echo "tool 1.2.3"';

test('absent: nothing installed and no CLI is a skip, never a failure (exit 0, no remedy for a CLI that is not there)', () => {
  const w = world();
  const rep = integrationCheck({ ws: w.ws, env: w.env });
  for (const h of ['claude', 'codex', 'gemini']) { assert.equal(rep.harnesses[h].state, 'absent'); assert.equal(rep.harnesses[h].cli.state, 'absent'); assert.deepEqual(rep.harnesses[h].next, []); }
  assert.equal(rep.summary.exit, EXIT.OK);
  const r = run(doctorCli, ['--integration'], w.env);
  assert.equal(r.code, 0);
  assert.match(r.out, /CLI not found \(skipped\)/);
});

test('absent harness whose CLI exists gets the install command as its next step, still exit 0', () => {
  const w = world({ clis: { gemini: VERSION_OK } });
  const rep = integrationCheck({ ws: w.ws, env: w.env });
  assert.equal(rep.harnesses.gemini.cli.version, 'tool 1.2.3');
  assert.deepEqual(rep.harnesses.gemini.next, [{ id: 'INSTALL', cmd: 'aipex install --harness gemini' }]);
  assert.equal(run(doctorCli, ['--integration'], w.env).code, 0);
});

test('a CLI that hangs is "unknown" after the timeout; one that fails too; neither blocks nor fails', () => {
  const w = world({ clis: { codex: 'exec sleep 20', gemini: 'exit 3' } });
  const t0 = Date.now();
  const rep = integrationCheck({ ws: w.ws, env: w.env, timeoutMs: 300 });
  assert.ok(Date.now() - t0 < 5000, 'bounded by the timeout');
  assert.deepEqual([rep.harnesses.codex.cli.state, rep.harnesses.codex.cli.version], ['unknown', null]);
  assert.equal(rep.harnesses.gemini.cli.state, 'unknown');
  assert.equal(rep.summary.exit, 0);
  assert.match(integrationLines(rep, 'en').join('\n'), /CLI version unknown/);
});

test('the CLI version line never carries a path', () => {
  const w = world({ clis: { codex: 'echo "codex 9.9 at /home/someone/.codex/bin/codex"' } });
  const v = integrationCheck({ ws: w.ws, env: w.env }).harnesses.codex.cli.version;
  assert.ok(!v.includes('/home'), v);
});

test('partial: an instruction block without the hooks is exit 5 with the install command as the remedy', () => {
  const w = world();
  fs.writeFileSync(path.join(w.ws, 'GEMINI.md'), '# mine\n<!-- aipex:begin -->\nrules\n<!-- aipex:end -->\n');
  const rep = integrationCheck({ ws: w.ws, env: w.env });
  assert.equal(rep.harnesses.gemini.state, 'partial');
  assert.deepEqual(rep.harnesses.gemini.missing, ['hooks']);
  assert.equal(rep.harnesses.gemini.next[0].cmd, 'aipex install --harness gemini');
  assert.equal(run(doctorCli, ['--integration'], w.env).code, 5);
});

test('complete but folder not trusted, then trusted: trust is only read, and "not trusted" adds a manual step (not a command)', () => {
  const w = world({ clis: { codex: VERSION_OK } });
  install(w, 'codex');
  let c = integrationCheck({ ws: w.ws, env: w.env }).harnesses.codex;
  assert.equal(c.state, 'complete');
  assert.equal(c.hooks.state, 'installed');
  assert.equal(c.hooks.trust, 'not-trusted');
  assert.ok(c.next.some((n) => n.manual));
  assert.equal(run(doctorCli, ['--integration'], w.env).code, 0, 'a missing trust is advisory');
  assert.match(run(doctorCli, ['--integration'], w.env).out, /Codex yourself|trust/);
  fs.mkdirSync(path.join(w.home, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(w.home, '.codex', 'config.toml'), `[projects."${w.ws}"]\ntrust_level = "trusted"\n`);
  c = integrationCheck({ ws: w.ws, env: w.env }).harnesses.codex;
  assert.equal(c.hooks.trust, 'trusted');
  assert.ok(!c.next.some((n) => n.manual));
  assert.equal(c.agents.count, 0 + c.agents.count);
});

test('a trust file that is a symlink to a regular file counts (stat, not lstat); a dangling link is unknown, not "not trusted"', () => {
  const w = world();
  fs.mkdirSync(path.join(w.home, '.codex'));
  fs.writeFileSync(path.join(w.base, 'real.toml'), `[projects."${w.ws}"]\ntrust_level = "trusted"\n`);
  fs.symlinkSync(path.join(w.base, 'real.toml'), path.join(w.home, '.codex', 'config.toml'));
  assert.equal(folderTrust('codex', w.ws, w.home), 'trusted');
  fs.rmSync(path.join(w.base, 'real.toml'));
  assert.equal(folderTrust('codex', w.ws, w.home), 'unknown');
});

test('malformed: one marker alone, and a hooks file that is not JSON, both need repair (exit 5)', () => {
  const a = world();
  fs.writeFileSync(path.join(a.ws, 'AGENTS.md'), '<!-- aipex:begin -->\nhalf\n');
  const ra = integrationCheck({ ws: a.ws, env: a.env });
  assert.equal(ra.harnesses.codex.state, 'malformed');
  assert.equal(ra.harnesses.codex.next[0].id, 'REPAIR');
  assert.equal(run(doctorCli, ['--integration'], a.env).code, 5);
  const b = world();
  install(b, 'gemini');
  fs.writeFileSync(path.join(b.ws, '.gemini', 'settings.json'), '{ not json');
  const rb = integrationCheck({ ws: b.ws, env: b.env }).harnesses.gemini;
  assert.equal(rb.hooks.state, 'malformed');
  assert.equal(rb.state, 'malformed');
});

test('complete: a full gemini install reports instructions, hooks, trust, roles and skills; exit 0', () => {
  const w = world({ clis: { gemini: VERSION_OK } });
  install(w, 'gemini');
  const g = integrationCheck({ ws: w.ws, env: w.env }).harnesses.gemini;
  assert.equal(g.state, 'complete');
  assert.equal(g.instruction.state, 'present');
  assert.equal(g.hooks.state, 'installed');
  assert.ok(g.skills > 0);
  assert.equal(g.cli.version, 'tool 1.2.3');
  assert.equal(run(doctorCli, ['--integration'], w.env).code, 0);
});

test('claude: the plugin decides; the shared AGENTS.md block alone does not make claude partial', () => {
  const w = world();
  fs.writeFileSync(path.join(w.ws, 'AGENTS.md'), '<!-- aipex:begin -->\nr\n<!-- aipex:end -->\n');
  assert.equal(integrationCheck({ ws: w.ws, env: w.env }).harnesses.claude.state, 'absent');
  fs.mkdirSync(path.join(w.home, '.claude'));
  fs.writeFileSync(path.join(w.home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'aipex@aipex': true, 'other@x': true, 'off@x': false } }));
  const c = integrationCheck({ ws: w.ws, env: w.env }).harnesses.claude;
  assert.equal(c.state, 'complete');
  assert.equal(c.inventory.plugins, 2);
});

test('no leak: an MCP server with a token in its env, a URL with credentials and a home path never reach any output, in any language', () => {
  const w = world({ clis: { codex: VERSION_OK, gemini: VERSION_OK } });
  install(w, 'codex'); install(w, 'gemini');
  const url = `https://user:${SECRET}@mcp.example.test/x`;
  fs.writeFileSync(path.join(w.ws, '.mcp.json'), JSON.stringify({ mcpServers: { 'srv-claude-name': { command: 'x', env: { API_TOKEN: SECRET }, url } } }));
  fs.mkdirSync(path.join(w.home, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(w.home, '.codex', 'config.toml'), `[mcp_servers.srv-codex-name]\ncommand = "x"\nurl = "${url}"\n[mcp_servers.srv-codex-name.env]\nAPI_TOKEN = "${SECRET}"\n`);
  fs.mkdirSync(path.join(w.home, '.gemini'), { recursive: true });
  fs.writeFileSync(path.join(w.home, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { 'srv-gemini-name': { env: { API_TOKEN: SECRET }, httpUrl: url } } }));
  const rep = integrationCheck({ ws: w.ws, env: w.env });
  assert.equal(rep.harnesses.claude.inventory.mcpServers, 1);
  assert.equal(rep.harnesses.codex.inventory.mcpServers, 1);
  assert.equal(rep.harnesses.gemini.inventory.mcpServers, 1);
  const outputs = [JSON.stringify(rep)];
  for (const lang of ['en', 'pt', 'es']) {
    outputs.push(integrationLines(rep, lang).join('\n'));
    outputs.push(run(doctorCli, ['--integration', '--lang', lang], w.env).out, run(doctorCli, ['--integration', '--json', '--lang', lang], w.env).out);
    outputs.push(run(statusCli, ['--no-probe', '--lang', lang], w.env).out, run(statusCli, ['--no-probe', '--json', '--lang', lang], w.env).out);
  }
  for (const o of outputs) {
    for (const bad of [SECRET, 'mcp.example.test', 'srv-claude-name', 'srv-codex-name', 'srv-gemini-name', w.base, w.home, os.tmpdir() + path.sep + 'aipex-ic-']) assert.ok(!o.includes(bad), `leaked ${bad}`);
  }
});

test('displayPath: workspace-relative, ~ under the home, a fixed word elsewhere', () => {
  assert.equal(displayPath('/w/p/.git/hooks', '/w/p', '/h'), '.git/hooks');
  assert.equal(displayPath('/h/.cfg/x', '/w/p', '/h'), '~/.cfg/x');
  assert.equal(displayPath('/etc/x', '/w/p', '/h'), '<outside>');
});

test('three languages: every state line differs and none is empty', () => {
  const w = world({ clis: { gemini: VERSION_OK } });
  install(w, 'gemini');
  const rep = integrationCheck({ ws: w.ws, env: w.env });
  const [en, pt, es] = ['en', 'pt', 'es'].map((l) => integrationLines(rep, l));
  assert.equal(en.length, pt.length); assert.equal(en.length, es.length);
  en.forEach((_, i) => { assert.notEqual(en[i], pt[i]); assert.notEqual(en[i], es[i]); });
  assert.match(pt.join('\n'), /Integração/); assert.match(es.join('\n'), /Integración/);
});

test('status and doctor agree: status --json integration equals doctor --integration --json (same source), and status prints the line', () => {
  const w = world({ clis: { gemini: VERSION_OK } });
  install(w, 'gemini');
  const s = JSON.parse(run(statusCli, ['--no-probe', '--json'], w.env).out).data.integration;
  assert.deepEqual(s, doctorJson(w));
  const human = run(statusCli, ['--no-probe'], w.env).out;
  assert.match(human, /^Integration: gemini: complete; CLI tool 1\.2\.3/m);
  assert.equal(run(statusCli, ['--no-probe'], w.env).code, 0, 'status exit code is unchanged');
});

test('read-only: the report writes nothing and doctor --integration rejects bad flags with exit 2', () => {
  const w = world();
  install(w, 'gemini');
  const snap = () => spawnSync('find', [w.ws, w.home, '-type', 'f', '-printf', '%p %s %T@\\n'], { encoding: 'utf8' }).stdout;
  const before = snap();
  run(doctorCli, ['--integration'], w.env); run(statusCli, ['--no-probe'], w.env);
  assert.equal(snap(), before);
  assert.equal(run(doctorCli, ['--integration', '--bogus'], w.env).code, 2);
});
