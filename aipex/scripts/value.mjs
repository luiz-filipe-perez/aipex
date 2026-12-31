// `aipex value <on|off|record|list|compare|delete|purge|status>` (Spec 028, D9).
// Voluntary local before/after ledger in `~/.aipex/state/value.jsonl`.
import fs from 'node:fs';
import { SchemaNewerError, firstNewerLine } from './lib/state-schema.mjs';
import { LANGS, L } from './lib/common-i18n.mjs';
import crypto from 'node:crypto';
import { findWorkspace } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { userDir, userPath, wsPath, userDisplay } from './lib/paths.mjs';
import { writeGuarded, removeGuarded, acquireLock, lockIsStale, LOCK_STALE_MS } from './lib/safe-fs.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { readUserFiles, applyChange, lastJournaledMeta } from './lib/config-write.mjs';
import { issueApproval, checkApproval, consumeApproval } from './lib/approvals.mjs';
import { makeReader, makeAsk } from './lib/onboard-ask.mjs';
import {
  VALUE_SCHEMA, VALUE_KINDS, VALUE_GROUPS, VALUE_METRICS, MAX_VALUE_LINES, MAX_VALUE_BYTES, CAVEAT_IDS,
  validateEntry, parseValueLines, canonicalEntryWithoutId, deriveFromLedger, compare, summarizeStatus,
} from './lib/value-core.mjs';
import { valueMessage, valueText } from './lib/value-i18n.mjs';

const USAGE = [
  'usage: aipex value on|off [--dry-run] [--json] [--lang en|es|pt]',
  '       aipex value record --group before|after --kind <kind> [--minutes N] [--reruns N] [--rejects N] [--handoffs N] [--decision <id>...] [--dry-run] [--json]',
  '       aipex value list [--kind K] [--group G] [--limit N] [--json]',
  '       aipex value compare [--kind K] [--derived-only] [--json]',
  '       aipex value delete --id <id> [--json]',
  '       aipex value purge [--json]',
  '       aipex value status [--json]',
].join('\n');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

class Exit extends Error { constructor(code, id, text, vars) { super(text); this.code = code; this.id = id; this.vars = vars; } }

function readValueFile(env) {
  let text;
  try { text = fs.readFileSync(userPath(env, 'value'), 'utf8'); } catch { return ''; }
  if (firstNewerLine(text)) throw new SchemaNewerError('value.jsonl');
  return text;
}

export const valueFileExists = (env) => fs.existsSync(userPath(env, 'value'));

/** Read-only counts for `aipex status` (011 §3.7): a missing or broken file counts as empty. */
export function valueCounts(env, enabled) {
  const st = summarizeStatus(parseValueLines(readValueFile(env)).entries, 0, enabled);
  return { enabled: st.enabled, entries: st.entries, before: st.perGroup.before, after: st.perGroup.after };
}

function loadCfg(env) {
  const ws = findWorkspace(env);
  const r = loadEffectiveConfig({ workspace: ws, env });
  if (!r.ok) {
    const hasForbidden = r.errors.some((e) => e.id === 'LAYER_FORBIDDEN');
    const first = r.errors[0];
    throw new Exit(hasForbidden ? 7 : 3, first.id, first.message_en || first.id);
  }
  return { ws, effective: r.effective };
}

function parseIntOpt(v, min, max, field) {
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(String(v))) throw new Exit(3, 'VL_FIELD_REQUIRED', `invalid ${field}`, { field });
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Exit(3, 'VL_FIELD_REQUIRED', `invalid ${field}`, { field });
  return n;
}

function parseRecordFlags(argv) {
  const o = { decisions: [], dryRun: false, json: false, lang: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes') throw new Exit(3, 'VL_USAGE', 'unknown flag: --yes'); // V19: --yes is refused with exit 3
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--json') o.json = true;
    else if (a === '--decision' && argv[i + 1] !== undefined) o.decisions.push(argv[++i]);
    else if (['--group', '--kind', '--minutes', '--reruns', '--rejects', '--handoffs', '--lang'].includes(a) && argv[i + 1] !== undefined) {
      o[a.slice(2)] = argv[++i];
    } else throw new Exit(2, 'VL_USAGE', USAGE);
  }
  if (!VALUE_GROUPS.includes(o.group)) throw new Exit(3, 'VL_FIELD_REQUIRED', 'invalid group', { field: 'group' });
  if (!VALUE_KINDS.includes(o.kind)) throw new Exit(3, 'VL_FIELD_REQUIRED', 'invalid kind', { field: 'kind' });
  if (o.lang && !LANGS.includes(o.lang)) throw new Exit(2, 'VL_USAGE', USAGE);
  return {
    ...o,
    minutes: parseIntOpt(o.minutes, 0, 10080, 'activeMinutes'),
    reruns: parseIntOpt(o.reruns, 0, 99, 'reruns'),
    rejects: parseIntOpt(o.rejects, 0, 99, 'qaRejects'),
    handoffs: parseIntOpt(o.handoffs, 0, 99, 'handoffRounds'),
  };
}

function askMetric(q, field, min, max) {
  const ans = q.ask(`${field} (${min}..${max}): `);
  if (ans === null || !/^\d+$/.test(ans.trim())) return null;
  const n = Number(ans.trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function cmdToggle(on, argv, { env, lang, log, say, input, terminal }) {
  let dryRun = false;
  let json = false;
  for (const a of argv) {
    if (a === '--dry-run') dryRun = true;
    else if (a === '--json') json = true;
    else if (a === '--lang') { /* handled in outer */ }
    else throw new Exit(2, 'VL_USAGE', USAGE);
  }
  const files = readUserFiles(env);
  if (files.config.bad) throw new Exit(3, 'VAL_JSON', 'user config is unreadable');
  const from = files.config.obj.value && files.config.obj.value.enabled === true;
  const to = on;
  const now = nowMs(undefined, env);
  const data = { enabled: from, changed: false, changeId: null };
  if (from === to) return { data, lines: [L(lang, `value.enabled is already ${to}.`, `value.enabled já está ${to}.`, `value.enabled ya está ${to}.`)] };

  const changeId = `value-toggle-${to ? 'on' : 'off'}`;
  let token = null;
  if (to) {
    if (dryRun) {
      const issued = issueApproval(changeId, { env, now, bind: `config:${files.config.hash}`, ...(terminal ? { terminal } : {}) });
      if (!issued.ok) throw new Exit(5, 'VL_APPROVAL_MISSING', valueText('VL_APPROVAL_MISSING', lang));
      return {
        data: { ...data, tokenIssued: true },
        needsApproval: { id: changeId, summary: 'enable value.enabled in user config', raisesSpend: false, raisesPermissiveness: false },
        lines: [L(lang, 'Value ledger: stores local per-task counts only. Token sent to terminal.', 'Registro de valor: grava apenas contagens locais por tarefa. Token enviado ao terminal.', 'Registro de valor: guarda solo conteos locales por tarea. Token enviado a la terminal.')],
      };
    }
    token = env.AIPEX_HUMAN_APPROVAL;
    if (token) {
      if (!checkApproval(changeId, token, { env, now, bind: `config:${files.config.hash}` })) {
        throw new Exit(5, 'VL_APPROVAL_MISSING', valueText('VL_APPROVAL_MISSING', lang));
      }
    } else {
      const reader = makeReader(input);
      if (!reader) throw new Exit(5, 'VL_APPROVAL_MISSING', valueText('VL_APPROVAL_MISSING', lang));
      const q = makeAsk({ reader, log: say, lang });
      say(L(lang, `The value ledger stores only UTC day, group, kind and 4 local counts in ${userDisplay('value')}.`,
        `O registro de valor guarda apenas data UTC, grupo, tipo e 4 contagens locais em ${userDisplay('value')}.`,
        `El registro de valor guarda solo la fecha UTC, el grupo, el tipo y 4 conteos locales en ${userDisplay('value')}.`));
      const y = q.yesNo(L(lang, 'Enable the value ledger?', 'Ligar o registro de valor?', '¿Activar el registro de valor?'));
      if (!y) throw new Exit(5, 'VL_APPROVAL_MISSING', valueText('VL_APPROVAL_MISSING', lang));
    }
  }

  const nextValue = { ...(files.config.obj.value || {}), enabled: to };
  const w = applyChange({
    env,
    workspace: null,
    files: { config: { ...files.config.obj, value: nextValue } },
    before: { config: files.config.hash },
    changes: [{ file: 'config', key: 'value.enabled', from, to, raises: false }],
    via: 'value',
    why: 'value ledger toggle',
    now,
    tolerateExisting: true,
  });
  if (!w.ok) throw new Exit(w.id === 'CONFIG_CONCURRENT' || w.id === 'CONFIG_BUSY' ? 9 : 3, w.id, w.id);
  if (token) consumeApproval(changeId, token, { env, now, bind: `config:${files.config.hash}` });
  return {
    data: { enabled: to, changed: true, changeId: w.id },
    lines: [`value.enabled: ${to} (${w.id})`],
  };
}

function cmdRecord(argv, { env, lang, say, input, terminal }) {
  const o = parseRecordFlags(argv);
  const { ws, effective } = loadCfg(env);
  if (!(effective.value && effective.value.enabled === true)) {
    throw new Exit(2, 'VL_OFF', valueText('VL_OFF', lang));
  }

  let derived = { activeMinutes: null, reruns: null, qaRejects: null };
  if (o.group === 'after' && o.decisions.length > 0 && ws) {
    let ledgerText = '';
    try { ledgerText = fs.readFileSync(wsPath(ws, 'ledger'), 'utf8'); } catch {}
    derived = deriveFromLedger(ledgerText, o.decisions);
  }

  const resolveMetric = (explicit, derivedVal, field, min, max, readerBox) => {
    if (explicit !== undefined) return { val: explicit, src: 'typed' };
    if (derivedVal !== null && derivedVal !== undefined) return { val: derivedVal, src: 'ledger' };
    if (!readerBox.q) {
      const r = makeReader(input);
      if (r) readerBox.q = makeAsk({ reader: r, log: say, lang });
    }
    if (readerBox.q) {
      const asked = askMetric(readerBox.q, field, min, max);
      if (asked !== null) return { val: asked, src: 'typed' };
    }
    throw new Exit(3, 'VL_FIELD_REQUIRED', valueText('VL_FIELD_REQUIRED', lang, { field }), { field });
  };

  const readerBox = { q: null };
  const activeMinutes = resolveMetric(o.minutes, derived.activeMinutes, 'activeMinutes', 0, 10080, readerBox);
  const reruns = resolveMetric(o.reruns, derived.reruns, 'reruns', 0, 99, readerBox);
  const qaRejects = resolveMetric(o.rejects, derived.qaRejects, 'qaRejects', 0, 99, readerBox);
  const handoffRounds = resolveMetric(o.handoffs, null, 'handoffRounds', 0, 99, readerBox);

  const now = nowMs(undefined, env);
  const entry = {
    schema: VALUE_SCHEMA,
    id: `v-${crypto.randomBytes(4).toString('hex')}`,
    day: new Date(now).toISOString().slice(0, 10),
    group: o.group,
    kind: o.kind,
    activeMinutes: activeMinutes.val,
    reruns: reruns.val,
    qaRejects: qaRejects.val,
    handoffRounds: handoffRounds.val,
    source: {
      activeMinutes: activeMinutes.src,
      reruns: reruns.src,
      qaRejects: qaRejects.src,
      handoffRounds: handoffRounds.src,
    },
  };

  const v = validateEntry(entry);
  if (!v.ok) throw new Exit(3, 'VL_FIELD_REQUIRED', `invalid ${v.field}`, { field: v.field });

  const line = JSON.stringify(entry);
  if (Buffer.byteLength(line, 'utf8') > MAX_VALUE_BYTES) throw new Exit(3, 'VL_USAGE', 'entry exceeds 512 bytes');

  const changeId = `value:${sha(canonicalEntryWithoutId(entry))}`;
  if (o.dryRun) {
    const issued = issueApproval(changeId, { env, now, ...(terminal ? { terminal } : {}) });
    if (!issued.ok) throw new Exit(5, 'VL_APPROVAL_MISSING', valueText('VL_APPROVAL_MISSING', lang));
    return {
      data: { entry, dryRun: true },
      needsApproval: { id: changeId, summary: `record ${entry.group} ${entry.kind}`, raisesSpend: false, raisesPermissiveness: false },
      lines: [line],
    };
  }

  const token = env.AIPEX_HUMAN_APPROVAL;
  if (token) {
    if (!checkApproval(changeId, token, { env, now })) {
      throw new Exit(5, 'VL_APPROVAL_MISSING', valueText('VL_APPROVAL_MISSING', lang));
    }
  } else {
    if (!readerBox.q) {
      const r = makeReader(input);
      if (!r) throw new Exit(5, 'VL_APPROVAL_MISSING', valueText('VL_APPROVAL_MISSING', lang));
      readerBox.q = makeAsk({ reader: r, log: say, lang });
    }
    say(line);
    const y = readerBox.q.yesNo(L(lang, 'Record this entry?', 'Gravar esta entrada?', '¿Registrar esta entrada?'));
    if (!y) throw new Exit(5, 'VL_APPROVAL_MISSING', valueText('VL_APPROVAL_MISSING', lang));
  }

  const roots = [userDir(env)];
  const valFile = userPath(env, 'value');
  const lockFile = userPath(env, 'valueLock');
  const release = acquireLock(lockFile, roots, { at: now });
  if (!release) throw new Exit(9, 'LOCK_TIMEOUT', 'value ledger is busy');
  try {
    const existing = readValueFile(env);
    const count = existing ? existing.split('\n').filter((l) => l.trim()).length : 0;
    if (count >= MAX_VALUE_LINES) throw new Exit(3, 'VL_FULL', valueText('VL_FULL', lang));
    let outLine = line;
    while (existing && existing.includes(`"id":"${entry.id}"`)) { // id must be unique in the file (QA-E N8)
      entry.id = `v-${crypto.randomBytes(4).toString('hex')}`;
      outLine = JSON.stringify(entry);
    }
    writeGuarded(valFile, `${outLine}\n`, roots, { append: true, mode: 0o600 });
    const fd = fs.openSync(valFile, 'r+'); // Windows refuses to fsync a read-only handle (EPERM)
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  } finally {
    release();
  }
  if (token) consumeApproval(changeId, token, { env, now });

  const out = { id: entry.id, day: entry.day, group: entry.group, kind: entry.kind };
  return { data: out, lines: [`${entry.id} ${entry.day} ${entry.group} ${entry.kind}`] };
}

function cmdList(argv, { env }) {
  let kind = null;
  let group = null;
  let limit = 20;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--kind' && argv[i + 1] !== undefined) kind = argv[++i];
    else if (a === '--group' && argv[i + 1] !== undefined) group = argv[++i];
    else if (a === '--limit' && argv[i + 1] !== undefined) limit = Number(argv[++i]);
    else if (a === '--json') continue;
    else throw new Exit(2, 'VL_USAGE', USAGE);
  }
  if ((kind && !VALUE_KINDS.includes(kind)) || (group && !VALUE_GROUPS.includes(group)) || !Number.isInteger(limit) || limit < 1) {
    throw new Exit(2, 'VL_USAGE', USAGE);
  }
  const parsed = parseValueLines(readValueFile(env));
  const filtered = parsed.entries
    .filter((e) => (!kind || e.kind === kind) && (!group || e.group === group))
    .reverse()
    .slice(0, limit);
  const lines = filtered.map((e) => `${e.id} ${e.day} ${e.group} ${e.kind} min=${e.activeMinutes} reruns=${e.reruns} qa=${e.qaRejects} handoffs=${e.handoffRounds}`);
  if (!lines.length) lines.push('no value entries yet. Turn it on with `aipex value on`, then record one with `aipex value record` (see `aipex value` for the options).');
  return { data: { entries: filtered, invalid: parsed.invalid, total: parsed.total }, lines };
}

function cmdCompare(argv, { env, lang }) {
  let kind = null;
  let derivedOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--kind' && argv[i + 1] !== undefined) kind = argv[++i];
    else if (a === '--derived-only') derivedOnly = true;
    else if (a === '--json') continue;
    else throw new Exit(2, 'VL_USAGE', USAGE);
  }
  if (kind && !VALUE_KINDS.includes(kind)) throw new Exit(2, 'VL_USAGE', USAGE);
  const { effective } = loadCfg(env);
  const minSample = (effective.value && effective.value.minSample) || 10;
  const parsed = parseValueLines(readValueFile(env));
  const cmp = compare(parsed.entries, { minSample, kind, derivedOnly });
  const ids = derivedOnly ? [...CAVEAT_IDS, 'VL_DERIVED_ONLY'] : CAVEAT_IDS;
  const caveats = ids.map((id) => ({ id, ...valueMessage(id) }));

  const lines = [];
  for (const r of cmp.rows) {
    const bTxt = r.before.median === null ? valueText('VL_INSUFFICIENT', lang, { n: r.before.n, min: minSample }) : String(r.before.median);
    const aTxt = r.after.median === null ? valueText('VL_INSUFFICIENT', lang, { n: r.after.n, min: minSample }) : String(r.after.median);
    const dTxt = r.delta === null ? '-' : String(r.delta);
    lines.push(`${r.kind} ${r.metric}: before=${bTxt} after=${aTxt} delta=${dTxt}`);
  }
  if (!cmp.rows.length) lines.push(L(lang, 'No entries.', 'Nenhuma entrada.', 'Ninguna entrada.'));
  for (const c of caveats) lines.push(`* ${c[`message_${lang}`]}`);

  return { data: { ...cmp, caveats }, lines };
}

function cmdDelete(argv, { env, lang }) {
  let id = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--id' && argv[i + 1] !== undefined) id = argv[++i];
    else if (a === '--json') continue;
    else throw new Exit(2, 'VL_USAGE', USAGE);
  }
  if (!id || !/^v-[0-9a-f]{8}$/.test(id)) throw new Exit(2, 'VL_NOT_FOUND', valueText('VL_NOT_FOUND', lang, { id: 'unknown' }));
  const roots = [userDir(env)];
  const valFile = userPath(env, 'value');
  const lockFile = userPath(env, 'valueLock');
  const release = acquireLock(lockFile, roots);
  if (!release) throw new Exit(9, 'LOCK_TIMEOUT', 'value ledger is busy');
  try {
    const raw = readValueFile(env);
    const lines = raw.split('\n').filter((l) => l.length > 0);
    let found = false;
    const kept = [];
    for (const l of lines) {
      let obj = null;
      try { obj = JSON.parse(l); } catch {}
      if (!found && obj && obj.id === id) { found = true; continue; }
      kept.push(l);
    }
    if (!found) throw new Exit(2, 'VL_NOT_FOUND', valueText('VL_NOT_FOUND', lang, { id }));
    writeGuarded(valFile, kept.length ? `${kept.join('\n')}\n` : '', roots, { mode: 0o600 });
    return { data: { deleted: id }, lines: [valueText('VL_DELETED', lang, { id })] };
  } finally {
    release();
  }
}

function cmdPurge(argv, { env, lang, say, input }) {
  for (const a of argv) {
    if (a === '--json') continue;
    throw new Exit(2, 'VL_USAGE', USAGE);
  }
  const reader = makeReader(input);
  if (!reader) throw new Exit(2, 'VL_PURGE_CONFIRM', valueText('VL_PURGE_CONFIRM', lang));
  const q = makeAsk({ reader, log: say, lang });
  const ans = q.ask(L(lang, 'Type `purge` to delete the value ledger: ', 'Digite `purge` para apagar o registro de valor: ', 'Escribe `purge` para eliminar el registro de valor: '));
  if (ans === null || ans.trim() !== 'purge') throw new Exit(2, 'VL_PURGE_CONFIRM', valueText('VL_PURGE_CONFIRM', lang));

  const roots = [userDir(env)];
  const valFile = userPath(env, 'value');
  const lockFile = userPath(env, 'valueLock');
  removeGuarded(valFile, roots);
  if (fs.existsSync(lockFile)) {
    try {
      const st = fs.lstatSync(lockFile);
      const obs = { dev: st.dev, ino: st.ino, mtimeMs: st.mtimeMs, text: fs.readFileSync(lockFile, 'utf8') };
      if (lockIsStale(obs, LOCK_STALE_MS, Date.now())) removeGuarded(lockFile, roots);
    } catch { /* ignore */ }
  }
  return { data: { purged: true }, lines: [valueText('VL_PURGED', lang)] };
}

function cmdStatus(argv, { env, lang }) {
  for (const a of argv) {
    if (a === '--json') continue;
    throw new Exit(2, 'VL_USAGE', USAGE);
  }
  const { effective } = loadCfg(env);
  const enabled = Boolean(effective.value && effective.value.enabled === true);
  const parsed = parseValueLines(readValueFile(env));
  const st = summarizeStatus(parsed.entries, parsed.invalid, enabled);
  return {
    data: st,
    lines: [valueText('VL_STATUS_LINE', lang, { state: st.enabled ? 'on' : 'off', entries: st.entries, invalid: st.invalid })],
  };
}

export function valueDoctorFindings({ effective, env, now }) {
  const out = [];
  const parsed = parseValueLines(readValueFile(env));
  if (parsed.totalLines > 0 && parsed.invalid / parsed.totalLines > 0.1) {
    out.push({ id: 'VALUE_FILE_INVALID', severity: 'warn', account: null, ...valueMessage('VALUE_FILE_INVALID') });
  }
  const enabled = Boolean(effective.value && effective.value.enabled === true);
  if (enabled && parsed.entries.length === 0) {
    const meta = lastJournaledMeta(env).get('value.enabled');
    if (meta && meta.to === true && meta.at) {
      const atMs = Date.parse(meta.at);
      if (Number.isFinite(atMs) && now - atMs >= 30 * 86400000) {
        out.push({ id: 'VALUE_ON_NO_ENTRIES', severity: 'info', account: null, ...valueMessage('VALUE_ON_NO_ENTRIES') });
      }
    }
  }
  return out;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, input, terminal } = {}) {
  const json = argv.includes('--json');
  const langIdx = argv.indexOf('--lang');
  const lang = langIdx >= 0 && LANGS.includes(argv[langIdx + 1]) ? argv[langIdx + 1] : envLang(env);
  const emit = (ok, data, errors, needsApproval = null) => log(JSON.stringify(
    { ok, command: 'value', schemaVersion: 1, data, warnings: [], errors, needsApproval }, null, 2,
  ));
  const say = json ? err : log;

  const cleanArgv = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--lang' && argv[i + 1] !== undefined) { i++; continue; }
    cleanArgv.push(argv[i]);
  }
  const [sub, ...rest] = cleanArgv;
  const ctx = { env, lang, log, say, input, terminal };

  try {
    let res;
    if (sub === 'on') res = cmdToggle(true, rest, ctx);
    else if (sub === 'off') res = cmdToggle(false, rest, ctx);
    else if (sub === 'record') res = cmdRecord(rest, ctx);
    else if (sub === 'list') res = cmdList(rest, ctx);
    else if (sub === 'compare') res = cmdCompare(rest, ctx);
    else if (sub === 'delete') res = cmdDelete(rest, ctx);
    else if (sub === 'purge') res = cmdPurge(rest, ctx);
    else if (sub === 'status') res = cmdStatus(rest, ctx);
    else throw new Exit(2, 'VL_USAGE', USAGE);

    if (json) emit(true, res.data, [], res.needsApproval ?? null);
    else for (const l of res.lines) log(l);
    return 0;
  } catch (x) {
    if (x instanceof SchemaNewerError) { if (json) emit(false, null, [{ id: x.id, ...x.messages() }], null); else err(`${x.id}: ${x.text(lang)}`); return x.code; }
    if (!(x instanceof Exit)) throw x;
    const eObj = { id: x.id, ...valueMessage(x.id, x.vars) };
    if (json) emit(false, null, [eObj], null);
    else err(x.id === 'VL_USAGE' ? x.message : `${x.id}: ${eObj[`message_${lang}`]}`);
    return x.code;
  }
}
