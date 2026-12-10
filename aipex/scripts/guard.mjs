// Spec 010 §3.10 explicit-model guard, as a Claude Code PreToolUse hook (`hooks/hooks.json`). It refuses
// (1) a subagent dispatch that names no role agent whose definition carries `model` and passes no model, and
// (2) a shell command that starts a catalog harness's `launch.command` without that harness's model flag.
// It checks that a model is explicit, not that `aipex route` chose it. No environment bypass. It refuses only once
// the router can answer: at least one account with a known billing (leader decision 2026-11-24, 010 §3.10).
// Before that, and on input it cannot read, it allows, so a fresh install never breaks the harness (020 §3.2).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lang as envLang } from './lib/common-i18n.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { loadEffectiveConfig, BILLINGS } from './lib/config-core.mjs';
import { userPath } from './lib/paths.mjs';

const SUBAGENT_TOOLS = ['Task', 'Agent'];
const HELP = new Set(['--version', '-v', '-V', '--help', '-h']);
const MSG = {
  subagent: ['This dispatch names no model, so it would inherit the session\'s. Run `aipex route` and pass its model.',
    'Este despacho não diz o modelo e herdaria o da sessão. Rode `aipex route` e passe o modelo dele.',
    'Este despacho no indica el modelo y heredaría el de la sesión. Ejecuta `aipex route` y pasa su modelo.'],
  shell: ['This command starts {h} without its model flag ({flag}), so it would use the harness default. Run `aipex route` and pass its model.',
    'Este comando abre {h} sem a opção de modelo ({flag}) e usaria o padrão do assistente. Rode `aipex route` e passe o modelo dele.',
    'Este comando abre {h} sin la opción de modelo ({flag}) y usaría el valor por defecto del asistente. Ejecuta `aipex route` y pasa su modelo.'],
};
export const I18N_TABLES = { MSG };
const explicit = (m) => typeof m === 'string' && m.trim() !== '' && m.trim() !== 'inherit';

/** The `model:` of a role agent file's frontmatter, or null. */
export function agentModel(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const m = fm && /^model:\s*["']?([^"'\s#]+)/m.exec(fm[1]);
  return m && explicit(m[1]) ? m[1] : null;
}

/** Folders where Claude Code finds role agents: project, user, and this plugin's own `agents/`. */
export function agentDirs(cwd, env) {
  const home = env.HOME || os.homedir();
  const dirs = [];
  if (cwd) dirs.push(path.join(cwd, '.claude', 'agents'));
  dirs.push(path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'agents'));
  dirs.push(env.CLAUDE_PLUGIN_ROOT ? path.join(env.CLAUDE_PLUGIN_ROOT, 'agents') : fileURLToPath(new URL('../agents', import.meta.url)));
  return dirs;
}

/**
 * Shell segments split on `&&`, `||`, `;`, `|` and newlines outside quotes, each a list of `{ t, quoted }`
 * tokens without leading `VAR=value`, `env` or `exec`.
 */
function segments(command) {
  const segs = [[]];
  let tok = null;
  let quote = null;
  const end = () => { if (tok) segs.at(-1).push(tok); tok = null; };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null; else tok.t += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch; tok = tok || { t: '', quoted: false }; tok.quoted = true;
    } else if (/[;|&\n]/.test(ch)) {
      end(); segs.push([]);
    } else if (/\s/.test(ch)) end();
    else { tok = tok || { t: '', quoted: false }; tok.t += ch; }
  }
  end();
  return segs.map((toks) => {
    let i = 0;
    while (i < toks.length && !toks[i].quoted && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[i].t) || toks[i].t === 'env' || toks[i].t === 'exec')) i++;
    return toks.slice(i);
  }).filter((t) => t.length);
}

/**
 * Pure decision: `{ deny: false }` or `{ deny: true, reason }`. `hasModelAgent(name)` says whether a role agent
 * of that name carries `model`; `harnesses` is the catalog's `harnesses` map; `lang` is `en`, `es` or `pt`.
 */
export function guardDecision(input, { hasModelAgent, harnesses = {}, lang = 'en' }) {
  const i = lang === 'pt' ? 1 : lang === 'es' ? 2 : 0;
  const tool = input && input.tool_name;
  const ti = (input && input.tool_input) || {};
  if (SUBAGENT_TOOLS.includes(tool)) {
    if (explicit(ti.model)) return { deny: false };
    const name = typeof ti.subagent_type === 'string' ? ti.subagent_type.trim() : '';
    if (name && hasModelAgent(name)) return { deny: false };
    return { deny: true, reason: MSG.subagent[i] };
  }
  if (tool === 'Bash' && typeof ti.command === 'string') {
    for (const seg of segments(ti.command)) {
      const toks = seg.map((x) => x.t);
      const first = path.basename(toks[0]);
      for (const [h, d] of Object.entries(harnesses)) {
        const L = d && d.launch;
        if (!L || !Array.isArray(L.command) || !L.command.length || !Array.isArray(L.model) || !L.model.length) continue;
        const [cmd, ...sub] = L.command;
        if (first !== cmd || !sub.every((s, k) => toks[k + 1] === s)) continue;
        if (seg.some((x) => !x.quoted && HELP.has(x.t))) continue; // a real flag, never a quoted prompt
        const flag = L.model[0];
        if (toks.some((t) => t === flag || t.startsWith(`${flag}=`))) continue;
        return { deny: true, reason: MSG.shell[i].replace('{h}', h).replace('{flag}', flag) };
      }
    }
  }
  return { deny: false };
}

/** A billing a human answered sits in accounts.json, whether or not the configuration around it loads. */
function knownAccount(env) {
  try {
    const j = JSON.parse(fs.readFileSync(userPath(env, 'accounts'), 'utf8'));
    return Array.isArray(j.accounts) && j.accounts.some((a) => a && a.answeredBy === 'human' && BILLINGS.includes(a.billing));
  } catch { return false; }
}

/** True once an account has a known billing (the router can then route). An invalid configuration with such an account still counts: the guard fails closed, never open. */
export function routerReady(env) {
  try {
    const r = loadEffectiveConfig({ workspace: null, env });
    return r.ok ? r.effective.accounts.some((a) => a.billing !== 'unknown') : knownAccount(env);
  } catch { return knownAccount(env); }
}

/**
 * Pure-ish decision shared by every native hook (Claude here, Codex and Gemini through `lib/native-hook-core.mjs`):
 * `{ deny: false }` or `{ deny: true, reason }`. It allows while the router cannot answer and on input it cannot read.
 */
export function decide(input, env = process.env) {
  if (!input || typeof input !== 'object' || !routerReady(env)) return { deny: false };
  const cat = (() => { try { return loadCatalog({ env }); } catch { return { ok: false }; } })();
  const dirs = agentDirs(input.cwd, env);
  const hasModelAgent = (name) => {
    const names = [name, name.includes(':') ? name.slice(name.lastIndexOf(':') + 1) : null].filter(Boolean);
    return dirs.some((d) => names.some((n) => !n.includes('/') && agentModel(path.join(d, `${n}.md`))));
  };
  return guardDecision(input, { hasModelAgent, harnesses: cat.ok ? cat.catalog.harnesses : {}, lang: envLang(env) });
}

/** The hook: reads the event from stdin, prints the PreToolUse answer, always exits 0. */
export function main({ stdin = 0, env = process.env, write = (s) => process.stdout.write(s) } = {}) {
  let input;
  try { input = JSON.parse(fs.readFileSync(stdin, 'utf8')); } catch { write('{}\n'); return 0; }
  const d = decide(input, env);
  write(d.deny
    ? `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.reason } })}\n`
    : '{}\n');
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
