#!/usr/bin/env node
// `aipex status` (Spec 024): read-only composition of role, effective config, limits, router, cortex, layout, doctor, agentistics.
import fs from 'node:fs';
import { LANGS } from './lib/common-i18n.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeInstall, fromText } from './lib/install-version.mjs';
import { findWorkspace, readUserConfig } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { userPath, wsPath } from './lib/paths.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { routerStatus as defaultRouterStatus, catalogGapFixable } from './lib/route-core.mjs';
import { parseLedger, usageOf } from './lib/ledger-core.mjs';
import { spendEntries, idleTokensOf } from './lib/spend-core.mjs';
import { valueCounts, valueFileExists } from './value.mjs';
import { buildLedgerSummary } from './route.mjs';
import { storedLimits } from './limits.mjs';
import { statusCmd as cortexStatus } from './cortex.mjs';
import { limitsFindings, pathFindings, configFindings } from './doctor.mjs';
import { readRoleRecord, allRoleRecords, resolveSessionId } from './lib/role-io.mjs';
import { hookStatus, hookStatusLines } from './lib/native-hooks.mjs';
import { integrationCheck } from './lib/integration-check.mjs';
import { integrationStatusLines, nextText } from './lib/integration-i18n.mjs';
import { probeAgentop, liveFromSessions, detect } from './lib/agentistics-core.mjs';
import { maybeHint } from './lib/hints-io.mjs';
import { stMessages, stText } from './lib/status-i18n.mjs';
import { layoutOf } from './migrate.mjs';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DOCTOR_ALLOWLIST = new Set([
  'CONFLICT_LAYERS', 'WORKSPACE_LOOSENS', 'CATALOG_GAP', 'CATALOG_STALE', 'PLANS_STALE',
  'BILLING_UNKNOWN', 'CAPACITY_UNKNOWN', 'LIMITS_STALE', 'ACCOUNT_UNMAPPED', 'PRICE_INVERSION_AHEAD',
  'HARNESS_UNPROFILED', 'RUNG_ORPHAN', 'CLI_DEFAULT_EXPENSIVE', 'OVERRIDE_EXPIRING', 'OVERRIDE_RAISING_ACTIVE',
  'CLOCK_SKEW', 'EXEC_IN_SHARED', 'SECRET_IN_CONFIG', 'ENV_BILLING_TRAP', 'SCHEMA_OLD',
  'HARDLIMIT_NO_CURRENCY', 'JOURNAL_BROKEN', 'LEGACY_PATH_PRESENT', 'STRAY_USER_ROLES',
]);

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readLayoutNum = (f) => Math.max(0, layoutOf(f)); // 039 R1: the one reader the gated commands use
const fmtNum = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

function parseArgs(argv) {
  const o = { session: null, noProbe: false, strict: false, quiet: false, json: false, lang: null, workspace: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-probe') o.noProbe = true;
    else if (a === '--strict') o.strict = true;
    else if (a === '--quiet') o.quiet = true;
    else if (a === '--json') o.json = true;
    else if (a === '--workspace' && argv[i + 1] !== undefined) o.workspace = argv[++i];
    else if (a === '--lang' && LANGS.includes(argv[i + 1])) o.lang = argv[++i];
    else if (a === '--session' && argv[i + 1] !== undefined && ID_RE.test(argv[i + 1])) o.session = argv[++i];
    else return null;
  }
  return o;
}

function buildRoleSection(ws, sid, env, userCfg, mode) {
  if (!ws) return { state: 'absent', reason: 'NO_WORKSPACE', sessionId: sid || null };
  const resolved = resolveSessionId({ explicit: sid, env, ws, userCfg, mode });
  if (!resolved) return { state: 'absent', reason: 'NO_SESSION', sessionId: null };
  let rec;
  try {
    rec = readRoleRecord(ws, resolved);
  } catch {
    const err = new Error('Role record is invalid.');
    err.code = 3;
    throw err;
  }
  if (!rec) return { state: 'ok', reason: null, sessionId: resolved, role: 'none' };
  return {
    state: 'ok',
    reason: null,
    sessionId: resolved,
    role: rec.role,
    product: rec.product ?? null,
    front: rec.front ?? null,
    superior: rec.superior ?? null,
    task: rec.task ?? null,
    handoffDoc: rec.handoffDoc ?? null,
    since: rec.since ?? rec.createdAt ?? null,
    ...(rec.inherited ? { inherited: rec.inherited } : {}),
  };
}

function buildConfigSection(eff, catalog) {
  if (!eff.ok) return { state: 'unavailable', reason: 'CONFIG_INVALID', errors: eff.errors.map((e) => ({ id: e.id, key: e.key })) };
  const e = eff.effective;
  const disabled = new Set(e.policy.harnesses.disabled || []);
  const enabledHarnesses = catalog ? Object.keys(catalog.harnesses || {}).filter((h) => !disabled.has(h)) : [];
  const active = (e.overrides && Array.isArray(e.overrides.active)) ? e.overrides.active : [];
  const expiries = active.map((x) => x.expiresAt).filter(Boolean).sort();
  return {
    state: 'ok',
    reason: null,
    preset: e.preset,
    profile: e.policy.profile,
    leadershipMode: e.policy.leadership.mode,
    enabledHarnesses,
    overrides: { active: active.length, nextExpiry: expiries[0] ?? null },
    fingerprint: typeof e.fingerprint === 'string' ? e.fingerprint.slice(0, 15) : null,
    pause: !!e.policy.pause,
    catalogGapFixable: !!(catalog && catalogGapFixable(e, catalog)), // 038 R8: drives the Next line
  };
}

function buildAgentisticsSection({ mode, env, ws, noProbe, probe, timeoutMs }) {
  if (mode === 'off') {
    return { state: 'absent', reason: 'MODE_OFF', mode: 'off', detected: false, signals: { S1: false, S2: false }, liveSessions: 'unknown', sessions: null };
  }
  const s1 = typeof env.AGENTOP_MANAGED_ID === 'string' && env.AGENTOP_MANAGED_ID !== '';
  if (noProbe) {
    const det = detect({ mode, env, probe: () => null });
    return {
      state: det.active ? 'ok' : 'absent',
      reason: det.active ? null : 'NOT_DETECTED',
      mode,
      detected: s1,
      signals: { S1: s1, S2: 'skipped' },
      liveSessions: 'unknown',
      sessions: null,
    };
  }
  const sessions = probe(env, { cwd: ws || undefined, timeoutMs });
  const det = detect({ mode, env, probe: () => sessions });
  const s2 = sessions !== null;
  const live = s2 ? liveFromSessions(sessions).size : 'unknown';
  const state = det.active ? 'ok' : mode === 'on' ? 'unavailable' : 'absent';
  const reason = det.active ? null : mode === 'on' ? 'AGENTISTICS_UNAVAILABLE' : 'NOT_DETECTED';
  return { state, reason, mode, detected: det.active, signals: { S1: s1, S2: s2 }, liveSessions: live, sessions };
}

function computeVerdict({ config, limits, layout, doctor, agentistics }) {
  const bands = (limits.accounts || []).map((a) => a.band);
  if (config.state === 'unavailable' || config.pause || bands.includes('blocked') || doctor.counts.error > 0) return 'blocked';
  if (bands.includes('limit') || bands.includes('minimum') || doctor.counts.warn > 0 || layout.migrationPending || layout.newer || agentistics.reason === 'AGENTISTICS_UNAVAILABLE') {
    return 'attention';
  }
  return 'ok';
}

function formatHuman(data, lang, wsFlag = null) {
  const L = (id, vars) => stText(id, lang, vars);
  const label = (id) => L(id);
  const lines = [];
  const verdictWord = L(`ST_VERDICT_${data.verdict.toUpperCase()}`);
  lines.push(`${label('ST_LABEL_STATUS')}: ${verdictWord}`);

  // 038 R9: with accounts declared, a section that is only empty says so instead of "not set up"
  const setUp = data.config.state === 'ok' && data.limits.state !== 'absent';
  const EMPTY = ['NO_WORKSPACE', 'NO_SESSION', 'NO_LEDGER'];
  const absent = (section, id) => L(setUp && EMPTY.includes(section.reason) ? id : 'ST_ABSENT');

  // Role
  const r = data.role;
  if (r.state !== 'ok') lines.push(`${label('ST_LABEL_ROLE')}: ${absent(r, 'ST_ROLE_UNDECLARED')}`);
  else if (r.role === 'none') lines.push(`${label('ST_LABEL_ROLE')}: ${L('ST_ROLE_NONE', { session: r.sessionId })}`);
  else {
    const where = r.product && r.front ? L('ST_ROLE_WHERE_BOTH', { product: r.product, front: r.front })
      : r.front ? L('ST_ROLE_WHERE_FRONT', { front: r.front })
      : r.product ? ` (${r.product})` : '';
    const since = r.since ? L('ST_ROLE_SINCE', { time: String(r.since).slice(11, 16) }) : '';
    const task = r.task ? L('ST_ROLE_TASK', { task: r.task }) : '';
    lines.push(`${label('ST_LABEL_ROLE')}: ${L('ST_ROLE_LINE', { role: r.role, where, since, task })}`);
  }

  // Config
  const c = data.config;
  if (c.state === 'absent') lines.push(`${label('ST_LABEL_CONFIG')}: ${L('ST_ABSENT')}`);
  else if (c.state === 'unavailable') lines.push(`${label('ST_LABEL_CONFIG')}: ${L('ST_UNAVAILABLE', { reason: c.reason })}`);
  else {
    const overrides = c.overrides.active ? L('ST_CONFIG_OVERRIDES', { n: c.overrides.active, until: c.overrides.nextExpiry || '' }) : '';
    lines.push(`${label('ST_LABEL_CONFIG')}: ${L('ST_CONFIG_LINE', { preset: c.preset, profile: c.profile, overrides })}`);
  }

  // Limits (max 4 accounts + 1 overflow line)
  const lim = data.limits;
  if (lim.state === 'absent') lines.push(`${label('ST_LABEL_LIMITS')}: ${L('ST_ABSENT')}`);
  else if (lim.state === 'unavailable') lines.push(`${label('ST_LABEL_LIMITS')}: ${L('ST_UNAVAILABLE', { reason: lim.reason })}`);
  else {
    for (const a of lim.accounts.slice(0, 4)) {
      if (a.binding) {
        const units = a.capacity && ['plan', 'none'].includes(a.capacity.source)
          ? L('ST_LIMITS_UNITS', { rem: fmtNum(a.binding.remainingUnits), cap: fmtNum(a.capacity.units) }) : '';
        const fresh = a.freshness === 'fresh' ? L('ST_FRESH', { min: a.ageMinutes }) : L('ST_STALE', { min: a.ageMinutes });
        lines.push(`${label('ST_LABEL_LIMITS')}: ${L('ST_LIMITS_READING', { label: a.label, pct: fmtNum(a.binding.remainingPct), window: a.binding.window, units, band: a.band, fresh })}`);
      } else {
        const why = !a.failure || a.failure.code === 'NO_READING' ? L('ST_LIMITS_WHY_UNROUTED') : `; ${a.failure.code}`;
        lines.push(`${label('ST_LABEL_LIMITS')}: ${L('ST_LIMITS_NONE', { label: a.label, band: a.band, why })}`);
      }
      if (a.useIt && a.useIt.useIt) {
        lines.push(L('ST_USE_IT', { label: a.label, harness: a.harness, tokens: a.useIt.idleTokens, window: a.useIt.window, date: a.useIt.resetAt }));
      }
    }
    if (lim.accounts.length > 4) lines.push(`${label('ST_LABEL_LIMITS')}: ${L('ST_LIMITS_MORE', { n: lim.accounts.length - 4 })}`);
  }

  // Router
  const rt = data.router;
  if (rt.state === 'absent') lines.push(`${label('ST_LABEL_ROUTER')}: ${rt.reason === 'NO_LEDGER' && data.config.state === 'ok' ? L('ST_ROUTER_NO_WORK') : absent(rt, 'ST_ROUTER_NO_WORK')}`);
  else if (rt.state === 'unavailable') lines.push(`${label('ST_LABEL_ROUTER')}: ${L('ST_UNAVAILABLE', { reason: rt.reason })}`);
  else {
    const brake = rt.brakes.length
      ? L('ST_ROUTER_BRAKE', { code: rt.brakes[0].code, harness: rt.brakes[0].harness ? L('ST_ROUTER_BRAKE_HARNESS', { harness: rt.brakes[0].harness }) : '' })
      : '';
    const overMix = rt.mix ? Object.entries(rt.mix).filter(([, m]) => m.over && m.over.length).map(([h]) => h) : [];
    const mix = !rt.mix ? '' : overMix.length ? L('ST_ROUTER_MIX_OVER', { list: overMix.join(', ') }) : Object.keys(rt.mix).length ? L('ST_ROUTER_MIX_OK') : '';
    lines.push(`${label('ST_LABEL_ROUTER')}: ${L('ST_ROUTER_LINE', { fronts: rt.liveFronts.count, used: rt.caps.parallel.used, max: rt.caps.parallel.max ?? '-', brake, mix })}`);
  }

  // Cortex
  const cx = data.cortex;
  if (cx.state === 'absent') lines.push(`${label('ST_LABEL_CORTEX')}: ${absent(cx, 'ST_CORTEX_NONE_YET')}`);
  else if (cx.state === 'unavailable') lines.push(`${label('ST_LABEL_CORTEX')}: ${L('ST_UNAVAILABLE', { reason: cx.reason })}`);
  else {
    const nudge = cx.nudge && cx.nudge.code ? L('ST_CORTEX_NUDGE_CODE', { code: cx.nudge.code }) : L('ST_CORTEX_NUDGE_NONE');
    if (cx.rows && cx.rows.length) {
      const live = cx.rows.reduce((s, x) => s + x.live, 0);
      const cap = cx.rows[0].cap;
      lines.push(`${label('ST_LABEL_CORTEX')}: ${L('ST_CORTEX_LINE', { live, cap, nudge })}`);
    } else lines.push(`${label('ST_LABEL_CORTEX')}: ${L('ST_CORTEX_EMPTY', { nudge })}`);
  }

  // Ledger (011 §3.7)
  const lg = data.ledger;
  if (lg.state === 'absent') lines.push(`${label('ST_LABEL_LEDGER')}: ${absent(lg, 'ST_LEDGER_NONE_YET')}`);
  else lines.push(`${label('ST_LABEL_LEDGER')}: ${L('ST_LEDGER_LINE', { tasks: lg.tasks, state: L(lg.value.enabled ? 'ST_LEDGER_ON' : 'ST_LEDGER_OFF'), entries: lg.value.entries, before: lg.value.before, after: lg.value.after, ready: lg.ready ? L('ST_LEDGER_READY') : '' })}`);

  // Layout
  const lay = data.layout;
  lines.push(`${label('ST_LABEL_LAYOUT')}: ${lay.migrationPending ? L('ST_LAYOUT_PENDING', { ws: lay.workspace ?? '-', user: lay.user }) : lay.newer ? L('ST_LAYOUT_NEWER') : L('ST_LAYOUT_CURRENT')}`);

  // Doctor
  const doc = data.doctor;
  if (doc.counts.error === 0 && doc.counts.warn === 0) lines.push(`${label('ST_LABEL_DOCTOR')}: ${L('ST_DOCTOR_CLEAN')}`);
  else {
    const ids = doc.ids.length ? ` (${doc.ids.join(', ')})` : '';
    lines.push(`${label('ST_LABEL_DOCTOR')}: ${L('ST_DOCTOR_LINE', { errors: doc.counts.error, warns: doc.counts.warn, ids })}`);
  }

  // Agentistics
  const ag = data.agentistics;
  if (ag.state === 'absent') lines.push(`${label('ST_LABEL_AGENTISTICS')}: ${L('ST_AG_ABSENT')}`);
  else if (ag.state === 'unavailable') lines.push(`${label('ST_LABEL_AGENTISTICS')}: ${L('ST_AG_UNAVAILABLE', { reason: ag.reason })}`);
  else lines.push(`${label('ST_LABEL_AGENTISTICS')}: ${L('ST_AG_ACTIVE', { s1: ag.signals.S1, s2: ag.signals.S2, live: ag.liveSessions })}`);

  // Spec 046 F4 part 2: one line per harness whose native hooks AIPEx installed here (read-only; the full integration report is F5).
  for (const l of hookStatusLines(data.nativeHooks || [], lang)) lines.push(`${label('ST_LABEL_HOOKS')}: ${l}`);

  // Spec 046 F5: the same integration report `doctor --integration` prints (one source), compact: harnesses AIPEx touched, then each remedy.
  if (data.integration) {
    for (const l of integrationStatusLines(data.integration, lang)) lines.push(`${label('ST_LABEL_INTEGRATION')}: ${l}`);
    for (const h of Object.values(data.integration.harnesses)) for (const n of h.next) if (h.state !== 'absent') lines.push(L('ST_NEXT', { cmd: nextText(n, lang) }));
  }

  // Spec 044 R8: which AIPEx this is. Additive: one line, before the next step.
  if (data.version) lines.push(`${label('ST_LABEL_VERSION')}: ${data.version} (${fromText({ ...data.versionFrom, version: data.version }, lang)})`);

  // 038 R1: one next step. Display only: the verdict and every gate are untouched.
  // Amendment 2026-12-09: a router absent only for NO_LEDGER (config set, no routed work yet) is not something init can fix.
  const routerUnset = data.router.state === 'absent' && !(data.router.reason === 'NO_LEDGER' && data.config.state === 'ok') && !(setUp && data.router.reason === 'NO_WORKSPACE');
  const unset = data.limits.state === 'absent' || data.config.state === 'absent' || routerUnset;
  if (lay.migrationPending) lines.push(L('ST_NEXT', { cmd: wsFlag ? `aipex migrate --workspace ${wsFlag}` : 'aipex migrate' }));
  else if (lay.newer) lines.push(L('ST_NEXT', { cmd: L('ST_UPDATE_AIPEX') }));
  else if (unset) lines.push(L('ST_NEXT', { cmd: 'aipex init' }));
  if (data.config.catalogGapFixable) lines.push(L('ST_NEXT', { cmd: L('ST_CATALOG_FILL') }));

  return lines;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, tty = process.stdout.isTTY === true, timeoutMs = 5000, routerStatus = defaultRouterStatus, probe = probeAgentop } = {}) {
  const o = parseArgs(argv);
  const lang = (o && o.lang) || envLang(env);
  const json = (o && o.json) || argv.includes('--json');
  const emit = (ok, data, warnings, errors) => log(JSON.stringify({ ok, command: 'status', schemaVersion: 1, data, warnings, errors, needsApproval: null }, null, 2));
  if (!o) {
    if (json) emit(false, null, [], [{ id: 'ST_USAGE', ...stMessages('ST_USAGE') }]);
    else err(stText('ST_USAGE', lang));
    return 2;
  }

  try {
    const ws = findWorkspace(o.workspace ? { ...env, AIPEX_WORKSPACE: o.workspace } : env);
    const nowN = nowMs(undefined, env);
    const nowIso = new Date(nowN).toISOString();
    const userCfg = readUserConfig(env);
    const eff = loadEffectiveConfig({ workspace: ws, env, now: nowIso });
    const cat = loadCatalog({ env });
    const catalog = cat.ok ? cat.catalog : null;
    const mode = eff.ok ? eff.effective.agentistics.mode : 'auto';

    // Role (exits 3 on invalid --session record per §3.5 / ST17)
    let roleSection;
    try {
      roleSection = buildRoleSection(ws, o.session, env, userCfg, mode);
    } catch (e) {
      if (e && e.code === 3) {
        const error = { id: 'ROLE_UNREADABLE', ...stMessages('ST_ROLE_UNREADABLE') };
        if (o.json) emit(false, null, [], [error]);
        else err(error[`message_${lang}`]);
        return 3;
      }
      throw e;
    }

    // Agentistics (at most one S2 probe, skipped with --no-probe or mode off)
    const agFull = buildAgentisticsSection({ mode, env, ws, noProbe: o.noProbe, probe, timeoutMs });
    const { sessions: probedSessions, ...agentistics } = agFull;
    const warnings = [];
    if (agentistics.reason === 'AGENTISTICS_UNAVAILABLE') warnings.push({ id: 'AGENTISTICS_UNAVAILABLE', ...stMessages('ST_AGENTISTICS_UNAVAILABLE') });

    // Config
    const config = buildConfigSection(eff, catalog);

    // Read workspace ledger once and share across limits, router and cortex.
    let ledgerLines = null;
    if (ws) {
      try { ledgerLines = parseLedger(fs.readFileSync(wsPath(ws, 'ledger'), 'utf8')); } catch {}
    }

    // Limits (stored observations only, --no-probe behavior)
    let limits;
    if (!eff.ok) limits = { state: 'unavailable', reason: 'CONFIG_INVALID', accounts: [] };
    else {
      const manualCaps = (userCfg.limits && userCfg.limits.manualCaps) || {};
      const lim = storedLimits({ env, ws, effective: eff.effective, manualCaps, now: nowN, lines: ledgerLines });
      if (!lim.ok) limits = { state: lim.reason === 'NO_ACCOUNTS' ? 'absent' : 'unavailable', reason: lim.reason, accounts: [] };
      else {
        const acctMap = new Map(eff.effective.accounts.map((a) => [a.id, a]));
        const usage = ledgerLines ? usageOf(ledgerLines) : [];
        limits = {
          state: 'ok',
          reason: null,
          accounts: lim.records.map((r) => {
            const acct = acctMap.get(r.account);
            const it = acct ? idleTokensOf(acct, r, usage, manualCaps, nowN) : null;
            return { ...r, label: (acct && acct.label) || r.account, ...(it && it.useIt ? { useIt: it } : {}) };
          }),
        };
      }
    }

    // Router (pure routerStatus called once; no brake/band math here)
    let router;
    if (!eff.ok) router = { state: 'unavailable', reason: 'CONFIG_INVALID' };
    else {
      const manualCaps = (userCfg.limits && userCfg.limits.manualCaps) || {};
      const summary = catalog ? buildLedgerSummary(ws, { effective: eff.effective, catalog, manualCaps, now: nowN, lines: ledgerLines }) : null;
      const records = ws ? allRoleRecords(ws).filter((r) => (r.role === 'leader' || r.role === 'manager') && !r.replaced_by) : [];
      const liveSet = probedSessions ? liveFromSessions(probedSessions) : null;
      const liveFronts = liveSet
        ? { count: records.filter((r) => liveSet.has(r.id)).length, basis: 'probe' }
        : { count: records.length, basis: 'registry' };
      const proj = routerStatus({ effective: eff.effective, limits: limits.accounts, ledgerSummary: summary, liveFronts, now: nowN });
      router = summary ? { state: 'ok', reason: null, ...proj } : { state: 'absent', reason: ws ? 'NO_LEDGER' : 'NO_WORKSPACE', ...proj };
    }

    // Cortex (023 §3.7 field-for-field projection)
    let cortex;
    if (!ws) cortex = { state: 'absent', reason: 'NO_WORKSPACE' };
    else if (ledgerLines === null) cortex = { state: 'absent', reason: 'NO_LEDGER' };
    else if (!eff.ok || !cat.ok) cortex = { state: 'unavailable', reason: 'CONFIG_INVALID' };
    else {
      const cx = cortexStatus({}, env, nowIso, lang, { lines: ledgerLines });
      cortex = { state: 'ok', reason: null, ...structuredClone(cx.data) };
    }

    // Ledger (011 §3.7): counts only, never content. A broken file counts as empty.
    const vs = valueCounts(env, eff.ok && eff.effective.value && eff.effective.value.enabled === true);
    const minSample = (eff.ok && eff.effective.value && eff.effective.value.minSample) || 10;
    const absent = !ws && !valueFileExists(env);
    const ledger = {
      state: absent ? 'absent' : 'ok',
      reason: absent ? 'NO_LEDGER' : null,
      tasks: ledgerLines ? spendEntries(ledgerLines).filter((e) => e.type === 'outcome').length : 0,
      value: vs,
      ready: !absent && vs.before >= minSample && vs.after >= minSample,
    };

    // Doctor (in-process allowlist only)
    const docRaw = [];
    if (eff.ok) {
      for (const w of eff.warnings || []) if (w.id !== 'WORKSPACE_LOOSENS' && w.id !== 'CAPACITY_UNKNOWN' /* limitsFindings reports it once, as info */ && DOCTOR_ALLOWLIST.has(w.id)) docRaw.push({ id: w.id, severity: 'warn', ...messages(w.id, w.key) });
      const store = readJson(userPath(env, 'limits'));
      const manualCaps = (userCfg.limits && userCfg.limits.manualCaps) || {};
      docRaw.push(...limitsFindings({
        effective: eff.effective,
        now: nowN,
        observations: store && Array.isArray(store.observations) ? store.observations : [],
        rungs: catalog && Array.isArray(catalog.rungs) ? catalog.rungs : [],
        manualCaps,
        catalog,
      }).filter((f) => DOCTOR_ALLOWLIST.has(f.id)));
    }
    const userPlansRaw = readJson(userPath(env, 'plans'));
    docRaw.push(...configFindings({
      effective: eff.ok ? eff.effective : null,
      warnings: eff.ok ? (eff.warnings || []) : [],
      catalog,
      userPlansRaw,
      env,
      ws,
      now: nowN,
    }).filter((f) => DOCTOR_ALLOWLIST.has(f.id)));
    docRaw.push(...pathFindings({ ws, env }).filter((f) => DOCTOR_ALLOWLIST.has(f.id)));
    const errors = docRaw.filter((f) => f.severity === 'error');
    const warns = docRaw.filter((f) => f.severity === 'warn');
    const infos = docRaw.filter((f) => f.severity === 'info');
    const doctor = {
      state: 'ok',
      reason: null,
      counts: { error: errors.length, warn: warns.length, info: infos.length },
      ids: [...new Set([...errors, ...warns].map((f) => f.id))].slice(0, 3), // F5: one entry per id
      skipped: 0,
    };

    // Layout
    const wsLayout = ws ? readLayoutNum(wsPath(ws, 'layout')) : null;
    const userLayout = readLayoutNum(userPath(env, 'layout'));
    const layout = {
      state: 'ok',
      reason: null,
      workspace: wsLayout,
      user: userLayout,
      migrationPending: (ws !== null && wsLayout < 1) || userLayout < 1,
      newer: wsLayout > 1 || userLayout > 1, // 039 R1: a newer layout is not current; the gated commands refuse it with exit 3
      legacyPathPresent: infos.some((f) => f.id === 'LEGACY_PATH_PRESENT'),
    };

    const verdict = computeVerdict({ config, limits, layout, doctor, agentistics });
    const inst = describeInstall(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
    const data = { schema: 'aipex/status/1', now: nowIso, verdict, role: roleSection, config, limits, router, cortex, ledger, layout, doctor, agentistics, nativeHooks: hookStatus(ws, env), integration: integrationCheck({ ws, env }), version: inst.version, versionFrom: { source: inst.source === 'runtime' ? inst.from : inst.source, ref: inst.ref, commit: inst.commit } };

    if (o.json) emit(true, data, warnings, []);
    else {
      const lines = formatHuman(data, lang, o.workspace);
      if (o.quiet) log(lines[0]);
      else {
        for (const l of lines) log(l);
        if (eff.ok) maybeHint({ env, effective: eff.effective, tty, json: o.json, quiet: o.quiet, lang, log, noProbe: o.noProbe, detected: agentistics.detected });
      }
    }
    if (o.strict && (doctor.counts.error > 0 || doctor.counts.warn > 0)) return 4;
    return 0;
  } catch (e) {
    const msgText = e && e.message ? e.message : String(e);
    if (json) emit(false, null, [], [{ id: 'STATUS_ERROR', message_en: msgText, message_pt: msgText, message_es: msgText }]);
    else err(msgText);
    return 1;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = cli(process.argv.slice(2));
}
