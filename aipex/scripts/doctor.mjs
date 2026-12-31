// `aipex doctor [--json] [--lang en|es|pt]`: the usage-limit findings of Spec 012 §8 (Spec 017): LIMITS_STALE,
// ACCOUNT_UNMAPPED, PRICE_INVERSION_AHEAD, CAPACITY_UNKNOWN; and CATALOG_GAP (Spec 010 §3.4). Read-only. Exit 4 when there is a warning or an error (012 §2); info alone exits 0.
// LEGACY_PATH_PRESENT (info) and STRAY_USER_ROLES (Spec 015 §4.5). The other findings of §8 belong to the slices that own their data and print in this same output later.
import fs from 'node:fs';
import { LANGS, L } from './lib/common-i18n.mjs';
import { findWorkspace, readUserConfig } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { userPath, wsPath, legacyWsDir, legacyUserDir, legacyDisplay, strayUserRolesDir, strayUserRolesShown } from './lib/paths.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { selectLimit, priceInversions } from './lib/limits-core.mjs';
import { limitsMessage } from './lib/limits-i18n.mjs';
import { loadCatalog, mergePlans, shippedCatalog } from './lib/catalog.mjs';
import { catalogGaps, catalogGapFixable } from './lib/route-core.mjs';
import { SECRET, hasSecret } from './config-cmd.mjs';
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
import { scanSessions } from './lib/terminals-core.mjs';
import { probeAgentop } from './lib/agentistics-core.mjs';
import { hookStatus, hookStatusLines } from './lib/native-hooks.mjs';
import { integrationCheck } from './lib/integration-check.mjs';
import { integrationLines } from './lib/integration-i18n.mjs';

const USAGE = 'usage: aipex doctor [--json] [--quiet] [--budget] [--integration] [--fix-safe] [--lang en|es|pt]';
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

const NEVER_READ = new Set(['SOURCE_ABSENT', 'NO_READING']);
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
    if (a.capacity.source === 'none' && a.billing === 'subscription') out.push({ ...finding('CAPACITY_UNKNOWN', { account: a.label, harness: a.harness }), severity: 'info' }); // 038 R9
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
      if (r.freshness === 'fresh') continue;
      const extra = { account: effective.accounts.find((a) => a.id === r.account).label, harness: r.harness };
      // 038 R9: an account that never had a reading (right after `init`) is a note; a reading that aged or a source that failed is a warning
      const never = r.freshness === 'none' && NEVER_READ.has(r.failure?.code);
      out.push(never ? { ...finding('LIMITS_STALE', extra), severity: 'info', ...limitsMessage('LIMITS_NONE_YET') } : finding('LIMITS_STALE', extra));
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

/** Spec 046 F4 part 2 (the minimum before F5): one info finding per harness whose native hooks AIPEx installed here: installed, trusted folder or not, proven live or not. Read-only, no network, no account. */
export function hookFindings({ ws, env }) {
  const entries = hookStatus(ws, env);
  const by = Object.fromEntries(['en', 'pt', 'es'].map((l) => [l, hookStatusLines(entries, l)]));
  return entries.map((e, i) => ({ id: 'NATIVE_HOOKS', severity: 'info', account: null, harness: e.harness, folder: e.trust, sessionStart: e.sessionStart, preTool: e.preTool,
    message_en: by.en[i], message_pt: by.pt[i], message_es: by.es[i] }));
}

/**
 * Spec 048: a live Agentistics session of an AIPEx project without its terminal (`agentop-<id>` tmux session). Read-only: it never
 * attaches; the fix is the command in the hint. Silent when Agentistics is off, absent or tmux is missing.
 */
export function terminalFindings({ env, effective }) {
  try {
    if (!effective || effective.agentistics.mode === 'off' || effective.agentistics.keepTerminals === false) return [];
    const sessions = probeAgentop(env);
    if (!sessions) return [];
    const count = scanSessions(env, sessions).filter((s) => s.terminal === false).length;
    return count ? [{ id: 'SESSION_NO_TERMINAL', severity: 'warn', account: null, count, command: 'aipex agentistics terminals --fix', ...limitsMessage('SESSION_NO_TERMINAL', { count }) }] : [];
  } catch { return []; }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const canonical = (v) => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
};
const getEffectiveVal = (eff, key) => {
  if (!eff) return undefined;
  if (key === 'policy.preset') return eff.preset;
  let cur = eff;
  for (const s of key.split('.')) { if (!isObj(cur) || !(s in cur)) return undefined; cur = cur[s]; }
  return cur;
};
const readTextSafe = (file) => {
  try { return { exists: true, text: fs.readFileSync(file, 'utf8') }; }
  catch (e) { return e && e.code === 'ENOENT' ? { exists: false } : { exists: true, error: true }; }
};
const scanExecKeys = (obj, prefix = '', out = []) => {
  if (!isObj(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (/command/i.test(k) || key === 'limits.cli') out.push(key);
    else if (isObj(v)) scanExecKeys(v, key, out);
  }
  return out;
};
const HARNESS_API_ENV = {
  claude: ['ANTHROPIC_API_KEY', 'CLAUDE_API_KEY'],
  codex: ['OPENAI_API_KEY', 'CODEX_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  kimi: ['KIMI_API_KEY', 'MOONSHOT_API_KEY'],
};
const STALE_MS = 30 * 86400_000;
const DAY_MS = 24 * 3600_000;
const SKEW_MS = 5 * 60_000;

/** Spec 012 §8 configuration findings (pure over effective/warnings/catalog/plans + read-only layer/journal checks). */
export function configFindings({
  effective = null, warnings = [], catalog = null, plans = null, userPlansRaw = null,
  env = process.env, ws = null, now = nowMs(undefined, env), clockMaxAt = null,
} = {}) {
  const out = [];

  // 1. CONFLICT_LAYERS (configured layers user/workspace/session, excluding default)
  if (effective && isObj(effective.provenance)) {
    for (const [key, p] of Object.entries(effective.provenance)) {
      if (!p || p.layer === 'default' || !Array.isArray(p.overrode)) continue;
      const winCan = canonical(getEffectiveVal(effective, key));
      if (p.overrode.some((o) => o && o.layer !== 'default' && canonical(o.value) !== winCan)) {
        out.push({ id: 'CONFLICT_LAYERS', severity: 'warn', account: null, key, winner: p.layer, ...messages('CONFLICT_LAYERS', key, { winner: p.layer }) });
      }
    }
  }

  // 2. WORKSPACE_LOOSENS (reuses loader warnings)
  for (const w of warnings || []) {
    if (w && w.id === 'WORKSPACE_LOOSENS') {
      out.push({ id: 'WORKSPACE_LOOSENS', severity: 'warn', account: null, key: w.key, ...messages('WORKSPACE_LOOSENS', w.key) });
    }
  }

  // 3. CATALOG_STALE (age > 30 days OR latest pending review has new models for current catalogHash)
  if (catalog) {
    const updated = typeof catalog.updated === 'string' ? catalog.updated : null;
    const ts = updated ? Date.parse(updated) : NaN;
    const ageStale = !Number.isFinite(ts) || (now - ts) > STALE_MS;
    let newModels = 0;
    let reviewId = null;
    try {
      const revDir = userPath(env, 'reviews');
      if (fs.lstatSync(revDir).isDirectory()) {
        const files = fs.readdirSync(revDir).filter((f) => /^cr-\d{8}T\d{6}-[0-9a-f]{4}\.json$/.test(f)).sort();
        let latest = null;
        for (const f of files) {
          const p = path.join(revDir, f);
          try {
            if (!fs.lstatSync(p).isFile()) continue;
            const rev = JSON.parse(fs.readFileSync(p, 'utf8'));
            if (isObj(rev) && rev.schema === 'aipex/catalog-review/1' && typeof rev.id === 'string' && typeof rev.catalogHash === 'string' && Array.isArray(rev.changes)) {
              const cAt = typeof rev.createdAt === 'string' ? Date.parse(rev.createdAt) : 0;
              if (!latest || cAt >= latest.cAt) latest = { rev, cAt };
            }
          } catch {}
        }
        if (latest && latest.rev.catalogHash === catalog.hash) {
          const count = latest.rev.changes.filter((c) => c && c.kind === 'new-model').length;
          if (count > 0) { newModels = count; reviewId = latest.rev.id; }
        }
      }
    } catch {}
    if (ageStale || newModels > 0) {
      // 012 §8: an old shipped date is information; only the person's own date, or a pending review, warns.
      const ownAge = ageStale && catalog.updated !== shippedCatalog().updated;
      const msg = ownAge
        ? messages('CATALOG_STALE', '', { date: updated || 'unknown' })
        : newModels > 0
          ? messages('CATALOG_STALE_MODELS', '', { count: String(newModels), reviewId })
          : messages('CATALOG_STALE_SHIPPED', '', { date: updated || 'unknown' });
      out.push({ id: 'CATALOG_STALE', severity: ownAge || newModels > 0 ? 'warn' : 'info', account: null, updated, ...(newModels > 0 ? { newModels, reviewId } : {}), ...msg });
    }
  }

  // 4. PLANS_STALE (age > 30 days; info while the date is the shipped one, 012 §8)
  const pObj = plans || mergePlans(userPlansRaw);
  const ownPlansDate = typeof userPlansRaw?.updated === 'string' && userPlansRaw.updated !== '';
  const plansUpdated = ownPlansDate ? userPlansRaw.updated : (typeof pObj.updated === 'string' ? pObj.updated : null);
  const plansTs = plansUpdated ? Date.parse(plansUpdated) : NaN;
  if (!Number.isFinite(plansTs) || (now - plansTs) > STALE_MS) {
    const id = ownPlansDate ? 'PLANS_STALE' : 'PLANS_STALE_SHIPPED';
    out.push({ id: 'PLANS_STALE', severity: ownPlansDate ? 'warn' : 'info', account: null, updated: plansUpdated, ...messages(id, '', { date: plansUpdated || 'unknown' }) });
  }

  // 5 & 6. OVERRIDE_EXPIRING (<= 24h) and OVERRIDE_RAISING_ACTIVE
  for (const ov of effective?.overrides?.active || []) {
    const exp = Date.parse(ov.expiresAt);
    if (Number.isFinite(exp) && exp > now && (exp - now) <= DAY_MS) {
      out.push({ id: 'OVERRIDE_EXPIRING', severity: 'info', account: null, overrideId: ov.id, expiresAt: ov.expiresAt, ...messages('OVERRIDE_EXPIRING', ov.id, { date: ov.expiresAt }) });
    }
    if (ov.raises === true) {
      out.push({ id: 'OVERRIDE_RAISING_ACTIVE', severity: 'info', account: null, overrideId: ov.id, expiresAt: ov.expiresAt, ...messages('OVERRIDE_RAISING_ACTIVE', ov.id) });
    }
  }

  // 7. CLOCK_SKEW (read-only: compare now against existing recorded timestamps)
  let maxAt = typeof clockMaxAt === 'number' && Number.isFinite(clockMaxAt) ? clockMaxAt : null;
  const bumpAt = (iso) => {
    const t = typeof iso === 'string' ? Date.parse(iso) : NaN;
    if (Number.isFinite(t) && (maxAt === null || t > maxAt)) maxAt = t;
  };
  const jFiles = [['user/journal.jsonl', userPath(env, 'journal')], ...(ws ? [['workspace/journal.jsonl', wsPath(ws, 'journal')]] : [])];
  for (const [label, file] of jFiles) {
    const r = readTextSafe(file);
    if (!r.exists) continue;
    if (r.error) {
      out.push({ id: 'JOURNAL_BROKEN', severity: 'error', account: null, key: label, ...messages('JOURNAL_BROKEN', label) });
      continue;
    }
    let broken = false;
    for (const line of r.text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let entry = null;
      try { entry = JSON.parse(trimmed); } catch { broken = true; break; }
      const atTs = isObj(entry) && typeof entry.at === 'string' ? Date.parse(entry.at) : NaN;
      if (!isObj(entry) || entry.schema !== 'aipex/journal/1' || typeof entry.id !== 'string' || !entry.id
        || !Number.isFinite(atTs) || typeof entry.layer !== 'string' || !entry.layer || typeof entry.key !== 'string' || !entry.key) {
        broken = true;
        break;
      }
      bumpAt(entry.at);
    }
    if (broken) out.push({ id: 'JOURNAL_BROKEN', severity: 'error', account: null, key: label, ...messages('JOURNAL_BROKEN', label) });
  }
  const ovRaw = readJson(userPath(env, 'overrides'));
  if (ovRaw && Array.isArray(ovRaw.overrides)) {
    for (const ov of ovRaw.overrides) if (isObj(ov)) bumpAt(ov.createdAt);
  }
  if (maxAt !== null && now < maxAt - SKEW_MS) {
    out.push({ id: 'CLOCK_SKEW', severity: 'warn', account: null, ...messages('CLOCK_SKEW') });
  }

  // 8, 9 & 11. EXEC_IN_SHARED, SECRET_IN_CONFIG, SCHEMA_OLD across layer files
  const layerTargets = [['user', ['policy', 'config', 'accounts', 'catalog', 'plans', 'overrides']], ...(ws ? [['workspace', ['policy', 'config']]] : [])];
  for (const [layer, names] of layerTargets) {
    for (const n of names) {
      const file = layer === 'workspace' ? wsPath(ws, n) : userPath(env, n);
      const r = readTextSafe(file);
      if (!r.exists || r.error) continue;
      let j = null;
      try { j = JSON.parse(r.text); } catch { /* loader reports VAL_JSON */ }
      if (SECRET.test(r.text) || (j !== null && hasSecret(j))) {
        const label = `${layer}/${n}.json`;
        out.push({ id: 'SECRET_IN_CONFIG', severity: 'error', account: null, key: label, ...messages('SECRET_IN_CONFIG', label) });
      }
      if (isObj(j)) {
        const m = typeof j.schema === 'string' ? /\/(\d+)$/.exec(j.schema) : null;
        const schemaVer = m ? Number(m[1]) : null;
        if ((Number.isInteger(j.version) && j.version < 1) || (schemaVer !== null && schemaVer < 1)) {
          const label = `${layer}/${n}.json`;
          out.push({ id: 'SCHEMA_OLD', severity: 'error', account: null, key: label, ...messages('SCHEMA_OLD', label) });
        }
        if (layer === 'workspace') {
          const execKeys = scanExecKeys(j, n === 'policy' ? 'policy' : '');
          for (const k of execKeys) {
            out.push({ id: 'EXEC_IN_SHARED', severity: 'error', account: null, key: k, ...messages('EXEC_IN_SHARED', k) });
          }
        }
      }
    }
  }

  // 10. ENV_BILLING_TRAP (env var puts harness in pay-per-use while account says subscription)
  for (const a of effective?.accounts || []) {
    if (a.billing !== 'subscription') continue;
    for (const envVar of HARNESS_API_ENV[a.harness] || []) {
      if (typeof env?.[envVar] === 'string' && env[envVar].trim().length > 0) {
        out.push({ id: 'ENV_BILLING_TRAP', severity: 'warn', account: a.label, harness: a.harness, envVar, ...messages('ENV_BILLING_TRAP', envVar, { envVar, harness: a.harness, account: a.label }) });
      }
    }
  }

  return out;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Spec 014 §4.4: fixed per-session cost, item by item. Read-only; exit 4 when an item is over its cap (012 §2). */
function budgetReport({ o, lang, env, log, err }) {
  let report;
  try {
    const sessionStart = { en: worstSessionStart(ROOT, 'en', env), pt: worstSessionStart(ROOT, 'pt', env), es: worstSessionStart(ROOT, 'es', env) };
    report = measureBudget({ root: ROOT, fragment: renderFragment(), sessionStart });
  } catch (e) { err(`budget: ${e.message}`); return 1; }
  if (o.json) log(JSON.stringify({ ok: true, command: 'doctor', schemaVersion: 1, data: { budget: report }, warnings: [], errors: [], needsApproval: null }, null, 2));
  else {
    log(`${L(lang, 'Fixed per-session budget', 'Orçamento fixo por sessão', 'Presupuesto fijo por sesión')} (${report.measuredAt}; tokens = ${report.formula}, ${L(lang, 'estimate', 'estimate', 'estimación')})`);
    for (const i of report.items) {
      const cap = i.limit === null ? `lines ${i.lines}/${i.lineLimit}` : `cap ${i.limit}`;
      log(`${i.status.padEnd(4)} ${i.id}: ${i.chars} chars, ~${i.tokens} tokens, ${cap}`);
    }
  }
  return report.over ? 4 : 0;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, tty = process.stdout.isTTY === true } = {}) {
  const o = { json: false, quiet: false, lang: null, budget: false, integration: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') o.json = true;
    else if (argv[i] === '--quiet') o.quiet = true;
    else if (argv[i] === '--budget') o.budget = true;
    else if (argv[i] === '--integration') o.integration = true;
    else if (argv[i] === '--fix-safe') o.fixSafe = true;
    else if (argv[i] === '--lang' && argv[i + 1] !== undefined) o.lang = argv[++i];
    else { err(USAGE); return 2; }
  }
  if (o.lang && !LANGS.includes(o.lang)) { err(USAGE); return 2; }
  const lang = o.lang || envLang(env);
  // One report per run: a flag the chosen report would silently ignore is refused.
  const clash = o.integration ? [o.budget && '--budget', o.quiet && '--quiet', o.fixSafe && '--fix-safe'] : o.budget ? [o.fixSafe && '--fix-safe'] : [];
  const other = clash.filter(Boolean);
  if (other.length) {
    const main = o.integration ? '--integration' : '--budget';
    err(`${L(lang, `${main} cannot be combined with ${other.join(', ')}.`, `${main} não pode ser combinado com ${other.join(', ')}.`, `${main} no se puede combinar con ${other.join(', ')}.`)}\n${USAGE}`);
    return 2;
  }
  if (o.budget) return budgetReport({ o, lang, env, log, err });
  // Spec 046 F5: read-only integration report per harness; exit 0 fine or advisory, 5 something AIPEx installs is missing or malformed.
  if (o.integration) {
    const rep = integrationCheck({ ws: findWorkspace(env), env });
    if (o.json) log(JSON.stringify({ ok: true, command: 'doctor', schemaVersion: 1, data: { integration: rep }, warnings: [], errors: [], needsApproval: null }, null, 2));
    else for (const l of integrationLines(rep, lang)) log(l);
    return rep.summary.exit;
  }
  // 012 §8: --fix-safe removes only expired backups; it never touches a configuration value (caps, billing, permissiveness)
  let fixed = null;
  if (o.fixSafe) {
    try { fixed = pruneSnapshots({ env, now: nowMs(undefined, env) }); } catch {
      err(L(lang, 'Snapshots were not cleaned: the snapshots folder is a link or outside the user folder.', 'Não limpei as cópias: a pasta de cópias é um link ou está fora da pasta do usuário.', 'No limpié las copias: la carpeta de copias es un enlace o está fuera de la carpeta del usuario.'));
      return 3;
    }
  }
  if (fixed && !o.json) log(L(lang, `Old snapshots removed: ${fixed.length}`, `Cópias antigas removidas: ${fixed.length}`, `Copias antiguas eliminadas: ${fixed.length}`));
  const ws = findWorkspace(env);
  const r = loadEffectiveConfig({ workspace: ws, env });
  const cat = loadCatalog({ env });
  const catalog = cat.ok ? cat.catalog : null;
  const userPlansRaw = readJson(userPath(env, 'plans'));
  const now = nowMs(undefined, env);
  if (!r.ok) {
    const preFindings = configFindings({ effective: null, warnings: [], catalog, userPlansRaw, env, ws, now });
    if (r.errors.every((e) => e.id === 'EXEC_FORBIDDEN') || preFindings.some((f) => f.id === 'SCHEMA_OLD')) {
      const findings = [...preFindings, ...pathFindings({ ws, env })];
      if (o.json) log(JSON.stringify({ ok: true, command: 'doctor', schemaVersion: 1, data: { findings, ...(fixed ? { fixed: { snapshots: fixed } } : {}) }, warnings: [], errors: [], needsApproval: null }, null, 2));
      else {
        for (const f of findings) log(`${f.severity} ${f.id}${f.account ? ` (${f.account})` : ''}: ${f[`message_${lang}`]}`);
        if (!findings.length) log(L(lang, 'No findings.', 'Nenhum achado.', 'Ningún hallazgo.'));
      }
      return findings.some((f) => f.severity !== 'info') ? 4 : 0;
    }
    const errors = r.errors.map((e) => ({ id: e.id, key: e.key, ...messages(e.id, e.key) }));
    if (o.json) log(JSON.stringify({ ok: false, command: 'doctor', schemaVersion: 1, data: null, warnings: [], errors, needsApproval: null }, null, 2));
    else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
    return 3;
  }
  const store = readJson(userPath(env, 'limits'));
  const userCfg = readUserConfig(env);
  const findings = [...limitsFindings({
    effective: r.effective, now,
    observations: store && Array.isArray(store.observations) ? store.observations : [],
    rungs: catalog && Array.isArray(catalog.rungs) ? catalog.rungs : [],
    manualCaps: (userCfg.limits && userCfg.limits.manualCaps) || {}, catalog, env, ws,
  }), ...configFindings({
    effective: r.effective, warnings: r.warnings || [], catalog, userPlansRaw, env, ws, now,
  }), ...pathFindings({ ws, env }), ...hookFindings({ ws, env }), ...terminalFindings({ env, effective: r.effective }), ...valueDoctorFindings({ effective: r.effective, env, now })];
  if (o.json) log(JSON.stringify({ ok: true, command: 'doctor', schemaVersion: 1, data: { findings, ...(fixed ? { fixed: { snapshots: fixed } } : {}) }, warnings: [], errors: [], needsApproval: null }, null, 2));
  else {
    for (const f of findings) log(`${f.severity} ${f.id}${f.account ? ` (${f.account})` : ''}: ${f[`message_${lang}`]}`);
    if (!findings.length) log(L(lang, 'No findings.', 'Nenhum achado.', 'Ningún hallazgo.'));
    maybeHint({ env, effective: r.effective, tty, quiet: o.quiet, lang, log });
  }
  return findings.some((f) => f.severity !== 'info') ? 4 : 0; // 012 §2: exit 4 is for warnings and errors; info alone is not a problem
}
