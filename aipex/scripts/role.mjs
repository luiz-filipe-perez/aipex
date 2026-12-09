#!/usr/bin/env node
// Role registry: who is manager / leader / worker in this workspace.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeT, lang, L } from './lib/common-i18n.mjs';
import { findWorkspace, readUserConfig, atomicWriteJson } from './lib/common-workspace.mjs';
import { wsPath, userConfigDisplay, assertContained } from './lib/paths.mjs';
import { fitContext, MAX_CTX } from './lib/context-budget.mjs';
import { loadAdjustments } from './lib/adjust-io.mjs';
import { activeOverrides } from './lib/config-core.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { probeAgentop, liveFromSessions, detect } from './lib/agentistics-core.mjs';
import { writeNay } from './lib/nay-io.mjs';
import { openSummary } from './lib/handoff-core.mjs';

const ROLES = ['manager', 'leader', 'worker', 'cortex'];
const COORDINATORS = ['manager', 'leader'];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_RE = /^[\p{L}\p{N} ._-]{1,40}$/u;
const TASK_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const MAX_SUBS = 64;
const KNOWN = new Set(['session', 'role', 'product', 'front', 'superior', 'from', 'all', 'stdin',
  'task', 'handoff', 'consult-id', 'transport', 'status', 'ack']);
const FLAGS = new Set(['all', 'stdin']);
// Adapter-only options (018 §3.3): accepted by the parser so `inherit` can answer ADAPTER_ONLY; they may carry a value.
const ADAPTER = new Set(['transport', 'status', 'ack']);
const METHOD = 'method/leadership-handoff.md';
const LEADER_TAG = /\[\s*(LEADER|L[ÍI]DER)\s*\]/i;
// [en, pt, hint-en, hint-pt] per error id of the inherit envelope.
const ERR = {
  ADAPTER_ONLY: ['--transport, --status and --ack belong to the Agentistics adapter, not to the core command', '--transport, --status e --ack sao do adaptador do Agentistics, nao do comando do nucleo', `Follow ${METHOD}.`, `Siga ${METHOD}.`],
  SAME_SESSION: ['new and old session are the same', 'sessao nova e antiga sao iguais', 'Pass the new session id.', 'Passe o id da sessao nova.'],
  PREDECESSOR_MISSING: ['role of the old session not found', 'papel da sessao antiga nao encontrado', 'Check --from.', 'Confira --from.'],
  ALREADY_INHERITED: ['the old session was already replaced by another session', 'a sessao antiga ja foi substituida por outra', 'The PE decides who holds the role.', 'O PE decide quem assume o papel.'],
  SUCCESSOR_HAS_ROLE: ['the new session already holds a role', 'a sessao nova ja tem um papel', 'The PE decides who holds the role.', 'O PE decide quem assume o papel.'],
  TOO_MANY_SUBORDINATES: [`more than ${MAX_SUBS} subordinates`, `mais de ${MAX_SUBS} subordinados`, 'Hand over in parts or close idle sessions first.', 'Passe em partes ou encerre sessoes ociosas antes.'],
  USAGE: ['invalid input', 'entrada invalida', '', ''],
  UNREADABLE: ['unreadable role file', 'arquivo de papel ilegivel', '', ''],
  NO_WORKSPACE: ['no AIPe workspace found', 'workspace do AIPe nao encontrado', '', ''],
};
const ERR_ES = {
  ADAPTER_ONLY: ['--transport, --status y --ack son del adaptador de Agentistics, no del comando del núcleo', `Sigue ${METHOD}.`],
  SAME_SESSION: ['la sesión nueva y la antigua son la misma', 'Pasa el id de la sesión nueva.'],
  PREDECESSOR_MISSING: ['no se encontró el rol de la sesión antigua', 'Revisa --from.'],
  ALREADY_INHERITED: ['la sesión antigua ya fue reemplazada por otra', 'El PE decide quién asume el rol.'],
  SUCCESSOR_HAS_ROLE: ['la sesión nueva ya tiene un rol', 'El PE decide quién asume el rol.'],
  TOO_MANY_SUBORDINATES: [`más de ${MAX_SUBS} subordinados`, 'Traspasa por partes o cierra antes las sesiones ociosas.'],
  USAGE: ['entrada no válida', ''],
  UNREADABLE: ['archivo de rol ilegible', ''],
  NO_WORKSPACE: ['no se encontró el workspace de AIPe', ''],
};
for (const k of Object.keys(ERR)) ERR[k].push(...(ERR_ES[k] || [ERR[k][0], ERR[k][2]]));

const TABLES = {
  en: {
    badId: '{field} missing or invalid',
    badRole: 'role must be manager, leader, worker or cortex',
    badTask: 'task invalid (letters, digits, _ . : -, up to 128)',
    badHandoff: 'handoff must be a path inside the workspace (relative, no ..)',
    cxSuper: 'a cortex needs --superior, a session whose role is leader or manager',
    cxConsult: 'a cortex needs --consult-id',
    consultOnly: '--consult-id is only for role cortex',
    badName: '{field} invalid',
    same: 'new and old session are the same',
    oldMissing: 'role of old session "{id}" not found',
    unreadable: 'unreadable role file {file}',
    unknownCmd: 'usage: role.mjs set|get|inherit|roster|context',
    unknownLive: 'liveness unknown (no liveSessionsCommand in {cfg}); showing all',
    noWorkspace: 'no AIPe workspace found (no .aipe/ directory; set AIPEX_WORKSPACE)',
    unknownFlag: 'unknown option --{field}',
    none: '(no roles registered)',
    ctxActive: 'AIPEx is active in this workspace: the skills operate-laws and leadership apply.',
    ctxId: 'This session id is {id}; pass it as --session {id} to aipex-role.',
    ctxFail: 'The role of this session could not be read; without a registered role the arrangement is A and the session reports to the PE.',
    ctxNoId: 'No session id was visible to the hook; aipex-role needs --session <id>.',
    ctxNoRole: 'This session has no registered role.',
    ctxOverride: 'Override {id}: {what} until {until} ({by}).',
    ctxByYou: 'set by you', ctxByAi: 'proposed by the AI',
    ctxRole: 'This session is {role}{front}{product}.',
    ctxFront: ' of front "{front}"',
    ctxProduct: ' (product "{product}")',
    ctxSup: 'Its superior is session {sup}, which receives its reports instead of the PE.',
    ctxSupDead: 'Superior {sup} is not live; the PE decides who replaces it.',
    ctxCortex: 'Role: cortex for {sup}. Read-only on code; one question; report at cortex/{id}/report.md.',
    ctxA: 'In arrangement A the session reports to the PE.',
    ctxHandoff: 'Handoff from {old} is incomplete: {n} steps open, next "{step}".',
    ctxMismatch: 'ROLE_MISMATCH: registered as {role}, but the Agentistics label lacks [ LEADER ]. Nothing was changed.',
    ctxOver: 'AIPEx context not injected: OVER_BUDGET, {actual} of {limit} characters (+{excess}). Run aipex-role get --session <id> to read the role.',
  },
  pt: {
    badId: '{field} ausente ou invalido',
    badRole: 'papel deve ser manager, leader, worker ou cortex',
    badTask: 'task invalida (letras, digitos, _ . : -, ate 128)',
    badHandoff: 'handoff deve ser um caminho dentro do workspace (relativo, sem ..)',
    cxSuper: 'um cortex precisa de --superior, sessao com papel leader ou manager',
    cxConsult: 'um cortex precisa de --consult-id',
    consultOnly: '--consult-id e so para o papel cortex',
    badName: '{field} invalido',
    same: 'sessao nova e antiga sao iguais',
    oldMissing: 'papel da sessao antiga "{id}" nao encontrado',
    unreadable: 'arquivo de papel ilegivel {file}',
    unknownCmd: 'uso: role.mjs set|get|inherit|roster|context',
    unknownLive: 'vivacidade desconhecida (sem liveSessionsCommand em {cfg}); mostrando tudo',
    noWorkspace: 'workspace do AIPe nao encontrado (sem pasta .aipe/; defina AIPEX_WORKSPACE)',
    unknownFlag: 'opcao desconhecida --{field}',
    none: '(nenhum papel registrado)',
    ctxActive: 'O AIPEx esta ativo neste workspace: valem as skills operate-laws e leadership.',
    ctxId: 'O id desta sessao e {id}; passe --session {id} ao aipex-role.',
    ctxFail: 'O papel desta sessao nao pode ser lido; sem papel registrado o arranjo e o A e a sessao responde ao PE.',
    ctxNoId: 'O gancho nao viu id de sessao; o aipex-role precisa de --session <id>.',
    ctxNoRole: 'Esta sessao nao tem papel registrado.',
    ctxOverride: 'Sobreposicao {id}: {what} ate {until} ({by}).',
    ctxByYou: 'definida por voce', ctxByAi: 'proposta pela IA',
    ctxRole: 'Esta sessao e {role}{front}{product}.',
    ctxFront: ' da frente "{front}"',
    ctxProduct: ' (produto "{product}")',
    ctxSup: 'O superior e a sessao {sup}, que recebe os relatos no lugar do PE.',
    ctxSupDead: 'O superior {sup} nao esta vivo; o PE decide quem o substitui.',
    ctxCortex: 'Papel: cortex de {sup}. Somente leitura no codigo; uma pergunta; relatorio em cortex/{id}/report.md.',
    ctxA: 'No arranjo A a sessao responde ao PE.',
    ctxHandoff: 'A passagem de {old} esta incompleta: {n} passos abertos, proximo "{step}".',
    ctxMismatch: 'ROLE_MISMATCH: registrada como {role}, mas o rotulo no Agentistics nao tem [ LÍDER ]. Nada foi alterado.',
    ctxOver: 'Contexto do AIPEx nao injetado: OVER_BUDGET, {actual} de {limit} caracteres (+{excess}). Rode aipex-role get --session <id> para ler o papel.',
  },
  es: {
    badId: '{field} ausente o no válido',
    badRole: 'el rol debe ser manager, leader, worker o cortex',
    badTask: 'task no válida (letras, dígitos, _ . : -, hasta 128)',
    badHandoff: 'handoff debe ser una ruta dentro del workspace (relativa, sin ..)',
    cxSuper: 'un cortex necesita --superior, una sesión con rol leader o manager',
    cxConsult: 'un cortex necesita --consult-id',
    consultOnly: '--consult-id es solo para el rol cortex',
    badName: '{field} no válido',
    same: 'la sesión nueva y la antigua son la misma',
    oldMissing: 'no se encontró el rol de la sesión antigua "{id}"',
    unreadable: 'archivo de rol ilegible {file}',
    unknownCmd: 'uso: role.mjs set|get|inherit|roster|context',
    unknownLive: 'vitalidad desconocida (sin liveSessionsCommand en {cfg}); mostrando todo',
    noWorkspace: 'no se encontró el workspace de AIPe (sin carpeta .aipe/; define AIPEX_WORKSPACE)',
    unknownFlag: 'opción desconocida --{field}',
    none: '(ningún rol registrado)',
    ctxActive: 'AIPEx está activo en este workspace: valen las skills operate-laws y leadership.',
    ctxId: 'El id de esta sesión es {id}; pásalo como --session {id} a aipex-role.',
    ctxFail: 'No se pudo leer el rol de esta sesión; sin rol registrado el arreglo es A y la sesión responde al PE.',
    ctxNoId: 'El hook no vio ningún id de sesión; aipex-role necesita --session <id>.',
    ctxNoRole: 'Esta sesión no tiene rol registrado.',
    ctxOverride: 'Sobrescritura {id}: {what} hasta {until} ({by}).',
    ctxByYou: 'definida por ti', ctxByAi: 'propuesta por la IA',
    ctxRole: 'Esta sesión es {role}{front}{product}.',
    ctxFront: ' del frente "{front}"',
    ctxProduct: ' (producto "{product}")',
    ctxSup: 'Su superior es la sesión {sup}, que recibe los reportes en lugar del PE.',
    ctxSupDead: 'El superior {sup} no está vivo; el PE decide quién lo reemplaza.',
    ctxCortex: 'Rol: cortex de {sup}. Solo lectura en el código; una pregunta; reporte en cortex/{id}/report.md.',
    ctxA: 'En el arreglo A la sesión responde al PE.',
    ctxHandoff: 'El traspaso de {old} está incompleto: {n} pasos abiertos, siguiente "{step}".',
    ctxMismatch: 'ROLE_MISMATCH: registrada como {role}, pero la etiqueta en Agentistics no tiene [ LÍDER ]. No se cambió nada.',
    ctxOver: 'Contexto de AIPEx no inyectado: OVER_BUDGET, {actual} de {limit} caracteres (+{excess}). Ejecuta aipex-role get --session <id> para leer el rol.',
  },
};
const T = makeT(TABLES);

class RoleError extends Error {
  constructor(msg, code = 2, errId = null) { super(msg); this.code = code; this.errId = errId; }
}

const rolesDir = (ws) => wsPath(ws, 'roles');

function checkId(v, field) {
  if (typeof v !== 'string' || !ID_RE.test(v)) throw new RoleError(T('badId', { field }), 2);
  return v;
}
function checkName(v, field) {
  if (typeof v !== 'string' || !v.trim() || !NAME_RE.test(v)) throw new RoleError(T('badName', { field }), 2);
  return v;
}

function readRecord(ws, id) {
  const f = path.join(rolesDir(ws), `${id}.json`);
  if (!fs.existsSync(f)) return null;
  try {
    const r = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!r || !ROLES.includes(r.role)) throw new Error('shape');
    return r;
  } catch {
    throw new RoleError(T('unreadable', { file: `${id}.json` }), 3);
  }
}
const writeRecord = (ws, r) => atomicWriteJson(path.join(rolesDir(ws), `${r.id}.json`), r, [ws]);

function allRecords(ws) {
  let names = [];
  try { names = fs.readdirSync(rolesDir(ws)).filter((n) => n.endsWith('.json')).sort(); } catch {}
  const out = [];
  for (const n of names) {
    const id = n.slice(0, -5);
    if (!ID_RE.test(id)) continue;
    try { const r = readRecord(ws, id); if (r) out.push(r); } catch {}
  }
  return out;
}

// Effective `agentistics.mode` (Spec 016/019), read once. A configuration that fails to load counts as "off":
// then no adapter binary is ever started.
let modeCache;
function adapterMode(ws) {
  if (modeCache === undefined) {
    try {
      const r = loadEffectiveConfig({ workspace: ws || null });
      modeCache = r.ok ? r.effective.agentistics.mode : 'off';
    } catch { modeCache = 'off'; }
  }
  return modeCache;
}

const userLiveCmd = () => {
  const cmd = readUserConfig().liveSessionsCommand;
  return Array.isArray(cmd) && cmd.length && cmd.every((x) => typeof x === 'string' && x) ? cmd : null;
};

// The Agentistics probe answer (019 §3.2), or null: only without a user liveSessionsCommand and with mode not "off".
let sessionsCache;
function agentopSessions(ws) {
  if (sessionsCache === undefined) {
    sessionsCache = !userLiveCmd() && adapterMode(ws) !== 'off' ? probeAgentop(process.env, { cwd: ws }) : null;
  }
  return sessionsCache;
}

// Detection probe for the roster (019 §3.1): "agentop answers", also when a user liveSessionsCommand decides liveness.
let detectCache;
function agentopAnswers(ws) {
  if (detectCache === undefined) detectCache = userLiveCmd() ? probeAgentop(process.env, { cwd: ws }) : agentopSessions(ws);
  return detectCache;
}

// Returns Set of live ids, or null when liveness is unknown.
// The command comes only from the user-level config, as an argv array, and runs without a shell.
// Without one, the read-only Agentistics probe answers when present (019 §3.2).
function liveIds(ws) {
  const cmd = userLiveCmd();
  if (!cmd) {
    const s = agentopSessions(ws);
    return s ? liveFromSessions(s) : null;
  }
  try {
    const out = execFileSync(cmd[0], cmd.slice(1), { cwd: ws, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    return new Set(out.split(/[\s,]+/).filter((x) => ID_RE.test(x)));
  } catch { return null; }
}

// Order: --session, AIPEX_SESSION_ID, env names listed in user config `sessionIdEnv`, hook stdin `session_id`,
// then AGENTOP_MANAGED_ID as the last fallback (unless agentistics.mode is "off", 019 §3.1), so phase-1 roles
// registered under the conversation id keep matching. `managed: false` stops before that fallback.
function sessionId(explicit, stdinJson, ws, { managed = true } = {}) {
  const e = process.env;
  if (explicit) return explicit;
  if (e.AIPEX_SESSION_ID) return e.AIPEX_SESSION_ID;
  const names = [].concat(readUserConfig().sessionIdEnv || []).filter((n) => typeof n === 'string' && n);
  for (const n of names) if (e[n]) return e[n];
  if (stdinJson && typeof stdinJson.session_id === 'string' && stdinJson.session_id) return stdinJson.session_id;
  if (managed && e.AGENTOP_MANAGED_ID && adapterMode(ws) !== 'off') return e.AGENTOP_MANAGED_ID;
  return '';
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new RoleError(T('unknownCmd'), 2);
    const eq = a.indexOf('=');
    const k = (eq > 0 ? a.slice(2, eq) : a.slice(2));
    if (!KNOWN.has(k)) throw new RoleError(T('unknownFlag', { field: k }), 2);
    if (FLAGS.has(k)) { o[k] = true; continue; }
    if (ADAPTER.has(k)) { // value optional
      if (eq < 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) i++;
      o.adapter = k;
      continue;
    }
    const v = eq > 0 ? a.slice(eq + 1) : argv[++i];
    if (v === undefined) throw new RoleError(T('badName', { field: k }), 2);
    o[k] = v;
  }
  return o;
}

function readStdinJson() {
  try {
    if (process.stdin.isTTY) return null;
    const t = fs.readFileSync(0, 'utf8').trim();
    return t ? JSON.parse(t) : null;
  } catch { return null; }
}

function needWorkspace() {
  const ws = findWorkspace();
  if (!ws) throw new RoleError(T('noWorkspace'), 3);
  return ws;
}

function checkHandoff(v, ws) {
  const bad = () => new RoleError(T('badHandoff'), 2);
  if (typeof v !== 'string' || !v || v.includes('\0') || v.startsWith('/') || v.startsWith('\\') || /^[A-Za-z]:/.test(v)) throw bad();
  if (v.split(/[\\/]/).includes('..')) throw bad();
  try { assertContained(path.resolve(ws, v), [ws]); } catch { throw bad(); }
  return v;
}

// Nay roster (019 §3.5): written only while the adapter is active (S1 or S2, mode not "off"); a failure never fails the command.
function updateNay(ws) {
  try {
    const mode = adapterMode(ws);
    if (mode === 'off') return;
    const det = detect({ mode, env: process.env, probe: () => agentopAnswers(ws) });
    if (!det.cli) return;
    writeNay({ ws, records: allRecords(ws), live: liveIds(ws), now: nowMs(undefined, process.env), lang: lang() });
  } catch { /* the roster is a convenience; the registry is the truth */ }
}

function cmdSet(o, ws) {
  const id = checkId(sessionId(o.session, null, ws), 'session');
  if (!ROLES.includes(o.role)) throw new RoleError(T('badRole'), 2);
  const rec = { id, role: o.role, product: o.product ? checkName(o.product, 'product') : '',
    front: o.front ? checkName(o.front, 'front') : '', superior: '' };
  if (o.superior) rec.superior = checkId(o.superior, 'superior');
  if (o.task !== undefined) {
    if (!TASK_RE.test(o.task)) throw new RoleError(T('badTask'), 2);
    rec.task = o.task;
  }
  if (o.handoff !== undefined) rec.handoffDoc = checkHandoff(o.handoff, ws);
  if (o.role === 'cortex') {
    const sup = rec.superior && readRecord(ws, rec.superior);
    if (!sup || !COORDINATORS.includes(sup.role)) throw new RoleError(T('cxSuper'), 2);
    if (o['consult-id'] === undefined) throw new RoleError(T('cxConsult'), 2);
    rec.consultId = checkId(o['consult-id'], 'consult-id');
  } else if (o['consult-id'] !== undefined) throw new RoleError(T('consultOnly'), 2);
  rec.since = new Date().toISOString();
  writeRecord(ws, rec);
  updateNay(ws);
}

function cmdGet(o, ws) {
  const id = checkId(sessionId(o.session, null, ws), 'session');
  const r = readRecord(ws, id);
  if (r) console.log(JSON.stringify(r, null, 2));
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Core inherit (018 §3.3): local state changes only, no step engine. Returns the envelope data and warnings.
function cmdInherit(o, ws) {
  if (o.adapter) throw new RoleError(T('unknownCmd'), 2, 'ADAPTER_ONLY');
  const next = checkId(sessionId(o.session, null, ws), 'session');
  const old = checkId(o.from, 'from');
  if (next === old) throw new RoleError(T('same'), 2, 'SAME_SESSION');
  const prev = readRecord(ws, old);
  if (!prev) throw new RoleError(T('oldMissing', { id: old }), 4, 'PREDECESSOR_MISSING');
  if (prev.replaced_by && prev.replaced_by !== next) throw new RoleError('already replaced', 5, 'ALREADY_INHERITED');
  const had = readRecord(ws, next);
  if (had && (!had.inherited || had.inherited.from !== old)) throw new RoleError('successor has a role', 5, 'SUCCESSOR_HAS_ROLE');
  const subs = allRecords(ws).filter((r) => (r.superior === old || r.superior === next) && r.id !== old && r.id !== next);
  if (subs.length > MAX_SUBS) throw new RoleError('too many subordinates', 11, 'TOO_MANY_SUBORDINATES');

  const now = new Date().toISOString();
  const rec = { id: next, role: prev.role, product: prev.product || '', front: prev.front || '',
    superior: prev.superior === next ? '' : (prev.superior || '') };
  if (prev.task) rec.task = prev.task;
  if (prev.handoffDoc) rec.handoffDoc = prev.handoffDoc;
  if (prev.consultId) rec.consultId = prev.consultId;
  rec.since = had ? had.since : now;
  rec.inherited = { ...(had && had.inherited), from: old };
  if (!rec.inherited.at) rec.inherited.at = now;
  const local = [];
  const created = !had || !same(had, { ...had, ...rec });
  if (created) writeRecord(ws, had ? { ...had, ...rec } : rec);
  local.push({ change: 'record.create', id: next, status: created ? 'applied' : 'unchanged' });
  const fresh = prev.replaced_by !== next;
  if (fresh) { prev.replaced_by = next; writeRecord(ws, prev); }
  local.push({ change: 'record.replacedBy', id: old, status: fresh ? 'applied' : 'unchanged' });
  for (const r of subs) {
    if (r.superior !== old) continue;
    r.superior = next;
    writeRecord(ws, r);
    local.push({ change: 'subordinate.superior', id: r.id, from: old, to: next, status: 'applied' });
  }
  updateNay(ws);
  const live = liveIds(ws);
  const warnings = [];
  if (rec.handoffDoc && !fs.existsSync(path.join(ws, rec.handoffDoc))) {
    warnings.push({ id: 'HANDOFF_DOC_MISSING', message: `handoff document not found: ${rec.handoffDoc}` });
  }
  const handoff = { from: old, to: next, role: rec.role, product: rec.product, front: rec.front, superior: rec.superior };
  if (rec.task) handoff.task = rec.task;
  if (rec.handoffDoc) handoff.handoffDoc = rec.handoffDoc;
  return {
    data: { handoff, local,
      subordinates: subs.map((r) => ({ id: r.id, role: r.role, live: live ? live.has(r.id) : null })),
      method: METHOD },
    warnings,
  };
}

function printEnvelope(command, { data = null, warnings = [], errors = [], needsApproval = null }) {
  process.stdout.write(JSON.stringify({ ok: !errors.length, command, schemaVersion: 1, data, warnings, errors, needsApproval }, null, 2) + '\n');
}

function envelopeError(e) {
  const id = e.errId || (e.code === 3 ? 'UNREADABLE' : e.code === 2 ? 'USAGE' : 'ERROR');
  const [en, pt, hEn, hPt, es, hEs] = ERR[id] || [e.message, e.message, '', '', e.message, ''];
  const hint = L(lang(), hEn, hPt, hEs);
  return { id, key: null, message_en: id === 'USAGE' ? e.message : en, message_pt: id === 'USAGE' ? e.message : pt, message_es: id === 'USAGE' ? e.message : es, hint };
}

function cmdRoster(o, ws) {
  const live = liveIds(ws);
  const rows = [['PRODUCT', 'FRONT', 'ROLE', 'SESSION', 'SUPERIOR', 'STATE']];
  for (const r of allRecords(ws)) {
    let state;
    if (r.replaced_by) state = `dead (replaced_by ${r.replaced_by})`;
    else if (!live) state = 'unknown';
    else state = live.has(r.id) ? 'live' : 'dead';
    if (!o.all && state.startsWith('dead')) continue;
    rows.push([r.product || '-', r.front || '-', r.role, r.id, r.superior || '-', state]);
  }
  if (!live) console.log(T('unknownLive', { cfg: userConfigDisplay }));
  if (rows.length === 1) console.log(T('none'));
  const w = rows[0].map((_, i) => Math.max(...rows.map((x) => x[i].length)));
  if (rows.length > 1) for (const x of rows) console.log(x.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd());
}

function buildContext(ws, id) {
  const lines = [T('ctxActive')];
  if (!ID_RE.test(id)) return [...lines, T('ctxNoId')];
  lines.push(T('ctxId', { id }));
  const r = readRecord(ws, id);
  if (!r) return [...lines, T('ctxNoRole')];
  if (r.role === 'cortex') return [...lines, T('ctxCortex', { sup: r.superior, id: r.consultId })];
  lines.push(T('ctxRole', {
    role: r.role,
    front: r.front ? T('ctxFront', { front: r.front }) : '',
    product: r.product ? T('ctxProduct', { product: r.product }) : '',
  }));
  if (r.superior) {
    lines.push(T('ctxSup', { sup: r.superior }));
    const live = liveIds(ws);
    if (live && !live.has(r.superior)) lines.push(T('ctxSupDead', { sup: r.superior }));
  } else lines.push(T('ctxA'));
  // 018 §3.8: only from steps the adapter engine recorded, and never with the adapter off.
  const open = adapterMode(ws) !== 'off' ? openSummary(r) : null;
  if (open) lines.push(T('ctxHandoff', { old: open.from, n: open.open, step: open.next }));
  // 019 §3.2: a coordinator whose native label lacks the leader tag gets one factual line; nothing is mutated.
  if (COORDINATORS.includes(r.role)) {
    const own = (agentopSessions(ws) || []).find((s) => s.id === id);
    if (own && typeof own.label === 'string' && !LEADER_TAG.test(own.label)) lines.push(T('ctxMismatch', { role: r.role }));
  }
  return lines;
}

function cmdContext(argv) {
  const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  let ws = null;
  try { ws = findWorkspace(); } catch {}
  if (!ws) return out({}); // not an AIPe workspace: stay silent
  let lines;
  try {
    const o = parseArgs(argv);
    const stdinJson = !sessionId(o.session, null, ws, { managed: false }) && o.stdin ? readStdinJson() : null;
    lines = buildContext(ws, sessionId(o.session, stdinJson, ws));
  } catch {
    lines = [T('ctxActive'), T('ctxFail')];
  }
  // 012 §5: one line per active override, with its end.
  try {
    const ovs = activeOverrides({ workspace: ws });
    for (const o of ovs.slice(0, 5)) {
      const what = [...Object.entries(o.set || {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`), ...Object.entries(o.freeze || {}).filter(([, v]) => v.length).map(([k, v]) => `freeze ${k} ${v.join(',')}`), ...(o.allow ? [`allow ${o.allow.target}`] : [])].join(', ');
      lines.push(T('ctxOverride', { id: o.id, what, until: new Date(o.expiresAt).toString().slice(0, 21), by: T(o.createdBy === 'ai' ? 'ctxByAi' : 'ctxByYou') }));
    }
    if (ovs.length > 5) lines.push(`+${ovs.length - 5} more (aipex config overrides)`); // N27: never let the list sink the context
  } catch {}
  // 013 §4: active adjustments (id + rule only) get min(1,000, 1,200 minus the envelope) characters.
  const envelope = lines.join('\n');
  const adj = loadAdjustments(ws, nowMs(undefined, process.env), Math.min(1000, MAX_CTX - envelope.length - 1), process.env);
  const { text, over } = fitContext(adj ? `${envelope}\n${adj}` : envelope, (o) => T('ctxOver', o));
  if (over) process.stderr.write(`aipex: OVER_BUDGET SessionStart additionalContext ${over.actual} > ${over.limit} (+${over.excess})\n`);
  out({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } });
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'context') { cmdContext(rest); return 0; }
  if (cmd === 'inherit') {
    try {
      const o = parseArgs(rest);
      let ws;
      try { ws = needWorkspace(); } catch (e) { throw new RoleError(e.message, 3, 'NO_WORKSPACE'); }
      const r = cmdInherit(o, ws);
      printEnvelope('role.inherit', r);
      return 0;
    } catch (e) {
      const re = e instanceof RoleError ? e : new RoleError(e.message, 1);
      console.error(`role: ${re.message}`);
      const err = envelopeError(re);
      const needs = re.code === 5 ? { id: err.id, summary: err.message_en, raisesSpend: false, raisesPermissiveness: false } : null;
      printEnvelope('role.inherit', { errors: [err], needsApproval: needs });
      return re.code;
    }
  }
  try {
    const o = parseArgs(rest);
    if (o.adapter) throw new RoleError(T('unknownFlag', { field: o.adapter }), 2);
    const ws = needWorkspace();
    const fn = { set: cmdSet, get: cmdGet, roster: cmdRoster }[cmd];
    if (!fn) throw new RoleError(T('unknownCmd'), 2);
    fn(o, ws);
    return 0;
  } catch (e) {
    console.error(`role: ${e.message}`);
    return e instanceof RoleError ? e.code : 1;
  }
}

process.exitCode = main(process.argv.slice(2));
