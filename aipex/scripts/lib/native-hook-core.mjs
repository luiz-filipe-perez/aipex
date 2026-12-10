// Spec 046 F4: the shared core of the native Codex and Gemini hooks. It adds nothing to the rules: the explicit-model guard is
// `guard.mjs` `decide` and the role context is `role.mjs context`, the same code the Claude hooks run. Here only the wire format
// of each harness (the schema proven in F1, `scripts/data/harness-verification.json`; the test inputs are hand-written from that schema, not recorded from a CLI) and the fail-safe policy live.
//
// Policy: input that cannot be read, or a tool the harness names differently from the proof, ALLOWS (`{}`, exit 0) and never prints a
// stack. Only an explicit, proven refusal denies. Codex exit code 2 is `unknown` in F1 and is never used; Gemini deny uses
// `decision: "deny"` with exit 0.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide } from '../guard.mjs';
import { fitContext, MAX_CTX } from './context-budget.mjs';
import { lang as envLang } from './common-i18n.mjs';

const ROLE = fileURLToPath(new URL('../role.mjs', import.meta.url));
export const HARNESSES = Object.freeze(['codex', 'gemini']);
export const EVENTS = Object.freeze(['session-start', 'pre-tool']);
/** The one shell tool each harness names, as named in the F1 schema (Codex matcher `Bash`; Gemini `run_shell_command`). Anything else is allowed. */
const SHELL_TOOL = { codex: 'Bash', gemini: 'run_shell_command' };
const EVENT_NAME = { codex: { 'session-start': 'SessionStart', 'pre-tool': 'PreToolUse' }, gemini: { 'session-start': 'SessionStart', 'pre-tool': 'BeforeTool' } };

const OVER = ['AIPEx context not injected: {actual} of {limit} characters.', 'Contexto do AIPEx não injetado: {actual} de {limit} caracteres.', 'Contexto de AIPEx no inyectado: {actual} de {limit} caracteres.'];
const TRUST = {
  codex: ['AIPEx wrote project hooks for Codex, but they do not run until you review and trust them in Codex yourself. Until then the instruction block in AGENTS.md carries the same rules.',
    'O AIPEx gravou hooks de projeto para o Codex, mas eles não rodam até você revisar e confiar neles no Codex. Até lá, o bloco de instruções do AGENTS.md traz as mesmas regras.',
    'AIPEx escribió hooks de proyecto para Codex, pero no se ejecutan hasta que los revises y confíes en ellos en Codex. Hasta entonces, el bloque de instrucciones de AGENTS.md lleva las mismas reglas.'],
  gemini: ['AIPEx wrote project hooks for Gemini, but Gemini ignores them while the folder is not trusted; trust the folder in Gemini yourself. Until then the instruction block in GEMINI.md carries the same rules.',
    'O AIPEx gravou hooks de projeto para o Gemini, mas o Gemini os ignora enquanto a pasta não é confiável; confie na pasta no Gemini. Até lá, o bloco de instruções do GEMINI.md traz as mesmas regras.',
    'AIPEx escribió hooks de proyecto para Gemini, pero Gemini los ignora mientras la carpeta no sea de confianza; confía en la carpeta en Gemini. Hasta entonces, el bloque de instrucciones de GEMINI.md lleva las mismas reglas.'],
};
const idx = (l) => (l === 'pt' ? 1 : l === 'es' ? 2 : 0);

/** The warning shown at install time (part 2) and by doctor: native hooks exist but are not active until the user trusts them. AIPEx never turns trust on. */
export function trustNotice(harness, lang = 'en') {
  const t = TRUST[harness];
  return t ? t[idx(lang)] : '';
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Parses the event JSON from `text`; null when it is not a JSON object. */
export function parseInput(text) {
  try { const j = JSON.parse(text); return isObj(j) ? j : null; } catch { return null; }
}

/** The text itself when it fits `MAX_CTX`, otherwise one explicit over-budget line (never a slice). */
export function capContext(text, l = 'en') {
  return fitContext(text, (o) => OVER[idx(l)].replace('{actual}', o.actual).replace('{limit}', o.limit), MAX_CTX).text;
}

/** SessionStart: the role context of `role.mjs context` for the session, capped at 1,200 characters (Spec 014 §4.2). */
export function sessionContext(harness, input, env = process.env, meta = {}) {
  const l = envLang(env);
  const cwd = typeof input.cwd === 'string' && path.isAbsolute(input.cwd) && fs.existsSync(input.cwd) ? input.cwd : undefined;
  const r = spawnSync(process.execPath, [ROLE, 'context', '--stdin'], { input: JSON.stringify(input), cwd, env, encoding: 'utf8', timeout: 5000, maxBuffer: 1 << 20 });
  // The role subprocess ran out of time (or was killed): the session starts without the context, and the hook says so on stderr.
  if (r.error?.code === 'ETIMEDOUT' || r.signal) { meta.note = 'timeout'; return {}; }
  let text = '';
  try { text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext || ''; } catch { return {}; }
  if (!text) return {};
  const fit = capContext(text, l);
  return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: fit } };
}

/** PreToolUse (Codex) / BeforeTool (Gemini): the explicit-model guard on the harness's shell tool. */
export function toolGuard(harness, input, env = process.env) {
  if (input.tool_name !== SHELL_TOOL[harness] || !isObj(input.tool_input)) return {};
  const d = decide({ cwd: input.cwd, tool_name: 'Bash', tool_input: input.tool_input }, env);
  if (!d.deny) return {};
  return harness === 'codex'
    ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.reason } }
    : { decision: 'deny', reason: d.reason };
}

/** Pure entry: `{ out }` is the JSON object for stdout. Never throws. */
export function run(harness, event, text, env = process.env) {
  if (!HARNESSES.includes(harness) || !EVENTS.includes(event)) return { out: {}, note: 'usage' };
  const input = parseInput(text);
  if (!input) return { out: {}, note: 'input' };
  try {
    if (event === 'pre-tool' && input.tool_name === SHELL_TOOL[harness] && !(isObj(input.tool_input) && typeof input.tool_input.command === 'string')) return { out: {}, note: 'nocommand' };
    const meta = {};
    const out = event === 'session-start' ? sessionContext(harness, input, env, meta) : toolGuard(harness, input, env);
    return { out, note: meta.note };
  } catch { return { out: {}, note: 'error' }; }
}

/** Process entry shared by `codex-hook.mjs` and `gemini-hook.mjs`: always exits 0, one JSON line, a one-line stderr note on bad input. */
export function cli(harness, argv, { stdin = 0, env = process.env, write = (s) => process.stdout.write(s), err = (s) => process.stderr.write(s) } = {}) {
  let text = '';
  try { text = fs.readFileSync(stdin, 'utf8'); } catch { /* no stdin: treated as unreadable input */ }
  const { out, note } = run(harness, argv[0], text, env);
  if (note) err(`aipex ${harness} hook: ${note === 'input' ? 'unreadable event input, allowed' : note === 'usage' ? 'usage: <session-start|pre-tool>' : note === 'nocommand' ? 'shell tool without a command string, not checked' : note === 'timeout' ? 'role context timed out, session started without it' : 'internal error, allowed'}\n`);
  write(`${JSON.stringify(out)}\n`);
  return 0;
}
