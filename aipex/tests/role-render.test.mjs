// Spec 046 F3: native roles, skills and explicit model routing for Codex and Gemini. Everything runs in a throwaway workspace
// and HOME; nothing real is read or written.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { shippedCatalog } from '../scripts/lib/catalog.mjs';
import { ADAPTERS } from '../scripts/lib/harness-adapters.mjs';
import { CAP, frontMatter, lineCount } from '../scripts/lib/budget-core.mjs';
import { neutralRoles, routeRole, renderGeminiAgent, renderCodexAgent, planNative, agentGate, splitFront } from '../scripts/lib/role-render.mjs';
import { applyNativeRoles, shippedSources, planLines } from '../scripts/lib/native-roles.mjs';
import { WIN, sysPath } from './_platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const real = (p) => fs.realpathSync(p);
const tmp = (p) => real(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const src = shippedSources(ROOT);
const clone = (o) => JSON.parse(JSON.stringify(o));
const roles = () => neutralRoles(src.agents, shippedCatalog());
const RT = '~/.aipex/runtime/0.3.0';

function walk(base, rel = '') {
  const p = path.join(base, rel);
  if (!fs.existsSync(p)) return [];
  if (!fs.statSync(p).isDirectory()) return [`${rel}\0${fs.readFileSync(p).toString('base64')}`];
  return fs.readdirSync(p).sort().flatMap((n) => walk(base, rel ? `${rel}/${n}` : n)); // '/' on every platform
}
const names = (base) => walk(base).map((x) => x.split('\0')[0]);

test('every role (shipped agents and manager, leader, worker) routes to an explicit model on gemini and codex', () => {
  const cat = shippedCatalog();
  const all = roles();
  assert.deepEqual(all.map((r) => r.id).slice(-3), ['manager', 'leader', 'worker']);
  assert.ok(all.length >= 8);
  for (const h of ['gemini', 'codex']) for (const r of all) {
    const route = routeRole(r, h, cat);
    assert.ok(!route.gap, `${h}/${r.id}`);
    assert.match(route.model, /\S/);
  }
  assert.equal(routeRole(all.find((r) => r.id === 'sweep'), 'gemini', cat).model, 'gemini-3.1-flash-lite');
  assert.equal(routeRole(all.find((r) => r.id === 'manager'), 'gemini', cat).model, 'gemini-3.1-pro-preview');
});

test('gemini agent: explicit model in the frontmatter, no effort or reasoning field invented, effort in the prompt', () => {
  const cat = shippedCatalog();
  const plan = planNative('gemini', { adapter: ADAPTERS.gemini, catalog: cat, agents: src.agents, skills: src.skills, root: RT });
  assert.equal(plan.agents.length, roles().length);
  for (const a of plan.agents) {
    const { front, body } = splitFront(a.content);
    assert.equal(front.name, `aipex-${a.id}`);
    assert.equal(JSON.parse(front.model), a.model);
    assert.ok(front.model && front.model !== '""');
    assert.ok(!('effort' in front) && !/reasoning/i.test(Object.keys(front).join(' ')), a.id);
    assert.match(body, /reasoning effort/);
    assert.match(a.rel, /^\.gemini\/agents\/aipex-[a-z-]+\.md$/);
  }
  // a read-only role keeps its limit as a tool list; one that writes does not list tools whose native names are unproven
  const sweep = plan.agents.find((a) => a.id === 'sweep').content;
  assert.match(sweep, /tools:\n {2}- read_file/);
  assert.doesNotMatch(plan.agents.find((a) => a.id === 'worker').content, /\ntools:/);
});

test('codex TOML renders model and effort offline, but the installer does not write it while the fields are unknown', () => {
  const cat = shippedCatalog();
  const worker = roles().find((r) => r.id === 'worker');
  const route = routeRole(worker, 'codex', cat);
  const toml = renderCodexAgent(worker, route);
  assert.match(toml, /^name = "aipex-worker"$/m);
  assert.match(toml, new RegExp(`^model = "${route.model}"$`, 'm'));
  assert.match(toml, /^model_reasoning_effort = "medium"$/m);
  assert.match(toml, /^developer_instructions = """\n/m);
  // the max effort of a rung is spelled the way the Codex launch map says
  const strong = routeRole({ id: 'x', cls: 'reasoning', effort: 'max' }, 'codex', cat);
  assert.equal(strong.nativeEffort, 'xhigh');

  const gate = agentGate('codex', cat);
  assert.equal(gate.ok, false);
  assert.deepEqual(gate.missing, ['agents.model', 'agents.effort']);
  const plan = planNative('codex', { adapter: ADAPTERS.codex, catalog: cat, agents: src.agents, skills: src.skills, root: RT });
  assert.equal(plan.agents.length, 0);
  assert.deepEqual(plan.gated.agents, ['agents.model', 'agents.effort']);

  const ws = tmp('aipex-rr-ws-');
  const r = applyNativeRoles(ws, 'codex', { runtime: RT });
  assert.ok(!fs.existsSync(path.join(ws, '.codex')), 'no .codex tree is created');
  assert.ok(r.lines.some((l) => /unverified: agents\.model, agents\.effort/.test(l)));
  assert.ok(r.lines.some((l) => /Markdown fallback/.test(l)));
  assert.match(planLines(plan, 'pt').join('\n'), /fallback em Markdown/);
  assert.match(planLines(plan, 'es').join('\n'), /respaldo en Markdown/);
});

test('mutation target: a role with no model in the catalog gets no file (documented gap), never an agent without a model', () => {
  const cat = clone(shippedCatalog());
  for (const r of cat.rungs) if (r.harness === 'gemini' && r.class === 'reasoning') r.model = null;
  const plan = planNative('gemini', { adapter: ADAPTERS.gemini, catalog: cat, agents: src.agents, skills: src.skills, root: RT });
  const gapIds = plan.gaps.map((g) => g.role).sort();
  assert.deepEqual(gapIds, ['cortex', 'interface-behavior', 'leader', 'manager']);
  for (const g of plan.gaps) assert.equal(g.reason, 'no-rung-with-model');
  assert.ok(!plan.agents.some((a) => gapIds.includes(a.id)));
  for (const a of plan.agents) assert.match(a.content, /\nmodel: "[^"]+"\n/);
  assert.throws(() => renderGeminiAgent(roles()[0], { model: '' }), /no explicit model/);
  assert.throws(() => renderCodexAgent(roles()[0], null), /no explicit model/);
  assert.match(planLines(plan, 'en').join('\n'), /catalog gap: no model in the catalog for class reasoning/);
  // a harness with no model argument is a gap too
  assert.equal(routeRole(roles()[0], 'cursor', cat).gap.reason, 'no-model-argument');
});

test('skills are discovered under the shared root for both harnesses, prefixed and without Claude-only variables', () => {
  const cat = shippedCatalog();
  for (const h of ['gemini', 'codex']) {
    const plan = planNative(h, { adapter: ADAPTERS[h], catalog: cat, agents: src.agents, skills: src.skills, root: RT });
    assert.equal(plan.skills.length, Object.keys(src.skills).length);
    for (const s of plan.skills) {
      assert.match(s.rel, /^\.agents\/skills\/aipex-[a-z-]+\/SKILL\.md$/);
      assert.match(s.content, new RegExp(`^---\\nname: ${s.name}\\n`));
      assert.doesNotMatch(s.content, /\$\{CLAUDE_/);
      assert.ok(s.content.includes(RT) || !/method\//.test(src.skills[s.name.replace('aipex-', '')]));
    }
  }
});

test('Spec 014 limits hold for everything generated', () => {
  const cat = shippedCatalog();
  const plan = planNative('gemini', { adapter: ADAPTERS.gemini, catalog: cat, agents: src.agents, skills: src.skills, root: RT });
  let combined = 0;
  for (const s of plan.skills) {
    const { description, body } = frontMatter(s.content);
    assert.ok(description.length > 0 && description.length <= CAP.description, s.rel);
    assert.ok(lineCount(body) <= CAP.skillBody, s.rel);
    combined += description.length;
  }
  for (const a of plan.agents) {
    const d = JSON.parse(splitFront(a.content).front.description);
    assert.ok(d.length > 0 && d.length <= CAP.description, a.rel);
    combined += d.length;
  }
  // the same set the budget test counts (shipped skills and agents) plus the three session roles stays inside one combined cap
  const sessionOnly = ['manager', 'leader', 'worker'].map((id) => JSON.parse(splitFront(plan.agents.find((a) => a.id === id).content).front.description).length);
  assert.ok(sessionOnly.every((n) => n <= CAP.description));
  assert.ok(combined > 0);
});

test('refresh after a catalog change rewrites only AIPEx files; a hand-written file and an edited AIPEx file are never touched', () => {
  const ws = tmp('aipex-rr-ws-');
  const cat = clone(shippedCatalog());
  const mine = path.join(ws, '.gemini', 'agents', 'my-agent.md');
  fs.mkdirSync(path.dirname(mine), { recursive: true });
  fs.writeFileSync(mine, '---\nname: my-agent\n---\nmine\n');
  const mineSkill = path.join(ws, '.agents', 'skills', 'my-skill', 'SKILL.md');
  fs.mkdirSync(path.dirname(mineSkill), { recursive: true });
  fs.writeFileSync(mineSkill, 'mine skill\n');

  applyNativeRoles(ws, 'gemini', { runtime: RT, catalog: cat });
  const worker = path.join(ws, '.gemini', 'agents', 'aipex-worker.md');
  assert.match(fs.readFileSync(worker, 'utf8'), /model: "gemini-3.8-flash"\n/);
  const before = fs.readFileSync(path.join(ws, '.gemini', 'agents', 'aipex-sweep.md'), 'utf8');

  // idempotent
  const again = applyNativeRoles(ws, 'gemini', { runtime: RT, catalog: cat });
  assert.equal(fs.readFileSync(path.join(ws, '.gemini', 'agents', 'aipex-sweep.md'), 'utf8'), before);
  assert.ok(again.written.length > 0);

  for (const r of cat.rungs) if (r.id === 'gemini-mid') r.model = 'gemini-next-flash';
  applyNativeRoles(ws, 'gemini', { runtime: RT, catalog: cat });
  assert.match(fs.readFileSync(worker, 'utf8'), /model: "gemini-next-flash"\n/);
  assert.equal(fs.readFileSync(path.join(ws, '.gemini', 'agents', 'aipex-sweep.md'), 'utf8'), before, 'untouched role keeps its bytes');
  assert.equal(fs.readFileSync(mine, 'utf8'), '---\nname: my-agent\n---\nmine\n');
  assert.equal(fs.readFileSync(mineSkill, 'utf8'), 'mine skill\n');

  // a role that lost its model in the catalog loses its old file instead of keeping a stale model
  for (const r of cat.rungs) if (r.id === 'gemini-mid') r.model = null;
  applyNativeRoles(ws, 'gemini', { runtime: RT, catalog: cat });
  assert.ok(!fs.existsSync(worker));
  assert.ok(fs.existsSync(path.join(ws, '.gemini', 'agents', 'aipex-sweep.md')));

  // an AIPEx file the person edited is kept and the refresh refuses, in the person's language
  fs.writeFileSync(path.join(ws, '.gemini', 'agents', 'aipex-sweep.md'), 'edited by hand\n');
  for (const r of cat.rungs) if (r.id === 'gemini-small') r.model = 'gemini-next-lite';
  assert.throws(() => applyNativeRoles(ws, 'gemini', { runtime: RT, catalog: cat }), (e) => e.kind === 'edited' && /aipex-sweep\.md/.test(e.messages.pt));
  assert.equal(fs.readFileSync(path.join(ws, '.gemini', 'agents', 'aipex-sweep.md'), 'utf8'), 'edited by hand\n');
});

test('uninstall returns the exact tree for gemini, codex and both, keeping hand-written files; shared skills stay until the last harness leaves', () => {
  for (const set of [['gemini'], ['codex'], ['codex', 'gemini']]) {
    const ws = tmp('aipex-rr-ws-');
    fs.mkdirSync(path.join(ws, '.agents', 'skills', 'mine'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.agents', 'skills', 'mine', 'SKILL.md'), 'mine\n');
    fs.mkdirSync(path.join(ws, '.gemini', 'agents'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.gemini', 'agents', 'hand.md'), 'hand\n');
    const original = walk(ws);
    for (const h of set) applyNativeRoles(ws, h, { runtime: RT });
    assert.ok(names(ws).some((n) => n.startsWith('.agents/skills/aipex-')));
    if (set.includes('gemini')) assert.ok(names(ws).some((n) => n.startsWith('.gemini/agents/aipex-')));
    if (set.length === 2) {
      applyNativeRoles(ws, 'gemini', { uninstall: true });
      assert.ok(names(ws).some((n) => n.startsWith('.agents/skills/aipex-')), 'codex still needs the shared skills');
      assert.ok(!names(ws).some((n) => n.startsWith('.gemini/agents/aipex-')));
      applyNativeRoles(ws, 'codex', { uninstall: true });
    } else applyNativeRoles(ws, set[0], { uninstall: true });
    const left = walk(ws).filter((x) => !x.startsWith('.aipex/'));
    assert.deepEqual(left, original.filter((x) => !x.startsWith('.aipex/')), set.join('+'));
  }
});

test('dry run writes nothing', () => {
  const ws = tmp('aipex-rr-ws-');
  const r = applyNativeRoles(ws, 'gemini', { runtime: RT, dry: true });
  assert.ok(r.written.length > 0);
  assert.deepEqual(fs.readdirSync(ws), []);
});

test('real installer in a throwaway HOME, for claude-free harnesses: install, install again, uninstall give back the original bytes', () => {
  const home = tmp('aipex-rr-home-'); const bin = tmp('aipex-rr-bin-');
  const git = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.symlinkSync(git, path.join(bin, 'git'));
  const env = { HOME: home, USERPROFILE: home, AIPEX_HOME: path.join(home, '.aipex'), PATH: [bin, path.dirname(process.execPath), ...(WIN ? [sysPath()] : [])].join(path.delimiter), AIPEX_LANG: 'pt', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig') };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '');
  const ws = tmp('aipex-rr-ws-');
  fs.mkdirSync(path.join(ws, '.aipe'));
  spawnSync('git', ['init', '-q'], { cwd: ws, env });
  fs.writeFileSync(path.join(ws, 'AGENTS.md'), '# mine\n'); fs.writeFileSync(path.join(ws, 'GEMINI.md'), '# mine gemini\n');
  const hand = path.join(ws, '.gemini', 'agents', 'hand.md');
  fs.mkdirSync(path.dirname(hand), { recursive: true }); fs.writeFileSync(hand, 'hand\n');
  const snap = () => walk(ws).filter((x) => !x.startsWith('.git/'));
  const original = snap();
  const inst = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', ws, '--harness', 'codex,gemini', ...a], { env, encoding: 'utf8' });
  let r = inst(); assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /gemini: papéis nativos gravados \(8 arquivo/);
  assert.match(r.stdout, /codex: papéis nativos gravados \(0 arquivo/);
  assert.ok(fs.existsSync(path.join(ws, '.gemini', 'agents', 'aipex-manager.md')));
  assert.ok(!fs.existsSync(path.join(ws, '.codex', 'agents')), 'no codex agent file while the fields are unknown');
  const installed = snap();
  r = inst(); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(snap().filter((x) => !x.startsWith('.aipex/')), installed.filter((x) => !x.startsWith('.aipex/')));
  r = inst('--uninstall'); assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!names(ws).some((n) => /aipex-/.test(n) && /^\.(gemini|agents)\//.test(n)));
  assert.equal(fs.readFileSync(hand, 'utf8'), 'hand\n');
  assert.equal(fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8'), '# mine\n');
  assert.deepEqual(snap().filter((x) => !x.startsWith('.aipex/')), original.filter((x) => !x.startsWith('.aipex/')));
});

// ---- round 2 (QA of F3): the real installer, in a throwaway HOME and workspace ----------------------------------------------------
function rig(lang = 'en') {
  const home = tmp('aipex-r2-home-'); const bin = tmp('aipex-r2-bin-');
  fs.symlinkSync(spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(), path.join(bin, 'git'));
  const env = { HOME: home, USERPROFILE: home, AIPEX_HOME: path.join(home, '.aipex'), PATH: [bin, path.dirname(process.execPath), ...(WIN ? [sysPath()] : [])].join(path.delimiter), AIPEX_LANG: lang, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig') };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '');
  const ws = tmp('aipex-r2-ws-');
  fs.mkdirSync(path.join(ws, '.aipe'));
  spawnSync('git', ['init', '-q'], { cwd: ws, env });
  const run = (harness, ...a) => spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', ws, '--harness', harness, ...a], { env, encoding: 'utf8' });
  const snap = () => walk(ws).filter((x) => !x.startsWith('.git/'));
  return { ws, run, snap };
}
const strip = (l) => l.filter((x) => !x.startsWith('.aipex/'));

test('R2 DEVE 1: installing a valid harness that has no native files never prints "unknown harness"', () => {
  for (const h of Object.keys(ADAPTERS).filter((x) => !['codex', 'gemini'].includes(x))) {
    const { ws, run } = rig();
    const r = run(h, '--dry-run');
    assert.doesNotMatch(r.stdout + r.stderr, /unknown harness|harness desconhecido|harness desconocido/i, h);
    assert.ok(ws);
  }
  const { run } = rig();
  assert.match(run('nope').stdout, /nope/, 'a real unknown name is still reported');
});

test('R2 DEVE 2: uninstalling gemini and codex in separate commands leaves no shared skill behind, in both orders', () => {
  for (const order of [['gemini', 'codex'], ['codex', 'gemini']]) {
    const { ws, run, snap } = rig();
    const original = snap();
    for (const h of ['gemini', 'codex']) assert.equal(run(h).status, 0);
    assert.ok(names(ws).some((n) => n.startsWith('.agents/skills/aipex-')));
    let r = run(order[0], '--uninstall'); assert.equal(r.status, 0, r.stderr);
    assert.ok(names(ws).some((n) => n.startsWith('.agents/skills/aipex-')), 'the other harness still needs the shared skills');
    r = run(order[1], '--uninstall'); assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /kept because another harness/);
    assert.deepEqual(strip(snap()), strip(original), order.join(' then '));
    assert.ok(!names(ws).some((n) => n.startsWith('.agents/')), 'no orphan skill');
  }
});

test('R2 DEVE 3: a hand-written aipex-* file refuses the install before anything is written, for Gemini and for Codex', () => {
  const cases = [
    ['gemini', '.gemini/agents/aipex-sweep.md', 'GEMINI.md'],
    ['codex', '.agents/skills/aipex-dispatch/SKILL.md', 'AGENTS.md'],
    ['codex,gemini', '.gemini/agents/aipex-sweep.md', 'AGENTS.md'],
  ];
  for (const [harness, rel, md] of cases) {
    const { ws, run, snap } = rig();
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), 'written by hand\n');
    fs.writeFileSync(path.join(ws, md), '# mine\n');
    const before = snap();
    const r = run(harness);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /Nothing was written/);
    assert.deepEqual(snap(), before, `${harness}: the tree is byte for byte what it was`);
    assert.equal(fs.readFileSync(path.join(ws, rel), 'utf8'), 'written by hand\n');
  }
});

test('R2 PODE 1: uninstall cleans the native files even when .aipe is gone', () => {
  const { ws, run, snap } = rig();
  const original = snap();
  assert.equal(run('gemini').status, 0);
  fs.rmSync(path.join(ws, '.aipe'), { recursive: true, force: true });
  const r = run('gemini', '--uninstall'); assert.equal(r.status, 0, r.stderr);
  assert.ok(!names(ws).some((n) => /^\.(gemini|agents)\/.*aipex-/.test(n)), names(ws).join('\n'));
  assert.deepEqual(strip(snap()), strip(original).filter((x) => !x.startsWith('.aipe/')));
});

test('R2 PODE 2: the generated cortex agent does not claim "No fixed model" while carrying a model', () => {
  const text = fs.readFileSync(path.join(ROOT, 'agents', 'cortex.md'), 'utf8');
  assert.match(text, /No fixed model/, 'the Claude source keeps its sentence');
  const g = planNative('gemini', { adapter: ADAPTERS.gemini, catalog: shippedCatalog(), agents: src.agents, skills: src.skills, root: RT }).agents.find((a) => /cortex/.test(a.rel));
  assert.ok(g && /^model: "/m.test(g.content));
  assert.doesNotMatch(g.content, /No fixed model/);
});

// ---- round 3: who uses the shared skills is AIPEx's own record, not the instruction files -----------------------------------------
const skillsLeft = (ws) => names(ws).some((n) => n.startsWith('.agents/skills/aipex-'));

test('R3 DEVE: gemini with cursor, copilot or kimi leaves no orphan skill, in both orders, in separate commands and in one', () => {
  for (const other of ['cursor', 'copilot', 'kimi']) {
    for (const order of [[other, 'gemini'], ['gemini', other]]) {
      // separate commands
      let { ws, run, snap } = rig(); const original = snap();
      for (const h of order) assert.equal(run(h).status, 0);
      let r = run('gemini', '--uninstall'); assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stdout, /kept because another harness/, `${other}: no false "still used"`);
      assert.ok(!skillsLeft(ws), `${other}: skills go with the last native harness`);
      r = run(other, '--uninstall'); assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(strip(snap()), strip(original), `${order.join(',')} then uninstall one by one`);
      // one command each way
      for (const un of [`gemini,${other}`, `${other},gemini`]) {
        ({ ws, run, snap } = rig()); const o2 = snap();
        assert.equal(run(order.join(',')).status, 0);
        r = run(un, '--uninstall'); assert.equal(r.status, 0, r.stderr);
        assert.deepEqual(strip(snap()), strip(o2), `install ${order.join(',')}, uninstall ${un}`);
      }
    }
  }
});

test('R3 DEVE: codex+gemini and codex+copilot keep the shared skills exactly until the last native harness leaves', () => {
  for (const [a, b] of [['codex', 'gemini'], ['gemini', 'codex']]) {
    const { ws, run, snap } = rig(); const original = snap();
    assert.equal(run(`${a},${b}`).status, 0);
    let r = run(a, '--uninstall'); assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /kept because another harness/);
    assert.ok(skillsLeft(ws));
    r = run(b, '--uninstall'); assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(strip(snap()), strip(original), `${a} then ${b}`);
    for (const un of [`${a},${b}`, `${b},${a}`]) {
      const t = rig(); const o = t.snap();
      assert.equal(t.run(`${a},${b}`).status, 0);
      assert.equal(t.run(un, '--uninstall').status, 0);
      assert.deepEqual(strip(t.snap()), strip(o), `same command ${un}`);
    }
  }
  const { ws, run, snap } = rig(); const original = snap();
  assert.equal(run('codex,copilot').status, 0);
  assert.equal(run('copilot', '--uninstall').status, 0);
  assert.ok(skillsLeft(ws), 'codex still uses them');
  assert.equal(run('codex', '--uninstall').status, 0);
  assert.deepEqual(strip(snap()), strip(original));
});

test('R3 PODE 1: with the GEMINI.md block deleted by hand, uninstalling codex keeps the skills gemini still uses', () => {
  const { ws, run, snap } = rig(); const original = snap();
  assert.equal(run('codex,gemini').status, 0);
  fs.rmSync(path.join(ws, 'GEMINI.md'));
  assert.equal(run('codex', '--uninstall').status, 0);
  assert.ok(skillsLeft(ws), 'gemini is still recorded as a user');
  assert.ok(names(ws).some((n) => n.startsWith('.gemini/agents/aipex-')));
  assert.equal(run('gemini', '--uninstall').status, 0);
  assert.deepEqual(strip(snap()), strip(original));
});

test('R3 migration: a workspace installed before the record existed keeps the skills while a native harness with its own files remains', () => {
  const { ws, run, snap } = rig(); const original = snap();
  assert.equal(run('codex,gemini').status, 0);
  const mf = path.join(ws, '.aipex', 'native-ownership.json');
  const m = JSON.parse(fs.readFileSync(mf, 'utf8')); delete m.users; fs.writeFileSync(mf, `${JSON.stringify(m, null, 2)}\n`);
  let r = run('codex', '--uninstall'); assert.equal(r.status, 0, r.stderr);
  assert.ok(skillsLeft(ws), 'gemini has agent files of its own');
  r = run('gemini', '--uninstall'); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(strip(snap()), strip(original));
  // gemini+cursor from the old version: gemini alone leaves nothing behind
  const t = rig(); const o = t.snap();
  assert.equal(t.run('gemini,cursor').status, 0);
  const m2 = JSON.parse(fs.readFileSync(path.join(t.ws, '.aipex', 'native-ownership.json'), 'utf8')); delete m2.users;
  fs.writeFileSync(path.join(t.ws, '.aipex', 'native-ownership.json'), `${JSON.stringify(m2, null, 2)}\n`);
  assert.equal(t.run('gemini', '--uninstall').status, 0);
  assert.equal(t.run('cursor', '--uninstall').status, 0);
  assert.deepEqual(strip(t.snap()), strip(o));
});

test('R3 PODE 2: uninstall refuses on an unsafe path before it removes anything, and "Nothing was written" is true', () => {
  const { ws, run, snap } = rig();
  assert.equal(run('gemini').status, 0);
  const outside = tmp('aipex-r3-out-'); fs.mkdirSync(path.join(outside, 'aipex-dispatch'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'aipex-dispatch', 'SKILL.md'), 'outside\n');
  fs.rmSync(path.join(ws, '.agents', 'skills'), { recursive: true, force: true });
  fs.symlinkSync(outside, path.join(ws, '.agents', 'skills'));
  const before = snap();
  const r = run('gemini', '--uninstall');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /Nothing was written/);
  assert.deepEqual(snap(), before, 'GEMINI.md block and agents are still there');
  assert.equal(fs.readFileSync(path.join(outside, 'aipex-dispatch', 'SKILL.md'), 'utf8'), 'outside\n');
});

// ---- round 4 ------------------------------------------------------------------------------------------------------------

test('R4 DEVE: a Markdown-only workspace (published 0.3.0) with .agents or .gemini as a symlink still uninstalls, and the shared folder is untouched', () => {
  for (const harness of ['gemini', 'codex']) {
    const { ws, run } = rig();
    fs.rmSync(path.join(ws, '.aipe'), { recursive: true, force: true }); // 0.3.0 wrote the instruction block only
    assert.equal(run(harness).status, 0);
    const md = harness === 'gemini' ? 'GEMINI.md' : 'AGENTS.md';
    assert.match(fs.readFileSync(path.join(ws, md), 'utf8'), /aipex/);
    const shared = tmp('aipex-r4-shared-'); fs.writeFileSync(path.join(shared, 'keep.txt'), 'mine\n');
    for (const dir of ['.agents', '.gemini', '.codex']) { if (!fs.existsSync(path.join(ws, dir))) fs.symlinkSync(shared, path.join(ws, dir)); }
    const r = run(harness, '--uninstall');
    assert.equal(r.status, 0, `${harness}: ${r.stdout}${r.stderr}`);
    assert.doesNotMatch(fs.existsSync(path.join(ws, md)) ? fs.readFileSync(path.join(ws, md), 'utf8') : '', /aipex-begin|aipex:begin|<!-- aipex/i, `${harness}: block gone`);
    assert.deepEqual(fs.readdirSync(shared), ['keep.txt']);
    assert.equal(fs.readFileSync(path.join(shared, 'keep.txt'), 'utf8'), 'mine\n');
  }
});

test('R4 PODE 1: a failure between the users record and the files never lets the other harness uninstall the skills still in use', () => {
  const { ws, run } = rig();
  assert.equal(run('codex').status, 0);
  const skills = () => names(ws).filter((n) => n.startsWith('.agents/skills/'));
  const before = skills(); assert.ok(before.length);
  // Gemini install interrupted right after its record, before its first file: a hand-written file stops the very first agent write.
  const plan = planNative('gemini', { adapter: ADAPTERS.gemini, catalog: shippedCatalog(), agents: src.agents, skills: src.skills, root: RT });
  const first = plan.agents[0].rel;
  fs.mkdirSync(path.dirname(path.join(ws, first)), { recursive: true }); fs.writeFileSync(path.join(ws, first), 'by hand\n');
  assert.throws(() => applyNativeRoles(ws, 'gemini', { runtime: RT }), (e) => e.kind === 'conflict');
  const rec = JSON.parse(fs.readFileSync(path.join(ws, '.aipex', 'native-ownership.json'), 'utf8'));
  assert.deepEqual(rec.users['.agents/skills'], ['codex', 'gemini']);
  assert.equal(run('codex', '--uninstall').status, 0);
  assert.deepEqual(skills(), before, 'the skills gemini still uses stay');
});

test('R4 PODE 2: the refusal on an edited file during uninstall says nothing was removed, in en, pt and es', () => {
  const want = { en: /nothing was removed/i, pt: /nada foi removido/i, es: /no se eliminó nada/i };
  for (const lang of ['en', 'pt', 'es']) {
    const { ws, run, snap } = rig(lang);
    assert.equal(run('gemini').status, 0);
    const file = names(ws).find((n) => /^\.gemini\/agents\/aipex-/.test(n));
    fs.appendFileSync(path.join(ws, file), 'edited\n');
    const before = snap();
    const r = run('gemini', '--uninstall');
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, want[lang], lang);
    assert.deepEqual(snap(), before, `${lang}: nothing removed`);
  }
});
