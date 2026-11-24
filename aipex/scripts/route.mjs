// `aipex route` and `aipex route approve` (Spec 010 §3.1-§3.9; Spec 023 §3.4 consult flags). The shell around the
// pure `route`: gathers the inputs with one `now`, assigns the decision id, appends the ledger line unless
// `--dry-run`, prints the Spec 012 envelope. No flag takes a path to configuration, accounts, catalog or limits (A9).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { findWorkspace, readUserConfig } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { userPath, wsPath, stateDir } from './lib/paths.mjs';
import { writeGuarded } from './lib/safe-fs.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { selectLimit } from './lib/limits-core.mjs';
import { route } from './lib/route-core.mjs';
import { issueApproval, consumeApproval } from './lib/approvals.mjs';
import { requireLayout1 } from './migrate.mjs';

const USAGE = [
  'usage: aipex route [--kind <k>] [--signals <s>[,<s>]] [--size small|medium|large] [--harness <h>] [--rung <id>]',
  '                   [--author-model <m>] [--author-harness <h>] [--reason "<text>"] [--unit <id>] [--journey <id>] [--task <id>]',
  '                   [--consult --trigger T<n> [--coordinator <h>] [--coordinator-rung <id>] [--coordinator-effort <e>] [--away] [--heavier-approved]]',
  '                   [--why] [--dry-run] [--json] [--lang en|pt]',
  '       aipex route approve --id <decision> --quote "<the person\'s words>" [--json] [--lang en|pt]',
].join('\n');
const VALUE = {
  '--kind': 'kind', '--signals': 'signals', '--size': 'size', '--harness': 'harness', '--rung': 'rung', '--author-model': 'authorModel',
  '--author-harness': 'authorHarness', '--reason': 'reason', '--unit': 'unit', '--journey': 'journey', '--task': 'task', '--lang': 'lang',
  '--trigger': 'trigger', '--coordinator': 'coordinator', '--coordinator-rung': 'coordinatorRung', '--coordinator-effort': 'coordinatorEffort',
  '--id': 'id', '--quote': 'quote',
};
const FLAG = { '--why': 'why', '--dry-run': 'dryRun', '--json': 'json', '--consult': 'consult', '--away': 'away', '--heavier-approved': 'heavierApproved' };
const TEXT = {
  NO_WORKSPACE: ['No AIPe workspace here: the ledger has nowhere to go. Use --dry-run to only see the decision.',
    'Nenhum workspace AIPe aqui: o registro não tem onde ficar. Use --dry-run para só ver a decisão.'],
  EFFECTIVE_INVALID: ['The configuration does not validate; see errors.', 'A configuração não valida; veja os erros.'],
  CAT_JSON: ['The user catalog file is not valid JSON.', 'O arquivo de catálogo do usuário não é um JSON válido.'],
  LAYOUT_OLD: ['Run `aipex migrate` first.', 'Rode `aipex migrate` antes.'],
  ROUTE_UNKNOWN_ID: ['No decision with this id in this workspace ledger.', 'Nenhuma decisão com esse id no registro deste workspace.'],
  NOTHING_TO_APPROVE: ['This decision needs no approval (a missing reason is fixed by routing again with --reason).',
    'Esta decisão não precisa de aprovação (falta de motivo se resolve roteando de novo com --reason).'],
  QUOTE_REQUIRED: ['--quote carries the person\'s own words.', '--quote traz as palavras da própria pessoa.'],
  APPROVAL_TOKEN_SENT: ['This decision needs its approver. A single-use token was written to the terminal; run again with AIPEX_HUMAN_APPROVAL=<token>.',
    'Esta decisão precisa de quem aprova. Um token de uso único foi escrito no terminal; rode de novo com AIPEX_HUMAN_APPROVAL=<token>.'],
  NO_TERMINAL: ['This decision needs its approver at an interactive terminal; none is attached.', 'Esta decisão precisa de quem aprova num terminal interativo; não há nenhum.'],
  APPROVAL_INVALID: ['The approval token is not valid for this decision.', 'O token de aprovação não vale para esta decisão.'],
};
const text = (id) => ({ message_en: (TEXT[id] || [id])[0], message_pt: (TEXT[id] || [id, id])[1] });

class Exit { constructor(code, id, extra = {}) { this.code = code; this.id = id; this.extra = extra; } }

function parse(argv) {
  const o = { signals: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (FLAG[a]) o[FLAG[a]] = true;
    else if (VALUE[a] && argv[i + 1] !== undefined) o[VALUE[a]] = argv[++i];
    else throw new Exit(2, 'USAGE', { detail: a });
  }
  if (typeof o.signals === 'string') o.signals = o.signals.split(',').map((s) => s.trim()).filter(Boolean);
  if (o.lang && !['en', 'pt'].includes(o.lang)) throw new Exit(2, 'USAGE');
  return o;
}

const compact = (iso) => iso.replace(/[-:]/g, '').slice(0, 15);
const readLines = (file) => {
  let t = '';
  try { t = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return t.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
};
const LEDGER_MAX = 2048;

function ledgerWritable(ws) {
  if (!ws) throw new Exit(2, 'NO_WORKSPACE');
  try { requireLayout1(wsPath(ws, 'layout')); } catch (e) { throw new Exit(e.code === 3 ? 3 : 8, 'LAYOUT_OLD'); }
}
const append = (ws, line) => writeGuarded(wsPath(ws, 'ledger'), `${JSON.stringify(line)}\n`, [stateDir(ws)], { append: true });

function decisionLine(d, o) {
  const line = {
    t: 'decision', id: d.id, at: d.at, kind: d.kind, matchedRule: d.matchedRule, class: d.class, effort: d.effort,
    harness: d.harness, account: d.account, rung: d.rung, model: d.model, approval: d.approval, reasonRequired: d.reasonRequired,
    reason: o.reason ? String(o.reason).slice(0, 500) : null, unit: o.unit ?? null, journey: o.journey ?? null, task: o.task ?? null,
    effective: d.effective, catalog: d.catalog, priceDate: d.priceDate,
    ...(d.consult ? { consult: d.consult.trigger } : {}),
  };
  if (JSON.stringify(line).length > LEDGER_MAX) line.reason = line.reason.slice(0, 120);
  return line;
}

function routeCmd(o, env, now) {
  const ws = findWorkspace(env);
  if (!o.dryRun) ledgerWritable(ws);
  const eff = loadEffectiveConfig({ workspace: ws, env, now });
  if (!eff.ok) throw new Exit(eff.errors.some((e) => e.id === 'SCHEMA_NEWER') ? 8 : 3, 'EFFECTIVE_INVALID', { errors: eff.errors });
  const cat = loadCatalog({ env });
  if (!cat.ok) throw new Exit(3, cat.errors[0].id, { errors: cat.errors });
  const e = eff.effective;
  let records = [];
  if (e.limits.sources.length) {
    let observations = [];
    try { const j = JSON.parse(fs.readFileSync(userPath(env, 'limits'), 'utf8')); if (Array.isArray(j.observations)) observations = j.observations; } catch {}
    const cfg = readUserConfig(env);
    records = selectLimit({ observations, accounts: e.accounts, limits: { ...e.limits, manualCaps: (cfg.limits && cfg.limits.manualCaps) || {} }, now: Date.parse(now) });
  }
  const task = {
    kind: o.kind, signals: o.signals, size: o.size, harness: o.harness, rung: o.rung, authorModel: o.authorModel,
    authorHarness: o.authorHarness, reason: o.reason, why: !!o.why,
    consult: o.consult ? { trigger: o.trigger || null, coordinator: o.coordinator, coordinatorRung: o.coordinatorRung,
      coordinatorEffort: o.coordinatorEffort, away: !!o.away, heavierApproved: !!o.heavierApproved } : null,
  };
  const r = route(task, e, records, cat.catalog, now);
  if (r.decision) {
    r.decision.id = `r-${compact(now)}-${crypto.randomBytes(2).toString('hex')}`;
    if (!o.dryRun) append(ws, decisionLine(r.decision, o));
  }
  return { r, warnings: e.warnings };
}

function approveCmd(o, env, now, terminal) {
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
      throw new Exit(5, issued.ok ? 'APPROVAL_TOKEN_SENT' : 'NO_TERMINAL');
    }
    if (!consumeApproval(o.id, token, { env, now })) throw new Exit(5, 'APPROVAL_INVALID');
    const eff = loadEffectiveConfig({ workspace: ws, env, now });
    const acct = eff.ok ? eff.effective.accounts.find((a) => a.id === d.account) : null;
    by = (acct && acct.approver) || 'approver';
  }
  append(ws, { t: 'approval', id: o.id, at: now, by, quote: String(o.quote).slice(0, 200) });
  return { data: { id: o.id, approved: true, by } };
}

/** `cli(argv, { log, err, env, terminal })`; exit codes of Spec 010 §3.8. */
export function cli(argv, { log = console.log, err = console.error, env = process.env, terminal } = {}) {
  const approve = argv[0] === 'approve';
  const command = approve ? 'route approve' : 'route';
  let o = { signals: [] };
  const now = new Date(nowMs(undefined, env)).toISOString();
  const out = (ok, data, warnings, errors, needsApproval) => log(JSON.stringify({ ok, command, schemaVersion: 1, data, warnings, errors, needsApproval }, null, 2));
  try {
    o = parse(approve ? argv.slice(1) : argv);
    const lang = o.lang || envLang(env);
    if (approve) {
      const { data } = approveCmd(o, env, now, terminal);
      if (o.json) out(true, data, [], [], null); else log(lang === 'pt' ? `aprovada ${data.id}` : `approved ${data.id}`);
      return 0;
    }
    const { r, warnings } = routeCmd(o, env, now);
    const warn = warnings.map((w) => ({ ...w, ...messages(w.id, w.key) }));
    if (o.json) {
      const payload = r.decision || r.question || r.error;
      const needs = r.exit === 10 ? { id: r.decision.id, approval: r.decision.approval, reasonRequired: r.decision.reasonRequired } : null;
      out(r.exit === 0, payload, warn, r.error ? [r.error] : [], needs);
    } else if (r.decision) {
      const d = r.decision;
      log(`${d.id}: ${d.kind} -> ${d.harness} ${d.model} ${d.effort ?? '-'} (${d.rung}, ${d.class}), approval ${d.approval}${d.reasonRequired ? ', reason required' : ''}`);
      log(d.launch.agent ? `agent ${d.launch.agent} --model ${d.model}` : d.launch.argv.join(' '));
      if (r.exit === 10) log(lang === 'pt' ? `Precisa de aprovação: aipex route approve --id ${d.id} --quote "<palavras>"` : `Needs approval: aipex route approve --id ${d.id} --quote "<words>"`);
    } else if (r.question) log(r.question[`question_${lang}`]);
    else {
      err(`${r.error.id}: ${r.error[`message_${lang}`]}`);
      for (const s of r.error.skipped || []) err(`  ${s.rung || s.harness}${s.account ? ` ${s.account.slice(0, 15)}` : ''}: ${s.code}`);
      if (r.exit === 2) err(USAGE);
    }
    return r.exit;
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    const lang = o.lang || envLang(env);
    const error = { id: e.id, ...(e.id === 'USAGE' ? { message_en: USAGE, message_pt: USAGE } : text(e.id)), ...e.extra };
    if (o.json) out(false, null, [], [error], null);
    else err(e.id === 'USAGE' ? USAGE : `${e.id}: ${error[`message_${lang}`]}`);
    return e.code;
  }
}
