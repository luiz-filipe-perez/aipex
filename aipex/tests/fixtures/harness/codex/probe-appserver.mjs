// Live probe (run inside `agentop run --rm -- node <this file> <codex-binary>`): starts `codex app-server` on stdio with a
// throwaway HOME/CODEX_HOME and a throwaway project, asks it to list hooks and skills, prints one JSON object. No login, no network call of ours.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const bin = process.argv[2];
const trusted = process.argv[3] === 'trusted';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-codex-'));
const proj = path.join(home, 'proj');
fs.mkdirSync(path.join(proj, '.codex', 'agents'), { recursive: true });
fs.mkdirSync(path.join(proj, '.agents', 'skills', 'demo-skill'), { recursive: true });
fs.writeFileSync(path.join(proj, '.agents', 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo skill for the parity probe.\n---\nBody.\n');
fs.writeFileSync(path.join(proj, '.codex', 'hooks.json'), JSON.stringify({ hooks: {
  SessionStart: [{ hooks: [{ type: 'command', command: 'echo session-start' }] }],
  PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo pre-tool', timeout: 5 }] }],
} }, null, 2));
fs.writeFileSync(path.join(proj, '.codex', 'agents', 'demo.toml'), 'name = "demo"\ndescription = "Demo agent"\nmodel = "gpt-demo"\nmodel_reasoning_effort = "low"\ndeveloper_instructions = "Do the demo."\n');
fs.mkdirSync(path.join(proj, '.git'));
fs.mkdirSync(path.join(home, '.codex'));
if (trusted) fs.writeFileSync(path.join(home, '.codex', 'config.toml'), `[projects."${proj}"]\ntrust_level = "trusted"\n`);

const child = spawn(bin, ['app-server'], { env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: path.join(home, '.codex') }, stdio: ['pipe', 'pipe', 'pipe'] });
let buf = ''; const waiting = new Map(); let id = 0;
child.stderr.on('data', (d) => process.stderr.write('[codex stderr] ' + d));
child.stdout.on('data', (d) => { if (process.env.PROBE_DEBUG) process.stderr.write('[codex stdout] ' + d); buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); if (m.id !== undefined && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } } catch { /* log line */ } } });
const call = (method, params) => new Promise((res, rej) => { const n = ++id; waiting.set(n, res); child.stdin.write(JSON.stringify({ id: n, method, params }) + '\n'); setTimeout(() => rej(new Error('timeout ' + method)), 20000); });
const scrub = (v) => JSON.parse(JSON.stringify(v).replaceAll(home, '<tmp>'));
try {
  const init = await call('initialize', { clientInfo: { name: 'aipex-probe', version: '0' } });
  const out = { trusted, initialize: scrub(init.result || init.error) };
  for (const [k, m] of [['hooks', 'hooks/list'], ['skills', 'skills/list']]) { const r = await call(m, { cwds: [proj] }); out[k] = scrub(r.result || r.error); if (k === 'skills') for (const e of out.skills.data) e.skills = e.skills.map((x) => ({ name: x.name, scope: x.scope, enabled: x.enabled, path: x.path })).filter((x) => x.scope !== 'system'); if (k === 'hooks') for (const e of out.hooks.data) for (const h of e.hooks) delete h.currentHash; }
  console.log(JSON.stringify(out, null, 2));
} finally { child.kill(); fs.rmSync(home, { recursive: true, force: true }); }
