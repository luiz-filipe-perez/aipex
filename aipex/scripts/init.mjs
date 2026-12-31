// `aipex init` (Spec 010 §4.2, 012 §6.1): the quick path (default), the full path (`--full`, `--only <section>`,
// `--edit`) and `--answers <file>` with a human approval token. Writes only through config-write.mjs, as one
// journaled change at the user layer; never the workspace layer. Prompts read an injected line list in tests.
import fs from 'node:fs';
import path from 'node:path';
import { lang as envLang, isLang, L as LL } from './lib/common-i18n.mjs';
import { nowMs, loadEffectiveConfig } from './lib/config-core.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { catalogGapFixable } from './lib/route-core.mjs';
import { issueApproval, consumeApproval, checkApproval } from './lib/approvals.mjs';
import { readInstalled } from './lib/runtime-pins.mjs';
import { readUserFiles, lastJournaled, applyChange } from './lib/config-write.mjs';
import { onboardMessages, onboardText } from './lib/onboard-i18n.mjs';
import { validateAnswers, planChange, answersChangeId, accountId, SECTIONS, ANSWERS_SCHEMA, BILLING_KINDS } from './lib/onboard-core.mjs';
import { detectHarnesses, loadOffers, makeReader, makeAsk, askAccount, answeredByPerson } from './lib/onboard-ask.mjs';

// 043: plain words of the diff, one block per language (en has none: it shows the raw keys). Adding a language = one block.
const LOC = {
  pt: {
    keys: { 'policy.preset': 'perfil', 'policy.permissiveness': 'liberdade para decidir', 'policy.caps.parallel.max': 'tarefas ao mesmo tempo',
      'policy.leadership.mode': 'modo de liderança', 'policy.leadership.harness': 'quem lidera', 'policy.leadership.harnesses': 'ordem da liderança',
      'policy.harnesses.disabled': 'assistentes desligados', 'policy.neverUse': 'modelos proibidos' },
    fields: { harness: 'assistente', label: 'nome', billing: 'como paga', plan: 'plano', windows: 'janelas de uso', pool: 'compartilhada com equipe', hardLimit: 'limite de gasto', approver: 'quem aprova', answeredAt: 'respondida em', answeredBy: 'respondida por' },
    account: (l) => `conta "${l}"`, mix: (k) => `mistura de ${k}`, approverYou: 'quem aprova: você', approver: (n) => `quem aprova: ${n}`,
    billing: { subscription: 'Assinatura', 'api-company': 'Pago por uso, pela empresa', 'api-personal': 'Pago por uso, por você', free: 'Plano gratuito', local: 'Modelo nesta máquina', unknown: 'Não sei' },
    preset: { liberal: 'Qualidade', moderate: 'Equilíbrio', conservative: 'Economia' },
    words: { strongest: 'um só, no modelo mais forte', multimodel: 'vários, em ordem', human: 'você', self: 'você', week: 'semana', day: 'dia', month: 'mês' },
    perm: ['Sempre perguntar', 'Perguntar antes do que é caro', 'Decidir e avisar', 'Decidir dentro dos limites'],
    yes: 'sim', no: 'não', date: (d, h) => `${d.dd}/${d.mm}/${d.yyyy} ${h}`,
  },
  es: {
    keys: { 'policy.preset': 'perfil', 'policy.permissiveness': 'libertad para decidir', 'policy.caps.parallel.max': 'tareas a la vez',
      'policy.leadership.mode': 'modo de liderazgo', 'policy.leadership.harness': 'quién lidera', 'policy.leadership.harnesses': 'orden del liderazgo',
      'policy.harnesses.disabled': 'asistentes apagados', 'policy.neverUse': 'modelos prohibidos' },
    fields: { harness: 'asistente', label: 'nombre', billing: 'cómo paga', plan: 'plan', windows: 'ventanas de uso', pool: 'compartida con equipo', hardLimit: 'límite de gasto', approver: 'quién aprueba', answeredAt: 'respondida el', answeredBy: 'respondida por' },
    account: (l) => `cuenta "${l}"`, mix: (k) => `mezcla de ${k}`, approverYou: 'quién aprueba: tú', approver: (n) => `quién aprueba: ${n}`,
    billing: { subscription: 'Suscripción', 'api-company': 'Pago por uso, por la empresa', 'api-personal': 'Pago por uso, por ti', free: 'Plan gratuito', local: 'Modelo en esta máquina', unknown: 'No lo sé' },
    preset: { liberal: 'Calidad', moderate: 'Equilibrio', conservative: 'Economía' },
    words: { strongest: 'uno solo, en el modelo más fuerte', multimodel: 'varios, en orden', human: 'tú', self: 'tú', week: 'semana', day: 'día', month: 'mes' },
    perm: ['Preguntar siempre', 'Preguntar antes de lo caro', 'Decidir y avisar', 'Decidir dentro de los límites'],
    yes: 'sí', no: 'no', date: (d, h) => `${d.dd}/${d.mm}/${d.yyyy} ${h}`,
  },
};
/** Plain-words name of a changed key for the diff: never a raw key and never the English word "account". */
function locLabel(lang, key, accountLabel, field, approvers = {}) {
  const L = LOC[lang];
  if (accountLabel) { const f = String(field || '').replace(/^\./, ''); return f ? `${L.account(accountLabel)}: ${L.fields[f] || f}` : L.account(accountLabel); }
  if (L.keys[key]) return L.keys[key];
  if (key.startsWith('policy.mix.')) return L.mix(key.slice(11));
  if (key.startsWith('approvers.')) return key === 'approvers.self' ? L.approverYou : L.approver((approvers[key.slice(10)] && approvers[key.slice(10)].label) || key.slice(10));
  return key;
}
const pad = (n) => String(n).padStart(2, '0');
/** Plain-words value for the diff: the words of the questions, a dd/mm/aaaa hh:mm date (UTC), yes/no in the language. */
function locValue(lang, key, v, approvers = {}) {
  const L = LOC[lang];
  if (/\.approver$/.test(key) && typeof v === 'string' && v !== 'self') return (approvers[v] && approvers[v].label) || v;
  if (v === null || v === undefined) return '-';
  if (typeof v === 'boolean') return v ? L.yes : L.no;
  if (Array.isArray(v)) return v.length ? v.map((x) => locValue(lang, key, x)).join(', ') : '-';
  if (typeof v === 'object') {
    if (v.amount !== undefined) return `${v.amount}/${L.words[v.per] || v.per}`;
    if (typeof v.label === 'string') return v.label;
    return JSON.stringify(v);
  }
  if (typeof v === 'number') return key === 'policy.permissiveness' ? L.perm[v] || String(v) : String(v);
  if (/\.billing$/.test(key)) return L.billing[v] || v;
  if (key === 'policy.preset') return L.preset[v] || v;
  if (/^\d{4}-\d\d-\d\dT/.test(v)) { const d = new Date(v); return L.date({ dd: pad(d.getUTCDate()), mm: pad(d.getUTCMonth() + 1), yyyy: d.getUTCFullYear() }, `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`); }
  return L.words[v] || v;
}
const isObjLike = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const VALUE = { '--only': 'only', '--answers': 'answers', '--harness': 'harness', '--lang': 'lang' };
const FLAG = { '--full': 'full', '--edit': 'edit', '--dry-run': 'dryRun', '--json': 'json', '--answers-template': 'template' };
const parse = (argv) => {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (FLAG[a]) o[FLAG[a]] = true;
    else if (VALUE[a] && argv[i + 1] !== undefined) o[VALUE[a]] = argv[++i];
    else return null;
  }
  if ((o.lang && !isLang(o.lang)) || (o.only && !SECTIONS.includes(o.only))) return o.only && !SECTIONS.includes(o.only) ? { sectionBad: o.only } : null;
  if (o.answers && (o.full || o.edit || o.only)) return null;
  if (o.template && (o.answers || o.full || o.edit || o.only || o.dryRun)) return null;
  return o;
};

/**
 * From validated answers to the file: plan, show the diff, get the human yes (an interactive confirm, or the
 * approval token for an answers file), write one journaled change. Shared by `aipex init` and `aipex account add`.
 */
const bindOf = (files) => `policy:${files.policy.hash}|accounts:${files.accounts.hash}`; // spec 012 §4.3: the files this change alters

export function commit({ o, env, lang, now, log, err, terminal, files, last, ctx, offers, answers, keepKeys = [], asked = 0, changeId = null, running = null, fail, emit, derivedOff = false }) {
  const workspace = null;
  const v = validateAnswers(answers, ctx);
  if (v.errors.length) {
    for (const e of v.errors) { if (!o.json) err(`${e.id}: ${onboardText(e.id, lang, { key: e.key })}`); }
    if (o.json) emit(false, null, v.errors.map((e) => ({ ...e, ...onboardMessages(e.id, { key: e.key }) })));
    return 2;
  }
  const derived = derivedOff ? {} : { preset: 'moderate', leadership: { harness: running } };
  let plan;
  try { plan = planChange({ intent: { ...v.value, keepKeys }, derived, policy: files.policy.obj, accounts: files.accounts.obj, last, now: new Date(now).toISOString(), offers }); } catch (e) {
    if (e.code === 'ACCOUNT_AMBIGUOUS') return fail(3, e.code);
    if (e.code === 'ACCOUNT_UNKNOWN') return fail(2, e.code);
    throw e;
  }
  // the token binds the exact change (the answers and the diff, not the clock), so a changed leader or file voids it
  if (o.answers) changeId = answersChangeId({ answers: v.value, changes: plan.changes.filter((c) => !/\.answeredAt$/.test(c.key)).map((c) => [c.key, c.from, c.to]) });
  const label = (key) => {
    const m = /^accounts\[(sha256:[0-9a-f]+)\](.*)$/.exec(key);
    const e = m && (plan.accounts.accounts || []).find((x) => x.id === m[1]);
    if (LOC[lang]) return locLabel(lang, key, m && (e && e.label ? e.label : m[1].slice(0, 15)), m && m[2], plan.accounts.approvers || {});
    return m ? `account "${e && e.label ? e.label : m[1].slice(0, 15)}"${m[2]}` : key;
  };
  const show = (x) => (x === null || x === undefined ? '-' : typeof x === 'string' ? x : JSON.stringify(x));
  if (!o.json) {
    log(onboardText('DIFF_TITLE', lang));
    if (!plan.changes.length && !plan.kept.length) log(`  ${onboardText('DIFF_NONE', lang)}`);
    for (const c of plan.changes) log(LOC[lang] ? `  ${label(c.key)}  ${locValue(lang, c.key, c.from, plan.accounts.approvers || {})} -> ${locValue(lang, c.key, c.to, plan.accounts.approvers || {})}` : `  ${label(c.key)}  ${show(c.from)} -> ${show(c.to)}`);
    for (const k of plan.kept) log(`  ${label(k)}  ${onboardText('KEPT', lang)}`);
    if (derived.leadership && derived.leadership.harness) log(onboardText('SUMMARY_LEAD', lang, { harness: derived.leadership.harness }));
  }
  const data = { changeId, asked, changes: plan.changes.map((c) => ({ key: label(c.key), from: c.from, to: c.to })), kept: plan.kept, written: false };

  if (o.answers) {
    if (o.dryRun) {
      const issued = issueApproval(changeId, { env, now, bind: bindOf(files), ...(terminal ? { terminal } : {}) });
      if (!issued.ok && issued.id !== 'NO_TERMINAL') return fail(5, issued.id);
      if (!issued.ok) { // 038 R2: with no terminal a dry run is read-only: the diff, no token, nothing written
        data.tokenIssued = false;
        if (o.json) emit(true, data, []); else log(onboardText('DRY_NO_TOKEN', lang));
        return 0;
      }
      data.tokenIssued = true;
      if (o.json) emit(true, data, [], { id: changeId }); else log(onboardText('TOKEN_SENT', lang));
      return 0;
    }
    if (!env.AIPEX_HUMAN_APPROVAL) return fail(5, 'APPROVAL_REQUIRED');
    if (!checkApproval(changeId, env.AIPEX_HUMAN_APPROVAL, { env, now, bind: bindOf(files) })) return fail(5, 'APPROVAL_INVALID');
  } else if (o.dryRun) {
    if (o.json) emit(true, data, []); else log(onboardText('DRY', lang));
    return 0;
  } else if (plan.changes.length) {
    const y = o.reader.yesNo(onboardText('Q_CONFIRM', lang));
    if (!y) return fail(5, y === null ? 'NO_ANSWER' : 'NOT_CONFIRMED');
  }
  if (!plan.changes.length) { if (o.json) emit(true, data, []); return 0; }
  const w = applyChange({ env, workspace, files: { policy: plan.policy, accounts: plan.accounts }, before: { policy: files.policy.hash, accounts: files.accounts.hash }, changes: plan.changes, via: 'init', why: 'onboarding', now });
  if (!w.ok) return fail(w.id === 'CONFIG_CONCURRENT' || w.id === 'CONFIG_BUSY' ? 9 : 3, w.id);
  if (o.answers) consumeApproval(changeId, env.AIPEX_HUMAN_APPROVAL, { env, now, bind: bindOf(files) }); // spent only once the write held
  data.written = true; data.changeId = w.id;
  if (o.json) emit(true, data, []);
  else {
    log(onboardText('SAVED', lang, { id: w.id }));
    // 038 R8: when the catalog still has a gap the user can fill, end with the command that fills it
    const cat = loadCatalog({ env });
    const eff = cat.ok ? loadEffectiveConfig({ workspace: null, env }) : null;
    if (eff && eff.ok && catalogGapFixable(eff.effective, cat.catalog)) log(onboardText('NEXT_CATALOG', lang));
  }
  return 0;
}

class Stop { constructor(code, id, vars) { this.code = code; this.id = id; this.vars = vars || {}; } }

/** The questions of the quick, full and partial paths. Returns `{ answers, keepKeys, asked }`. */
function interview({ o, q, detected, offers, files, running, log, lang }) {
  const sections = o.only ? [o.only] : o.full || o.edit ? SECTIONS : ['accounts'];
  const edit = !!(o.edit || o.only);
  const quick = !o.full && !o.edit && !o.only;
  const has = (s) => sections.includes(s);
  const cur = files.accounts.obj;
  const entries = Array.isArray(cur.accounts) ? cur.accounts.filter((e) => e && typeof e.harness === 'string') : [];
  const answers = { schema: ANSWERS_SCHEMA };
  const keepKeys = [];
  const stop = (id = 'NO_ANSWER') => { throw new Stop(5, id); };
  const polCur = (p) => p.reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), files.policy.obj);
  const kept = (...keys) => { if (edit) keepKeys.push(...keys); };
  let asked = 0;

  const disabledNow = new Set(polCur(['harnesses', 'disabled']) || []);
  let usable = detected.filter((h) => !disabledNow.has(h));
  if (has('harnesses')) {
    if (!detected.length) { log(onboardText('NO_HARNESS', lang)); return { answers, keepKeys, asked, empty: true }; }
    detected.forEach((h, i) => log(`  ${i + 1}) ${h}`));
    const l = q.ask(q.t('Q_HARNESSES'));
    if (l === null) stop();
    if (l === '') kept('policy.harnesses.disabled');
    else {
      const idx = l.split(',').map((x) => Number(x.trim()));
      if (idx.some((n) => !Number.isInteger(n) || n < 1 || n > detected.length)) stop();
      usable = idx.map((n) => detected[n - 1]);
      answers.harnesses = { disabled: detected.filter((h) => !usable.includes(h)) };
    }
  }
  if (has('leadership')) {
    const m = q.pick(q.t('Q_LEAD'), [q.t('LEAD_ONE'), q.t('LEAD_MANY')], { fallback: 0 });
    if (m === null) stop();
    if (m === 0) {
      const i = q.pick(q.t('Q_LEAD_ONE', { harness: running || '-' }), usable, { fallback: -1 });
      if (i === null) stop();
      if (i >= 0) answers.leadership = { mode: 'strongest', harness: usable[i] };
      else kept('policy.leadership.mode', 'policy.leadership.harness');
    } else {
      const l = q.ask(q.t('Q_LEAD_MANY'));
      if (l === null) stop();
      const list = l.split(',').map((x) => usable[Number(x.trim()) - 1]).filter(Boolean);
      if (!list.length) stop();
      answers.leadership = { mode: 'multimodel', harnesses: [...new Set(list)] };
    }
  }
  if (has('accounts') || has('approvers')) {
    const parts = has('accounts') ? { billing: true, pool: !quick, ceiling: !quick, approver: has('approvers') } : { approver: true };
    const rows = new Map();
    for (const h of usable) rows.set(accountId(h, null), { harness: h, identifier: null, label: h, cur: null });
    for (const e of entries) {
      const id = e.id || accountId(e.harness, e.identifier);
      if (quick && !rows.has(id)) continue; // the quick path asks about detected accounts only
      rows.set(id, { harness: e.harness, identifier: e.identifier ?? null, label: typeof e.label === 'string' ? e.label : e.harness, cur: e });
    }
    answers.accounts = [];
    for (const [rowId, r] of rows) {
      if (quick && answeredByPerson(r.cur)) continue; // already answered by the person
      if (!parts.billing && !r.cur) continue; // the approver question needs an answered account first
      const a = askAccount(q, { harness: r.harness, label: r.label, identifier: r.identifier, offers: offers[r.harness] || [], parts, cur: r.cur, approvers: isObjLike(cur.approvers) ? cur.approvers : {} });
      if (!a) stop();
      if (r.cur && typeof r.cur.label === 'string') a.label = r.cur.label;
      if (r.cur) a.id = r.cur.id || rowId; // an existing entry is addressed by its own id
      asked += parts.billing ? 1 : 0;
      answers.accounts.push(a);
    }
  }
  if (has('profile')) {
    const i = q.pick(q.t('Q_PRESET'), [q.t('PRESET_Q'), q.t('PRESET_B'), q.t('PRESET_E')], { fallback: -1 });
    if (i === null) stop();
    if (i >= 0) answers.preset = ['liberal', 'moderate', 'conservative'][i]; else kept('policy.preset');
  }
  if (has('permissiveness')) {
    const i = q.pick(q.t('Q_PERM'), [0, 1, 2, 3].map((n) => q.t(`PERM_${n}`)), { fallback: -1 });
    if (i === null) stop();
    if (i >= 0) answers.permissiveness = i; else kept('policy.permissiveness');
  }
  if (has('caps')) {
    const l = q.ask(q.t('Q_CAPS'));
    if (l === null) stop();
    if (l === '') kept('policy.caps.parallel.max'); else answers.parallelMax = Number(l);
  }
  if (has('mix')) {
    const l = q.ask(q.t('Q_NEVER'));
    if (l === null) stop();
    if (l === '') kept('policy.neverUse'); else answers.neverUse = l.split(',').map((x) => x.trim()).filter(Boolean);
    const m = q.ask(q.t('Q_MIX'));
    if (m === null) stop();
    if (m !== '') {
      const [h, ...rest] = m.split(/\s+/);
      const targets = {};
      for (const kv of rest) { const [k, v] = kv.split('='); targets[k] = Number(v); }
      answers.mix = { [h]: { targets } };
    }
  }
  return { answers, keepKeys, asked };
}

const accountOf = (files, h) => (Array.isArray(files.accounts.obj.accounts) ? files.accounts.obj.accounts : []).find((e) => e && e.harness === h && !e.identifier) || null;

/** `--answers-template`: an answers file to fill in. Billing is never prefilled (010 A14), so it fails validation until chosen. */
function template({ detected, files, lang, o, log, emit }) {
  // N3: no detected assistant -> no rows (never the whole catalog); N4: --harness narrows to that assistant
  const wanted = o.harness;
  const pick = detected.filter((h) => !wanted || h === wanted).filter((h) => !answeredByPerson(accountOf(files, h)));
  const note = onboardText(pick.length || detected.length ? 'TEMPLATE_HELP' : 'TEMPLATE_HELP_NONE', lang);
  const rows = pick.map((h) => ({ harness: h, billing: `CHOOSE ONE OF: ${BILLING_KINDS.join(' | ')}` }));
  const t = { schema: ANSWERS_SCHEMA, _help: note, accounts: rows };
  if (o.json) emit(true, { template: t }, []); else log(JSON.stringify(t, null, 2));
  return 0;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, input, terminal } = {}) {
  const o = parse(argv);
  const json = (o && o.json) || argv.includes('--json');
  const lang = (o && o.lang) || envLang(env);
  const command = 'init';
  const emit = (ok, data, errors, needsApproval = null) => log(JSON.stringify({ ok, command, schemaVersion: 1, data, warnings: [], errors, needsApproval }, null, 2));
  const fail = (code, id, vars) => {
    const e = { id, ...onboardMessages(id, vars), ...(vars && vars.key ? { key: vars.key } : {}) };
    if (json) emit(false, null, [e]); else err(`${id}: ${e[`message_${lang}`]}`);
    return code;
  };
  try {
    if (!o) { if (json) return fail(2, 'USAGE'); err(onboardText('USAGE', lang)); return 2; }
    if (o.sectionBad) return fail(2, 'SECTION_UNKNOWN', { key: o.sectionBad });
    const now = nowMs(undefined, env);
    const cat = loadCatalog({ env });
    if (!cat.ok) return fail(3, cat.errors[0].id);
    const detected = detectHarnesses(cat.catalog, env);
    const offers = loadOffers(env);
    const files = readUserFiles(env);
    if (files.policy.bad || files.accounts.bad) return fail(3, 'CONFIG_INVALID');
    const last = lastJournaled(env);
    const known = Object.keys(cat.catalog.harnesses || {});
    const running = (o.harness && known.includes(o.harness) ? o.harness : null) || (env.AIPEX_HARNESS && known.includes(env.AIPEX_HARNESS) ? env.AIPEX_HARNESS : null)
      || readInstalled(env).find((h) => detected.includes(h)) || detected[0] || null; // 038 R10
    const ctx = { harnesses: known, offers };
    const workspace = null;

    let answers; let keepKeys = []; let asked = 0; let changeId = null;
    if (o.answers) {
      let raw;
      try { raw = JSON.parse(fs.readFileSync(path.resolve(o.answers), 'utf8')); } catch { return fail(2, 'ANSWERS_FILE'); }
      answers = raw;
      changeId = answersChangeId(raw);
    } else {
      if (o.template) return template({ detected, files, lang, o, log, emit });
      const reader = makeReader(input);
      if (!reader && o.dryRun) { // 038 R2: nothing to diff without answers; say what is pending and where the template is
        const pending = detected.filter((h) => !answeredByPerson(accountOf(files, h)));
        if (o.json) emit(true, { pending, tokenIssued: false, written: false }, []);
        else { log(onboardText('DRY_PENDING', lang, { list: pending.join(', ') || '-' })); log(onboardText('DRY_NO_TOKEN', lang)); }
        return 0;
      }
      if (!reader) return fail(5, 'NO_TERMINAL');
      const say = o.json ? err : log; // with --json stdout carries the envelope only
      const q = makeAsk({ reader, log: say, lang });
      if (!o.only && !o.full && !o.edit) say(onboardText('QUICK_INTRO', lang));
      const r = interview({ o, q, detected, offers, files, running, log: say, lang });
      if (r.empty) return 0;
      ({ answers, keepKeys, asked } = r);
      o.reader = q;
    }
    return commit({ o, env, lang, now, log, err, terminal, files, last, ctx, offers, answers, keepKeys, asked, changeId, running, fail, emit, derivedOff: !!o.only });
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    return fail(e.code, e.id, e.vars);
  }
}
