// `aipex adjust add|list|show|edit|pause|resume|remove|promote` (Spec 013). Local file: `.aipex/adjustments.local.md`
// (user journal); team file: `.aipex/adjustments.md` (workspace journal, every write needs a human yes).
// Journal first, then the atomic write, guarded by the hash read at the start (exit 9). Never executes a rule.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { findWorkspace } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { wsPath, userPath, stateDir, userDir } from './lib/paths.mjs';
import { writeGuarded } from './lib/safe-fs.mjs';
import { nowMs } from './lib/config-core.mjs';
import { redact } from './lib/report-core.mjs';
import { issueApproval, consumeApproval, checkApproval } from './lib/approvals.mjs';
import { makeReader, makeAsk } from './lib/onboard-ask.mjs';
import { SH_BEGIN, SH_END, upsertBlock } from './lib/blocks.mjs';
import { IGNORED } from './migrate.mjs';
import { parseFile, renderFile, renderItem, classify, effective, injection, isExpired, parseRoute, CTRL, MAX_ACTIVE, MAX_RULE } from './lib/adjust-core.mjs';

const USAGE = 'usage: aipex adjust add <rule> [--why text] [--until time] [--route "preferHarness=a,b kinds=k"] [--asked-by who] [--quote text]\n'
  + '       aipex adjust list [--effective] | show <id> | edit <id> [--rule R] [--why W] [--until T|none] [--route R|none]\n'
  + '       aipex adjust pause|resume|remove|promote <id>     (all: [--dry-run] [--json] [--workspace <dir>] [--lang en|pt] [--quiet] [--no-color])';
const M = {
  USAGE: [USAGE, USAGE],
  NO_WORKSPACE: ['no AIPe workspace found', 'nenhum workspace AIPe encontrado'],
  ADJ_MALFORMED: ['an adjustments file has a malformed line; fix it by hand, nothing was written', 'um arquivo de ajustes tem linha malformada; corrija à mão, nada foi escrito'],
  ADJ_DUPLICATE: ['an adjustments file has a duplicate id or rule; nothing was written', 'um arquivo de ajustes tem id ou regra duplicada; nada foi escrito'],
  ADJ_RULE_LENGTH: [`a rule must be one sentence of 1 to ${MAX_RULE} characters`, `a regra deve ser uma frase de 1 a ${MAX_RULE} caracteres`],
  ADJ_UNKNOWN: ['no such adjustment id', 'id de ajuste inexistente'],
  ADJ_REFUSE_SECRET: ['refused: the rule has secret-shaped, personal or confidential text. Say what to do without the value (nothing written)', 'recusado: a regra tem texto parecido com segredo ou pessoal. Diga o que fazer sem o valor (nada escrito)'],
  ADJ_REFUSE_COMMAND: ['refused: an adjustment is a rule, not a command. Describe the habit in words and run any command by hand (nothing written)', 'recusado: ajuste é regra, não comando. Descreva o hábito em palavras e rode o comando à mão (nada escrito)'],
  ADJ_REFUSE_BOUNDARY: ['refused: a rule cannot write outside the repository or skip a human approval. Keep it inside the project (nothing written)', 'recusado: regra não pode escrever fora do repositório nem pular aprovação humana (nada escrito)'],
  ADJ_REFUSE_SILENT_CHECK: ['refused: a rule cannot turn off a check that can fail silently. Offer a narrower workflow that keeps the check (nothing written)', 'recusado: regra não pode desligar uma checagem que falha em silêncio. Proponha um fluxo mais estreito que a mantenha (nada escrito)'],
  ADJ_USE_CONFIG: ['this is configuration (spending, caps, permissiveness or a model), not an adjustment: use aipex config / config-chat. A soft harness preference may use --route (nothing written)', 'isto é configuração (gasto, teto, permissividade ou modelo), não ajuste: use aipex config / config-chat. Preferência leve de harness pode usar --route (nada escrito)'],
  ADJ_BAD_ROUTE: ['route must look like: preferHarness=a,b kinds=x,y', 'route deve ser: preferHarness=a,b kinds=x,y'],
  ADJ_BAD_DATE: ['until must be an ISO 8601 date or timestamp', 'until deve ser data ou timestamp ISO 8601'],
  ADJ_BUDGET: [`the active adjustments would exceed ${MAX_ACTIVE} items or the session budget. Nothing was cut or written: consolidate or remove one, the proposal lists them`, `os ajustes ativos passariam de ${MAX_ACTIVE} itens ou do orçamento da sessão. Nada foi cortado nem escrito: consolide ou remova um, a proposta lista os ativos`],
  NEEDS_YES: ['this change needs a human yes (team file, or git, verification or other people\'s files). Run it at a terminal, or --dry-run then AIPEX_HUMAN_APPROVAL=<token>', 'esta mudança precisa de um sim humano (arquivo do time, git, verificação ou arquivos de outras pessoas). Rode em um terminal, ou --dry-run e depois AIPEX_HUMAN_APPROVAL=<token>'],
  NOT_CONFIRMED: ['not confirmed; nothing was written', 'não confirmado; nada foi escrito'],
  ADJ_CONCURRENT: ['the file changed meanwhile; nothing was written, run again', 'o arquivo mudou no meio; nada foi escrito, rode de novo'],
  Q_YES: ['Apply this change? (y/N)', 'Aplicar esta mudança? (s/N)'],
  TOKEN_SENT: ['approval token written to your terminal only', 'token de aprovação escrito só no seu terminal'],
};
const msg = (id, lang) => (M[id] || [id, id])[lang === 'pt' ? 1 : 0];
const err = (id, extra = {}) => ({ id, message_en: msg(id, 'en'), message_pt: msg(id, 'pt'), ...extra });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const VALUE = new Set(['--why', '--until', '--route', '--asked-by', '--quote', '--rule', '--workspace', '--lang']);
const FLAG = { '--json': 'json', '--dry-run': 'dryRun', '--effective': 'effective', '--quiet': 'quiet', '--no-color': 'noColor' };

function parseArgs(argv) {
  const o = { pos: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (FLAG[a]) o[FLAG[a]] = true;
    else if (VALUE.has(a) && argv[i + 1] !== undefined && !(argv[i + 1].startsWith('--') && a !== '--rule' && a !== '--why' && a !== '--quote')) o[a.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = argv[++i];
    else if (a.startsWith('--')) return null;
    else o.pos.push(a);
  }
  return o;
}

// Spec 012's `aipex undo` does not exist yet (STATUS-AUDIT): print the inverse that works today, or say it is pending.
const undoHint = (op, it, from) => (op === 'add' ? `aipex adjust remove ${it.id}` : op === 'pause' ? `aipex adjust resume ${it.id}` : op === 'resume' ? `aipex adjust pause ${it.id}`
  : `pending (Spec 012 undo); the previous line is in the journal: ${from || 'none'}`);

export function cli(argv, { log = console.log, err: elog = console.error, env = process.env, input, terminal } = {}) {
  const o = parseArgs(argv.slice(1));
  const verb = argv[0];
  const lang = (o && o.lang) || envLang(env);
  const json = o ? !!o.json : argv.includes('--json');
  const emit = (ok, data, errors, needsApproval = null, warnings = []) => log(JSON.stringify({ ok, command: `adjust ${verb}`, schemaVersion: 1, data, warnings, errors, needsApproval }, null, 2));
  const fail = (code, e) => { if (json) emit(false, null, [e]); else elog(`${e.id}: ${e[`message_${lang === 'pt' ? 'pt' : 'en'}`]}`); return code; };
  const VERBS = ['add', 'list', 'show', 'edit', 'pause', 'resume', 'remove', 'promote'];
  const needId = ['show', 'edit', 'pause', 'resume', 'remove', 'promote'].includes(verb);
  if (!o || !VERBS.includes(verb) || (o.lang && !['en', 'pt'].includes(o.lang)) || (verb === 'add' ? o.pos.length !== 1 : needId ? o.pos.length !== 1 : o.pos.length)) return fail(2, err('USAGE'));
  const ws = o.workspace ? path.resolve(o.workspace) : findWorkspace(env);
  if (!ws) return fail(3, err('NO_WORKSPACE'));
  const at = nowMs(undefined, env);
  const today = new Date(at).toISOString().slice(0, 10);
  const files = { local: wsPath(ws, 'adjustmentsLocal'), team: wsPath(ws, 'adjustments') };
  const raw = { local: read(files.local), team: read(files.team) };
  const parsed = { local: parseFile(raw.local), team: parseFile(raw.team) };
  const bad = [...parsed.local.errors, ...parsed.team.errors][0];
  if (bad && verb !== 'list') return fail(3, err(bad.id));
  const eff = effective(parsed.local.items, parsed.team.items, at);
  const view = (i) => ({ id: i.id, source: i.source, state: i.state, expired: i.expired, rule: i.rule, why: i.why, askedBy: i.askedBy, quote: i.quote, date: i.date, until: i.until, route: i.route, overrides: i.overrides, conflict: i.conflict });
  const warn = [...parsed.local.errors.map((e) => ({ ...e, file: 'adjustments.local.md' })), ...parsed.team.errors.map((e) => ({ ...e, file: 'adjustments.md' }))];

  if (verb === 'list' || verb === 'show') {
    if (verb === 'list') {
      const data = { items: eff.items.map(view), notices: eff.notices, conflicts: eff.conflicts };
      if (json) emit(true, data, [], null, warn);
      else {
        for (const i of eff.items) log(`${i.id} [${i.source}, ${i.expired ? 'expired' : i.state}] ${i.rule}${i.until ? ` (until ${i.until})` : ''}${i.overrides ? ` (overrides team ${i.overrides})` : ''}${i.conflict ? ' (CONFLICT)' : ''}`);
        for (const n of eff.notices) log(`notice: ${n}`);
        if (eff.conflicts.length) log(`conflict: ${eff.conflicts.join(', ')} contradict each other: pause, edit or remove one`);
        for (const w of warn) elog(`${w.id}: ${w.file}:${w.line}`);
      }
      return 0;
    }
    const it = eff.items.find((x) => x.id === o.pos[0]);
    if (!it) return fail(6, err('ADJ_UNKNOWN'));
    if (json) emit(true, { ...view(it), line: renderItem(it) }, []); else log(renderItem(it));
    return 0;
  }

  // ---- writes -------------------------------------------------------------------------------------------------
  const findItem = (id) => { for (const s of ['local', 'team']) { const it = parsed[s].items.find((x) => x.id === id); if (it) return { source: s, it }; } return null; };
  const journalText = ['local', 'team'].map((s) => read(s === 'local' ? userPath(env, 'journal') : wsPath(ws, 'journal')) || '').join('\n');
  const maxId = Math.max(0, ...[...journalText.matchAll(/adjustments\.adj-(\d+)/g)].map((m) => +m[1]), ...[...parsed.local.items, ...parsed.team.items].map((i) => +i.id.slice(4)));
  let wsId = null;
  try { const w = JSON.parse(read(wsPath(ws, 'workspace'))); if (typeof w.id === 'string') wsId = w.id; } catch {}

  let source = 'local'; let items = parsed.local.items.map((i) => ({ ...i })); let target = null; let op = verb;
  let needs = false; let from = null; let to = null; let rule = null; let toSource = null;
  const chk = (r) => { const c = classify(r); if (c.kind === 'refuse') return fail(3, err(c.id)); if (c.kind === 'config') return fail(3, err(c.id)); if (c.kind === 'yes') needs = true; return null; };
  const setUntil = (it, v) => { if (v === 'none') it.until = null; else if (/^\d{4}-\d{2}-\d{2}(T[\d:.+Z-]+)?$/.test(v) && !Number.isNaN(Date.parse(v))) it.until = v; else return false; return true; };
  const setRoute = (it, v) => { if (v === 'none') { it.route = null; it.routeText = null; return true; } const r = parseRoute(v); if (!r) return false; it.route = r; it.routeText = v; return true; };
  const oneLine = (s) => !CTRL.test(s) && !s.includes('|');
  const secretIn = (...vs) => vs.some((v) => v !== undefined && redact(v) !== v);

  if (verb === 'add') {
    rule = o.pos[0].trim();
    if (!rule || Array.from(rule).length > MAX_RULE || !oneLine(rule) || [o.why, o.askedBy, o.quote, o.route].some((v) => v !== undefined && !oneLine(v))) return fail(3, err('ADJ_RULE_LENGTH'));
    if (secretIn(o.why, o.askedBy, o.quote)) return fail(3, err('ADJ_REFUSE_SECRET'));
    const c = chk(rule); if (c !== null) return c;
    const it = { id: `adj-${maxId + 1}`, state: 'active', rule, why: o.why || '', askedBy: o.askedBy || 'owner', quote: o.quote || '', date: today, until: null, route: null, routeText: null };
    if (o.until && !setUntil(it, o.until)) return fail(3, err('ADJ_BAD_DATE'));
    if (o.route && !setRoute(it, o.route)) return fail(3, err('ADJ_BAD_ROUTE'));
    if (items.some((x) => x.rule.toLowerCase() === rule.toLowerCase())) return fail(3, err('ADJ_DUPLICATE'));
    items.push(it); target = it; to = renderItem(it);
  } else {
    const f = findItem(o.pos[0]);
    if (!f) return fail(6, err('ADJ_UNKNOWN'));
    if (verb === 'promote') {
      if (f.source !== 'local') return fail(3, err('ADJ_UNKNOWN'));
      source = 'team'; items = parsed.team.items.map((i) => ({ ...i }));
      const it = { ...f.it, id: parsed.team.items.some((x) => x.id === f.it.id) ? `adj-${maxId + 1}` : f.it.id };
      if (items.some((x) => x.rule.toLowerCase() === it.rule.toLowerCase())) return fail(3, err('ADJ_DUPLICATE'));
      items.push(it); target = it; to = renderItem(it); needs = true; toSource = 'team';
    } else {
      source = f.source; items = parsed[source].items.map((i) => ({ ...i })); target = items.find((x) => x.id === f.it.id); from = renderItem(target);
      if (source === 'team') needs = true;
      if (verb === 'pause' || verb === 'resume') target.state = verb === 'pause' ? 'paused' : 'active';
      else if (verb === 'remove') items = items.filter((x) => x !== target);
      else {
        op = 'edit';
        if (o.rule !== undefined) { rule = o.rule.trim(); if (!rule || Array.from(rule).length > MAX_RULE || !oneLine(rule)) return fail(3, err('ADJ_RULE_LENGTH')); const c = chk(rule); if (c !== null) return c; target.rule = rule; }
        if (o.why !== undefined) { if (!oneLine(o.why)) return fail(3, err('ADJ_RULE_LENGTH')); if (secretIn(o.why)) return fail(3, err('ADJ_REFUSE_SECRET')); target.why = o.why; }
        if (o.until !== undefined && !setUntil(target, o.until)) return fail(3, err('ADJ_BAD_DATE'));
        if (o.route !== undefined && !setRoute(target, o.route)) return fail(3, err('ADJ_BAD_ROUTE'));
        if (o.rule === undefined && o.why === undefined && o.until === undefined && o.route === undefined) return fail(2, err('USAGE'));
      }
      to = verb === 'remove' ? null : renderItem(target);
    }
  }
  const writeSource = verb === 'promote' ? 'team' : source;
  // expiry: an expired active item of the file being written becomes paused, journaled as `expiry` (013 §3.1)
  const expired = [];
  items = items.map((i) => { if (i !== target && isExpired(i, at)) { expired.push({ id: i.id, from: renderItem(i) }); return { ...i, state: 'paused' }; } return i; });
  // budget: 15 active and the SessionStart block, over what would be effective after the write
  const next = { local: parsed.local.items, team: parsed.team.items, [writeSource]: items };
  const after = effective(next.local, next.team, at);
  const inj = injection(after);
  if (['add', 'resume', 'edit', 'promote'].includes(verb) && (after.active.length > MAX_ACTIVE || inj.omitted > 0)) {
    const proposal = { active: after.active.map((i) => ({ id: i.id, source: i.source, rule: i.rule })), resulting: to };
    if (json) emit(false, { proposal }, [err('ADJ_BUDGET')]); else { elog(`ADJ_BUDGET: ${msg('ADJ_BUDGET', lang)}`); for (const a of proposal.active) elog(`  ${a.id} [${a.source}] ${a.rule}`); if (to) elog(`  would add: ${to}`); }
    return 3;
  }
  const file = files[writeSource];
  const hash = sha(raw[writeSource] ?? '');
  const changeId = `adj-${op}-${sha(JSON.stringify([op, target && target.id, to, hash])).slice(0, 12)}`;
  const summary = `${op} ${target ? target.id : ''} (${writeSource}): ${to || from}`;
  if (o.dryRun) {
    let issued = false;
    if (needs) { const r = issueApproval(changeId, { env, now: at, bind: `adjust:${hash}`, ...(terminal ? { terminal } : {}) }); if (!r.ok) return fail(5, err('NEEDS_YES')); issued = true; }
    if (json) emit(true, { dryRun: true, line: to, from, file: path.basename(file), tokenIssued: issued }, [], needs ? { id: changeId, summary, raisesSpend: false, raisesPermissiveness: false } : null);
    else { log(summary); if (issued) log(msg('TOKEN_SENT', lang)); }
    return 0;
  }
  const token = env.AIPEX_HUMAN_APPROVAL;
  let approved = false;
  if (needs) {
    if (token) { if (!checkApproval(changeId, token, { env, now: at, bind: `adjust:${hash}` })) return fail(5, err('NEEDS_YES')); approved = true; }
    else {
      const reader = makeReader(input);
      if (!reader) return fail(5, err('NEEDS_YES'));
      const q = makeAsk({ reader, log: json ? elog : log, lang });
      (json ? elog : log)(summary);
      const y = q.yesNo(msg('Q_YES', lang));
      if (!y) return fail(5, err('NOT_CONFIRMED'));
      approved = true;
    }
  }
  if (sha(read(file) ?? '') !== hash) return fail(9, err('ADJ_CONCURRENT'));
  const jfile = writeSource === 'local' ? userPath(env, 'journal') : wsPath(ws, 'journal');
  const jroots = [writeSource === 'local' ? userDir(env) : stateDir(ws)];
  const iso = new Date(at).toISOString();
  const ent = (n, id, f, t, why, via) => JSON.stringify({ schema: 'aipex/journal/1', id: `${changeId}-${n}`, change: changeId, at: iso, layer: writeSource === 'local' ? 'user' : 'workspace', key: `adjustments.${id}`, file: path.basename(file), workspace: wsId, from: f, to: t, actor: { kind: 'human', label: 'cli' }, why, via, approvedBy: approved ? 'human' : 'none-needed', raisesSpend: false, raisesPermissiveness: false, expiresAt: null, revertOf: null });
  const lines = expired.map((e, n) => ent(`e${n + 1}`, e.id, e.from, e.from.replace(' | active | ', ' | paused | '), 'expiry', 'expiry'));
  if (op !== 'edit' || from !== to) lines.push(ent('1', target.id, from, to, (target && target.why) || `adjust ${op}`, 'adjust'));
  writeGuarded(jfile, `${lines.join('\n')}\n`, jroots, { append: true });
  writeGuarded(file, renderFile(raw[writeSource] ?? '', items), [stateDir(ws)]);
  if (writeSource === 'local') {
    const gi = wsPath(ws, 'gitignore'); const cur = read(gi) ?? '';
    if (!cur.split(/\r?\n/).includes('adjustments.local.md')) writeGuarded(gi, upsertBlock(cur, SH_BEGIN, SH_END, IGNORED.join('\n')), [stateDir(ws)]);
  }
  if (token && approved) consumeApproval(changeId, token, { env, now: at, bind: `adjust:${hash}` });
  const data = { id: target.id, file: path.relative(ws, file).split(path.sep).join('/'), line: to, changeId, undo: undoHint(op, target, from), expired: expired.map((e) => e.id), ...(toSource ? { source: toSource } : {}) };
  if (json) emit(true, data, [], null, eff.notices.map((n) => ({ id: 'ADJ_OVERRIDE', message: n })));
  else if (!o.quiet) { log(`${op} ${data.id}: ${data.file}`); if (to) log(to); log(`undo: ${data.undo}`); for (const n of after.notices) log(`notice: ${n}`); }
  return 0;
}
