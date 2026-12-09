// `aipex cortex open | approve | close | status | hire` (Spec 023 §3.2-§3.11). The shell around `cortex-core`: reads
// the role registry, the ledger, the effective object and the limits, routes in-process with the same inputs as
// `aipex route`, and writes only through safe-fs: `.aipex/cortex/<id>/`, the ledger, and for `hire` the persona files.
import fs from 'node:fs';
import { LANGS, L } from './lib/common-i18n.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { findWorkspace, readUserConfig } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { wsPath, stateDir, wsDisplay, inside } from './lib/paths.mjs';
import { writeGuarded, removeGuarded, removeTreeGuarded, acquireLock } from './lib/safe-fs.mjs';
import { nowMs, CORTEX_ROLE } from './lib/config-core.mjs';
import { term } from './lib/config-i18n.mjs';
import { band as bandOf } from './lib/limits-core.mjs';
import { route } from './lib/route-core.mjs';
import { ledgerSummary } from './lib/ledger-core.mjs';
import { detect, probeAgentop, liveFromSessions } from './lib/agentistics-core.mjs';
import { loadBrain, loadPersonas, personaSlug, run as resolveRun } from './lib/resolve-core.mjs';
import { aipeDir } from './lib/paths.mjs';
import {
  GATES, canonOf, superiors, capState, dayUse, evaluate, nextGate, managerMayApprove, sessionAllows, rollups, nudge, checkReport, snapshotDiff,
} from './lib/cortex-core.mjs';
import { Exit, compact, ledgerWritable, append, decisionLine, approveCmd, routeInputs } from './route.mjs';

const USAGE = [
  'usage: aipex cortex open --question "<q>" --trigger T1..T6 [--kind <k>] [--context <ptr>]... [--drafts none|spec|plan]',
  '                         [--budget-tokens <n>] [--repo <r>] [--coordinator-rung <rung>] [--coordinator-effort <e>] [--away]',
  '                         [--parallel-live <n>] [--session <id>] [--json] [--lang en|es|pt]',
  '       aipex cortex open --id <id> [--away] [--session <id>] [--json]',
  '       aipex cortex approve --id <id> (--quote "<the person\'s words>" | --by-manager <session>) [--json]',
  '       aipex cortex close --id <id> [--result adopted|partial|discarded|aborted] [--tokens <n> --cost <x> --minutes <m>] [--report -] [--json]',
  '       aipex cortex adopt --id <id> --draft <name> --to <path> [--json]',
  '       aipex cortex prune --older-than <days> [--dry-run] [--json]',
  '       aipex cortex status [--leader <id> | --manager <id>] [--json]',
  '       aipex cortex hire (--repo <r> | --general) [--name <name>] [--json]',
].join('\n');
const VALUE = {
  '--question': 'question', '--trigger': 'trigger', '--kind': 'kind', '--drafts': 'drafts', '--budget-tokens': 'budgetTokens',
  '--repo': 'repo', '--coordinator-rung': 'coordinatorRung', '--coordinator-effort': 'coordinatorEffort', '--parallel-live': 'parallelLive',
  '--session': 'session', '--id': 'id', '--quote': 'quote', '--by-manager': 'byManager', '--result': 'result', '--tokens': 'tokens',
  '--cost': 'cost', '--minutes': 'minutes', '--report': 'report', '--leader': 'leader', '--manager': 'manager', '--name': 'name', '--lang': 'lang', '--draft': 'draft', '--to': 'to', '--older-than': 'olderThan',
};
const FLAG = { '--away': 'away', '--json': 'json', '--general': 'general', '--dry-run': 'dryRun' };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TRIGGER_KIND = { T1: 'hard-bug', T2: 'design', T4: 'design', T6: 'design' };
const RESULTS = ['adopted', 'partial', 'discarded', 'aborted'];
const EFFORTS = ['low', 'medium', 'high', 'max'];

// Messages (Spec 012 §7.2): every label comes from `term.cortex`, never spelled here (023 A13).
const TEXT = {
  USAGE: [USAGE, USAGE, USAGE],
  NO_WORKSPACE: ['No AIPe workspace here.', 'Nenhum workspace AIPe aqui.'],
  NO_SESSION: ['No session id: pass --session or set AIPEX_SESSION_ID.', 'Sem id de sessão: passe --session ou defina AIPEX_SESSION_ID.'],
  CORTEX_COORDINATOR_ONLY: ['Only a leader or a manager can call a {term}. Ask your leader: CORTEX? <question> | why: <trigger>.',
    'Só um leader ou um manager chama o {term}. Peça ao seu leader: CORTEX? <pergunta> | why: <gatilho>.'],
  CORTEX_QUESTION: ['One question of at most 300 characters.', 'Uma pergunta de no máximo 300 caracteres.'],
  CORTEX_TRIGGER: ['--trigger is T1 to T6; --kind goes with T5 only, and T5 needs it.', '--trigger vai de T1 a T6; --kind só com T5, e o T5 precisa dele.'],
  CORTEX_CONTEXT: ['At most 10 context pointers, one line each, no pasted text.', 'No máximo 10 ponteiros de contexto, uma linha cada, sem texto colado.'],
  CORTEX_BUDGET_RANGE: ['The budget can be raised once, to at most twice the configured budget and 1,200,000 tokens.',
    'O orçamento sobe uma vez só, até o dobro do configurado e no máximo 1.200.000 tokens.'],
  CORTEX_UNKNOWN_ID: ['No pending {term} consult with this id.', 'Nenhuma consulta pendente do {term} com esse id.'],
  CORTEX_USED_ID: ['This consult is already open or closed.', 'Esta consulta já foi aberta ou fechada.'],
  CORTEX_NOT_CALLER: ['Only the session that asked, or its successor, resumes this consult.', 'Só a sessão que pediu, ou a sucessora dela, retoma esta consulta.'],
  CORTEX_OVER_CAP: ['One {term} more than allowed: the manager or the person must say yes.', 'Um {term} além do limite: o manager ou a pessoa precisa dizer sim.'],
  CORTEX_OVER_CAP_AWAY: ['The person is away, so no extra {term} opens now. Wait: open it again when one closes.', 'A pessoa está ausente, então nenhum {term} extra abre agora. Espere: abra de novo quando um fechar.'],
  CORTEX_HEAVIER_ASK: ['This {term} runs on a heavier model than the leader\'s. Ask the person in one line.', 'Este {term} roda num modelo mais pesado que o do leader. Pergunte à pessoa em uma linha.'],
  CORTEX_HEAVIER_SKIPPED: ['The person is away and did not approve a heavier model, and no other one is left.', 'A pessoa está ausente e não aprovou um modelo mais pesado, e não sobrou outro.'],
  CORTEX_BUDGET_ASK: ['A bigger budget for this consult needs the person\'s yes.', 'Um orçamento maior para esta consulta precisa do sim da pessoa.'],
  ROUTE_APPROVAL: ['The model needs approval (Spec 010). Ask the person in one line.', 'O modelo precisa de aprovação (Spec 010). Pergunte à pessoa em uma linha.'],
  CORTEX_DAY_CAP_ASK: ['Today\'s {term} token limit was reached. Ask the person for one more consult.', 'O limite de tokens do {term} de hoje acabou. Pergunte à pessoa se abre mais uma consulta.'],
  BRAKE_LIMIT: ['A usage brake is on: one live {term} per coordinator. Wait: open it again when it closes.', 'Um freio de uso está ativo: um {term} ativo por coordenador. Espere: abra de novo quando ele fechar.'],
  DECELERATE_FRONTS: ['Decelerating near the limit: one live {term} at a time. Wait: open it again when the live one closes.',
    'Desacelerando perto do limite: um {term} ativo por vez. Espere: abra de novo quando o ativo fechar.'],
  BLOCKED: ['The provider has nothing left on these accounts. Wait: open it again after the reset.', 'O provedor não tem mais nada nessas contas. Espere: abra de novo depois do reinício.'],
  CAP_PARALLEL: ['Every front is busy. Wait: open it again when one ends.', 'Todas as frentes estão ocupadas. Espere: abra de novo quando uma terminar.'],
  CAP_SPEND: ['Your spend cap is reached: nothing opens until you lift it.', 'Seu teto de gasto foi atingido: nada abre até você liberar.'],
  OWNER_PAUSE: ['You paused AIPEx (policy.pause): nothing new opens until you lift it.', 'Você pausou o AIPEx (policy.pause): nada novo abre até você liberar.'],
  CORTEX_LINK: ['The cortex folder is behind a symlink: prune refuses to read or remove through it.', 'A pasta do cortex está atrás de um symlink: o prune recusa ler ou remover por ele.'],
  ROUTER: ['The router refused this consult; see errors.', 'O roteador recusou esta consulta; veja os erros.'],
  CORTEX_LOCKED: ['Another command holds the ledger lock {file}; try again.', 'Outro comando segura a trava do registro {file}; tente de novo.'],
  QUOTE_REQUIRED: ['Pass the person\'s own words with --quote, or --by-manager.', 'Passe as palavras da própria pessoa com --quote, ou --by-manager.'],
  CORTEX_MANAGER_ONLY_CAP: ['A manager clears only the cap gate, never the day limit or a model approval.', 'O manager libera só o limite de quantidade, nunca o limite do dia nem a aprovação de modelo.'],
  CORTEX_SELF_APPROVE: ['The session that asked cannot approve its own consult: the manager or the person decides.', 'A sessão que pediu não aprova a própria consulta: decide o manager ou a pessoa.'],
  CORTEX_DRAFTS_LIMIT: ['At most 3 draft files: remove the extras from the drafts folder, then close.', 'No máximo 3 rascunhos: tire os que sobram da pasta de rascunhos e feche de novo.'],
  CORTEX_ADOPT_REFUSED: ['Nothing adopted: the consult must be closed adopted or partial, the draft a plain file in its drafts folder, and the target a new path inside the workspace (not AIPe or AIPEx state folders).',
    'Nada adotado: a consulta deve estar fechada como adopted ou partial, o rascunho ser um arquivo simples da pasta de rascunhos, e o destino um caminho novo dentro do workspace (nunca as pastas de estado do AIPe ou do AIPEx).'],
  CORTEX_NOT_MANAGER: ['That session is not the live manager of the caller, the tree is full, or the band is not clear.',
    'Essa sessão não é o manager ativo de quem pediu, a árvore está cheia ou a faixa não está livre.'],
  CORTEX_MANAGER_DECIDES: ['A live manager decides this cap: use --by-manager.', 'Um manager ativo decide este limite: use --by-manager.'],
  NOTHING_TO_APPROVE: ['Every gate of this consult already has its approval.', 'Todas as travas desta consulta já têm aprovação.'],
  CORTEX_NOT_LIVE: ['No live {term} consult with this id.', 'Nenhuma consulta ativa do {term} com esse id.'],
  CORTEX_REPORT_SHAPE: ['The report is missing or does not have the six headings in order; see details.', 'O relatório falta ou não tem os seis títulos em ordem; veja os detalhes.'],
  CORTEX_NAME: ['Ask the person for this {term} persona\'s name, then run again with --name.', 'Pergunte à pessoa o nome desta persona do {term} e rode de novo com --name.'],
  CORTEX_REPO_UNKNOWN: ['This repo is not in the workspace brain.', 'Este repositório não está no cérebro do workspace.'],
  CORTEX_PERSONA_EXISTS: ['This scope already has a {term} persona.', 'Este escopo já tem uma persona do {term}.'],
  CORTEX_PERSONA_NAME: ['The name must be plain letters, numbers, spaces or dashes, at most 40 characters.', 'O nome deve ter letras, números, espaços ou hífens, no máximo 40 caracteres.'],
};
const W = {
  MANAGER_OFFLINE: ['The manager is not live, so the person decides.', 'O manager não está ativo, então a pessoa decide.'],
  CORTEX_DAY_CAP_AWAY: ['Today\'s {term} token limit was reached and the person is away: this consult opens decelerated (one class down, half the budget, one live).',
    'O limite de tokens do {term} de hoje acabou e a pessoa está ausente: esta consulta abre desacelerada (uma classe abaixo, metade do orçamento, uma ativa).'],
  DECELERATE_BUDGET: ['The account is near its limit: this {term} gets half the usual budget.', 'A conta está perto do limite: este {term} recebe metade do orçamento de sempre.'],
  CORTEX_WROTE_CODE: ['Files changed outside the {term} folder. Check each one; keep only what a live worker owns.', 'Arquivos mudaram fora da pasta do {term}. Confira cada um; mantenha só o que um worker ativo fez.'],
  CORTEX_DRAFTS_LIMIT: ['More than 3 draft files; the consult closed anyway.', 'Mais de 3 rascunhos; a consulta fechou mesmo assim.'],
  CORTEX_NO_REPORT: ['The consult closed without a valid report.', 'A consulta fechou sem um relatório válido.'],
  CORTEX_OVER_BUDGET: ['The {term} used more than its budget.', 'O {term} gastou mais que o orçamento.'],
  CORTEX_GENERAL_FALLBACK: ['This repo has no {term} of its own; the general one is used.', 'Este repositório não tem {term} próprio; vale o geral.'],
  CORTEX_PERSONA_MISSING: ['No {term} persona resolved for this repo; the brief has none.', 'Nenhuma persona do {term} para este repositório; o pedido vai sem.'],
  AGENTISTICS_UNAVAILABLE: ['agentistics.mode is on but no Agentistics signal was found; the native path is used.', 'agentistics.mode está on, mas não há sinal do Agentistics; vale o caminho nativo.'],
  CORTEX_UNDERUSED: ['Heavy work passed with no {term}: {n} events. Consider one on the next.', 'Houve trabalho pesado sem {term}: {n} eventos. Considere um no próximo.'],
  CORTEX_OVERUSED: ['{term} above the expected band: {rate}. Keep it for the triggers.', '{term} acima da faixa esperada: {rate}. Guarde para os gatilhos.'],
};
const TEXT_ES = {
  NO_WORKSPACE: "No hay un workspace de AIPe aquí.",
  NO_SESSION: "Sin id de sesión: pasa --session o define AIPEX_SESSION_ID.",
  CORTEX_COORDINATOR_ONLY: "Solo un leader o un manager llama al {term}. Pídeselo a tu leader: CORTEX? <pregunta> | why: <disparador>.",
  CORTEX_QUESTION: "Una pregunta de como máximo 300 caracteres.",
  CORTEX_TRIGGER: "--trigger va de T1 a T6; --kind solo con T5, y T5 lo necesita.",
  CORTEX_CONTEXT: "Como máximo 10 punteros de contexto, una línea cada uno, sin texto pegado.",
  CORTEX_BUDGET_RANGE: "El presupuesto sube una sola vez, hasta el doble del configurado y como máximo 1.200.000 tokens.",
  CORTEX_UNKNOWN_ID: "No hay ninguna consulta pendiente del {term} con ese id.",
  CORTEX_USED_ID: "Esta consulta ya se abrió o se cerró.",
  CORTEX_NOT_CALLER: "Solo la sesión que preguntó, o su sucesora, retoma esta consulta.",
  CORTEX_OVER_CAP: "Un {term} más del permitido: el manager o la persona debe decir que sí.",
  CORTEX_OVER_CAP_AWAY: "La persona está ausente, así que ahora no se abre ningún {term} extra. Espera: ábrelo de nuevo cuando se cierre uno.",
  CORTEX_HEAVIER_ASK: "Este {term} corre en un modelo más pesado que el del leader. Pregúntaselo a la persona en una línea.",
  CORTEX_HEAVIER_SKIPPED: "La persona está ausente y no aprobó un modelo más pesado, y no queda otro.",
  CORTEX_BUDGET_ASK: "Un presupuesto mayor para esta consulta necesita el sí de la persona.",
  ROUTE_APPROVAL: "El modelo necesita aprobación (Spec 010). Pregúntaselo a la persona en una línea.",
  CORTEX_DAY_CAP_ASK: "Se acabó el límite de tokens del {term} de hoy. Pregunta a la persona si abre una consulta más.",
  BRAKE_LIMIT: "Un freno de uso está activo: un {term} activo por coordinador. Espera: ábrelo de nuevo cuando se cierre.",
  DECELERATE_FRONTS: "Desacelerando cerca del límite: un {term} activo a la vez. Espera: ábrelo de nuevo cuando se cierre el activo.",
  BLOCKED: "El proveedor no tiene nada más en estas cuentas. Espera: ábrelo de nuevo después del reinicio.",
  CAP_PARALLEL: "Todos los frentes están ocupados. Espera: ábrelo de nuevo cuando termine uno.",
  CAP_SPEND: "Se alcanzó tu tope de gasto: no se abre nada hasta que lo liberes.",
  OWNER_PAUSE: "Pausaste AIPEx (policy.pause): no se abre nada nuevo hasta que lo liberes.",
  CORTEX_LINK: "La carpeta del cortex está detrás de un symlink: prune se niega a leer o eliminar a través de él.",
  ROUTER: "El enrutador rechazó esta consulta; mira los errores.",
  CORTEX_LOCKED: "Otro comando tiene el bloqueo del registro {file}; inténtalo de nuevo.",
  QUOTE_REQUIRED: "Pasa las palabras de la propia persona con --quote, o --by-manager.",
  CORTEX_MANAGER_ONLY_CAP: "Un manager libera solo el límite de cantidad, nunca el límite del día ni la aprobación de modelo.",
  CORTEX_SELF_APPROVE: "La sesión que preguntó no aprueba su propia consulta: decide el manager o la persona.",
  CORTEX_DRAFTS_LIMIT: "Como máximo 3 borradores: quita los que sobran de la carpeta de borradores y cierra de nuevo.",
  CORTEX_ADOPT_REFUSED: "No se adoptó nada: la consulta debe estar cerrada como adopted o partial, el borrador ser un archivo simple de la carpeta de borradores, y el destino una ruta nueva dentro del workspace (nunca las carpetas de estado de AIPe o de AIPEx).",
  CORTEX_NOT_MANAGER: "Esa sesión no es el manager activo de quien pidió, el árbol está lleno o la franja no está libre.",
  CORTEX_MANAGER_DECIDES: "Un manager activo decide este límite: usa --by-manager.",
  NOTHING_TO_APPROVE: "Todas las puertas de esta consulta ya tienen su aprobación.",
  CORTEX_NOT_LIVE: "No hay ninguna consulta activa del {term} con ese id.",
  CORTEX_REPORT_SHAPE: "El reporte falta o no tiene los seis títulos en orden; mira los detalles.",
  CORTEX_NAME: "Pregunta a la persona el nombre de esta persona del {term} y ejecuta de nuevo con --name.",
  CORTEX_REPO_UNKNOWN: "Este repositorio no está en el cerebro del workspace.",
  CORTEX_PERSONA_EXISTS: "Este alcance ya tiene una persona del {term}.",
  CORTEX_PERSONA_NAME: "El nombre debe tener letras, números, espacios o guiones, como máximo 40 caracteres.",
};
for (const k of Object.keys(TEXT)) TEXT[k] = [...TEXT[k].slice(0, 2), TEXT_ES[k] ?? TEXT[k][0]];
const W_ES = {
  MANAGER_OFFLINE: "El manager no está activo, así que decide la persona.",
  CORTEX_DAY_CAP_AWAY: "Se acabó el límite de tokens del {term} de hoy y la persona está ausente: esta consulta se abre desacelerada (una clase menos, la mitad del presupuesto, una activa).",
  DECELERATE_BUDGET: "La cuenta está cerca del límite: este {term} recibe la mitad del presupuesto habitual.",
  CORTEX_WROTE_CODE: "Cambiaron archivos fuera de la carpeta del {term}. Revisa cada uno; conserva solo lo que es de un worker activo.",
  CORTEX_DRAFTS_LIMIT: "Más de 3 borradores; la consulta se cerró de todos modos.",
  CORTEX_NO_REPORT: "La consulta se cerró sin un reporte válido.",
  CORTEX_OVER_BUDGET: "El {term} gastó más que su presupuesto.",
  CORTEX_GENERAL_FALLBACK: "Este repositorio no tiene un {term} propio; vale el general.",
  CORTEX_PERSONA_MISSING: "Ninguna persona del {term} para este repositorio; el pedido va sin ella.",
  AGENTISTICS_UNAVAILABLE: "agentistics.mode está en on, pero no hay señal de Agentistics; vale el camino nativo.",
  CORTEX_UNDERUSED: "Hubo trabajo pesado sin {term}: {n} eventos. Considera uno en el próximo.",
  CORTEX_OVERUSED: "{term} por encima de la franja esperada: {rate}. Guárdalo para los disparadores.",
};
for (const k of Object.keys(W)) W[k] = [...W[k].slice(0, 2), W_ES[k] ?? W[k][0]];
export const I18N_TABLES = { TEXT, W };
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
const msg = (table, id, vars = {}) => {
  const [en, pt, es] = table[id] || [id, id, id];
  return { message_en: fill(en, { term: term('term.cortex', 'en'), ...vars }), message_pt: fill(pt, { term: term('term.cortex', 'pt'), ...vars }), message_es: fill(es, { term: term('term.cortex', 'es'), ...vars }) };
};
const warn = (id, extra = {}, vars = {}) => ({ id, ...msg(W, id, vars), ...extra });

function parse(argv) {
  const o = { context: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (FLAG[a]) o[FLAG[a]] = true;
    else if (a === '--context' && argv[i + 1] !== undefined) o.context.push(argv[++i]);
    else if (VALUE[a] && argv[i + 1] !== undefined) o[VALUE[a]] = argv[++i];
    else throw new Exit(2, 'USAGE', { detail: a });
  }
  if (o.lang && !LANGS.includes(o.lang)) throw new Exit(2, 'USAGE');
  for (const k of ['budgetTokens', 'parallelLive', 'tokens', 'minutes', 'olderThan']) {
    if (o[k] === undefined) continue;
    if (!/^\d+$/.test(o[k])) throw new Exit(2, 'USAGE', { detail: k });
    o[k] = Number(o[k]);
  }
  if (o.cost !== undefined) {
    const n = Number(o.cost);
    if (o.cost === '' || !Number.isFinite(n) || n < 0) throw new Exit(2, 'USAGE', { detail: 'cost' });
    o.cost = n;
  }
  for (const k of ['id', 'session', 'byManager', 'leader', 'manager']) if (o[k] !== undefined && !ID_RE.test(o[k])) throw new Exit(2, 'USAGE', { detail: k });
  return o;
}

// ---- reading

function rolesOf(ws) {
  const dir = wsPath(ws, 'roles');
  const out = new Map();
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch {}
  for (const n of names) {
    try { const r = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); if (r && typeof r.id === 'string' && typeof r.role === 'string') out.set(r.id, r); } catch {}
  }
  return out;
}

/** Live session ids, or null when unknown: the user's `liveSessionsCommand` (argv, no shell), else the Agentistics probe. */
function liveOf(ws, env, mode) {
  const cmd = readUserConfig(env).liveSessionsCommand;
  if (Array.isArray(cmd) && cmd.length && cmd.every((x) => typeof x === 'string' && x)) {
    try {
      const out = execFileSync(cmd[0], cmd.slice(1), { cwd: ws, env, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
      return new Set(out.split(/[\s,]+/).filter((x) => ID_RE.test(x)));
    } catch { return null; }
  }
  if (mode === 'off') return null;
  const s = probeAgentop(env, { cwd: ws });
  return s ? liveFromSessions(s) : null;
}

function sessionOf(o, env, mode) {
  if (o.session) return o.session;
  if (env.AIPEX_SESSION_ID) return env.AIPEX_SESSION_ID;
  for (const n of [].concat(readUserConfig(env).sessionIdEnv || []).filter((x) => typeof x === 'string' && x)) if (env[n]) return env[n];
  if (env.AGENTOP_MANAGED_ID && mode !== 'off') return env.AGENTOP_MANAGED_ID;
  return '';
}

const consultDir = (ws, id) => path.join(wsPath(ws, 'cortex'), id);
const shown = (ws, f) => path.relative(ws, f).split(path.sep).join('/');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readLedger = (ws) => {
  try { return fs.readFileSync(wsPath(ws, 'ledger'), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((l) => l && typeof l.t === 'string'); } catch { return []; }
};
const roots = (ws) => [stateDir(ws)];
const write = (ws, f, text) => writeGuarded(f, text, roots(ws));

/** Local midnight of `now` (ms): the day of the daily ceiling (023 §3.3). */
const localDayStart = (now) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

// ---- ledger lock (023 §3.11): the shared protocol of `acquireLock` in safe-fs.mjs; a stale lock is broken only when tied to it

function withLock(ws, now, fn) {
  const file = wsPath(ws, 'ledgerLock');
  const release = acquireLock(file, roots(ws), { at: now });
  if (!release) throw new Exit(9, 'CORTEX_LOCKED', { file });
  try { return fn(); } finally { release(); }
}

// ---- snapshot (023 §3.6): tracked and untracked changes, or a file-tree walk outside git

const sha = (f) => { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch { return 'gone'; } };

function snapshot(ws) {
  const skip = (abs) => inside(abs, wsPath(ws, 'cortex'));
  try {
    const top = execFileSync('git', ['-C', ws, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const out = execFileSync('git', ['-C', ws, 'status', '--porcelain', '-z', '--untracked-files=all'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
    const files = {};
    const parts = out.split('\0');
    for (let i = 0; i < parts.length; i++) {
      const e = parts[i];
      if (e.length < 4) continue;
      const rel = e.slice(3);
      if (e[0] === 'R' || e[0] === 'C') i++; // the next entry is the old name
      const abs = path.join(top, rel);
      if (!skip(abs)) files[rel] = sha(abs);
    }
    return { kind: 'git', files };
  } catch { /* not a git work tree */ }
  const files = {};
  let n = 0;
  const walk = (dir) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of ents) {
      if (n >= 20000 || d.name.startsWith('.') || d.name === 'node_modules') continue;
      const abs = path.join(dir, d.name);
      if (d.isDirectory()) walk(abs);
      else if (d.isFile()) { files[shown(ws, abs)] = sha(abs); n++; }
    }
  };
  walk(ws);
  return { kind: 'tree', files };
}

// ---- open

function validateOpen(o, cfg) {
  if (typeof o.question !== 'string' || !o.question.trim() || [...o.question].length > 300 || /\n/.test(o.question)) throw new Exit(2, 'CORTEX_QUESTION');
  if (!/^T[1-6]$/.test(o.trigger || '') || (o.trigger === 'T5') !== (o.kind !== undefined)) throw new Exit(2, 'CORTEX_TRIGGER');
  if (o.context.length > 10 || o.context.some((c) => !c.trim() || c.length > 200 || /[\n\r]/.test(c))) throw new Exit(2, 'CORTEX_CONTEXT');
  if (o.drafts !== undefined && !['none', 'spec', 'plan'].includes(o.drafts)) throw new Exit(2, 'USAGE', { detail: 'drafts' });
  if (o.coordinatorEffort !== undefined && !EFFORTS.includes(o.coordinatorEffort)) throw new Exit(2, 'USAGE', { detail: 'coordinator-effort' });
  if (o.budgetTokens !== undefined && (o.budgetTokens < 1 || o.budgetTokens > Math.min(2 * cfg.budget.tokens, 1200000))) throw new Exit(2, 'CORTEX_BUDGET_RANGE');
}

function routeTask(o, req, heavierApproved, further, decelerate = false) {
  const step = req.trigger === 'T5' && !(req.away && !heavierApproved); // T5: one ladder step, none in away without the yes
  return {
    kind: req.trigger === 'T3' ? undefined : req.trigger === 'T5' ? req.kind : TRIGGER_KIND[req.trigger],
    signals: req.trigger === 'T3' ? ['conflict'] : [], parallelLive: req.parallelLive || 0,
    consult: { trigger: req.trigger, coordinator: undefined, coordinatorRung: req.coordinatorRung, coordinatorEffort: req.coordinatorEffort,
      away: !!req.away, heavierApproved, further },
    ...(step ? { lastFailure: 'self-report-stuck' } : {}),
    ...(decelerate ? { decelerate: true } : {}),
  };
}

function persona(ws, env, repo, warnings) {
  if (!repo) return null;
  const r = resolveRun(['--repo', repo, '--role', CORTEX_ROLE], { cwd: ws, env: { ...env, AIPEX_WORKSPACE: ws } });
  if (r.code !== 0) { warnings.push(warn('CORTEX_PERSONA_MISSING')); return null; }
  let j;
  try { j = JSON.parse(r.stdout); } catch { return null; }
  for (const w of j.warnings || []) if (w.id === 'CORTEX_GENERAL_FALLBACK') warnings.push(warn('CORTEX_GENERAL_FALLBACK'));
  return j.skill_path ? shown(ws, j.skill_path) : null;
}

function briefText({ id, caller, manager, req, personaPath, cfg }) {
  const L = term('term.cortex', 'en');
  const ctx = [...(personaPath ? [`${personaPath} (persona: read first)`] : []), ...req.context];
  return [
    `Role: ${CORTEX_ROLE} for ${caller}. Read-only on code; one question; report at cortex/${id}/report.md.`,
    '',
    `# ${L} brief ${id}`,
    '',
    `- question: ${req.question}`,
    `- trigger: ${req.trigger}${req.kind ? ` (kind ${req.kind})` : ''}`,
    `- context:${ctx.length ? '' : ' none'}`,
    ...ctx.map((c) => `  - ${c}`),
    `- budget: ${req.budgetTokens} tokens${cfg.budget.cost !== null ? `, cost ${cfg.budget.cost}` : ''}`,
    `- drafts: ${req.drafts}${req.drafts === 'none' ? '' : ` (at most 3 files in ${wsDisplay('cortex')}/${id}/drafts/)`}`,
    `- caller: ${caller}`,
    `- manager: ${manager || 'none'}`,
    `- report: ${wsDisplay('cortex')}/${id}/report.md, headings in order: Recommendation, Alternatives, Risks, Confidence, Check next, Usage (at most 60 lines)`,
    '',
  ].join('\n');
}

function openCmd(o, env, now, lang) {
  const ws = findWorkspace(env);
  ledgerWritable(ws);
  const { e, catalog, records, manualCaps } = routeInputs(ws, env, now);
  const cfg = e.cortex;
  const caller = sessionOf(o, env, e.agentistics.mode);
  if (!caller) throw new Exit(2, 'NO_SESSION');
  if (!ID_RE.test(caller)) throw new Exit(2, 'USAGE', { detail: 'session' });
  const roles = rolesOf(ws);
  const canon = canonOf(roles);
  const me = roles.get(caller);
  if (!me || me.replaced_by || !['leader', 'manager'].includes(me.role)) throw new Exit(2, 'CORTEX_COORDINATOR_ONLY'); // A1: writes nothing
  if (o.id === undefined) validateOpen(o, cfg);
  const nowN = Date.parse(now);
  const live = liveOf(ws, env, e.agentistics.mode);
  const det = detect({ mode: e.agentistics.mode, env, probe: () => probeAgentop(env, { cwd: ws }) });
  const warnings = det.warnings.map((w) => warn(w.id));
  const transport = det.active ? 'agentistics' : 'native';

  return withLock(ws, nowN, () => {
    const lines = readLedger(ws);
    let id;
    let pending = null;
    let req;
    if (o.id !== undefined) {
      id = o.id;
      if (lines.some((l) => l.t === 'cortex.open' && l.id === id)) throw new Exit(2, 'CORTEX_USED_ID');
      pending = readJson(path.join(consultDir(ws, id), 'pending.json'));
      if (!pending || pending.id !== id) throw new Exit(2, 'CORTEX_UNKNOWN_ID');
      if (caller !== pending.caller && canon(pending.caller) !== caller) throw new Exit(2, 'CORTEX_NOT_CALLER');
      req = { ...pending.request, away: !!o.away };
    } else {
      id = `cx-${compact(now)}-${crypto.randomBytes(2).toString('hex')}`;
      req = { question: o.question.trim(), trigger: o.trigger, kind: o.kind, context: o.context, drafts: o.drafts || 'none',
        budgetTokens: o.budgetTokens ?? cfg.budget.tokens, repo: o.repo || null, coordinatorRung: o.coordinatorRung,
        coordinatorEffort: o.coordinatorEffort, parallelLive: o.parallelLive || 0, away: !!o.away };
    }
    const state0 = capState({ roles, live, lines, caller, cfg });
    const summary = ledgerSummary(lines, { effective: e, catalog, manualCaps, now: nowN, callerOf: canon });
    const bandFor = (acct) => { const r = records.find((x) => x.account === acct); return r ? bandOf(r, e.policy.brakes) : 'unknown'; };
    // Away at the day ceiling: route at the minimum shape instead of refusing (023 §3.3, owner decision 2026-11-25).
    const day0 = dayUse({ roles, lines, coord: state0.coord, cfg, dayStart: localDayStart(nowN) });
    const dayDecel = !!req.away && day0.tokens >= day0.ceiling;

    // Route (or reuse the pending decision, so a `route approve` yes stays on it).
    let d = pending ? pending.decision : null;
    if (!d) {
      const held = cfg.approval === 'leader-choice' || sessionAllows(lines, caller, ['heavier'], 'fast');
      const further = state0.mine >= 1;
      let r = route(routeTask(o, req, held, further, dayDecel), e, records, catalog, now, summary);
      // Away with a session yes below the routed class: route again without it instead of asking (023 §3.3).
      if (req.away && held && cfg.approval === 'ask-first' && r.decision && r.decision.consult && r.decision.consult.heavierThanLeader
        && !sessionAllows(lines, caller, ['heavier'], r.decision.class)) r = route(routeTask(o, req, false, further, dayDecel), e, records, catalog, now, summary);
      if (r.decision) r.decision.id = `r-${compact(now)}-${crypto.randomBytes(2).toString('hex')}`;
      if (r.exit === 11 || ![0, 10].includes(r.exit) || !r.decision || !r.decision.rung) {
        if (r.decision) append(ws, decisionLine(r.decision, { signals: [] }));
        const code = r.decision && r.decision.brake ? r.decision.brake.code : r.error ? r.error.id : 'ROUTER';
        throw new Exit(r.exit || 13, code, { router: r.error || (r.decision ? { brake: r.decision.brake } : null), ...(r.question ? { question: r.question } : {}) });
      }
      d = r.decision;
    }
    const band = bandFor(d.account);
    // Decelerate (owner decision 2026-11-25): band `minimum` or the away-mode day ceiling halves the budget at most.
    if (band === 'minimum' || dayDecel) {
      const half = Math.max(1, Math.floor(cfg.budget.tokens / 2));
      if (req.budgetTokens > half) { req = { ...req, budgetTokens: half }; warnings.push(warn('DECELERATE_BUDGET')); }
    }
    if (dayDecel) warnings.push(warn('CORTEX_DAY_CAP_AWAY'));
    const routeApproved = lines.some((l) => l.t === 'approval' && l.id === d.id);
    const ev = evaluate({ id, roles, live, lines, caller, cfg, decision: d, band, away: req.away, budgetTokens: req.budgetTokens,
      dayStart: localDayStart(nowN), routeApproved });
    warnings.push(...ev.state.warnings.map((w) => warn(w)));
    if (ev.refuse) throw new Exit(ev.refuse.exit, ev.refuse.code, { warnings, ...(pending ? { consult: id } : {}) });

    const dir = consultDir(ws, id);
    const personaPath = pending ? pending.persona : persona(ws, env, req.repo, warnings);
    const manager = ev.state.manager && ev.state.manager !== ev.state.coord ? ev.state.manager : null;
    const brief = path.join(dir, 'brief.md');
    if (!pending) {
      append(ws, decisionLine(d, { signals: req.trigger === 'T3' ? ['conflict'] : [] }));
      write(ws, brief, briefText({ id, caller, manager, req, personaPath, cfg }));
    }
    if (ev.open.length) {
      const gates = GATES.filter((g) => ev.gates.includes(g) || (pending && pending.gates.some((x) => x.kind === g)));
      const p = { id, caller: pending ? pending.caller : caller, trigger: req.trigger, createdAt: pending ? pending.createdAt : now,
        gates: gates.map((g) => ({ kind: g, code: (ev.open.find((x) => x.kind === g) || { code: null }).code || 'APPROVED' })),
        decision: d, request: { ...req, away: false }, persona: personaPath };
      write(ws, path.join(dir, 'pending.json'), `${JSON.stringify(p, null, 2)}\n`);
      const first = ev.open[0];
      throw new Exit(first.exit, first.code, { consult: id, gates: ev.open.map((g) => g.kind), warnings,
        needsApproval: { id, gate: first.kind, decision: first.kind === 'rung' ? d.id : null } });
    }

    // Open: baseline, ledger line, launch.
    write(ws, path.join(dir, 'baseline.json'), `${JSON.stringify(snapshot(ws))}\n`);
    const heavierThanLeader = !!(d.consult && d.consult.heavierThanLeader);
    append(ws, { t: 'cortex.open', id, at: now, caller, manager, trigger: req.trigger, decision: d.id, account: d.account || null,
      rung: d.rung, effort: d.effort ?? null, heavierThanLeader, crossProvider: !!(d.consult && d.consult.crossProvider),
      routed: true, budget: req.budgetTokens, transport });
    if (pending) removeGuarded(path.join(dir, 'pending.json'), roots(ws));
    const label = term('term.cortex', lang);
    return {
      data: {
        id, status: 'open', transport, brief: shown(ws, brief), report: shown(ws, path.join(dir, 'report.md')),
        decision: d.id, harness: d.harness, rung: d.rung, model: d.model, effort: d.effort ?? null, class: d.class, launch: d.launch,
        heavierThanLeader, crossProvider: !!(d.consult && d.consult.crossProvider), budget: req.budgetTokens,
        session: { env: { AIPEX_SESSION_ID: `cortex-${id}` }, register: ['aipex-role', 'set', '--role', CORTEX_ROLE, '--superior', caller, '--consult-id', id] },
        agentistics: transport === 'agentistics'
          ? { subtask: `${label}: ${req.question.slice(0, 80)}`, fileOn: 'subtask', label: `aipex:${CORTEX_ROLE}`, nativeRole: 'worker', handback: 'report.md' }
          : null,
      },
      warnings,
    };
  });
}

// ---- approve

function approveCortex(o, env, now, terminal) {
  if (!o.id) throw new Exit(2, 'USAGE');
  if ((o.quote === undefined) === (o.byManager === undefined)) throw new Exit(2, 'QUOTE_REQUIRED');
  if (o.quote !== undefined && !String(o.quote).trim()) throw new Exit(2, 'QUOTE_REQUIRED');
  const ws = findWorkspace(env);
  ledgerWritable(ws);
  const { e, records } = routeInputs(ws, env, now);
  const cfg = e.cortex;
  const nowN = Date.parse(now);
  const live = o.byManager ? liveOf(ws, env, e.agentistics.mode) : null;
  return withLock(ws, nowN, () => {
    const lines = readLedger(ws);
    if (lines.some((l) => l.t === 'cortex.open' && l.id === o.id)) throw new Exit(2, 'CORTEX_USED_ID');
    const pending = readJson(path.join(consultDir(ws, o.id), 'pending.json'));
    if (!pending || pending.id !== o.id) throw new Exit(2, 'CORTEX_UNKNOWN_ID');
    // 023 §3.3 trust model: a local CLI cannot authenticate; when the approving session is known it is never the caller (or its successor).
    const me = sessionOf(o, env, e.agentistics.mode);
    if (me && canonOf(rolesOf(ws))(me) === canonOf(rolesOf(ws))(pending.caller)) throw new Exit(2, 'CORTEX_SELF_APPROVE');
    const kinds = pending.gates.map((g) => g.kind);
    const gate = nextGate(kinds, lines, o.id);
    if (!gate) return { data: { id: o.id, approved: true, already: true } };
    const d = pending.decision;
    const line = { t: 'cortex.approval', id: o.id, at: now, caller: pending.caller, kind: gate, class: ['heavier', 'rung'].includes(gate) ? d.class : null };
    if (o.byManager) {
      if (gate !== 'overCap') throw new Exit(2, 'CORTEX_MANAGER_ONLY_CAP');
      const roles = rolesOf(ws);
      const state = capState({ roles, live, lines, caller: pending.caller, cfg });
      const r = records.find((x) => x.account === d.account);
      if (!managerMayApprove(state, o.byManager, r ? bandOf(r, e.policy.brakes) : 'unknown')) throw new Exit(2, 'CORTEX_NOT_MANAGER');
      append(ws, { ...line, by: `manager:${o.byManager}`, quote: null });
      return { data: { id: o.id, gate, by: `manager:${o.byManager}`, next: nextGate(kinds, [...lines, { ...line, by: 'm' }], o.id) } };
    }
    if (gate === 'overCap') {
      const state = capState({ roles: rolesOf(ws), live: liveOf(ws, env, e.agentistics.mode), lines, caller: pending.caller, cfg });
      if (state.arrangement === 'B' && !state.treeFull) throw new Exit(2, 'CORTEX_MANAGER_DECIDES');
    }
    if (gate === 'rung') approveCmd({ id: d.id, quote: o.quote }, env, now, terminal); // Spec 010 approval of the decision itself
    const rec = { ...line, by: 'self', quote: String(o.quote).slice(0, 200) };
    append(ws, rec);
    return { data: { id: o.id, gate, by: 'self', next: nextGate(kinds, [...lines, rec], o.id) } };
  });
}

// ---- close

function closeCmd(o, env, now, stdin) {
  if (!o.id) throw new Exit(2, 'USAGE');
  const result = o.result || 'adopted';
  if (!RESULTS.includes(result) || (o.report !== undefined && o.report !== '-')) throw new Exit(2, 'USAGE');
  const ws = findWorkspace(env);
  ledgerWritable(ws);
  const nowN = Date.parse(now);
  return withLock(ws, nowN, () => {
    const lines = readLedger(ws);
    const open = lines.find((l) => l.t === 'cortex.open' && l.id === o.id);
    if (!open) throw new Exit(2, 'CORTEX_NOT_LIVE');
    if (lines.some((l) => l.t === 'cortex.close' && l.id === o.id)) return { data: { id: o.id, closed: true, already: true }, warnings: [] };
    const dir = consultDir(ws, o.id);
    const reportFile = path.join(dir, 'report.md');
    if (o.report === '-') write(ws, reportFile, String(stdin()));
    let text = null;
    try { text = fs.readFileSync(reportFile, 'utf8'); } catch {}
    const shape = text === null ? { ok: false, problems: ['report.md missing'] } : checkReport(text);
    if (['adopted', 'partial'].includes(result) && !shape.ok) throw new Exit(3, 'CORTEX_REPORT_SHAPE', { problems: shape.problems });
    const warnings = [];
    const nDrafts = countFiles(path.join(dir, 'drafts'));
    if (nDrafts > 3) {
      if (['adopted', 'partial'].includes(result)) throw new Exit(3, 'CORTEX_DRAFTS_LIMIT', { drafts: nDrafts });
      warnings.push(warn('CORTEX_DRAFTS_LIMIT'));
    }
    if (!shape.ok) warnings.push(warn('CORTEX_NO_REPORT'));
    const base = readJson(path.join(dir, 'baseline.json'));
    if (base && base.files) {
      const changed = snapshotDiff(base.files, snapshot(ws).files);
      if (changed.length) warnings.push(warn('CORTEX_WROTE_CODE', { files: changed.slice(0, 50) }));
    }
    const estimated = o.tokens === undefined;
    const tokens = estimated ? open.budget : o.tokens;
    if (!estimated && tokens > open.budget) warnings.push(warn('CORTEX_OVER_BUDGET'));
    append(ws, { t: 'cortex.close', id: o.id, at: now, result, tokens, cost: o.cost ?? null, unit: o.cost !== undefined ? 'usd' : null,
      minutes: o.minutes ?? null, estimated, warnings: warnings.map((w) => w.id) });
    return { data: { id: o.id, closed: true, result, tokens, estimated }, warnings };
  });
}

/** Regular files under `dir`, nested ones included (a symlink counts as one file and is never followed). */
function countFiles(dir) {
  let n = 0;
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const d of ents) n += d.isDirectory() ? countFiles(path.join(dir, d.name)) : 1;
  return n;
}

// ---- adopt (023 §3.6): one draft of a closed consult to its real place; the coordinator commits

function adoptCmd(o, env, now) {
  if (!o.id || !o.draft || o.to === undefined) throw new Exit(2, 'USAGE');
  const ws = findWorkspace(env);
  ledgerWritable(ws);
  const refuse = (reason) => new Exit(2, 'CORTEX_ADOPT_REFUSED', { reason });
  return withLock(ws, Date.parse(now), () => {
    const lines = readLedger(ws);
    const close = lines.find((l) => l.t === 'cortex.close' && l.id === o.id);
    if (!lines.some((l) => l.t === 'cortex.open' && l.id === o.id) || !close) throw refuse('not closed');
    if (!['adopted', 'partial'].includes(close.result)) throw refuse('result');
    if (!/^[^/\\\0]+$/.test(o.draft) || o.draft === '.' || o.draft === '..') throw refuse('draft name');
    const from = path.join(consultDir(ws, o.id), 'drafts', o.draft);
    let st;
    try { st = fs.lstatSync(from); } catch { throw refuse('no such draft'); }
    if (!st.isFile()) throw refuse('draft is not a plain file');
    const to = String(o.to);
    const segs = to.split(/[\\/]+/);
    if (!to.trim() || path.isAbsolute(to) || /^[A-Za-z]:/.test(to) || to.includes('\0') || segs.includes('..') || segs.some((x) => x === path.basename(aipeDir(ws)) || x === path.basename(stateDir(ws)))) throw refuse('target');
    const dest = path.resolve(ws, to);
    if (!inside(dest, ws) || dest === path.resolve(ws)) throw refuse('target');
    try { fs.lstatSync(dest); throw refuse('target exists'); } catch (e) { if (e instanceof Exit) throw e; }
    try { writeGuarded(dest, fs.readFileSync(from), [ws], { exclusive: true }); } catch (e) { throw refuse(e.code === 'EEXIST' ? 'target exists' : 'target'); }
    return { data: { id: o.id, draft: o.draft, to: shown(ws, dest) } };
  });
}

// ---- prune (023 §3.6): closed consult folders older than N days, nothing else

function pruneCmd(o, env, now) {
  if (o.olderThan === undefined || !(o.olderThan >= 1)) throw new Exit(2, 'USAGE', { detail: 'older-than' });
  const ws = findWorkspace(env);
  ledgerWritable(ws);
  const nowN = Date.parse(now);
  return withLock(ws, nowN, () => {
    const lines = readLedger(ws);
    const opened = new Set(lines.filter((l) => l.t === 'cortex.open').map((l) => l.id));
    const closedAt = new Map();
    for (const l of lines) if (l.t === 'cortex.close' && !closedAt.has(l.id)) closedAt.set(l.id, Date.parse(l.at));
    const base = wsPath(ws, 'cortex');
    let names = [];
    // never read or remove through a link: cortex/ (or .aipex above it) pointing elsewhere is refused before enumerating
    try { if (fs.realpathSync(base) !== path.join(fs.realpathSync(ws), path.relative(ws, base))) throw new Exit(2, 'CORTEX_LINK'); } catch (e) { if (e instanceof Exit) throw e; }
    try { names = fs.readdirSync(base); } catch {}
    const removed = [];
    const kept = [];
    for (const n of names.sort()) {
      const dir = path.join(base, n);
      const at = closedAt.get(n);
      const old = opened.has(n) && at !== undefined && Number.isFinite(at) && nowN - at > o.olderThan * 86400000;
      let real = false;
      try { real = ID_RE.test(n) && fs.lstatSync(dir).isDirectory(); } catch {}
      if (!old || !real) { kept.push(n); continue; }
      if (!o.dryRun) removeTreeGuarded(dir, [base]);
      removed.push(n);
    }
    return { data: { removed, kept: kept.length, dryRun: !!o.dryRun }, text: [`${o.dryRun ? 'would remove' : 'removed'} ${removed.length} consult folder(s), kept ${kept.length}`] };
  });
}

// ---- status

export function statusCmd(o, env, now, lang, { lines: preLines } = {}) {
  const ws = findWorkspace(env);
  if (!ws) throw new Exit(2, 'NO_WORKSPACE');
  const { e, records, lines: inputLines } = routeInputs(ws, env, now, { lines: preLines });
  const nowN = Date.parse(now);
  const lines = preLines !== undefined ? (preLines || []) : (inputLines || readLedger(ws));
  const roles = rolesOf(ws);
  const canon = canonOf(roles);
  const R = rollups({ roles, lines, now: nowN });
  const N = nudge({ lines, now: nowN, preset: e.preset });
  const bandFor = (acct) => { const r = records.find((x) => x.account === acct); return r ? bandOf(r, e.policy.brakes) : 'unknown'; };
  const lastBand = (ids) => { const l = [...lines].reverse().find((x) => x.t === 'cortex.open' && ids.has(canon(x.caller))); return l ? bandFor(l.account) : 'unknown'; };
  let rows = R.coordinators.map((c) => ({ ...c, kind: 'coordinator', cap: e.cortex.caps.perLeader, band: lastBand(new Set([c.id])) }));
  if (o.leader) rows = rows.filter((r) => r.id === canon(o.leader));
  if (o.manager) {
    const m = R.managers.find((x) => x.id === canon(o.manager));
    const ids = new Set(R.consults.filter((c) => m && superiors(roles, c.coordinator).includes(m.id)).map((c) => c.coordinator));
    rows = m ? [{ ...m, kind: 'manager', cap: e.cortex.caps.perManager, band: lastBand(ids) }] : [];
  }
  const nudgeText = N.code ? msg(W, N.code, { n: N.events, rate: N.rate === null ? '-' : `${Math.round(N.rate * 100)}%` })[`message_${lang}`] : L(lang, 'nudge none', 'aviso nenhum', 'sin aviso');
  const label = term('term.cortex', lang);
  const k = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const cost = (r) => (r.cost ? ` (${r.estimated ? 'est ' : ''}${r.cost.toFixed(2)} usd)` : '');
  const text = rows.map((r) => L(lang,
    `${label} ${r.id}: ${r.live} live of ${r.cap} · ${r.consults} consults in 14 days · ${k(r.tokens)} tokens${cost(r)} · band ${r.band} · ${nudgeText}`,
    `${label} ${r.id}: ${r.live} ativo(s) de ${r.cap} · ${r.consults} consultas em 14 dias · ${k(r.tokens)} tokens${cost(r)} · faixa ${r.band} · ${nudgeText}`,
    `${label} ${r.id}: ${r.live} activo(s) de ${r.cap} · ${r.consults} consultas en 14 días · ${k(r.tokens)} tokens${cost(r)} · franja ${r.band} · ${nudgeText}`));
  if (!rows.length) text.push(L(lang, `${label}: no consults · ${nudgeText}`, `${label}: nenhuma consulta · ${nudgeText}`, `${label}: ninguna consulta · ${nudgeText}`));
  // Temporary approvals view (023 §3.3): the last 10 cortex.approval lines of the 14-day window, for the coordinator or tree asked.
  const only = o.leader ? new Set([canon(o.leader)]) : o.manager ? new Set(R.consults.filter((c) => superiors(roles, c.coordinator).includes(canon(o.manager))).map((c) => c.coordinator)) : null;
  const approvals = lines.filter((l) => l.t === 'cortex.approval' && Date.parse(l.at) >= nowN - 14 * 86400000 && (!only || only.has(canon(l.caller))))
    .slice(-10).map((l) => ({ at: l.at, id: l.id, caller: l.caller, kind: l.kind, by: l.by, quote: l.quote ?? null }));
  for (const a of approvals) text.push(`${L(lang, 'approval', 'aprovação', 'aprobación')} ${a.at} ${a.id} ${a.kind} ${a.by}${a.quote ? ` "${String(a.quote).slice(0, 80)}"` : ''}`);
  return { data: { rows, consults: R.consults.filter((c) => c.live), nudge: N, approvals }, text };
}

// ---- hire (023 §3.9)

function hireCmd(o, env, now) {
  if (!!o.general === (o.repo !== undefined)) throw new Exit(2, 'USAGE');
  const ws = findWorkspace(env);
  ledgerWritable(ws);
  if (o.name === undefined) throw new Exit(5, 'CORTEX_NAME');
  const name = String(o.name).trim();
  const slug = personaSlug(name);
  if (!slug || name.length > 40 || !/^[\p{L}\p{N} ._-]+$/u.test(name)) throw new Exit(2, 'CORTEX_PERSONA_NAME');
  let brain = null;
  try { brain = loadBrain(path.join(aipeDir(ws), 'brain.yaml')); } catch {}
  const repo = o.general ? null : (brain && brain.repos instanceof Map ? brain.repos.get(o.repo) : null) || null;
  if (!o.general && !repo) throw new Exit(2, 'CORTEX_REPO_UNKNOWN');
  const repoDir = repo ? path.resolve(ws, repo.path) : ws;
  const reg = wsPath(ws, 'personasCortex');
  let regText = '';
  try { regText = fs.readFileSync(reg, 'utf8'); } catch {}
  const scope = repo ? repo.name : null;
  let records = [];
  try { if (regText) records = loadPersonas(reg); } catch { records = []; }
  if (records.some((r) => (r.repo ?? null) === scope)) throw new Exit(2, 'CORTEX_PERSONA_EXISTS');
  const skillDir = path.join(repoDir, '.claude', 'skills', slug);
  const refDir = path.join(wsPath(ws, 'personas'), repo ? repo.name : '_general', slug);
  const dev = repo ? `the dev persona of ${repo.name} (resolve with aipex-resolve --repo ${repo.name} --role dev)` : 'the dev persona of each repo the question touches';
  const L = term('term.cortex', 'en');
  const body = [
    '---',
    `name: ${slug}`,
    `description: ${L} ${repo ? `for repo ${repo.name}` : 'for cross-repo questions'}. Read-only advisor for one hard question; returns the fixed report shape. Never edits code.`,
    '---',
    '',
    `# ${name}`,
    '',
    `Scope: ${repo ? `repo ${repo.name}${repo.kind ? ` (${repo.kind})` : ''}, path ${repo.path}` : 'the whole workspace, across repos'}.`,
    `Stack and paths: read ${dev}; do not copy it here.`,
    '',
    'Rules:',
    `- Read only. Write only cortex/<id>/report.md and, when the brief allows, at most 3 drafts in cortex/<id>/drafts/.`,
    '- One question. A second question is a new consult.',
    '- Report headings in order, at most 60 lines: Recommendation (5 lines), Alternatives (3), Risks (5), Confidence (low, medium or high, and why), Check next (3), Usage (tokens, cost, minutes; measured or estimated).',
    '- Say what you could not read or verify.',
    '',
  ].join('\n');
  const repoRoots = [repoDir];
  writeGuarded(path.join(skillDir, 'SKILL.md'), body, repoRoots);
  write(ws, path.join(refDir, 'SKILL.md'), body);
  const rec = `${regText && !regText.endsWith('\n') ? '\n' : ''}${regText ? '' : 'personas:\n'}  - name: ${name}\n    role: ${CORTEX_ROLE}\n    repo: ${scope === null ? 'null' : scope}\n    path: ${shown(ws, skillDir)}\n`;
  write(ws, reg, regText + rec);
  return { data: { name, slug, repo: scope, skill: shown(ws, path.join(skillDir, 'SKILL.md')), reference: shown(ws, path.join(refDir, 'SKILL.md')), registry: shown(ws, reg) } };
}

/** `cli(argv, { log, err, env, terminal, stdin })`; Spec 012 envelope, exits of 023 §3.11. */
export function cli(argv, { log = console.log, err = console.error, env = process.env, terminal, stdin = () => fs.readFileSync(0, 'utf8') } = {}) {
  const sub = argv[0];
  const command = `cortex ${sub || ''}`.trim();
  let o = { context: [] };
  const now = new Date(nowMs(undefined, env)).toISOString();
  const out = (ok, data, warnings, errors, needsApproval) => log(JSON.stringify({ ok, command, schemaVersion: 1, data, warnings, errors, needsApproval }, null, 2));
  try {
    if (!['open', 'approve', 'close', 'adopt', 'prune', 'status', 'hire'].includes(sub)) throw new Exit(2, 'USAGE');
    o = parse(argv.slice(1));
    const lang = o.lang || envLang(env);
    let res;
    if (sub === 'open') res = openCmd(o, env, now, lang);
    else if (sub === 'approve') res = approveCortex(o, env, now, terminal);
    else if (sub === 'close') res = closeCmd(o, env, now, stdin);
    else if (sub === 'adopt') res = adoptCmd(o, env, now);
    else if (sub === 'prune') res = pruneCmd(o, env, now);
    else if (sub === 'status') res = statusCmd(o, env, now, lang);
    else res = hireCmd(o, env, now);
    const warnings = res.warnings || [];
    if (o.json) out(true, res.data, warnings, [], null);
    else {
      for (const w of warnings) err(`${w.id}: ${w[`message_${lang}`]}${w.files ? ` (${w.files.join(', ')})` : ''}`);
      if (res.text) for (const t of res.text) log(t);
      else if (sub === 'open') {
        const d = res.data;
        log(`${d.id}: ${d.harness} ${d.model} ${d.effort ?? '-'} (${d.rung}, ${d.class}), transport ${d.transport}`);
        log(d.launch.agent ? `agent ${d.launch.agent} --model ${d.model}` : d.launch.argv.join(' '));
        log(`brief ${d.brief}`);
      } else log(`${sub} ${res.data.id || res.data.slug || ''}`.trim());
    }
    return 0;
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    const lang = o.lang || envLang(env);
    const { warnings = [], needsApproval = null, ...extra } = e.extra || {};
    const error = { id: e.id, ...(e.id === 'USAGE' ? { message_en: USAGE, message_pt: USAGE, message_es: USAGE } : msg(TEXT, e.id, e.id === 'CORTEX_LOCKED' ? { file: extra.file } : {})), ...extra };
    if (o.json || argv.includes('--json')) out(false, null, warnings, [error], needsApproval);
    else {
      for (const w of warnings) err(`${w.id}: ${w[`message_${lang}`]}`);
      err(e.id === 'USAGE' ? USAGE : `${e.id}: ${error[`message_${lang}`]}${extra.consult ? ` (${extra.consult})` : ''}`);
      if (needsApproval) err(L(lang, `With the yes: aipex cortex approve --id ${needsApproval.id} --quote "<words>"; then aipex cortex open --id ${needsApproval.id}`,
        `Com o sim: aipex cortex approve --id ${needsApproval.id} --quote "<palavras>"; depois aipex cortex open --id ${needsApproval.id}`,
        `Con el sí: aipex cortex approve --id ${needsApproval.id} --quote "<palabras>"; luego aipex cortex open --id ${needsApproval.id}`));
    }
    return e.code;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exitCode = cli(process.argv.slice(2));
