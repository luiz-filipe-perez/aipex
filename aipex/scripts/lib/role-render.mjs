// Spec 046 F3: pure rendering of AIPEx roles and skills into native Codex and Gemini files. No file, environment or clock
// is read here except the shipped sources the caller hands in; writing is the job of `native-roles.mjs`, through the
// F2 ownership layer. Rule of this slice: no generated agent inherits a model silently. A role whose class has no
// model in the catalog is a documented CATALOG GAP: no file is rendered for it and the Markdown fallback stays.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PARITY = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data', 'harness-verification.json'), 'utf8')).parity;

// A native file always carries a model, so the source's "No fixed model" sentence (true for the Claude agent only) is not copied into it.
const stripNoModel = (d) => d.replace(/\s*No fixed model:[^.]*\./, '').trim();
const CLASSES = ['fast', 'standard', 'reasoning', 'frontier'];
const EFFORTS = ['low', 'medium', 'high', 'max'];

// The three session roles are not files in `aipex/agents/`; their text lives here, small on purpose (Spec 014).
export const SESSION_ROLES = Object.freeze({
  manager: {
    description: 'Coordinates leaders across fronts: plans, dispatches with an explicit model, checks the evidence. Never implements.',
    cls: 'reasoning', effort: 'high', tools: ['Read', 'Grep', 'Glob', 'Bash'],
    body: [
      'You are the AIPEx manager. You coordinate leaders; you do not implement.',
      '',
      'Fixed rules, always:',
      '- Before opening any worker or subagent, run `aipex route --kind <k>` and use only its JSON: the model is always explicit.',
      '- Follow the skills aipex-leadership, aipex-dispatch and aipex-operate-laws.',
      '- Read the evidence yourself before you say a piece is done.',
    ].join('\n'),
  },
  leader: {
    description: 'Owns one front: splits it into units, dispatches workers with an explicit model, checks and reports upward.',
    cls: 'reasoning', effort: 'medium', tools: ['Read', 'Grep', 'Glob', 'Bash'],
    body: [
      'You are an AIPEx leader. You own one front and report to your manager.',
      '',
      'Fixed rules, always:',
      '- Split the front into independent units and give each worker a brief with the goal, the files, what is already known and how to check.',
      '- Before each dispatch run `aipex route --kind <k>`; never leave the model to the harness default.',
      '- Follow the skills aipex-leadership, aipex-dispatch and aipex-proportional-checks.',
    ].join('\n'),
  },
  worker: {
    description: 'Implements one defined unit, tests it, commits and reports to whoever started it. Orchestrates nobody.',
    cls: 'standard', effort: 'medium', tools: ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash'],
    body: [
      'You are an AIPEx worker. You do one defined unit and report to whoever started you.',
      '',
      'Fixed rules, always:',
      '- Stay inside the files and limits of your brief; two attempts on a blocker, then deliver and say what is left.',
      '- Test what you changed and commit at a green point.',
      '- Do not open other sessions or subagents.',
    ].join('\n'),
  },
});

const parseList = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);

/** Splits `---` front matter into flat key/value strings and the body. */
export function splitFront(text) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { front: {}, body: text };
  const front = {};
  for (const line of m[1].split('\n')) {
    const k = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (k) front[k[1]] = k[2].trim();
  }
  return { front, body: text.slice(m[0].length) };
}

/** A neutral role from one shipped agent file: Claude's `model` alias only says its class, never a model for another harness. */
export function roleFromAgent(text, fallbackId, catalog = {}) {
  // The class of the file's Claude alias comes from the catalog's own Claude rungs: no model name lives in this file.
  const classOfAlias = Object.fromEntries((catalog.rungs || []).filter((r) => r.harness === 'claude' && r.model).map((r) => [r.model, r.class]));
  const { front, body } = splitFront(text);
  const id = front.name || fallbackId;
  const cls = classOfAlias[front.model] || 'reasoning';
  const effort = EFFORTS.includes(front.effort) ? front.effort : 'high';
  return { id, description: stripNoModel(front.description || ''), cls, effort, tools: parseList(front.tools), body: body.replace(/^\n+/, '').replace(/\s+$/, '') };
}

/** Every role, in a stable order: the shipped agents (read by the caller) and the three session roles. */
export function neutralRoles(agentTexts, catalog = {}) {
  const roles = Object.entries(agentTexts).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, text]) => roleFromAgent(text, id, catalog));
  for (const [id, r] of Object.entries(SESSION_ROLES)) roles.push({ id, ...r });
  return roles;
}

// ---- model routing ----------------------------------------------------------------------------------------------------

const EI = (e) => EFFORTS.indexOf(e);
const usable = (r) => r && CLASSES.includes(r.class) && !r.retired && typeof r.model === 'string' && r.model.trim() !== '';

/** The nearest effort the rung offers (a rung without `efforts` offers none: the effort is then left out). */
function clampEffort(want, offered) {
  if (!Array.isArray(offered) || offered.length === 0) return null;
  const ok = offered.filter((e) => EI(e) >= 0);
  if (ok.includes(want)) return want;
  return ok.slice().sort((a, b) => Math.abs(EI(a) - EI(want)) - Math.abs(EI(b) - EI(want)) || EI(a) - EI(b))[0] || null;
}

/**
 * The explicit model for one role on one harness, from the catalog. `{ gap }` when the catalog has no rung with a model for
 * the role's class: the caller then writes no native file and the Markdown fallback (`aipex route`) stays in charge.
 */
export function routeRole(role, harness, catalog) {
  const launch = (catalog.harnesses || {})[harness]?.launch;
  if (!launch || !Array.isArray(launch.model) || launch.model.length === 0) return { gap: { role: role.id, harness, class: role.cls, reason: 'no-model-argument' } };
  const rungs = (catalog.rungs || []).filter((r) => r.harness === harness && r.class === role.cls && usable(r))
    .sort((a, b) => (b.capability || 0) - (a.capability || 0) || (a.id < b.id ? -1 : 1));
  const rung = rungs[0];
  if (!rung) return { gap: { role: role.id, harness, class: role.cls, reason: 'no-rung-with-model' } };
  const effort = clampEffort(role.effort, rung.efforts);
  const map = launch.effort?.map || {};
  return { model: rung.model, rung: rung.id, effort, nativeEffort: effort ? (map[effort] || effort) : null, verified: rung.verified !== false };
}

// ---- gates: what may be generated, from the F1 proofs ------------------------------------------------------------------

const fieldsOf = (harness, parity) => parity?.harnesses?.[harness]?.fields || {};
const st = (fields, k) => fields[k]?.status || 'unknown';

/**
 * Agents are generated for a harness only when its role-file schema is proven for the file, the model field and, when the
 * harness takes an effort at all, the effort field (or the schema is proven to have none). Otherwise `{ ok:false, missing }`.
 */
export function agentGate(harness, catalog, parity = PARITY) {
  const f = fieldsOf(harness, parity);
  const missing = [];
  if (st(f, 'agents.file') !== 'native') missing.push('agents.file');
  if (st(f, 'agents.model') !== 'native') missing.push('agents.model');
  const how = (catalog.harnesses || {})[harness]?.launch?.effort?.how || 'none';
  const effortState = st(f, 'agents.effort');
  if (how === 'none' ? effortState !== 'unsupported' && effortState !== 'native' : effortState !== 'native') missing.push('agents.effort');
  return missing.length ? { ok: false, missing } : { ok: true, missing: [] };
}

/** Skills are generated only for a proven skill root. */
export function skillGate(harness, parity = PARITY) {
  return st(fieldsOf(harness, parity), 'skills.roots') === 'native' ? { ok: true, missing: [] } : { ok: false, missing: ['skills.roots'] };
}

// ---- renderers ----------------------------------------------------------------------------------------------------------

const agentName = (id) => `aipex-${id}`;
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();
const yamlStr = (s) => JSON.stringify(oneLine(s)); // a JSON string is a valid YAML double-quoted scalar

// Gemini built-in tool names seen in the shipped documentation (F1 fixtures); a tool without a seen name is not listed.
const GEMINI_TOOLS = { Read: 'read_file', Grep: 'grep_search', Bash: 'run_shell_command' };
const WRITES = new Set(['Edit', 'Write']);

const effortLine = (effort) => (effort ? `Work at ${effort} reasoning effort: let the depth of your reasoning and your checks match it.` : '');

/** `.gemini/agents/aipex-<id>.md`: frontmatter with the explicit model; no effort field exists, so the role's own effort goes in the prompt. */
export function renderGeminiAgent(role, route) {
  if (!route || !route.model) throw new Error(`role ${role.id}: no explicit model, refusing to render`);
  const lines = ['---', `name: ${agentName(role.id)}`, `description: ${yamlStr(role.description)}`, 'kind: local'];
  // A read-only role keeps that limit as a tool list; a role that writes inherits the harness tools (its names are not proven).
  if (!role.tools.some((t) => WRITES.has(t))) {
    const tools = [...new Set(role.tools.map((t) => GEMINI_TOOLS[t]).filter(Boolean))];
    if (tools.length) lines.push('tools:', ...tools.map((t) => `  - ${t}`));
  }
  lines.push(`model: ${yamlStr(route.model)}`, '---', '');
  const prompt = [role.body, effortLine(role.effort)].filter(Boolean).join('\n\n');
  return `${lines.join('\n')}\n${prompt}\n`;
}

const tomlStr = (s) => JSON.stringify(oneLine(s)); // a JSON string is a valid TOML basic string

/** TOML multi-line basic string. Backslash and `"""` are escaped; a control character other than tab or newline is refused. */
function tomlBlock(text) {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) throw new Error('control character in role text');
  return `"""\n${text.replaceAll('\\', '\\\\').replaceAll('"""', '""\\"').replace(/"$/, '\\"')}\n"""`;
}

/** `.codex/agents/aipex-<id>.toml`. Rendered and tested offline; the installer leaves it off until the Codex model and effort fields are proven. */
export function renderCodexAgent(role, route) {
  if (!route || !route.model) throw new Error(`role ${role.id}: no explicit model, refusing to render`);
  const lines = [`name = ${tomlStr(agentName(role.id))}`, `description = ${tomlStr(role.description)}`, `model = ${tomlStr(route.model)}`];
  if (route.nativeEffort) lines.push(`model_reasoning_effort = ${tomlStr(route.nativeEffort)}`);
  lines.push(`developer_instructions = ${tomlBlock(role.body)}`);
  return `${lines.join('\n')}\n`;
}

/** A shipped skill for another harness: the name is prefixed (owned file, no clash with the user's skills) and the Claude-only variables are resolved. */
export function renderSkill(text, { root }) {
  const { front, body } = splitFront(text);
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m || !front.name) throw new Error('skill without front matter name');
  const head = m[1].split('\n').map((l) => (/^name:\s*/.test(l) ? `name: aipex-${front.name.replace(/^aipex-/, '')}` : l)).join('\n');
  const fix = (s) => s.replaceAll('${CLAUDE_PLUGIN_ROOT}', root).replaceAll('${CLAUDE_SESSION_ID}', '<session-id>');
  return `---\n${fix(head)}\n---\n${fix(body)}`;
}

/** Skill folder name in the native root. */
export const skillDir = (name) => `aipex-${name.replace(/^aipex-/, '')}`;

/**
 * The whole native plan for one harness, pure: files to write, gaps, and what is gated off and why.
 * `adapter` is the `ADAPTERS[harness]` record (native paths), `agents` the shipped agent texts by id, `skills` the shipped skill texts by name.
 */
export function planNative(harness, { adapter, catalog, agents, skills, root, parity = PARITY }) {
  const out = { harness, catalog, agents: [], skills: [], gaps: [], unverified: [], gated: {} };
  const nat = adapter?.native || {};
  const sg = skillGate(harness, parity);
  if (nat.skills && sg.ok) {
    for (const [name, text] of Object.entries(skills).sort(([a], [b]) => (a < b ? -1 : 1))) {
      out.skills.push({ name: skillDir(name), rel: nat.skills.path.replace('<name>', name.replace(/^aipex-/, '')), content: renderSkill(text, { root }) });
    }
  } else out.gated.skills = sg.missing;
  const ag = agentGate(harness, catalog, parity);
  const roles = neutralRoles(agents, catalog);
  const render = harness === 'gemini' ? renderGeminiAgent : harness === 'codex' ? renderCodexAgent : null;
  for (const role of roles) {
    const route = routeRole(role, harness, catalog);
    if (route.gap) { out.gaps.push(route.gap); continue; }
    if (!route.verified) out.unverified.push({ role: role.id, model: route.model });
    if (!(nat.agents && render && ag.ok)) continue;
    out.agents.push({ id: role.id, rel: nat.agents.path.replace('<name>', role.id), content: render(role, route), model: route.model, effort: route.effort, verified: route.verified });
  }
  if (!(nat.agents && render && ag.ok)) out.gated.agents = ag.missing.length ? ag.missing : ['agents'];
  return out;
}
