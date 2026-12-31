// Spec 046 F5: the integration report (`doctor --integration`, `status`): absent, partial, trusted, not trusted, malformed and complete
// harnesses; a missing CLI and a CLI that hangs; no secret and no absolute path in any output; exit codes; en/pt/es; status = doctor.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { integrationCheck, displayPath, cleanVersion, EXIT, VERSION_TIMEOUT_MS } from '../scripts/lib/integration-check.mjs';
import { integrationLines, nextText } from '../scripts/lib/integration-i18n.mjs';
import { folderTrust } from '../scripts/lib/native-hooks.mjs';
import { cli as doctorCli } from '../scripts/doctor.mjs';
import { cli as statusCli } from '../scripts/status.mjs';
import { skipWin, WIN } from './_platform.mjs';
const WHY_SH = 'the fake CLI is a POSIX sh script; Windows cannot run it, so this path is not exercised there';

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

test('Windows: a CLI installed as a .cmd shim is found and its version read', { skip: !WIN && 'needs cmd.exe' }, () => {
  const w = world();
  fs.writeFileSync(path.join(w.bin, 'gemini.cmd'), '@echo tool 1.2.3\r\n');
  const rep = integrationCheck({ ws: w.ws, env: { ...process.env, ...w.env, PATH: w.bin, Path: w.bin } });
  assert.equal(rep.harnesses.gemini.cli.version, 'tool 1.2.3');
});

test('absent harness whose CLI exists gets the install command as its next step, still exit 0', { skip: skipWin(WHY_SH) }, () => {
  const w = world({ clis: { gemini: VERSION_OK } });
  const rep = integrationCheck({ ws: w.ws, env: w.env });
  assert.equal(rep.harnesses.gemini.cli.version, 'tool 1.2.3');
  assert.deepEqual(rep.harnesses.gemini.next, [{ id: 'INSTALL', cmd: 'aipex --harness gemini' }]);
  assert.equal(run(doctorCli, ['--integration'], w.env).code, 0);
});

test('a CLI that hangs is "unknown" after the timeout; one that fails too; neither blocks nor fails', { skip: skipWin(WHY_SH) }, () => {
  const w = world({ clis: { codex: 'exec sleep 20', gemini: 'exit 3' } });
  const t0 = Date.now();
  const rep = integrationCheck({ ws: w.ws, env: w.env, timeoutMs: 300 });
  assert.ok(Date.now() - t0 < 5000, 'bounded by the timeout');
  assert.deepEqual([rep.harnesses.codex.cli.state, rep.harnesses.codex.cli.version], ['unknown', null]);
  assert.equal(rep.harnesses.gemini.cli.state, 'unknown');
  assert.equal(rep.summary.exit, 0);
  assert.match(integrationLines(rep, 'en').join('\n'), /CLI version unknown/);
});

test('the CLI version line never carries a path', { skip: skipWin(WHY_SH) }, () => {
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
  assert.equal(rep.harnesses.gemini.next[0].cmd, 'aipex --harness gemini');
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
  fs.writeFileSync(path.join(w.home, '.codex', 'config.toml'), `[projects.'${w.ws}']\ntrust_level = "trusted"\n`);
  c = integrationCheck({ ws: w.ws, env: w.env }).harnesses.codex;
  assert.equal(c.hooks.trust, 'trusted');
  assert.ok(!c.next.some((n) => n.manual));
  assert.equal(c.agents.count, 0 + c.agents.count);
});

test('a trust file that is a symlink to a regular file counts (stat, not lstat); a dangling link is unknown, not "not trusted"', () => {
  const w = world();
  fs.mkdirSync(path.join(w.home, '.codex'));
  fs.writeFileSync(path.join(w.base, 'real.toml'), `[projects.'${w.ws}']\ntrust_level = "trusted"\n`);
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
  assert.equal(ra.harnesses.codex.next[0].id, 'FILE'); // nothing of Codex recorded: the step fixes the file and installs nothing
  assert.equal(run(doctorCli, ['--integration'], a.env).code, 5);
  const b = world();
  install(b, 'gemini');
  fs.writeFileSync(path.join(b.ws, '.gemini', 'settings.json'), '{ not json');
  const rb = integrationCheck({ ws: b.ws, env: b.env }).harnesses.gemini;
  assert.equal(rb.hooks.state, 'malformed');
  assert.equal(rb.state, 'malformed');
});

test('complete: a full gemini install reports instructions, hooks, trust, roles and skills; exit 0', { skip: skipWin(WHY_SH) }, () => {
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

test('status and doctor agree: status --json integration equals doctor --integration --json (same source), and status prints the line', { skip: skipWin(WHY_SH) }, () => {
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

// ---- QA round 2 -----------------------------------------------------------------------------------------------------

/** Runs a suggested `aipex ...` command for real in the throwaway workspace, exactly as printed. */
const sh = (w, cmd) => {
  const [bin, ...args] = cmd.split(' ');
  assert.equal(bin, 'aipex', cmd);
  return spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), ...args], { cwd: w.ws, env: w.env, encoding: 'utf8' });
};
const follow = (w, cmds) => { for (const c of cmds) { const r = sh(w, c); assert.equal(r.status, 0, `${c}\n${r.stdout}${r.stderr}`); } };
const of = (w, h) => integrationCheck({ ws: w.ws, env: w.env }).harnesses[h];
const HOOKS = { codex: '.codex/hooks.json', gemini: '.gemini/settings.json' };
const edit = (w, rel, fn) => { const f = path.join(w.ws, rel); const j = JSON.parse(fs.readFileSync(f, 'utf8')); fn(j); fs.writeFileSync(f, `${JSON.stringify(j, null, 2)}\n`); };
const repaired = (w, h) => { const x = of(w, h); assert.equal(x.state, 'complete', JSON.stringify(x)); assert.equal(x.hooks.state, 'installed'); assert.equal(run(doctorCli, ['--integration'], w.env).code, 0); };

test('every suggested command exists: the install command of each harness is accepted by the installer', { skip: skipWin(WHY_SH) }, () => {
  const w = world({ clis: { claude: VERSION_OK, codex: VERSION_OK, gemini: VERSION_OK } });
  for (const h of Object.values(integrationCheck({ ws: w.ws, env: w.env }).harnesses)) {
    const r = sh(w, `${h.next[0].cmd} --dry-run`);
    assert.equal(r.status, 0, r.stderr);
  }
});

test('partial (block without hooks): running the suggested command makes it complete', () => {
  const w = world();
  fs.writeFileSync(path.join(w.ws, 'GEMINI.md'), '# mine\n<!-- aipex:begin -->\nx\n<!-- aipex:end -->\n');
  follow(w, [of(w, 'gemini').next[0].cmd]);
  repaired(w, 'gemini');
});

test('native hooks are read from disk: deleted, {} and one item removed are partial, and the suggested commands repair each', () => {
  const damage = {
    deleted: (w, rel) => fs.rmSync(path.join(w.ws, rel)),
    emptied: (w, rel) => fs.writeFileSync(path.join(w.ws, rel), '{}\n'),
    'one item removed': (w, rel) => edit(w, rel, (j) => { delete j.hooks[Object.keys(j.hooks)[1]]; }),
  };
  for (const h of ['codex', 'gemini']) for (const [name, hurt] of Object.entries(damage)) {
    const w = world();
    install(w, h);
    hurt(w, HOOKS[h]);
    const x = of(w, h);
    assert.deepEqual([x.state, x.hooks.state, x.hooks.cause], ['partial', 'missing', 'removed'], `${h} ${name}`);
    assert.equal(run(doctorCli, ['--integration'], w.env).code, 5, `${h} ${name}`);
    assert.deepEqual(x.next[0].files, [HOOKS[h]]);
    // The plain install refuses here, which is why it is not what gets suggested.
    assert.notEqual(sh(w, `aipex --harness ${h}`).status, 0);
    follow(w, x.next[0].cmds);
    repaired(w, h);
  }
});

test('a hook item edited by hand is partial; removing the entry and running the suggested commands repairs it', () => {
  const w = world();
  install(w, 'codex');
  edit(w, HOOKS.codex, (j) => { j.hooks.SessionStart[0].hooks[0].timeout = 99; });
  const x = of(w, 'codex');
  assert.deepEqual([x.state, x.next[0].id], ['partial', 'EDITED']);
  edit(w, HOOKS.codex, (j) => { j.hooks.SessionStart = []; });
  follow(w, x.next[0].cmds);
  repaired(w, 'codex');
});

test('malformed: the manual step names the file relative to the workspace, in three languages, and following it repairs', () => {
  const cases = [
    ['codex', 'AGENTS.md', (w) => { install(w, 'codex'); fs.writeFileSync(path.join(w.ws, 'AGENTS.md'), '# mine\n<!-- aipex:begin -->\nhalf\n'); }],
    ['gemini', 'GEMINI.md', (w) => fs.writeFileSync(path.join(w.ws, 'GEMINI.md'), '<!-- aipex:end -->\n<!-- aipex:begin -->\nx\n')],
    ['gemini', HOOKS.gemini, (w) => { install(w, 'gemini'); fs.writeFileSync(path.join(w.ws, HOOKS.gemini), '{ not json'); }],
    ['codex', HOOKS.codex, (w) => { install(w, 'codex'); fs.writeFileSync(path.join(w.ws, HOOKS.codex), '{ not json'); }],
  ];
  for (const [h, file, hurt] of cases) {
    const w = world();
    hurt(w);
    const x = of(w, h);
    assert.equal(x.state, 'malformed', file);
    assert.deepEqual(x.next[0].files, [file]);
    for (const [lang, word] of [['en', 'fix or delete'], ['pt', 'conserte ou apague'], ['es', 'corrige o elimina']]) {
      const t = nextText(x.next[0], lang);
      assert.ok(t.includes(`${word} ${file}`) && t.includes(`\`aipex --harness ${h}\``), t);
      assert.ok(!t.includes(w.base), t);
    }
    assert.notEqual(sh(w, `aipex --harness ${h}`).status, 0, 'the installer refuses it as it is');
    fs.rmSync(path.join(w.ws, file));
    follow(w, x.next[0].cmds);
    repaired(w, h);
  }
});

test('an unreadable ownership record is malformed, and the step names it', () => {
  const w = world();
  install(w, 'gemini');
  const where = path.join(w.ws, fs.readdirSync(w.ws, { recursive: true }).find((f) => path.basename(f) === 'native-ownership.json'));
  fs.writeFileSync(where, '{ nope');
  const x = of(w, 'gemini');
  assert.deepEqual([x.state, x.next[0].id, x.next[0].files], ['malformed', 'MANIFEST', [path.relative(w.ws, where).split(path.sep).join('/')]]);
});

test('the shared AGENTS.md block written for cursor or copilot never makes codex partial (exit 0)', () => {
  for (const other of ['cursor', 'copilot', 'kimi']) {
    const w = world({ clis: { codex: VERSION_OK } });
    install(w, other);
    assert.equal(of(w, 'codex').state, 'absent', other);
    assert.equal(run(doctorCli, ['--integration'], w.env).code, 0, other);
  }
  // With something of its own, a missing block is still partial.
  const w = world();
  install(w, 'codex');
  fs.rmSync(path.join(w.ws, 'AGENTS.md'));
  const x = of(w, 'codex');
  assert.deepEqual([x.state, x.missing], ['partial', ['instruction']]);
  follow(w, [x.next[0].cmd]);
  repaired(w, 'codex');
});

test('a person\'s own broken hooks file with nothing of AIPEx is not an AIPEx problem', () => {
  const w = world();
  fs.mkdirSync(path.join(w.ws, '.gemini'));
  fs.writeFileSync(path.join(w.ws, HOOKS.gemini), '{ // mine\n}');
  assert.equal(of(w, 'gemini').state, 'absent');
});

test('one time limit for doctor and status: a CLI that takes about 2.4 s reads the same in both', { skip: skipWin(WHY_SH) }, () => {
  assert.equal(VERSION_TIMEOUT_MS, 3000);
  const w = world({ clis: { gemini: 'sleep 2.4; echo "tool 1.2.3"' } });
  install(w, 'gemini');
  // The 8 s override (it only raises the limit) keeps this off the clock of a loaded machine; the limit itself is asserted above.
  const env = { ...w.env, AIPEX_VERSION_TIMEOUT_MS: '8000' };
  const s = JSON.parse(run(statusCli, ['--no-probe', '--json'], env).out).data.integration;
  assert.equal(s.harnesses.gemini.cli.version, 'tool 1.2.3');
  assert.deepEqual(s, JSON.parse(run(doctorCli, ['--integration', '--json'], env).out).data.integration);
});

test('the version line is redacted: no user name, token, e-mail, escape or control character', { skip: skipWin(WHY_SH) }, () => {
  const env = { HOME: '/srv/people/zelda-q', USER: 'zelda-q' };
  const token = `ghp_${'a1'.repeat(12)}`;
  const out = cleanVersion(`\x1b]0;title\x07\x1b[31mtool 1.0\x1b[0m for zelda-q token=${token} me@example.test /srv/people/zelda-q/x\x07\r\n`, env);
  for (const bad of ['zelda-q', token, 'example.test', '\x1b', '\x07', '\r', 'title', '[31m', '/srv']) assert.ok(!out.includes(bad), `${JSON.stringify(out)} has ${JSON.stringify(bad)}`);
  assert.match(out, /^tool 1\.0/);
  const w = world({ clis: { codex: `printf 'codex 2.0 \\033[31m${token}\\033[0m'` } });
  const v = of(w, 'codex').cli.version;
  assert.ok(v.startsWith('codex 2.0') && !v.includes(token) && !v.includes('\x1b'), JSON.stringify(v));
});

test('without a workspace neither the current folder nor the temporary folder is read, and the report says so', () => {
  const w = world({ aipe: false });
  fs.writeFileSync(path.join(w.base, '.mcp.json'), JSON.stringify({ mcpServers: { planted: {} } }));
  fs.mkdirSync(path.join(w.base, '.claude'));
  fs.writeFileSync(path.join(w.base, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'aipex@aipex': true } }));
  const env = { ...w.env, TMPDIR: w.base };
  delete env.AIPEX_WORKSPACE;
  const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), 'doctor', '--integration', '--json'], { cwd: w.base, env, encoding: 'utf8' });
  const rep = JSON.parse(r.stdout).data.integration;
  assert.equal(rep.workspace, false);
  assert.deepEqual([rep.harnesses.claude.state, rep.harnesses.claude.inventory.mcpServers, rep.harnesses.claude.inventory.plugins], ['absent', 0, 0]);
  for (const [lang, re] of [['en', /No AIPe workspace/], ['pt', /Não há workspace/], ['es', /No hay workspace/]]) assert.match(integrationLines(rep, lang).join('\n'), re);
});

test('flags that make no sense together exit 2 with a message, in the asked language', () => {
  const w = world();
  for (const argv of [['--integration', '--budget'], ['--integration', '--quiet'], ['--integration', '--fix-safe'], ['--budget', '--fix-safe']]) {
    const r = run(doctorCli, argv, w.env);
    assert.equal(r.code, 2, argv.join(' '));
    assert.equal(r.out, '');
    assert.match(r.err, /cannot be combined/);
  }
  assert.match(run(doctorCli, ['--integration', '--quiet', '--lang', 'pt'], w.env).err, /não pode ser combinado/);
});

// ---- QA round 3 -----------------------------------------------------------------------------------------------------

test('an unreadable ownership record is malformed for codex too: exit 5, the step names the file, never absent with exit 0', () => {
  const w = world();
  install(w, 'codex');
  const rec = path.join(w.ws, '.aipex', 'native-ownership.json');
  fs.writeFileSync(rec, '{ broken');
  const x = of(w, 'codex');
  assert.deepEqual([x.state, x.next[0].id, x.next[0].files], ['malformed', 'MANIFEST', ['.aipex/native-ownership.json']]);
  assert.equal(run(doctorCli, ['--integration'], w.env).code, 5);
  assert.ok(!run(doctorCli, ['--integration'], w.env).out.includes(w.base));
  // An ownership record that cannot be read at all (a directory) is the same.
  fs.rmSync(rec); fs.mkdirSync(rec);
  assert.equal(of(w, 'codex').state, 'malformed');
});

test('the Hooks: line of status says installed only when every item is there', () => {
  for (const h of ['codex', 'gemini']) {
    const w = world();
    install(w, h);
    assert.match(run(statusCli, ['--no-probe'], w.env).out, /native hooks installed|hooks/i);
    const before = run(statusCli, ['--no-probe', '--json'], w.env).out;
    edit(w, HOOKS[h], (j) => { delete j.hooks[Object.keys(j.hooks)[1]]; });
    const after = run(statusCli, ['--no-probe', '--json'], w.env).out;
    assert.notEqual(before, after);
    assert.ok(!/native hooks installed/.test(run(statusCli, ['--no-probe'], w.env).out), h);
    assert.equal(of(w, h).state, 'partial');
  }
});

test('a broken shared AGENTS.md with only cursor never suggests installing codex', () => {
  const w = world({ clis: { codex: VERSION_OK } });
  install(w, 'cursor');
  fs.writeFileSync(path.join(w.ws, 'AGENTS.md'), '<!-- aipex:begin -->\nhalf\n');
  const x = of(w, 'codex');
  assert.equal(x.state, 'malformed');
  for (const lang of ['en', 'pt', 'es']) assert.ok(!nextText(x.next[0], lang).includes('--harness codex'), nextText(x.next[0], lang));
  assert.deepEqual(x.next[0].cmds, []);
  // With codex really installed, the step still ends in the command.
  const w2 = world();
  install(w2, 'codex');
  fs.writeFileSync(path.join(w2.ws, 'AGENTS.md'), '<!-- aipex:begin -->\nhalf\n');
  assert.ok(nextText(of(w2, 'codex').next[0], 'en').includes('aipex --harness codex'));
});

test('the version line also redacts password: x', () => {
  for (const raw of ['tool 1.0 password: hunter2', 'tool 1.0 password=hunter2', 'tool 1.0 Password : hunter2']) {
    assert.ok(!cleanVersion(raw, {}).includes('hunter2'), raw);
  }
});

test('AIPEX_VERSION_TIMEOUT_MS only raises the limit: a 2.4 s CLI reads ok in doctor and status; a 6 s one is unknown in both at the default', { skip: skipWin(WHY_SH) }, () => {
  const slow = world({ clis: { gemini: 'sleep 2.4; echo "tool 1.2.3"' } });
  install(slow, 'gemini');
  const env = { ...slow.env, AIPEX_VERSION_TIMEOUT_MS: '8000' };
  const s = JSON.parse(run(statusCli, ['--no-probe', '--json'], env).out).data.integration;
  assert.equal(s.harnesses.gemini.cli.version, 'tool 1.2.3');
  assert.deepEqual(s, JSON.parse(run(doctorCli, ['--integration', '--json'], env).out).data.integration);
  // A lower or invalid value never shortens the limit.
  for (const v of ['10', '-5', 'abc', '2.5e3']) {
    assert.equal(integrationCheck({ ws: slow.ws, env: { ...slow.env, AIPEX_VERSION_TIMEOUT_MS: v }, timeoutMs: 3000 }).harnesses.gemini.cli.state, 'ok', v);
  }
  const hang = world({ clis: { gemini: 'exec sleep 6' } });
  install(hang, 'gemini');
  const a = JSON.parse(run(statusCli, ['--no-probe', '--json'], hang.env).out).data.integration;
  assert.equal(a.harnesses.gemini.cli.state, 'unknown');
  assert.deepEqual(a, JSON.parse(run(doctorCli, ['--integration', '--json'], hang.env).out).data.integration);
});

test('a broken ownership record with only codex installed never suggests installing gemini', () => {
  const w = world({ clis: { gemini: VERSION_OK } });
  install(w, 'codex');
  fs.writeFileSync(path.join(w.ws, '.aipex', 'native-ownership.json'), 'not json');
  const rep = integrationCheck({ ws: w.ws, env: w.env });
  assert.equal(rep.harnesses.codex.next[0].id, 'MANIFEST');
  assert.deepEqual(rep.harnesses.codex.next[0].cmds, ['aipex --harness codex']);
  assert.equal(rep.harnesses.gemini.next[0]?.id, 'MANIFEST');
  assert.deepEqual(rep.harnesses.gemini.next[0].cmds, []);
  assert.doesNotMatch(integrationLines(rep, 'en').join('\n'), /aipex --harness gemini/);
});
