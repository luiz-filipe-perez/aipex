// `aipex limits [--harness h] [--account a] [--no-probe] [--quiet] [--json]`, `limits ingest|set|clear` (Spec 017 §3.9, §3.10).
// State lives in the user folder only (`state/limits.json`, aipex/limits-observations/1); nothing is written in a workspace.
// Raw identities never reach the file: observations carry the hashed accountRef only.
import fs from 'node:fs';
import { SchemaNewerError, assertNotNewer } from './lib/state-schema.mjs';
import { LANGS, L } from './lib/common-i18n.mjs';
import { findWorkspace, readUserConfig, atomicWriteJson } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { userPath, userDir, wsPath } from './lib/paths.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { mapPlanLimits } from './lib/agentistics-core.mjs';
import { selectLimit, band } from './lib/limits-core.mjs';
import { limitsMessage } from './lib/limits-i18n.mjs';
import { parseLedger, usageOf, ledgerObservations } from './lib/ledger-core.mjs';
import { idleTokensOf } from './lib/spend-core.mjs';
import { maybeHint } from './lib/hints-io.mjs';
import { ADAPTERS } from './lib/harness-adapters.mjs';
import { runUsageReader } from './lib/usage-readers/runner.mjs';

const SCHEMA = 'aipex/limits-observations/1';
const USAGE = [
  'usage: aipex limits [--harness h] [--account a] [--no-probe] [--quiet] [--json]',
  '       aipex limits ingest --origin agentistics|cli [-|file] [--json]',
  '       aipex limits set <account> --window <id> --used <n> [--unit pct|usd|credits|requests|tokens] [--cap <n>] [--reset <time>] [--window ...]',
  '       aipex limits clear <account> [--origin o]',
].join('\n');
const KINDS = ['rolling', 'fixed', 'credit', 'budget', 'none'];
const UNITS = ['pct', 'usd', 'credits', 'requests', 'tokens'];
const SPAN = { '5h': ['rolling', 'PT5H'], week: ['fixed', 'P7D'] };
const REF_RE = /^sha256:[0-9a-f]{8,64}$/;
const CODE_RE = /^[A-Z_]{3,32}$/;

class Exit extends Error { constructor(code, id, text) { super(text); this.code = code; this.id = id; } }
const usage = (text = USAGE) => new Exit(2, 'USAGE', text);
const bad = (id, text) => new Exit(3, id, text);
const num = (v) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const isoOf = (ms) => new Date(ms).toISOString();

// ---- store

function readStore(env) {
  try {
    const j = JSON.parse(fs.readFileSync(userPath(env, 'limits'), 'utf8'));
    assertNotNewer(j, 'limits.json');
    return j && j.schema === SCHEMA && Array.isArray(j.observations) ? j.observations : [];
  } catch (e) { if (e instanceof SchemaNewerError) throw e; return []; }
}
const writeStore = (env, observations) => atomicWriteJson(userPath(env, 'limits'), { schema: SCHEMA, observations }, [userDir(env)]);
const keyOf = (o) => `${o.origin}|${o.harness}|${o.accountRef}`;
function upsert(list, entries, { keepGood = false } = {}) {
  const out = [...list];
  for (const e of entries) {
    const i = out.findIndex((o) => keyOf(o) === keyOf(e));
    if (i < 0) out.push(e);
    else if (!(keepGood && e.failure && !out[i].failure)) out[i] = e; // a failed probe never replaces a good reading
  }
  return out;
}
const failureEntry = (f, now) => ({ origin: f.origin, harness: f.harness, accountRef: f.accountRef, observedAt: isoOf(now), failure: { code: f.code } });

// Only these fields survive: no billing, capacity, plan label or identity can ride in on an observation.
function cleanWindow(w) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  if (!w || typeof w.id !== 'string' || !KINDS.includes(w.kind) || !UNITS.includes(w.unit)) throw bad('PARSE_ERROR', 'a window needs id, kind and unit');
  if (w.resetAt != null && !Number.isFinite(Date.parse(w.resetAt))) throw bad('PARSE_ERROR', 'a window has a bad resetAt');
  return { id: w.id, kind: w.kind, span: typeof w.span === 'string' ? w.span : null, unit: w.unit, used: n(w.used), cap: n(w.cap), usedPct: n(w.usedPct),
    remainingPct: n(w.remainingPct), remaining: n(w.remaining), resetAt: w.resetAt ?? null, pace: ['over', 'on', 'under'].includes(w.pace) ? w.pace : 'unknown' };
}
function cleanObservation(o, origin) {
  if (!o || o.origin !== origin || typeof o.harness !== 'string' || !REF_RE.test(o.accountRef) || !Number.isFinite(Date.parse(o.observedAt))
    || !Array.isArray(o.windows) || !['measured', 'derived'].includes(o.confidence)) throw bad('PARSE_ERROR', 'an observation is malformed');
  const caveats = Array.isArray(o.caveats) ? o.caveats.filter((c) => typeof c === 'string') : [];
  return { origin, harness: o.harness, accountRef: o.accountRef, observedAt: o.observedAt, windows: o.windows.map(cleanWindow),
    blocked: o.blocked === true, confidence: o.confidence,
    ...(o.sourceStale === true ? { sourceStale: true } : {}),
    ...(caveats.length ? { caveats } : {}) };
}

// ---- inputs

function budgetsOf(json, needHarness = true) {
  const list = Array.isArray(json) ? json : json && Array.isArray(json.budgets) ? json.budgets : null;
  if (!list) throw bad('PARSE_ERROR', 'expected {"budgets": [...]} or an array');
  list.forEach((b, i) => {
    const okPct = (v) => v == null || (typeof v === 'number' && Number.isFinite(v));
    if (!b || typeof b !== 'object' || (needHarness && (typeof b.harness !== 'string' || !b.harness)) || !okPct(b.fiveHourPct) || !okPct(b.weekPct)) {
      throw bad('PARSE_ERROR', `budget ${i} is malformed (needs a harness and numeric percentages)`);
    }
  });
  return list;
}
const relabel = (mapped, origin) => ({ observations: mapped.observations.map((o) => ({ ...o, origin })), failures: mapped.failures.map((f) => ({ ...f, origin })) });

function readInput(src, opts) {
  try { return src === '-' ? (opts.stdin ?? fs.readFileSync(0, 'utf8')) : fs.readFileSync(src, 'utf8'); } catch { throw bad('PARSE_ERROR', `cannot read ${src}`); }
}
const parseJson = (text) => { try { return JSON.parse(text); } catch { throw bad('PARSE_ERROR', 'input is not valid JSON'); } };

function ingest(o, ctx, opts) {
  if (!['agentistics', 'cli'].includes(o.origin)) throw usage();
  const json = parseJson(readInput(o.positional[0] ?? '-', opts));
  let entries;
  if (o.origin === 'cli' && json && Array.isArray(json.observations)) {
    const known = new Set(ctx.accounts.map((a) => a.id));
    entries = json.observations.map((x) => cleanObservation(x, 'cli')).map((x) => (known.has(x.accountRef) ? x
      : failureEntry({ origin: 'cli', harness: x.harness, accountRef: x.accountRef, code: 'ACCOUNT_UNMAPPED' }, ctx.now)));
  } else {
    const mapped = relabel(mapPlanLimits(budgetsOf(json), { accounts: ctx.accounts, ttlMinutes: ctx.limits.ttlMinutes[o.origin], now: ctx.now }), o.origin);
    entries = [...mapped.observations, ...mapped.failures.map((f) => failureEntry(f, ctx.now))];
  }
  writeStore(ctx.env, upsert(readStore(ctx.env), entries));
  return { stored: entries.length, failures: entries.filter((e) => e.failure).map((e) => ({ harness: e.harness, code: e.failure.code })) };
}

function parseSet(rest) {
  const [ref, ...flags] = rest;
  if (!ref || ref.startsWith('--')) throw usage();
  const wins = [];
  for (let i = 0; i < flags.length; i += 2) {
    const k = flags[i];
    const v = flags[i + 1];
    if (v === undefined) throw usage();
    if (k === '--window') wins.push({ id: v });
    else if (['--used', '--unit', '--cap', '--reset'].includes(k) && wins.length) wins.at(-1)[k.slice(2)] = v;
    else throw usage();
  }
  if (!wins.length) throw usage();
  return { ref, wins };
}

function setManual(rest, ctx) {
  const { ref, wins } = parseSet(rest);
  const account = resolve(ctx.accounts, ref);
  if (!account) throw bad('ACCOUNT_UNKNOWN', `no declared account matches "${ref}"`);
  const windows = wins.map((w) => {
    const used = num(w.used);
    const unit = w.unit ?? 'pct';
    const cap = unit === 'pct' ? 100 : num(w.cap);
    if (used === null || used < 0 || !UNITS.includes(unit) || !cap || cap <= 0) throw usage('--used needs a number; a unit other than pct needs --cap');
    if (w.reset !== undefined && !Number.isFinite(Date.parse(w.reset))) throw usage('--reset needs a date and time');
    const usedPct = Math.min(100, Math.round((10000 * used) / cap) / 100);
    const [kind, span] = SPAN[w.id] || ['fixed', null];
    return { id: w.id, kind, span, unit, used, cap, usedPct, remainingPct: 100 - usedPct, remaining: unit === 'pct' ? 100 - usedPct : Math.max(0, cap - used),
      resetAt: w.reset ? isoOf(Date.parse(w.reset)) : null, pace: 'unknown' };
  });
  const entry = { origin: 'manual', harness: account.harness, accountRef: account.id, observedAt: isoOf(ctx.now), windows, blocked: false, confidence: 'declared' };
  writeStore(ctx.env, upsert(readStore(ctx.env), [entry]));
  return { stored: 1, account: account.label };
}

function clear(rest, ctx) {
  const [ref, ...flags] = rest;
  if (!ref || ref.startsWith('--') || (flags.length && !(flags.length === 2 && flags[0] === '--origin'))) throw usage();
  const account = resolve(ctx.accounts, ref);
  const accountRef = account ? account.id : REF_RE.test(ref) ? ref : null;
  if (!accountRef) throw bad('ACCOUNT_UNKNOWN', `no declared account matches "${ref}"`);
  const before = readStore(ctx.env);
  const left = before.filter((o) => !(o.accountRef === accountRef && (!flags.length || o.origin === flags[1])));
  writeStore(ctx.env, left);
  return { removed: before.length - left.length };
}

function resolve(accounts, ref) {
  const byId = accounts.find((a) => a.id === ref);
  if (byId) return byId;
  const byLabel = accounts.filter((a) => a.label === ref);
  return byLabel.length === 1 ? byLabel[0] : null;
}

// ---- declared cli readers (017 §3.2): no shell, 5 s, never blocks the command

function commandOf(userCfg, harness) {
  const c = userCfg.limits && userCfg.limits.cli && userCfg.limits.cli[harness] && userCfg.limits.cli[harness].command;
  const argv = typeof c === 'string' ? c.split(/\s+/).filter(Boolean) : c;
  return Array.isArray(argv) && argv.length && argv.every((x) => typeof x === 'string') ? argv : null;
}

function probe(ctx, harnesses, timeoutMs, adapters = ADAPTERS) {
  let list = readStore(ctx.env);
  let changed = false;
  const networkHarnesses = [];
  if (!ctx.limits.sources.includes('cli')) return networkHarnesses;
  for (const h of harnesses) {
    const userCmd = commandOf(ctx.userCfg, h);
    const adapter = adapters[h];
    const hasShipped = adapter && adapter.usage && adapter.usage !== 'none' && adapter.reader;
    if (!userCmd && !hasShipped) continue;
    const mine = ctx.accounts.filter((a) => a.harness === h);
    const res = runUsageReader({
      harness: h, adapter, userCmd, accounts: mine,
      manualCaps: ctx.manualCaps, limitsCfg: ctx.limits, env: ctx.env, now: ctx.now, timeoutMs,
    });
    if (res.entries.length) {
      list = upsert(list, res.entries, { keepGood: true });
      changed = true;
    }
    if (res.usedNetwork) networkHarnesses.push(h);
  }
  if (changed) writeStore(ctx.env, list);
  return networkHarnesses;
}

// ---- show

const fmt = (x) => String(Math.round(x * 100) / 100);
function humanLine(r, label, lang) {
  const head = `${label} ${r.harness}:`;
  const text = r.binding
    ? `${fmt(r.binding.remainingPct)}% left in ${r.binding.window}${['plan', 'none'].includes(r.capacity.source)
      ? ` = ${fmt(r.binding.remainingUnits)} of ${fmt(r.capacity.units)} units` : ''} (${r.origin}, ${r.ageMinutes} min ago)`
    : r.failure ? `${limitsMessage(r.failure.code)[`message_${lang}`]} (${r.failure.code})` : r.origin;
  const caveats = r.caveats.map((c) => `\n  ${c}: ${limitsMessage(c)[`message_${lang}`]}`).join('');
  return `${head} ${text} · ${r.band}${caveats}`;
}

function show(o, ctx, opts) {
  const harnesses = [...new Set(ctx.accounts.map((a) => a.harness))].filter((h) => !o.harness || h === o.harness);
  const networkHarnesses = !o.noProbe ? probe(ctx, harnesses, opts.timeoutMs ?? 5000, opts.adapters) : [];
  const accounts = ctx.accounts.filter((a) => (!o.harness || a.harness === o.harness) && (!o.account || resolve(ctx.accounts, o.account) === a));
  if (o.account && !accounts.length) throw bad('ACCOUNT_UNKNOWN', `no declared account matches "${o.account}"`);
  let observations = readStore(ctx.env);
  let parsedLedger = null;
  if (ctx.ws) {
    try { parsedLedger = parseLedger(fs.readFileSync(wsPath(ctx.ws, 'ledger'), 'utf8')); } catch {}
  }
  if (parsedLedger !== null && ctx.limits.sources.includes('ledger')) { // 017 §3.2: the ledger origin, only inside a workspace that has a ledger
    observations = [...observations, ...ledgerObservations(parsedLedger, { accounts, manualCaps: ctx.manualCaps, now: ctx.now })];
  }
  const records = selectLimit({ observations, accounts, limits: { ...ctx.limits, manualCaps: ctx.manualCaps }, now: ctx.now })
    .map((r) => ({ ...r, band: band(r, ctx.brakes) }));
  const labels = new Map(accounts.map((a) => [a.id, a.label]));
  const usage = parsedLedger ? usageOf(parsedLedger) : [];
  const lines = [];
  for (const r of records) {
    lines.push(humanLine(r, labels.get(r.account), ctx.lang));
    const acct = accounts.find((a) => a.id === r.account);
    const it = acct ? idleTokensOf(acct, r, usage, ctx.manualCaps, ctx.now) : null;
    if (it && it.useIt) lines.push(limitsMessage('USE_IT', { label: labels.get(r.account), harness: r.harness, tokens: it.idleTokens, window: it.window, date: it.resetAt })[`message_${ctx.lang}`]);
  }
  for (const h of networkHarnesses) {
    lines.push(limitsMessage('READER_NETWORK_NOTE', { harness: h })[`message_${ctx.lang}`]);
  }
  return { data: { records }, lines };
}

/** Read-only stored limits projection for `aipex status` (Spec 024 §3.2, 017 §3.10 `--no-probe`). */
export function storedLimits({ env = process.env, ws = null, effective, manualCaps = {}, now, lines } = {}) {
  if (!effective.accounts || !effective.accounts.length) return { ok: false, reason: 'NO_ACCOUNTS', records: [] };
  const file = userPath(env, 'limits');
  let observations = [];
  if (fs.existsSync(file)) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!j || typeof j !== 'object' || !Array.isArray(j.observations)) return { ok: false, reason: 'LIMITS_UNREADABLE', records: [] };
      observations = j.observations;
    } catch {
      return { ok: false, reason: 'LIMITS_UNREADABLE', records: [] };
    }
  }
  const nowN = typeof now === 'number' ? now : Date.parse(now);
  if (ws && effective.limits.sources.includes('ledger')) {
    let parsed = lines;
    if (parsed === undefined) {
      let text = null;
      try { text = fs.readFileSync(wsPath(ws, 'ledger'), 'utf8'); } catch {}
      parsed = text !== null ? parseLedger(text) : null;
    }
    if (parsed !== null) observations = [...observations, ...ledgerObservations(parsed, { accounts: effective.accounts, manualCaps, now: nowN })];
  }
  const records = selectLimit({ observations, accounts: effective.accounts, limits: { ...effective.limits, manualCaps }, now: nowN })
    .map((r) => ({ ...r, band: band(r, effective.policy.brakes) }));
  return { ok: true, reason: null, records };
}

// ---- command

export function cli(argv, { log = console.log, err = console.error, env = process.env, stdin, timeoutMs, adapters = ADAPTERS, tty = process.stdout.isTTY === true } = {}) {
  const print = ({ data = null, warnings = [], errors = [] }) => log(JSON.stringify(
    { ok: !errors.length, command: 'limits', schemaVersion: 1, data, warnings, errors, needsApproval: null }, null, 2));
  let json = argv.includes('--json');
  let quiet = false;
  try {
    const sub = ['ingest', 'set', 'clear'].includes(argv[0]) ? argv[0] : null;
    const rest = sub ? argv.slice(1) : argv;
    const o = { positional: [], noProbe: false, lang: null };
    const positional = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (sub === 'set' || sub === 'clear') { if (a !== '--json') positional.push(a); continue; }
      if (a === '--json') json = true;
      else if (a === '--no-probe' && !sub) o.noProbe = true;
      else if (a === '--quiet' && !sub) quiet = true;
      else if (['--harness', '--account', '--origin', '--lang'].includes(a) && rest[i + 1] !== undefined) o[a.slice(2)] = rest[++i];
      else if (sub === 'ingest' && !a.startsWith('--') || a === '-') o.positional.push(a);
      else throw usage();
    }
    if (o.lang && !LANGS.includes(o.lang)) throw usage();
    const ws = findWorkspace(env);
    const r = loadEffectiveConfig({ workspace: ws, env });
    const lang = o.lang || envLang(env);
    if (!r.ok) {
      const errors = r.errors.map((e) => ({ id: e.id, key: e.key, ...messages(e.id, e.key) }));
      if (json) print({ errors }); else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
      return 3;
    }
    const e = r.effective;
    const userCfg = readUserConfig(env);
    const ctx = { env, ws, now: nowMs(undefined, env), lang, accounts: e.accounts, limits: e.limits, brakes: e.policy.brakes, userCfg,
      manualCaps: (userCfg.limits && userCfg.limits.manualCaps) || {} };
    let result;
    if (sub === 'ingest') result = { data: ingest(o, ctx, { stdin }) };
    else if (sub === 'set') result = { data: setManual(positional, ctx) };
    else if (sub === 'clear') result = { data: clear(positional, ctx) };
    else result = show(o, ctx, { timeoutMs, adapters });
    if (json) print({ data: result.data });
    else if (result.lines) {
      for (const l of result.lines) log(l);
      if (!sub && !result.lines.length && !ctx.accounts.length) log(L(lang, 'No accounts yet. Run: aipex init (or aipex account add)', 'Nenhuma conta ainda. Rode: aipex init (ou aipex account add)', 'Aún no hay cuentas. Ejecuta: aipex init (o aipex account add)'));
    }
    else log(JSON.stringify(result.data));
    if (!sub) maybeHint({ env, effective: e, tty, json, quiet, lang, log });
    return 0;
  } catch (x) {
    if (x instanceof SchemaNewerError) { const errors = [{ id: x.id, ...x.messages() }]; if (json) print({ errors }); else err(`${x.id}: ${x.text(LANGS.includes(argv[argv.indexOf('--lang') + 1]) ? argv[argv.indexOf('--lang') + 1] : envLang(env))}`); return x.code; }
    if (!(x instanceof Exit)) throw x;
    const errors = [{ id: x.id, message_en: x.message, message_pt: x.message, message_es: x.message }];
    if (json) print({ errors }); else err(x.id === 'USAGE' ? x.message : `${x.id}: ${x.message}`);
    return x.code;
  }
}
