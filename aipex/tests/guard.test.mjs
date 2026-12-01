// Spec 010 §3.10 explicit-model guard (A10): subagent and shell fixtures, allowed and refused, en and pt.
// The hook runs against temp folders only; no real harness is started.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { guardDecision, agentModel } from '../scripts/guard.mjs';
import { CATALOG } from './fixtures/router/fixture.mjs';
import { shippedCatalog } from '../scripts/lib/catalog.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = path.join(ROOT, 'scripts/guard.mjs');
const withAgents = new Set(['sweep', 'aipex:sweep', 'custom-mid']);
const decide = (tool_name, tool_input, lang = 'en', harnesses = CATALOG.harnesses) =>
  guardDecision({ tool_name, tool_input }, { hasModelAgent: (n) => withAgents.has(n), harnesses, lang });

test('A10 subagent: no role agent with a model and no model is refused, en and pt', () => {
  for (const tool of ['Task', 'Agent']) {
    const r = decide(tool, { prompt: 'do it', subagent_type: 'general-purpose' });
    assert.equal(r.deny, true);
    assert.equal(r.reason, "This dispatch names no model, so it would inherit the session's. Run `aipex route` and pass its model.");
    assert.equal(decide(tool, { prompt: 'x' }, 'pt').reason, 'Este despacho não diz o modelo e herdaria o da sessão. Rode `aipex route` e passe o modelo dele.');
    assert.equal(decide(tool, { prompt: 'x', subagent_type: 'cortex' }).deny, true); // cortex carries no model
    assert.equal(decide(tool, { prompt: 'x', model: 'inherit' }).deny, true);
  }
});

test('A10 subagent: an explicit model or a role agent carrying model is allowed', () => {
  assert.equal(decide('Agent', { prompt: 'x', subagent_type: 'general-purpose', model: 'model-a-mid' }).deny, false);
  assert.equal(decide('Agent', { prompt: 'x', subagent_type: 'sweep' }).deny, false);
  assert.equal(decide('Task', { prompt: 'x', subagent_type: 'aipex:sweep' }).deny, false);
  assert.equal(decide('Read', { file_path: '/x' }).deny, false);
});

test('A10 shell: a catalog harness launch without its model flag is refused; with it, allowed', () => {
  const refused = ['h-a "fix it"', 'h-b exec "fix"', 'cd /tmp && h-b exec "fix"', 'FOO=1 h-a run', 'echo hi; /usr/local/bin/h-c -p x', 'exec h-a x'];
  for (const c of refused) assert.equal(decide('Bash', { command: c }).deny, true, c);
  const allowed = ['h-a --model model-a-mid "fix it"', 'h-b exec -m model-b-6-high "fix"', 'h-b login', 'h-a --version', 'ls -la',
    'h-c -m model-c-1 x', 'h-a --model=model-a-mid x', 'echo h-a'];
  for (const c of allowed) assert.equal(decide('Bash', { command: c }).deny, false, c);
  const r = decide('Bash', { command: 'h-b exec "x"' }, 'pt');
  assert.match(r.reason, /^Este comando abre h-b sem a opção de modelo \(-m\)/);
  assert.match(decide('Bash', { command: 'h-b exec "x"' }).reason, /^This command starts h-b without its model flag \(-m\)/);
  // the shipped catalog: real launch commands, read through the library, never a hard-coded list
  const shipped = shippedCatalog().harnesses;
  const [cmd, sub] = shipped[Object.keys(shipped).find((h) => shipped[h].launch.command.length > 1)].launch.command;
  assert.equal(decide('Bash', { command: `${cmd} ${sub} "do x"` }, 'en', shipped).deny, true);
});

test('N2: shell operators inside quotes do not start a segment (no false positive)', () => {
  for (const c of ['git commit -m "fix; h-a x"', "echo 'a && h-b exec y'", 'git commit -m "x | h-c run"']) assert.equal(decide('Bash', { command: c }).deny, false, c);
  assert.equal(decide('Bash', { command: 'git commit -m "a; b" && h-a run' }).deny, true);
});

test('--help and --version count only as real flags, never inside a quoted prompt', () => {
  for (const c of ['h-a "--help"', "h-a 'fix --version x'", 'h-b exec "--help"']) assert.equal(decide('Bash', { command: c }).deny, true, c);
  for (const c of ['h-a --help', 'h-b exec --version']) assert.equal(decide('Bash', { command: c }).deny, false, c);
});

test('agentModel reads the frontmatter; the shipped role agents carry one, cortex does not', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'agents')).filter((n) => n.endsWith('.md'))) {
    const m = agentModel(path.join(ROOT, 'agents', f));
    if (f === 'cortex.md') assert.equal(m, null); else assert.ok(m, f);
  }
  assert.equal(agentModel(path.join(ROOT, 'nope.md')), null);
});

const READY = [{ harness: 'claude', label: 'mine', billing: 'subscription', answeredBy: 'human' }];
function hook(input, extraEnv = {}, accounts = READY) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-guard-'));
  const env = { PATH: process.env.PATH, HOME: path.join(home, 'h'), AIPEX_HOME: path.join(home, 'x'), CLAUDE_PLUGIN_ROOT: ROOT, LANG: 'en_US.UTF-8', ...extraEnv };
  if (accounts) { fs.mkdirSync(env.AIPEX_HOME, { recursive: true }); fs.writeFileSync(path.join(env.AIPEX_HOME, 'accounts.json'), JSON.stringify({ accounts })); }
  const r = spawnSync(process.execPath, [GUARD], { input: typeof input === 'string' ? input : JSON.stringify(input), env, encoding: 'utf8', timeout: 10000 });
  return { status: r.status, out: JSON.parse(r.stdout) };
}

test('the hook process: refuses with a PreToolUse deny, allows with {}, never fails on bad input', () => {
  const deny = hook({ hook_event_name: 'PreToolUse', tool_name: 'Agent', cwd: os.tmpdir(), tool_input: { prompt: 'x', subagent_type: 'general-purpose' } });
  assert.equal(deny.status, 0);
  assert.equal(deny.out.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(deny.out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.deepEqual(hook({ tool_name: 'Agent', cwd: os.tmpdir(), tool_input: { prompt: 'x', subagent_type: 'mirror-and-docs' } }).out, {});
  const pt = hook({ tool_name: 'Agent', tool_input: { prompt: 'x' } }, { AIPEX_LANG: 'pt' });
  assert.match(pt.out.hookSpecificOutput.permissionDecisionReason, /^Este despacho/);
  const shell = hook({ tool_name: 'Bash', tool_input: { command: 'codex exec "fix it"' } });
  assert.equal(shell.out.hookSpecificOutput.permissionDecision, 'deny');
  for (const bad of ['', 'not json', '[1]', 'null']) assert.deepEqual(hook(bad), { status: 0, out: {} });
  const broken = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-guard-cat-'));
  fs.writeFileSync(path.join(broken, 'catalog.json'), '{nope');
  assert.deepEqual(hook({ tool_name: 'Bash', tool_input: { command: 'codex exec "x"' } }, { AIPEX_HOME: broken }).out, {}); // no catalog: shell check off
});

test('N1: the guard stays silent until the router can answer (an account with a known billing)', () => {
  const task = { tool_name: 'Task', cwd: os.tmpdir(), tool_input: { prompt: 'x' } };
  const launch = { tool_name: 'Bash', tool_input: { command: 'codex exec "x"' } };
  assert.deepEqual(hook(task, {}, null).out, {}); // fresh install, no accounts
  assert.deepEqual(hook(launch, {}, null).out, {});
  assert.deepEqual(hook(task, {}, [{ harness: 'claude', label: 'mine', billing: 'unknown' }]).out, {}); // billing not answered yet
  assert.equal(hook(task).out.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(hook(launch).out.hookSpecificOutput.permissionDecision, 'deny');
});

test('hooks.json: the guard is a PreToolUse hook on subagent and shell tools; SessionStart unchanged', () => {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks/hooks.json'), 'utf8'));
  const [entry] = j.hooks.PreToolUse;
  assert.deepEqual(entry.matcher.split('|').sort(), ['Agent', 'Bash', 'Task']);
  assert.deepEqual(entry.hooks[0].args, ['${CLAUDE_PLUGIN_ROOT}/scripts/guard.mjs']);
  assert.deepEqual(j.hooks.SessionStart[0].hooks[0].args, ['${CLAUDE_PLUGIN_ROOT}/scripts/role.mjs', 'context', '--stdin']);
});
