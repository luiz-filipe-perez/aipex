// `aipex doctor [--json] [--lang en|pt]`: the usage-limit findings of Spec 012 §8 (Spec 017): LIMITS_STALE,
// ACCOUNT_UNMAPPED, PRICE_INVERSION_AHEAD, CAPACITY_UNKNOWN; and CATALOG_GAP (Spec 010 §3.4). Read-only. Exit 4 when there is a finding (012 §2).
// The other findings of §8 belong to the slices that own their data and print in this same output later.
import fs from 'node:fs';
import { findWorkspace, readUserConfig } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { userPath } from './lib/paths.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { selectLimit, priceInversions } from './lib/limits-core.mjs';
import { limitsMessage } from './lib/limits-i18n.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { catalogGaps } from './lib/route-core.mjs';

const USAGE = 'usage: aipex doctor [--json] [--lang en|pt]';
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

const finding = (id, extra, vars) => ({ id, severity: 'warn', ...extra, ...limitsMessage(id, vars) });

/** The limits findings for an effective object, stored observations, catalog rungs and a clock. Pure. */
export function limitsFindings({ effective, observations, rungs, now, manualCaps = {}, catalog = null }) {
  const out = [];
  const known = new Set(effective.accounts.map((a) => a.id));
  for (const a of effective.accounts) {
    if (a.capacity.source === 'none' && a.billing === 'subscription') out.push(finding('CAPACITY_UNKNOWN', { account: a.label, harness: a.harness }));
  }
  for (const o of observations) {
    if (!known.has(o.accountRef) || (o.failure && o.failure.code === 'ACCOUNT_UNMAPPED')) {
      out.push(finding('ACCOUNT_UNMAPPED', { account: null, harness: o.harness, origin: o.origin, accountRef: o.accountRef }));
    }
  }
  if (effective.limits.sources.length) {
    const recs = selectLimit({ observations, accounts: effective.accounts, limits: { ...effective.limits, manualCaps }, now });
    for (const r of recs) {
      if (r.freshness !== 'fresh') out.push(finding('LIMITS_STALE', { account: effective.accounts.find((a) => a.id === r.account).label, harness: r.harness }));
    }
  }
  const today = new Date(now).toISOString().slice(0, 10);
  for (const p of priceInversions(rungs, today, 14)) {
    out.push(finding('PRICE_INVERSION_AHEAD', { account: null, rungs: [p.a, p.b], class: p.class, date: p.date }, { date: p.date }));
  }
  if (catalog) for (const g of catalogGaps(effective, catalog)) out.push(finding('CATALOG_GAP', { account: null, class: g.class, kinds: g.kinds }));
  return out;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  const o = { json: false, lang: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') o.json = true;
    else if (argv[i] === '--lang' && argv[i + 1] !== undefined) o.lang = argv[++i];
    else { err(USAGE); return 2; }
  }
  if (o.lang && !['en', 'pt'].includes(o.lang)) { err(USAGE); return 2; }
  const lang = o.lang || envLang(env);
  const r = loadEffectiveConfig({ workspace: findWorkspace(env), env });
  if (!r.ok) {
    const errors = r.errors.map((e) => ({ id: e.id, key: e.key, ...messages(e.id, e.key) }));
    if (o.json) log(JSON.stringify({ ok: false, command: 'doctor', schemaVersion: 1, data: null, warnings: [], errors, needsApproval: null }, null, 2));
    else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
    return 3;
  }
  const store = readJson(userPath(env, 'limits'));
  const cat = loadCatalog({ env });
  const catalog = cat.ok ? cat.catalog : null;
  const userCfg = readUserConfig(env);
  const findings = limitsFindings({
    effective: r.effective, now: nowMs(undefined, env),
    observations: store && Array.isArray(store.observations) ? store.observations : [],
    rungs: catalog && Array.isArray(catalog.rungs) ? catalog.rungs : [],
    manualCaps: (userCfg.limits && userCfg.limits.manualCaps) || {}, catalog,
  });
  if (o.json) log(JSON.stringify({ ok: true, command: 'doctor', schemaVersion: 1, data: { findings }, warnings: [], errors: [], needsApproval: null }, null, 2));
  else {
    for (const f of findings) log(`${f.severity} ${f.id}${f.account ? ` (${f.account})` : ''}: ${f[`message_${lang}`]}`);
    if (!findings.length) log(lang === 'pt' ? 'Nenhum achado.' : 'No findings.');
  }
  return findings.length ? 4 : 0;
}
