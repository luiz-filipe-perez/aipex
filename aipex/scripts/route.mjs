// `aipex route` and `aipex route approve` (Spec 010 §3.1-§3.9; Spec 023 §3.4 consult flags). The shell around the
// pure `route`: gathers the inputs with one `now`, assigns the decision id, appends the ledger line unless
// `--dry-run`, prints the Spec 012 envelope. No flag takes a path to configuration, accounts, catalog or limits (A9).
import fs from 'node:fs';
import { LANGS } from './lib/common-i18n.mjs';
import crypto from 'node:crypto';
import { findWorkspace, readUserConfig } from './lib/common-workspace.mjs';
import { lang as envLang, L, pick, LAYOUT_OLD_ES, LAYOUT_NEWER_ES, NO_TERMINAL_ES, APPROVAL_STORE_ES, LAYOUT_OLD_EN, LAYOUT_OLD_PT, LAYOUT_NEWER_EN, LAYOUT_NEWER_PT, NO_TERMINAL_EN, NO_TERMINAL_PT, APPROVAL_STORE_EN, APPROVAL_STORE_PT } from './lib/common-i18n.mjs';
import { userPath, wsPath, stateDir } from './lib/paths.mjs';
import { writeGuarded } from './lib/safe-fs.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { selectLimit } from './lib/limits-core.mjs';
import { route } from './lib/route-core.mjs';
import { parseLedger, ledgerSummary, ledgerObservations } from './lib/ledger-core.mjs';
import { issueApproval, consumeApproval } from './lib/approvals.mjs';
import { requireLayout1 } from './migrate.mjs';
import { learnMessage } from './lib/learn-i18n.mjs';
import { learnedFloorsFor } from './lib/learn-io.mjs';

const USAGE = [
  'usage: aipex route [--kind <k>] [--signals <s>[,<s>]] [--size small|medium|large] [--harness <h>] [--rung <id>]',
  '                   [--author-model <m>] [--author-harness <h>] [--reason "<text>"] [--unit <id>] [--journey <id>] [--task <id>]',
  '                   [--consult --trigger T<n> [--coordinator <h>] [--coordinator-rung <id>] [--coordinator-effort <e>] [--away] [--heavier-approved]]',
  '                   [--parallel-live <n>] [--browser] [--coordinator <h>] [--why] [--dry-run] [--json] [--lang en|es|pt]',
  '                   [--prev <decision>] [--attempt <n>] [--last-failure qa-reject|self-report-stuck|tests-red-after-fix|wrong-scope|rate-limited]',
  '       aipex route approve --id <decision> --quote "<the person\'s words>" [--json] [--lang en|es|pt]',
  '       aipex route outcome --id <decision> --result ok|retry|failed [--qa pass|reject] [--tokens <n>] [--input-tokens <n>] [--output-tokens <n>] [--minutes <n>] [--cost <x>] [--currency <code>] [--estimated] [--cause blocked|rate-limited|other] [--json]',
].join('\n');
const VALUE = {
  '--kind': 'kind', '--signals': 'signals', '--size': 'size', '--harness': 'harness', '--rung': 'rung', '--author-model': 'authorModel',
  '--author-harness': 'authorHarness', '--reason': 'reason', '--unit': 'unit', '--journey': 'journey', '--task': 'task', '--lang': 'lang',
  '--trigger': 'trigger', '--coordinator': 'coordinator', '--coordinator-rung': 'coordinatorRung', '--coordinator-effort': 'coordinatorEffort',
  '--id': 'id', '--quote': 'quote', '--parallel-live': 'parallelLive', '--result': 'result', '--qa': 'qa', '--tokens': 'tokens',
  '--input-tokens': 'inputTokens', '--output-tokens': 'outputTokens', '--currency': 'currency',
  '--minutes': 'minutes', '--cost': 'cost', '--cause': 'cause', '--prev': 'prev', '--attempt': 'attempt', '--last-failure': 'lastFailure',
};
const FLAG = { '--why': 'why', '--dry-run': 'dryRun', '--json': 'json', '--consult': 'consult', '--away': 'away', '--heavier-approved': 'heavierApproved', '--browser': 'browser', '--estimated': 'estimated' };
const TEXT = {
  NO_WORKSPACE: ['No AIPe workspace here: the ledger has nowhere to go. Use --dry-run to only see the decision.',
    'Nenhum workspace AIPe aqui: o registro não tem onde ficar. Use --dry-run para só ver a decisão.'],
  EFFECTIVE_INVALID: ['The configuration does not validate; see errors.', 'A configuração não valida; veja os erros.'],
  CAT_JSON: ['The user catalog file is not valid JSON.', 'O arquivo de catálogo do usuário não é um JSON válido.'],
  LAYOUT_OLD: [LAYOUT_OLD_EN, LAYOUT_OLD_PT],
  LAYOUT_NEWER: [LAYOUT_NEWER_EN, LAYOUT_NEWER_PT],
  ROUTE_UNKNOWN_ID: ['No decision with this id in this workspace ledger.', 'Nenhuma decisão com esse id no registro deste workspace.'],
  NOTHING_TO_APPROVE: ['This decision needs no approval (a missing reason is fixed by routing again with --reason).',
    'Esta decisão não precisa de aprovação (falta de motivo se resolve roteando de novo com --reason).'],
  QUOTE_REQUIRED: ['--quote carries the person\'s own words.', '--quote traz as palavras da própria pessoa.'],
  APPROVAL_TOKEN_SENT: ['This decision needs its approver. A single-use token was written to the terminal; run again with AIPEX_HUMAN_APPROVAL=<token>.',
    'Esta decisão precisa de quem aprova. Um token de uso único foi escrito no terminal; rode de novo com AIPEX_HUMAN_APPROVAL=<token>.'],
  NO_TERMINAL: [NO_TERMINAL_EN, NO_TERMINAL_PT],
  APPROVAL_STORE: [APPROVAL_STORE_EN, APPROVAL_STORE_PT],
  OUTCOME_NOT_DISPATCHED: ['This decision dispatched nothing (it waited, or an order of the owner stopped it), so it has no outcome.', 'Esta decisão não despachou nada (esperou, ou uma ordem do dono parou), então não tem resultado.'],
  BRAKE: ['Wait: nothing opens now, and the work is not refused. Keep the unit queued and route it again when a front frees or at the reset.',
    'Espere: nada abre agora, e o trabalho não foi recusado. Mantenha a unidade na fila e roteie de novo quando uma frente liberar ou no reinício.'],
  OWNER_STOP: ['Stopped by your own order (a spend cap): nothing opens until you lift it.', 'Parado por ordem sua (um teto de gasto): nada abre até você liberar.'],
  APPROVAL_INVALID: ['The approval token is not valid for this decision.', 'O token de aprovação não vale para esta decisão.'],
  PREV_NOT_DISPATCHED: ['The previous decision dispatched nothing (a brake, a cap or the top of the ladder), so there is no step to climb from.',
    'A decisão anterior não despachou nada (um freio, um teto ou o topo da escada), então não há degrau de onde subir.'],
};
const TEXT_ES = {
  NO_WORKSPACE: 'No hay un workspace de AIPe aquí: el registro no tiene dónde quedar. Usa --dry-run para ver solo la decisión.',
  EFFECTIVE_INVALID: 'La configuración no es válida; mira los errores.',
  CAT_JSON: 'El archivo de catálogo del usuario no es un JSON válido.',
  LAYOUT_OLD: LAYOUT_OLD_ES, LAYOUT_NEWER: LAYOUT_NEWER_ES,
  ROUTE_UNKNOWN_ID: 'No hay ninguna decisión con ese id en el registro de este workspace.',
  NOTHING_TO_APPROVE: 'Esta decisión no necesita aprobación (la falta de motivo se resuelve enrutando de nuevo con --reason).',
  QUOTE_REQUIRED: '--quote lleva las palabras de la propia persona.',
  APPROVAL_TOKEN_SENT: 'Esta decisión necesita a quien aprueba. Se escribió un token de un solo uso en la terminal; ejecuta de nuevo con AIPEX_HUMAN_APPROVAL=<token>.',
  NO_TERMINAL: NO_TERMINAL_ES, APPROVAL_STORE: APPROVAL_STORE_ES,
  OUTCOME_NOT_DISPATCHED: 'Esta decisión no despachó nada (esperó, o una orden del dueño la detuvo), así que no tiene resultado.',
  BRAKE: 'Espera: ahora no se abre nada, y el trabajo no fue rechazado. Mantén la unidad en la cola y enruta de nuevo cuando se libere un frente o en el reinicio.',
  OWNER_STOP: 'Detenido por orden tuya (un tope de gasto): no se abre nada hasta que lo liberes.',
  APPROVAL_INVALID: 'El token de aprobación no vale para esta decisión.',
  PREV_NOT_DISPATCHED: 'La decisión anterior no despachó nada (un freno, un tope o la cima de la escalera), así que no hay peldaño desde el cual subir.',
};
for (const k of Object.keys(TEXT)) TEXT[k] = [TEXT[k][0], TEXT[k][1], TEXT_ES[k] ?? TEXT[k][0]];
export const I18N_TABLES = { TEXT };
const text = (id) => ({ message_en: (TEXT[id] || [id])[0], message_pt: (TEXT[id] || [id, id])[1], message_es: (TEXT[id] || [id, id, id])[2] });

export class Exit { constructor(code, id, extra = {}) { this.code = code; this.id = id; this.extra = extra; } }

function parse(argv) {
  const o = { signals: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (FLAG[a]) o[FLAG[a]] = true;
    else if (VALUE[a] && argv[i + 1] !== undefined) o[VALUE[a]] = argv[++i];
    else throw new Exit(2, 'USAGE', { detail: a });
  }
  if (typeof o.signals === 'string') o.signals = o.signals.split(',').map((s) => s.trim()).filter(Boolean);
  if (o.lang && !LANGS.includes(o.lang)) throw new Exit(2, 'USAGE');
  if (o.parallelLive !== undefined) {
    if (!/^\d+$/.test(o.parallelLive)) throw new Exit(2, 'USAGE');
    o.parallelLive = Number(o.parallelLive);
  }
  if (o.attempt !== undefined) {
    if (!/^\d+$/.test(o.attempt) || Number(o.attempt) < 1) throw new Exit(2, 'USAGE');
    o.attempt = Number(o.attempt);
  }
  for (const k of ['tokens', 'inputTokens', 'outputTokens', 'minutes', 'cost']) {
    if (o[k] === undefined) continue;
    const n = Number(o[k]);
    if (o[k] === '' || !Number.isFinite(n) || n < 0) throw new Exit(2, 'USAGE');
    o[k] = n;
  }
  return o;
}

export const compact = (iso) => iso.replace(/[-:]/g, '').slice(0, 15);
export const readLines = (file) => {
  let t = '';
  try { t = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return t.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
};
const LEDGER_MAX = 2048;
/** The workspace ledger as lines, or null when there is none yet. */
const ledgerOf = (ws) => { try { return parseLedger(fs.readFileSync(wsPath(ws, 'ledger'), 'utf8')); } catch { return null; } };

export function ledgerWritable(ws) {
  if (!ws) throw new Exit(2, 'NO_WORKSPACE');
  try { requireLayout1(wsPath(ws, 'layout')); } catch (e) { throw new Exit(e.code === 3 ? 3 : 8, e.code === 3 ? 'LAYOUT_NEWER' : 'LAYOUT_OLD'); }
}
export const append = (ws, line) => writeGuarded(wsPath(ws, 'ledger'), `${JSON.stringify({ schema: 'aipex/ledger/1', ...line })}\n`, // 044 R6: every new line carries its schema (older lines have none)
   [stateDir(ws)], { append: true });

export function decisionLine(d, o) {
  const line = {
    t: 'decision', id: d.id, at: d.at, kind: d.kind, matchedRule: d.matchedRule, class: d.class, effort: d.effort,
    harness: d.harness, account: d.account, rung: d.rung, model: d.model, approval: d.approval, reasonRequired: d.reasonRequired,
    reason: o.reason ? String(o.reason).slice(0, 500) : null, unit: o.unit ?? null, journey: o.journey ?? null, task: o.task ?? null,
    effective: d.effective, catalog: d.catalog, priceDate: d.priceDate,
    signals: [...new Set([...(o.signals || []), ...(o.lastFailure === 'tests-red-after-fix' ? ['silent'] : [])])], // 010 §6.1: the unit stays silent
    ...(d.consult ? { consult: d.consult.trigger } : {}),
    ...(d.escalation ? { attempt: d.escalation.attempt, lastFailure: d.escalation.lastFailure, prev: d.escalation.previous, step: d.escalation.step } : {}),
  };
  if (JSON.stringify(line).length > LEDGER_MAX) line.reason = line.reason.slice(0, 120);
  return line;
}

/**
 * `--prev <id>` (010 §6): the previous decision line and its outcome, read here so `route` stays pure. Fills kind and signals
 * when neither flag is given, `attempt` as the previous one plus one, and `lastFailure: qa-reject` from an outcome `--qa reject`.
 */
function previousOf(o, ws) {
  if (!ws) throw new Exit(2, 'NO_WORKSPACE');
  const lines = readLines(wsPath(ws, 'ledger'));
  const p = lines.find((l) => l.t === 'decision' && l.id === o.prev);
  if (!p) throw new Exit(2, 'ROUTE_UNKNOWN_ID');
  if (!p.rung || !p.harness) throw new Exit(2, 'PREV_NOT_DISPATCHED');
  const out = lines.find((l) => l.t === 'outcome' && l.id === o.prev);
  if (!o.kind && !o.signals.length) { o.kind = p.kind; o.signals = Array.isArray(p.signals) ? p.signals : []; }
  if (o.attempt === undefined) o.attempt = (p.attempt || 1) + 1;
  if (o.lastFailure === undefined && out && out.qa === 'reject') o.lastFailure = 'qa-reject';
  return { id: p.id, kind: p.kind, rung: p.rung, harness: p.harness, class: p.class, effort: p.effort ?? null, step: p.step || 0, attempt: p.attempt || 1 };
}

/**
 * The inputs of one route at `now`: effective object, catalog, 017 records (with the `ledger` origin) and the ledger lines
 * (null without a workspace or a ledger). Shared with `aipex cortex open` so both read the same way.
 */
export function routeInputs(ws, env, now, { lines: preLines } = {}) {
  const eff = loadEffectiveConfig({ workspace: ws, env }) /* real clock (N22) */;
  if (!eff.ok) throw new Exit(eff.errors.some((e) => e.id === 'SCHEMA_NEWER') ? 8 : 3, 'EFFECTIVE_INVALID', { errors: eff.errors });
  const cat = loadCatalog({ env });
  if (!cat.ok) throw new Exit(3, cat.errors[0].id, { errors: cat.errors });
  const e = eff.effective;
  const cfg = readUserConfig(env);
  const manualCaps = (cfg.limits && cfg.limits.manualCaps) || {};
  const nowN = Date.parse(now);
  const lines = preLines !== undefined ? preLines : (ws ? ledgerOf(ws) : null); // null: no workspace or no ledger yet
  let records = [];
  if (e.limits.sources.length) {
    let observations = [];
    try { const j = JSON.parse(fs.readFileSync(userPath(env, 'limits'), 'utf8')); if (Array.isArray(j.observations)) observations = j.observations; } catch {}
    if (lines && e.limits.sources.includes('ledger')) observations = [...observations, ...ledgerObservations(lines, { accounts: e.accounts, manualCaps, now: nowN })];
    records = selectLimit({ observations, accounts: e.accounts, limits: { ...e.limits, manualCaps }, now: nowN });
  }
  return { e, catalog: cat.catalog, records, lines, manualCaps, warnings: eff.warnings };
}

/** Builds `ledgerSummary` for a workspace, or returns null when there is no workspace or no ledger file. */
export function buildLedgerSummary(ws, { effective, catalog, manualCaps = {}, now, lines: preLines }) {
  const lines = preLines !== undefined ? preLines : (ws ? ledgerOf(ws) : null);
  if (!lines) return null;
  const nowN = typeof now === 'number' ? now : Date.parse(now);
  return ledgerSummary(lines, { effective, catalog, manualCaps, now: nowN });
}

function routeCmd(o, env, now) {
  const ws = findWorkspace(env);
  if (!o.dryRun) ledgerWritable(ws);
  const previous = o.prev ? previousOf(o, ws) : null;
  const { e, catalog, records, lines, manualCaps } = routeInputs(ws, env, now);
  const nowN = Date.parse(now);
  const summary = ledgerSummary(lines || [], { effective: e, catalog, manualCaps, now: nowN, limits: records });
  const task = {
    kind: o.kind, signals: o.signals, size: o.size, harness: o.harness, rung: o.rung, authorModel: o.authorModel,
    authorHarness: o.authorHarness, reason: o.reason, why: !!o.why,
    parallelLive: o.parallelLive || 0, browser: !!o.browser, coordinator: o.consult ? undefined : o.coordinator,
    consult: o.consult ? { trigger: o.trigger || null, coordinator: o.coordinator, coordinatorRung: o.coordinatorRung,
      coordinatorEffort: o.coordinatorEffort, away: !!o.away, heavierApproved: !!o.heavierApproved } : null,
    attempt: o.attempt, lastFailure: o.lastFailure, previous,
  };
  const lf = learnedFloorsFor(ws, e, catalog, nowN, lines);
  const r = route(task, e, records, catalog, now, summary, lf.floors);
  if (r.decision) {
    r.decision.id = `r-${compact(now)}-${crypto.randomBytes(2).toString('hex')}`;
    if (!o.dryRun) append(ws, decisionLine(r.decision, o));
  }
  return { r, warnings: lf.warning ? [...e.warnings, { id: lf.warning, key: 'learned.json' }] : e.warnings };
}

export function approveCmd(o, env, now, terminal) {
  if (!o.id) throw new Exit(2, 'USAGE');
  if (!o.quote || !String(o.quote).trim()) throw new Exit(2, 'QUOTE_REQUIRED');
  const ws = findWorkspace(env);
  ledgerWritable(ws);
  const lines = readLines(wsPath(ws, 'ledger'));
  const d = lines.find((l) => l.t === 'decision' && l.id === o.id);
  if (!d) throw new Exit(2, 'ROUTE_UNKNOWN_ID');
  if (lines.some((l) => l.t === 'approval' && l.id === o.id)) return { data: { id: o.id, approved: true, already: true } };
  if (!['ask', 'approver'].includes(d.approval)) throw new Exit(2, 'NOTHING_TO_APPROVE');
  let by = 'self';
  if (d.approval === 'approver') {
    const token = env.AIPEX_HUMAN_APPROVAL;
    if (!token) {
      const issued = issueApproval(o.id, { env, now, ...(terminal ? { terminal } : {}) });
      throw new Exit(5, issued.ok ? 'APPROVAL_TOKEN_SENT' : issued.id);
    }
    if (!consumeApproval(o.id, token, { env, now })) throw new Exit(5, 'APPROVAL_INVALID');
    const eff = loadEffectiveConfig({ workspace: ws, env }) /* real clock (N22) */;
    const acct = eff.ok ? eff.effective.accounts.find((a) => a.id === d.account) : null;
    by = (acct && acct.approver) || 'approver';
  }
  append(ws, { t: 'approval', id: o.id, at: now, by, quote: String(o.quote).slice(0, 200) });
  return { data: { id: o.id, approved: true, by } };
}

/** `aipex route outcome` (010 §3.9, §6): the only spend record; one per decision, a second one writes nothing. */
function outcomeCmd(o, env, now) {
  if (!o.id || !['ok', 'retry', 'failed'].includes(o.result) || (o.qa !== undefined && !['pass', 'reject'].includes(o.qa)) || (o.cause !== undefined && !['blocked', 'rate-limited', 'other'].includes(o.cause))) throw new Exit(2, 'USAGE');
  const ws = findWorkspace(env);
  ledgerWritable(ws);
  const lines = readLines(wsPath(ws, 'ledger'));
  const d = lines.find((l) => l.t === 'decision' && l.id === o.id);
  if (!d) throw new Exit(2, 'ROUTE_UNKNOWN_ID');
  if (!d.rung || !d.account) throw new Exit(2, 'OUTCOME_NOT_DISPATCHED'); // exit 11 or 14: nothing was dispatched
  if (lines.some((l) => l.t === 'outcome' && l.id === o.id)) return { id: o.id, recorded: false, already: true };
  const extra = {};
  if (o.inputTokens !== undefined) extra.inputTokens = o.inputTokens;
  if (o.outputTokens !== undefined) extra.outputTokens = o.outputTokens;
  if (o.cause !== undefined) extra.cause = o.cause; // 030 §3.2.1: an enum, never free text
  if (o.currency !== undefined) extra.currency = String(o.currency).toUpperCase();
  append(ws, { t: 'outcome', id: o.id, at: now, result: o.result, qa: o.qa ?? null, tokens: o.tokens ?? null, minutes: o.minutes ?? null, cost: o.cost ?? null, ...extra, estimated: !!o.estimated });
  return { id: o.id, recorded: true };
}

/** `cli(argv, { log, err, env, terminal })`; exit codes of Spec 010 §3.8. */
export function cli(argv, { log = console.log, err = console.error, env = process.env, terminal } = {}) {
  const approve = argv[0] === 'approve';
  const outcome = argv[0] === 'outcome';
  const command = approve ? 'route approve' : outcome ? 'route outcome' : 'route';
  let o = { signals: [] };
  const now = new Date(nowMs(undefined, env)).toISOString();
  const out = (ok, data, warnings, errors, needsApproval) => log(JSON.stringify({ ok, command, schemaVersion: 1, data, warnings, errors, needsApproval }, null, 2));
  try {
    o = parse(approve || outcome ? argv.slice(1) : argv);
    const lang = o.lang || envLang(env);
    if (outcome) {
      const data = outcomeCmd(o, env, now);
      if (o.json) out(true, data, [], [], null); else log(data.already ? L(lang, `already recorded ${data.id}`, `já registrado ${data.id}`, `ya registrado ${data.id}`) : L(lang, `recorded ${data.id}`, `registrado ${data.id}`, `registrado ${data.id}`));
      return 0;
    }
    if (approve) {
      const { data } = approveCmd(o, env, now, terminal);
      if (o.json) out(true, data, [], [], null); else log(L(lang, `approved ${data.id}`, `aprovada ${data.id}`, `aprobada ${data.id}`));
      return 0;
    }
    const { r, warnings } = routeCmd(o, env, now);
    const warn = warnings.map((w) => ({ ...w, ...(w.id === 'LEARNED_UNREADABLE' ? learnMessage(w.id) : messages(w.id, w.key)) }));
    if (o.json) {
      const payload = r.decision || r.question || r.error;
      const needs = r.exit === 10 ? { id: r.decision.id, approval: r.decision.approval, reasonRequired: r.decision.reasonRequired } : null;
      out(r.exit === 0, payload, warn, r.error ? [r.error] : [], needs);
    } else if ((r.exit === 11 || r.exit === 14) && r.decision) {
      const b = r.decision.brake;
      const until = b.until ? L(lang, ` until ${b.until}`, ` até ${b.until}`, ` hasta ${b.until}`) : '';
      err(`${r.decision.id}: ${b.code}${b.detail ? ` (${b.detail})` : ''}${until}: ${pick(TEXT[r.exit === 14 ? 'OWNER_STOP' : 'BRAKE'], lang)}`);
      for (const s of r.decision.skipped.filter((x) => /^(BRAKE_|BLOCKED|CAP_|LEADER_RESERVE|DECELERATE_)/.test(x.code))) err(`  ${s.harness || s.rung}${s.account ? ` ${s.account.slice(0, 15)}` : ''}: ${s.code}`);
    } else if (r.decision) {
      const d = r.decision;
      const esc = d.escalation;
      if (esc && esc.exhausted) log(`${d.id}: ESCALATION_EXHAUSTED (${L(lang, 'step', 'degrau', 'peldaño')} ${esc.step} / ${esc.maxStepsUp}): ${esc[`rule_${lang}`]}`);
      if (!d.rung) return r.exit; // top of the ladder: nothing left to propose
      log(`${d.id}: ${d.kind} -> ${d.harness} ${d.model} ${d.effort ?? '-'} (${d.rung}, ${d.class}), approval ${d.approval}${d.reasonRequired ? ', reason required' : ''}`);
      log(d.launch.agent ? `agent ${d.launch.agent} --model ${d.model}` : d.launch.argv.join(' '));
      if (d.decelerate) log(d.decelerate[`message_${lang}`]);
      if (r.exit === 10) log(L(lang, `Needs approval: aipex route approve --id ${d.id} --quote "<words>"`, `Precisa de aprovação: aipex route approve --id ${d.id} --quote "<palavras>"`, `Necesita aprobación: aipex route approve --id ${d.id} --quote "<palabras>"`));
    } else if (r.question) log(r.question[`question_${lang}`] || r.question.question_en);
    else {
      err(`${r.error.id}: ${r.error[`message_${lang}`]}`);
      for (const s of r.error.skipped || []) err(`  ${s.rung || s.harness}${s.account ? ` ${s.account.slice(0, 15)}` : ''}: ${s.code}`);
      if (r.exit === 2) err(USAGE);
    }
    return r.exit;
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    const lang = o.lang || envLang(env);
    const error = { id: e.id, ...(e.id === 'USAGE' ? { message_en: USAGE, message_pt: USAGE, message_es: USAGE } : text(e.id)), ...e.extra };
    if (o.json) out(false, null, [], [error], null);
    else err(e.id === 'USAGE' ? USAGE : `${e.id}: ${error[`message_${lang}`]}`);
    return e.code;
  }
}
