// `aipex doctor [--json] [--lang en|pt]`: the usage-limit findings of Spec 012 §8 (Spec 017): LIMITS_STALE,
// ACCOUNT_UNMAPPED, PRICE_INVERSION_AHEAD, CAPACITY_UNKNOWN; and CATALOG_GAP (Spec 010 §3.4). Read-only. Exit 4 when there is a warning or an error (012 §2); info alone exits 0.
// LEGACY_PATH_PRESENT (info) and STRAY_USER_ROLES (Spec 015 §4.5). The other findings of §8 belong to the slices that own their data and print in this same output later.
import fs from 'node:fs';
import { findWorkspace, readUserConfig } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { userPath, wsPath, legacyWsDir, legacyUserDir, legacyDisplay, strayUserRolesDir, strayUserRolesShown } from './lib/paths.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { selectLimit, priceInversions } from './lib/limits-core.mjs';
import { limitsMessage } from './lib/limits-i18n.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { catalogGaps, catalogGapFixable } from './lib/route-core.mjs';
import { maybeHint } from './lib/hints-io.mjs';
import { measureBudget, worstSessionStart } from './lib/budget-core.mjs';
import { pruneSnapshots } from './lib/snapshots.mjs';
import { planRuntimeGc } from './runtime-gc.mjs';
import { valueDoctorFindings } from './value.mjs';
import { renderFragment } from '../install.mjs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { ADAPTERS } from './lib/harness-adapters.mjs';

const USAGE = 'usage: aipex doctor [--json] [--quiet] [--budget] [--fix-safe] [--lang en|pt]';
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

const finding = (id, extra, vars) => ({ id, severity: 'warn', ...extra, ...limitsMessage(id, vars) });

function isHarnessInstalled(adapter, env, ws) {
  if (!adapter || !adapter.detect) return false;
  const { bin, dir } = adapter.detect;
  if (bin && env && env.PATH) {
    for (const p of env.PATH.split(path.delimiter)) {
      if (p && fs.existsSync(path.join(p, bin))) return true;
    }
  }
  const home = (process.platform === 'win32' ? env?.USERPROFILE : env?.HOME) || os.homedir();
  if (dir && fs.existsSync(path.join(home, dir))) return true;
  if (dir && ws && fs.existsSync(path.join(ws, dir))) return true;
  return false;
}

/** The limits findings for an effective object, stored observations, catalog rungs and a clock. Pure. */
export function limitsFindings({ effective, observations, rungs, now, manualCaps = {}, catalog = null, env = null, ws = null, adapters = ADAPTERS }) {
  const out = [];
  const known = new Set(effective.accounts.map((a) => a.id));
  for (const a of effective.accounts) {
    if (a.capacity.source === 'none' && a.billing === 'subscription') out.push(finding('CAPACITY_UNKNOWN', { account: a.label, harness: a.harness }));
    if (a.hardLimit && !a.hardLimit.currency) out.push(finding('HARDLIMIT_NO_CURRENCY', { account: a.label, harness: a.harness }));
    if (['api-personal', 'api-company'].includes(a.billing) && !a.hardLimit) {
      out.push({ id: 'NO_SPEND_CEILING', severity: 'info', account: a.label, harness: a.harness, ...limitsMessage('NO_SPEND_CEILING') });
    }
  }
  const seenFormat = new Set();
  const seenAbsent = new Set();
  for (const o of observations) {
    if (!known.has(o.accountRef) || (o.failure && o.failure.code === 'ACCOUNT_UNMAPPED')) {
      out.push(finding('ACCOUNT_UNMAPPED', { account: null, harness: o.harness, origin: o.origin, accountRef: o.accountRef }));
    }
    if (o.origin === 'cli' && o.failure) {
      if (o.failure.code === 'PARSE_ERROR' && !seenFormat.has(o.harness)) {
        seenFormat.add(o.harness);
        const r = adapters[o.harness]?.reader;
        const version = r?.cliVersionSeen || 'unknown';
        const date = r?.verifiedAt || 'unknown';
        out.push(finding('LIMITS_READER_FORMAT', { account: null, harness: o.harness, version, date }, { harness: o.harness, version, date }));
      } else if (o.failure.code === 'SOURCE_ABSENT' && !seenAbsent.has(o.harness) && isHarnessInstalled(adapters[o.harness], env, ws)) {
        seenAbsent.add(o.harness);
        out.push({ id: 'LIMITS_READER_ABSENT', severity: 'info', account: null, harness: o.harness, ...limitsMessage('LIMITS_READER_ABSENT', { harness: o.harness }) });
      }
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
  if (catalog) {
    // A13: a gap behind harnesses with no model argument cannot be filled from the catalog: an expected note, not a warning.
    const severity = catalogGapFixable(effective, catalog) ? 'warn' : 'info';
    for (const g of catalogGaps(effective, catalog)) out.push({ ...finding('CATALOG_GAP', { account: null, class: g.class, kinds: g.kinds }), severity });
  }
  return out;
}

const migrated = (file) => { const j = readJson(file); return !!j && Number.isInteger(j.layout) && j.layout >= 1; };
const REMOVE_LEGACY = 'aipex migrate --remove-legacy --yes';

/** Spec 015 §4.5 runtime check: legacy folders left after a migration (info), a stray `~/.aipex/roles/` (warn). Read-only. */
export function pathFindings({ ws, env }) {
  const out = [];
  const seen = new Set(); // the workspace can be the home itself: one folder, one finding
  const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  const legacy = (where, dir, layoutFile) => {
    if (migrated(layoutFile) && fs.existsSync(dir) && !seen.has(real(dir))) {
      seen.add(real(dir));
      out.push({ id: 'LEGACY_PATH_PRESENT', severity: 'info', where, account: null, path: legacyDisplay[where], command: REMOVE_LEGACY,
        ...limitsMessage('LEGACY_PATH_PRESENT', { path: legacyDisplay[where], command: REMOVE_LEGACY }) });
    }
  };
  if (ws) legacy('workspace', legacyWsDir(ws), wsPath(ws, 'layout'));
  legacy('user', legacyUserDir(env), userPath(env, 'layout'));
  const stray = strayUserRolesDir(env);
  const shown = strayUserRolesShown(env);
  // when the workspace is the home, ~/.aipex/roles is the workspace's own live roles folder
  if (fs.existsSync(stray) && !(ws && real(stray) === real(wsPath(ws, 'roles')))) {
    out.push({ id: 'STRAY_USER_ROLES', severity: 'warn', account: null, path: shown, ...limitsMessage('STRAY_USER_ROLES', { path: shown }) });
  }
  try {
    const gc = planRuntimeGc({ env });
    if (gc.candidates.length > 0) {
      out.push({
        id: 'RUNTIME_OLD', severity: 'info', account: null, count: gc.candidates.length, command: 'aipex runtime gc',
        ...limitsMessage('RUNTIME_OLD', { count: gc.candidates.length }),
      });
    }
  } catch {}
  return out;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Spec 014 §4.4: fixed per-session cost, item by item. Read-only; exit 4 when an item is over its cap (012 §2). */
function budgetReport({ o, lang, env, log, err }) {
  let report;
  try {
    const sessionStart = { en: worstSessionStart(ROOT, 'en', env), pt: worstSessionStart(ROOT, 'pt', env) };
    report = measureBudget({ root: ROOT, fragment: renderFragment(), sessionStart });
  } catch (e) { err(`budget: ${e.message}`); return 1; }
  if (o.json) log(JSON.stringify({ ok: true, command: 'doctor', schemaVersion: 1, data: { budget: report }, warnings: [], errors: [], needsApproval: null }, null, 2));
  else {
    log(`${lang === 'pt' ? 'Orçamento fixo por sessão' : 'Fixed per-session budget'} (${report.measuredAt}; tokens = ${report.formula}, estimate)`);
    for (const i of report.items) {
      const cap = i.limit === null ? `lines ${i.lines}/${i.lineLimit}` : `cap ${i.limit}`;
      log(`${i.status.padEnd(4)} ${i.id}: ${i.chars} chars, ~${i.tokens} tokens, ${cap}`);
    }
  }
  return report.over ? 4 : 0;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, tty = process.stdout.isTTY === true } = {}) {
  const o = { json: false, quiet: false, lang: null, budget: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') o.json = true;
    else if (argv[i] === '--quiet') o.quiet = true;
    else if (argv[i] === '--budget') o.budget = true;
    else if (argv[i] === '--fix-safe') o.fixSafe = true;
    else if (argv[i] === '--lang' && argv[i + 1] !== undefined) o.lang = argv[++i];
    else { err(USAGE); return 2; }
  }
  if (o.lang && !['en', 'pt'].includes(o.lang)) { err(USAGE); return 2; }
  const lang = o.lang || envLang(env);
  if (o.budget) return budgetReport({ o, lang, env, log, err });
  // 012 §8: --fix-safe removes only expired backups; it never touches a configuration value (caps, billing, permissiveness)
  let fixed = null;
  if (o.fixSafe) {
    try { fixed = pruneSnapshots({ env, now: nowMs(undefined, env) }); } catch {
      err(lang === 'pt' ? 'Não limpei as cópias: a pasta de cópias é um link ou está fora da pasta do usuário.' : 'Snapshots were not cleaned: the snapshots folder is a link or outside the user folder.');
      return 3;
    }
  }
  if (fixed && !o.json) log(lang === 'pt' ? `Cópias antigas removidas: ${fixed.length}` : `Old snapshots removed: ${fixed.length}`);
  const ws = findWorkspace(env);
  const r = loadEffectiveConfig({ workspace: ws, env });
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
  const now = nowMs(undefined, env);
  const findings = [...limitsFindings({
    effective: r.effective, now,
    observations: store && Array.isArray(store.observations) ? store.observations : [],
    rungs: catalog && Array.isArray(catalog.rungs) ? catalog.rungs : [],
    manualCaps: (userCfg.limits && userCfg.limits.manualCaps) || {}, catalog, env, ws,
  }), ...pathFindings({ ws, env }), ...valueDoctorFindings({ effective: r.effective, env, now })];
  if (o.json) log(JSON.stringify({ ok: true, command: 'doctor', schemaVersion: 1, data: { findings, ...(fixed ? { fixed: { snapshots: fixed } } : {}) }, warnings: [], errors: [], needsApproval: null }, null, 2));
  else {
    for (const f of findings) log(`${f.severity} ${f.id}${f.account ? ` (${f.account})` : ''}: ${f[`message_${lang}`]}`);
    if (!findings.length) log(lang === 'pt' ? 'Nenhum achado.' : 'No findings.');
    maybeHint({ env, effective: r.effective, tty, quiet: o.quiet, lang, log });
  }
  return findings.some((f) => f.severity !== 'info') ? 4 : 0; // 012 §2: exit 4 is for warnings and errors; info alone is not a problem
}
