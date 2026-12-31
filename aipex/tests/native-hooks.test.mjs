// Spec 046 F4 (part 1): the native Codex and Gemini hook scripts run against event inputs hand-written from the F1 schema (not recorded from a real CLI), in a throwaway HOME.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installJsonItem, removeJsonItem } from '../scripts/lib/adapter-files.mjs';
import { trustNotice, run, capContext } from '../scripts/lib/native-hook-core.mjs';
import { MAX_CTX } from '../scripts/lib/context-budget.mjs';
import { runtimeShell } from '../scripts/lib/paths.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FX = path.join(ROOT, 'tests/fixtures/harness');
const made = [];
const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-nh-'))); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const fixture = (h, n, cwd) => JSON.parse(fs.readFileSync(path.join(FX, h, n), 'utf8').replaceAll('<tmp>', JSON.stringify(cwd).slice(1, -1)));

/** A throwaway HOME and AIPe workspace; `ready` writes an account with a known billing so the guard may refuse. */
function env({ ready = true, lang = 'en', ws = true } = {}) {
  const base = tmp(); const home = path.join(base, 'h'); const aipex = path.join(base, 'x'); const proj = path.join(base, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(aipex, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  if (ws) fs.mkdirSync(path.join(proj, '.aipe'));
  if (ready) fs.writeFileSync(path.join(aipex, 'accounts.json'), JSON.stringify({ accounts: [{ harness: 'codex', label: 'mine', billing: 'subscription', answeredBy: 'human' }] }));
  return { base, proj, env: { PATH: process.env.PATH, HOME: home, AIPEX_HOME: aipex, AIPEX_LANG: lang, LANG: 'en_US.UTF-8', ...(ws ? { AIPEX_WORKSPACE: proj } : {}) } };
}
const hook = (h, ev, input, e) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', `${h}-hook.mjs`), ev], { input: typeof input === 'string' ? input : JSON.stringify(input), env: e.env, cwd: e.proj, encoding: 'utf8', timeout: 15000 });
  return { status: r.status, out: JSON.parse(r.stdout), err: r.stderr };
};

test('the hand-written inputs (from the F1 schema, not recorded) carry every field the harness schema requires', () => {
  const e = env();
  for (const [n, s] of [['pre-tool-use', 'PreToolUse'], ['session-start', 'SessionStart']]) {
    const schema = JSON.parse(fs.readFileSync(path.join(FX, 'codex', `${n}.input.schema.json`), 'utf8'));
    const input = fixture('codex', `${n}.input.json`, e.proj);
    for (const k of schema.required) assert.ok(k in input, `${n}.${k}`);
    assert.equal(input.hook_event_name, s);
  }
});

test('Codex pre-tool: a harness launch without its model flag is denied in the proven format; with it, allowed', () => {
  const e = env(); const input = fixture('codex', 'pre-tool-use.input.json', e.proj);
  const d = hook('codex', 'pre-tool', input, e);
  assert.equal(d.status, 0);
  assert.equal(d.out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(d.out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(d.out.hookSpecificOutput.permissionDecisionReason, /^This command starts codex without its model flag \(-m\)/);
  assert.deepEqual(Object.keys(d.out), ['hookSpecificOutput']);
  const ok = hook('codex', 'pre-tool', { ...input, tool_input: { command: 'codex exec -m model-a "fix it"' } }, e);
  assert.deepEqual(ok.out, {});
  assert.deepEqual(hook('codex', 'pre-tool', { ...input, tool_input: { command: 'ls -la' } }, e).out, {});
});

test('Gemini pre-tool: deny is {decision:"deny", reason}, exit 0, never exit 2', () => {
  const e = env(); const input = fixture('gemini', 'before-tool.input.json', e.proj);
  const d = hook('gemini', 'pre-tool', input, e);
  assert.equal(d.status, 0);
  assert.equal(d.out.decision, 'deny');
  assert.match(d.out.reason, /^This command starts gemini without its model flag \(-m\)/);
  assert.equal(d.out.hookSpecificOutput, undefined);
  assert.deepEqual(hook('gemini', 'pre-tool', { ...input, tool_input: { command: 'gemini -m model-a -p x' } }, e).out, {});
});

test('the reason follows the language (en, pt, es)', () => {
  for (const [lang, re] of [['pt', /^Este comando abre \w+ sem a opção de modelo/], ['es', /^Este comando abre \w+ sin la opción de modelo/]]) {
    const e = env({ lang });
    assert.match(hook('codex', 'pre-tool', fixture('codex', 'pre-tool-use.input.json', e.proj), e).out.hookSpecificOutput.permissionDecisionReason, re);
    assert.match(hook('gemini', 'pre-tool', fixture('gemini', 'before-tool.input.json', e.proj), e).out.reason, re);
  }
});

test('matcher: only each harness\'s own shell tool is checked; any other tool is allowed', () => {
  const e = env();
  const c = fixture('codex', 'pre-tool-use.input.json', e.proj); const g = fixture('gemini', 'before-tool.input.json', e.proj);
  assert.deepEqual(hook('codex', 'pre-tool', { ...c, tool_name: 'apply_patch' }, e).out, {});
  assert.deepEqual(hook('codex', 'pre-tool', { ...c, tool_name: 'run_shell_command' }, e).out, {}); // not Codex's name
  assert.deepEqual(hook('gemini', 'pre-tool', { ...g, tool_name: 'read_file' }, e).out, {});
  assert.deepEqual(hook('gemini', 'pre-tool', { ...g, tool_name: 'Bash' }, e).out, {});
});

test('the guard stays silent until the router can answer (no account with a known billing)', () => {
  const e = env({ ready: false });
  assert.deepEqual(hook('codex', 'pre-tool', fixture('codex', 'pre-tool-use.input.json', e.proj), e).out, {});
  assert.deepEqual(hook('gemini', 'pre-tool', fixture('gemini', 'before-tool.input.json', e.proj), e).out, {});
});

test('invalid input is allowed with {} and exit 0, one stderr line, no stack', () => {
  const e = env();
  for (const h of ['codex', 'gemini']) for (const ev of ['pre-tool', 'session-start']) {
    for (const bad of ['', 'not json', '[1]', 'null', '"x"', '{"tool_name":']) {
      const r = hook(h, ev, bad, e);
      assert.equal(r.status, 0); assert.deepEqual(r.out, {}); assert.match(r.err, /^aipex \w+ hook: unreadable event input, allowed\n$/); assert.doesNotMatch(r.err, /\bat /);
    }
    if (ev === 'pre-tool') assert.deepEqual(hook(h, ev, { tool_name: 'Bash', tool_input: 'not-an-object' }, e).out, {});
  }
  const r = hook('codex', 'bogus', '{}', e);
  assert.equal(r.status, 0); assert.deepEqual(r.out, {}); assert.match(r.err, /usage/);
  assert.deepEqual(run('codex', 'pre-tool', '{}', e.env).out, {});
});

test('SessionStart: role context in the proven shape, within the 1,200-character limit; advisory only', () => {
  for (const h of ['codex', 'gemini']) {
    const e = env(); const input = fixture(h, 'session-start.input.json', e.proj);
    const r = hook(h, 'session-start', input, e);
    assert.equal(r.status, 0);
    assert.equal(r.out.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.ok(r.out.hookSpecificOutput.additionalContext.length > 0 && r.out.hookSpecificOutput.additionalContext.length <= MAX_CTX);
    assert.equal(r.out.decision, undefined); assert.equal(r.out.continue, undefined);
    assert.deepEqual(hook(h, 'session-start', input, env({ ws: false })).out, {}); // no workspace: silent
  }
});

test('SessionStart context is the same text the Claude hook prints', () => {
  const e = env(); const input = fixture('codex', 'session-start.input.json', e.proj);
  const claude = spawnSync(process.execPath, [path.join(ROOT, 'scripts/role.mjs'), 'context', '--stdin'], { input: JSON.stringify(input), env: e.env, cwd: e.proj, encoding: 'utf8' });
  assert.equal(hook('codex', 'session-start', input, e).out.hookSpecificOutput.additionalContext, JSON.parse(claude.stdout).hookSpecificOutput.additionalContext);
});

test('context limit (Spec 014): at the limit it passes through; over it, one explicit line replaces it', () => {
  const fit = 'x'.repeat(MAX_CTX);
  assert.equal(capContext(fit), fit);
  const over = capContext(fit + 'y');
  assert.equal(over, `AIPEx context not injected: ${MAX_CTX + 1} of ${MAX_CTX} characters.`);
  assert.match(capContext(fit + 'y', 'pt'), /^Contexto do AIPEx não injetado: 1201 de 1200/);
  assert.match(capContext(fit + 'y', 'es'), /^Contexto de AIPEx no inyectado/);
});

test('trust warning is worded in en, pt and es, names the instruction fallback, and never enables trust', () => {
  for (const h of ['codex', 'gemini']) {
    const f = h === 'codex' ? 'AGENTS.md' : 'GEMINI.md';
    const [en, pt, es] = ['en', 'pt', 'es'].map((l) => trustNotice(h, l));
    assert.equal(new Set([en, pt, es]).size, 3);
    for (const t of [en, pt, es]) assert.ok(t.includes(f));
    assert.match(en, /trust/); assert.match(pt, /confi/); assert.match(es, /confí/);
    assert.equal(trustNotice(h), en);
  }
  assert.equal(trustNotice('cursor', 'en'), '');
  const src = ['scripts/codex-hook.mjs', 'scripts/gemini-hook.mjs', 'scripts/lib/native-hook-core.mjs'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  assert.doesNotMatch(src, /trustedFolders|\.gemini|\.codex|config\.toml/); // no trust store is touched
});

test('the templates install and uninstall through the F2 ownership layer, byte-exact, and point at the hook scripts', () => {
  const cases = [['codex-hooks.json', '.codex/hooks.json', 'codex-hook.mjs'], ['gemini-settings.fragment.json', '.gemini/settings.json', 'gemini-hook.mjs']];
  for (const [file, rel, script] of cases) {
    const t = JSON.parse(fs.readFileSync(path.join(ROOT, 'templates', file), 'utf8'));
    assert.equal(t.items.length, 2);
    const ids = t.items.map((i) => i.id); assert.equal(new Set(ids).size, 2);
    const w = tmp(); const orig = '{\n  "theme": "dark"\n}\n';
    fs.mkdirSync(path.join(w, path.dirname(rel)), { recursive: true }); fs.writeFileSync(path.join(w, rel), orig);
    for (const it of t.items) {
      assert.match(it.id, /^(codex|gemini)\.[A-Za-z]+\.aipex-[a-z-]+$/);
      const item = JSON.parse(JSON.stringify(it.item).replaceAll('{{RUNTIME}}', runtimeShell('9.9.9')));
      assert.ok(item.hooks[0].command.includes(script));
      assert.equal(installJsonItem(w, rel, { at: it.at, id: it.id, item }).changed, true);
      assert.equal(installJsonItem(w, rel, { at: it.at, id: it.id, item }).changed, false);
    }
    const j = JSON.parse(fs.readFileSync(path.join(w, rel), 'utf8'));
    assert.equal(j.theme, 'dark');
    for (const it of t.items) assert.equal(j.hooks[it.at[1]].length, 1);
    for (const it of t.items) removeJsonItem(w, rel, { id: it.id });
    assert.equal(fs.readFileSync(path.join(w, rel), 'utf8'), orig);
  }
});

test('templates carry no absolute path, user, domain or e-mail (public repo)', () => {
  for (const f of ['codex-hooks.json', 'gemini-settings.fragment.json']) {
    const s = fs.readFileSync(path.join(ROOT, 'templates', f), 'utf8');
    assert.doesNotMatch(s, /\/home\/|\/Users\/|[A-Za-z]:\\|@[a-z0-9-]+\.[a-z]/i);
    assert.match(s, /\{\{RUNTIME\}\}/);
  }
});

test('Claude hooks are unchanged: hooks.json still points at role.mjs and guard.mjs', () => {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks/hooks.json'), 'utf8'));
  assert.deepEqual(j.hooks.SessionStart[0].hooks[0].args, ['${CLAUDE_PLUGIN_ROOT}/scripts/role.mjs', 'context', '--stdin']);
  assert.deepEqual(j.hooks.PreToolUse[0].hooks[0].args, ['${CLAUDE_PLUGIN_ROOT}/scripts/guard.mjs']);
});

test('Gemini SessionStart is a lifecycle event: its item has no matcher with "|" (Gemini compares the trigger string exactly); Codex lists every source incl. fork', () => {
  const g = JSON.parse(fs.readFileSync(path.join(ROOT, 'templates', 'gemini-settings.fragment.json'), 'utf8')).items.find((i) => i.at[1] === 'SessionStart');
  assert.ok(!('matcher' in g.item) || g.item.matcher === '*', 'Gemini SessionStart matcher is absent or "*" (the real hook fired at source "startup"; "startup" alone would also miss resume)');
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'templates', 'codex-hooks.json'), 'utf8')).items.find((i) => i.at[1] === 'SessionStart');
  assert.deepEqual(c.item.matcher.split('|'), ['startup', 'resume', 'clear', 'compact', 'fork']);
});

test('shell tool without a command string is allowed with {} and a stderr warning, not silently', () => {
  const e = env();
  for (const [h, tool] of [['codex', 'Bash'], ['gemini', 'run_shell_command']]) {
    const r = hook(h, 'pre-tool', { tool_name: tool, tool_input: {}, cwd: e.proj }, e);
    assert.equal(r.status, 0); assert.deepEqual(r.out, {}); assert.match(r.err, /without a command string, not checked/);
  }
});

test('F4 part 2: the REAL Gemini SessionStart input (recorded from the CLI) is handled by gemini-hook and fits the matcherless item', () => {
  const rec = JSON.parse(fs.readFileSync(path.join(FX, 'gemini', 'session-start.recorded.json'), 'utf8'));
  assert.equal(rec.cliVersion, '0.65.0'); assert.match(rec.recordedAt, /^\d{4}-\d{2}-\d{2}$/); assert.equal(rec.input.hook_event_name, 'SessionStart'); assert.equal(rec.input.source, 'startup');
  const e = env({ ws: true });
  const input = JSON.parse(JSON.stringify(rec.input).replaceAll('<tmp>', e.base).replace(path.join(e.base, 'proj'), e.proj));
  input.cwd = e.proj;
  const r = hook('gemini', 'session-start', input, e);
  assert.equal(r.status, 0); assert.equal(r.err, '');
  assert.ok(r.out.hookSpecificOutput === undefined || r.out.hookSpecificOutput.hookEventName === 'SessionStart');
});

test('F4 part 2: a role subprocess that runs out of time starts the session without context and says so on stderr', () => {
  const e = env();
  const stall = path.join(e.base, 'stall.mjs'); fs.writeFileSync(stall, 'setInterval(() => {}, 1000);\n'); // a timer that never ends: the role subprocess loads this first and never exits
  const c = run('gemini', 'session-start', JSON.stringify({ cwd: e.proj, hook_event_name: 'SessionStart', session_id: 's' }), { ...e.env, NODE_OPTIONS: `--import ${pathToFileURL(stall).href}` });
  assert.deepEqual(c.out, {}); assert.equal(c.note, 'timeout');
});
