// `aipex spend` and `aipex spend report` (Spec 011 §3.2, §3.6). Read-only over workspace ledger, config, catalog and stored limits.
import fs from 'node:fs';
import { LANGS } from './lib/common-i18n.mjs';
import { findWorkspace, readUserConfig } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { wsPath, userPath } from './lib/paths.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { loadCatalog, mergePlans } from './lib/catalog.mjs';
import { selectLimit, band } from './lib/limits-core.mjs';
import { parseLedger, usageOf, ledgerObservations } from './lib/ledger-core.mjs';
import { spendView, weekDigest, spendEntries, proratedFee, leverageOf, idleTokensOf, hardLimitSpend, localDayOf, mondayOf } from './lib/spend-core.mjs';
import { spendMessage, spendText } from './lib/spend-i18n.mjs';
import { requireLayout1 } from './migrate.mjs';

const BYS = ['front', 'day', 'week', 'account', 'harness', 'class'];
const FRONTS = ['unit', 'journey'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

class Exit extends Error { constructor(code, id, extra = {}) { super(id); this.code = code; this.id = id; this.extra = extra; } }

function parseSpendArgs(argv) {
  const isReport = argv[0] === 'report';
  const args = isReport ? argv.slice(1) : argv;
  const o = { isReport, by: 'front', front: null, since: null, until: null, period: null, week: false, json: false, md: false, lang: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') o.json = true;
    else if (a === '--week' && !isReport) o.week = true;
    else if (a === '--md' && isReport) o.md = true;
    else if (a === '--by' && !isReport && args[i + 1] !== undefined) o.by = args[++i];
    else if (a === '--front' && !isReport && args[i + 1] !== undefined) o.front = args[++i];
    else if (a === '--since' && !isReport && args[i + 1] !== undefined) o.since = args[++i];
    else if (a === '--until' && !isReport && args[i + 1] !== undefined) o.until = args[++i];
    else if (a === '--period' && isReport && args[i + 1] !== undefined) o.period = args[++i];
    else if (a === '--lang' && args[i + 1] !== undefined) o.lang = args[++i];
    else throw new Exit(2, 'USAGE');
  }
  if (o.lang && !LANGS.includes(o.lang)) throw new Exit(2, 'USAGE');
  if (isReport) {
    if (!['week', 'month'].includes(o.period) || (o.md && o.json)) throw new Exit(2, 'USAGE');
  } else {
    if (o.week && args.some((a) => ['--by', '--front', '--since', '--until'].includes(a))) throw new Exit(2, 'USAGE');
    if (!BYS.includes(o.by)) throw new Exit(2, 'USAGE');
    if (o.front !== null) {
      if (o.by !== 'front') throw new Exit(2, 'FRONT_FLAG_ONLY');
      if (!FRONTS.includes(o.front)) throw new Exit(2, 'USAGE');
    } else o.front = 'unit';
    if ([o.since, o.until].some((d) => d && (!DATE_RE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`)) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d))) throw new Exit(2, 'USAGE');
  }
  return o;
}

const fmtCur = (byCur) => {
  const keys = Object.keys(byCur || {}).sort();
  return keys.length ? keys.map((c) => `${byCur[c].toFixed(4)} ${c}`).join(' + ') : '-';
};

function formatSpendTable(view, lang) {
  const lines = [`${spendText('TITLE_SPEND', lang)} (${view.by}${view.front ? `/${view.front}` : ''}, priceDate ${view.priceDate}):`];
  const shown = view.rows.slice(0, 20);
  for (const r of shown) {
    const tags = r.tags && r.tags.length ? ` [${r.tags.join(',')}]` : '';
    lines.push(`  ${r.key}${tags}: ${r.tokens} tok | ${fmtCur(r.referenceCostByCurrency)} | ${r.tasks} tasks (${r.retries} retries) | ${r.minutes} min | unpriced ${r.unpriced}`);
  }
  if (view.rows.length > 20) lines.push(`  ... (+${view.rows.length - 20})`);
  const t = view.totals;
  lines.push(`${spendText('TOTAL', lang)}: ${t.tokens} tok | ${fmtCur(t.referenceCostByCurrency)} | ${t.tasks} tasks (${t.retries} retries) | ${t.minutes} min | unpriced ${t.unpriced}`);
  for (const c of view.caveats) lines.push(`  ${c}: ${spendText(c, lang)}`);
  return lines;
}

function formatWeek(d, lang) {
  const T = (id) => spendText(id, lang);
  const lines = [`${T('TITLE_WEEK')} ${d.since} .. ${d.until}: ${d.tasks} tasks | ${d.tokens} tok (${d.reported.tokens} ${T('REPORTED')}, ${d.estimated.tokens} ${T('ESTIMATED')}) | ${fmtCur(d.referenceCostByCurrency)} | unpriced ${d.unpriced}`];
  for (const [id, rows] of [['BY_CLASS', d.byClass], ['BY_HARNESS', d.byHarness]]) {
    lines.push(`${T(id)}:`);
    for (const r of rows) lines.push(`  ${r.key}: ${r.tokens} tok | ${fmtCur(r.referenceCostByCurrency)} | ${r.tasks} tasks`);
  }
  if (d.skippedLines) lines.push(`${d.skippedLines} ${T('SKIPPED')}`);
  for (const c of d.caveats) lines.push(`  ${c}: ${T(c)}`);
  return lines;
}

function formatReport(rep, lang, md) {
  const h = md ? '## ' : '';
  const periodLabel = spendText(rep.period === 'week' ? 'PERIOD_WEEK' : 'PERIOD_MONTH', lang);
  const lines = [
    `${md ? '# ' : ''}${spendText('TITLE_REPORT', lang)} (${periodLabel}: ${rep.since} .. ${rep.until}, priceDate ${rep.priceDate})`,
    `${spendText('TOTAL', lang)}: ${rep.spend.totals.tokens} tok | ${fmtCur(rep.spend.totals.referenceCostByCurrency)} | ${rep.spend.totals.tasks} tasks`,
  ];
  if (rep.leverage.length) {
    lines.push(`${h}${spendText('LEVERAGE', lang)}`);
    for (const l of rep.leverage) lines.push(`- ${l.account} (${l.harness}): ${l.value === null ? 'unpriced' : `${l.value}x (${l.currency})`}`);
  }
  if (rep.idle.length) {
    lines.push(`${h}${spendText('IDLE', lang)}`);
    for (const i of rep.idle) lines.push(`- ${i.account} (${i.harness}): ${i.idleTokens} tok (${i.window}, reset ${i.resetAt})`);
  }
  if (rep.ceilings.length) {
    lines.push(`${h}${spendText('CEILINGS', lang)}`);
    for (const c of rep.ceilings) lines.push(`- ${c.account} (${c.harness}): ${c.cost} ${c.currency} (${c.pct}% / ${c.per})`);
  }
  if (rep.topFronts.length) {
    lines.push(`${h}${spendText('TOP_FRONTS', lang)}`);
    for (const f of rep.topFronts) lines.push(`- ${f.key}: ${f.tokens} tok | ${fmtCur(f.referenceCostByCurrency)} | ${f.tasks} tasks`);
  }
  for (const c of rep.caveats) lines.push(`- ${c}: ${spendText(c, lang)}`);
  return lines;
}

function readUserPlans(env) {
  try { return JSON.parse(fs.readFileSync(userPath(env, 'plans'), 'utf8')); } catch { return null; }
}

export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  const json = argv.includes('--json');
  const command = argv[0] === 'report' ? 'spend report' : 'spend';
  const emit = (ok, data, warnings, errors) => log(JSON.stringify({ ok, command, schemaVersion: 1, data, warnings, errors, needsApproval: null }, null, 2));
  let lang = envLang(env);

  try {
    const o = parseSpendArgs(argv);
    if (o.lang) lang = o.lang;
    const ws = findWorkspace(env);
    if (!ws) throw new Exit(2, 'NO_WORKSPACE');
    try { requireLayout1(wsPath(ws, 'layout')); } catch (e) { throw new Exit(e.code === 3 ? 3 : 8, e.code === 3 ? 'LAYOUT_NEWER' : 'LAYOUT_OLD'); }

    const nowN = nowMs(undefined, env);
    const nowIso = new Date(nowN).toISOString();
    const eff = loadEffectiveConfig({ workspace: ws, env, now: nowIso });
    if (!eff.ok) {
      const errors = eff.errors.map((e) => ({ id: e.id, key: e.key, ...messages(e.id, e.key) }));
      if (json) emit(false, null, [], errors); else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
      return 3;
    }
    const cat = loadCatalog({ env });
    if (!cat.ok) {
      const errors = cat.errors.map((e) => ({ id: e.id, ...spendMessage(e.id) }));
      if (json) emit(false, null, [], errors); else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
      return 3;
    }

    let ledgerLines = [];
    let skippedLines = 0;
    try {
      const text = fs.readFileSync(wsPath(ws, 'ledger'), 'utf8');
      ledgerLines = parseLedger(text);
      skippedLines = text.split('\n').filter((l) => l.trim()).length - ledgerLines.length;
    } catch (e) { if (e && e.code !== 'ENOENT') {
      if (json) emit(false, null, [], [{ id: 'LEDGER_UNREADABLE', message_en: e.message, message_pt: e.message, message_es: e.message }]); else err(`LEDGER_UNREADABLE: ${e.message}`);
      return 3;
    } }
    const tz = env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

    if (o.week) {
      const today = localDayOf(nowN, tz);
      const data = weekDigest(ledgerLines, { skippedLines, effective: eff.effective, catalog: cat.catalog, since: mondayOf(today), until: today, timeZone: tz, now: nowN });
      const warnings = data.caveats.map((id) => ({ id, ...spendMessage(id) }));
      if (json) emit(true, data, warnings, []);
      else for (const line of formatWeek(data, lang)) log(line);
      return 0;
    }

    if (!o.isReport) {
      const data = spendView(ledgerLines, { effective: eff.effective, catalog: cat.catalog, by: o.by, front: o.front, since: o.since, until: o.until, timeZone: tz, now: nowN });
      const warnings = data.caveats.map((id) => ({ id, ...spendMessage(id) }));
      if (json) emit(true, data, warnings, []);
      else for (const line of formatSpendTable(data, lang)) log(line);
      return 0;
    }

    const today = localDayOf(nowN, tz);
    const since = o.period === 'week' ? mondayOf(today) : `${today.slice(0, 7)}-01`;
    const viewByAccount = spendView(ledgerLines, { effective: eff.effective, catalog: cat.catalog, by: 'account', since, until: today, timeZone: tz, now: nowN });
    const viewByFront = spendView(ledgerLines, { effective: eff.effective, catalog: cat.catalog, by: 'front', front: 'unit', since, until: today, timeZone: tz, now: nowN });

    const plans = mergePlans(readUserPlans(env));
    const leverage = [];
    for (const a of eff.effective.accounts) {
      if (a.billing !== 'subscription') continue;
      const offers = (plans.harnesses && plans.harnesses[a.harness] && plans.harnesses[a.harness].offers) || [];
      const offer = a.plan ? offers.find((x) => x.id === a.plan) : null;
      const fee = proratedFee(offer, since, today);
      const acctRow = viewByAccount.rows.find((r) => r.key === a.id);
      const lev = leverageOf(acctRow ? acctRow.referenceCostByCurrency : {}, fee);
      leverage.push({ account: a.id, harness: a.harness, plan: a.plan, ...lev });
    }

    const userCfg = readUserConfig(env);
    const manualCaps = (userCfg.limits && userCfg.limits.manualCaps) || {};
    let observations = [];
    try { const j = JSON.parse(fs.readFileSync(userPath(env, 'limits'), 'utf8')); if (Array.isArray(j.observations)) observations = j.observations; } catch {}
    if (eff.effective.limits.sources.includes('ledger')) {
      observations = [...observations, ...ledgerObservations(ledgerLines, { accounts: eff.effective.accounts, manualCaps, now: nowN })];
    }
    const recs = selectLimit({ observations, accounts: eff.effective.accounts, limits: { ...eff.effective.limits, manualCaps }, now: nowN })
      .map((r) => ({ ...r, band: band(r, eff.effective.policy.brakes) }));
    const usage = usageOf(ledgerLines);
    const idle = [];
    for (const a of eff.effective.accounts) {
      const rec = recs.find((r) => r.account === a.id);
      const it = idleTokensOf(a, rec, usage, manualCaps, nowN);
      if (it.idleTokens !== null) idle.push({ account: a.id, harness: a.harness, ...it });
    }

    const entries = spendEntries(ledgerLines);
    const ceilings = [];
    for (const a of eff.effective.accounts) {
      const hs = hardLimitSpend(a, entries, cat.catalog, nowN);
      if (hs) ceilings.push({ account: a.id, harness: a.harness, per: a.hardLimit.per, amount: a.hardLimit.amount, ...hs });
    }

    const topFronts = [...viewByFront.rows].sort((a, b) => b.tokens - a.tokens || (a.key < b.key ? -1 : 1)).slice(0, 5);
    const data = {
      schema: 'aipex/spend-report/1',
      period: o.period,
      since,
      until: today,
      generatedAt: nowIso,
      priceDate: viewByAccount.priceDate,
      spend: viewByAccount,
      leverage,
      idle,
      ceilings,
      topFronts,
      caveats: viewByAccount.caveats,
    };
    const warnings = data.caveats.map((id) => ({ id, ...spendMessage(id) }));
    if (json) emit(true, data, warnings, []);
    else for (const line of formatReport(data, lang, o.md)) log(line);
    return 0;
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    const error = { id: e.id, ...spendMessage(e.id), ...e.extra };
    if (json) emit(false, null, [], [error]);
    else err(e.id === 'USAGE' ? spendText('USAGE', lang) : `${e.id}: ${error[`message_${lang}`]}`);
    return e.code;
  }
}
