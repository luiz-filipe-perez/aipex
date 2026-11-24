#!/usr/bin/env node
// Role registry: who is manager / leader / worker in this workspace.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeT } from './lib/common-i18n.mjs';
import { findWorkspace, readUserConfig, atomicWriteJson } from './lib/common-workspace.mjs';
import { wsPath, userConfigDisplay } from './lib/paths.mjs';
import { fitContext } from './lib/context-budget.mjs';

const ROLES = ['manager', 'leader', 'worker'];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_RE = /^[\p{L}\p{N} ._-]{1,40}$/u;
const KNOWN = new Set(['session', 'role', 'product', 'front', 'superior', 'from', 'all', 'stdin']);
const FLAGS = new Set(['all', 'stdin']);

const T = makeT({
  en: {
    badId: '{field} missing or invalid',
    badRole: 'role must be manager, leader or worker',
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
    ctxRole: 'This session is {role}{front}{product}.',
    ctxFront: ' of front "{front}"',
    ctxProduct: ' (product "{product}")',
    ctxSup: 'Its superior is session {sup}, which receives its reports instead of the PE.',
    ctxSupDead: 'Superior {sup} is not live; the PE decides who replaces it.',
    ctxA: 'In arrangement A the session reports to the PE.',
    ctxOver: 'AIPEx context not injected: OVER_BUDGET, {actual} of {limit} characters (+{excess}). Run aipex-role get --session <id> to read the role.',
  },
  pt: {
    badId: '{field} ausente ou invalido',
    badRole: 'papel deve ser manager, leader ou worker',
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
    ctxRole: 'Esta sessao e {role}{front}{product}.',
    ctxFront: ' da frente "{front}"',
    ctxProduct: ' (produto "{product}")',
    ctxSup: 'O superior e a sessao {sup}, que recebe os relatos no lugar do PE.',
    ctxSupDead: 'O superior {sup} nao esta vivo; o PE decide quem o substitui.',
    ctxA: 'No arranjo A a sessao responde ao PE.',
    ctxOver: 'Contexto do AIPEx nao injetado: OVER_BUDGET, {actual} de {limit} caracteres (+{excess}). Rode aipex-role get --session <id> para ler o papel.',
  },
});

class RoleError extends Error {
  constructor(msg, code = 2) { super(msg); this.code = code; }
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

// Returns Set of live ids, or null when liveness is unknown.
// The command comes only from the user-level config, as an argv array, and runs without a shell.
function liveIds(ws) {
  const cmd = readUserConfig().liveSessionsCommand;
  if (!Array.isArray(cmd) || !cmd.length || !cmd.every((x) => typeof x === 'string' && x)) return null;
  try {
    const out = execFileSync(cmd[0], cmd.slice(1), { cwd: ws, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    return new Set(out.split(/[\s,]+/).filter((x) => ID_RE.test(x)));
  } catch { return null; }
}

// Order: --session, AIPEX_SESSION_ID, env names listed in user config `sessionIdEnv`, hook stdin `session_id`.
function sessionId(explicit, stdinJson) {
  const e = process.env;
  if (explicit) return explicit;
  if (e.AIPEX_SESSION_ID) return e.AIPEX_SESSION_ID;
  const names = [].concat(readUserConfig().sessionIdEnv || []).filter((n) => typeof n === 'string' && n);
  for (const n of names) if (e[n]) return e[n];
  return (stdinJson && typeof stdinJson.session_id === 'string' && stdinJson.session_id) || '';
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

function cmdSet(o, ws) {
  const id = checkId(sessionId(o.session), 'session');
  if (!ROLES.includes(o.role)) throw new RoleError(T('badRole'), 2);
  const rec = { id, role: o.role, product: o.product ? checkName(o.product, 'product') : '',
    front: o.front ? checkName(o.front, 'front') : '', superior: '', since: new Date().toISOString() };
  if (o.superior) rec.superior = checkId(o.superior, 'superior');
  writeRecord(ws, rec);
}

function cmdGet(o, ws) {
  const id = checkId(sessionId(o.session), 'session');
  const r = readRecord(ws, id);
  if (r) console.log(JSON.stringify(r, null, 2));
}

function cmdInherit(o, ws) {
  const next = checkId(sessionId(o.session), 'session');
  const old = checkId(o.from, 'from');
  if (next === old) throw new RoleError(T('same'), 2);
  const prev = readRecord(ws, old);
  if (!prev) throw new RoleError(T('oldMissing', { id: old }), 4);
  const now = new Date().toISOString();
  writeRecord(ws, { id: next, role: prev.role, product: prev.product || '', front: prev.front || '',
    superior: prev.superior === next ? '' : (prev.superior || ''), since: now });
  prev.replaced_by = next;
  writeRecord(ws, prev);
  for (const r of allRecords(ws)) {
    if (r.superior === old && r.id !== old) { r.superior = next; writeRecord(ws, r); }
  }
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
    const stdinJson = !sessionId(o.session, null) && o.stdin ? readStdinJson() : null;
    lines = buildContext(ws, sessionId(o.session, stdinJson));
  } catch {
    lines = [T('ctxActive'), T('ctxFail')];
  }
  const { text, over } = fitContext(lines.join('\n'), (o) => T('ctxOver', o));
  if (over) process.stderr.write(`aipex: OVER_BUDGET SessionStart additionalContext ${over.actual} > ${over.limit} (+${over.excess})\n`);
  out({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } });
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'context') { cmdContext(rest); return 0; }
  try {
    const o = parseArgs(rest);
    const ws = needWorkspace();
    const fn = { set: cmdSet, get: cmdGet, inherit: cmdInherit, roster: cmdRoster }[cmd];
    if (!fn) throw new RoleError(T('unknownCmd'), 2);
    fn(o, ws);
    return 0;
  } catch (e) {
    console.error(`role: ${e.message}`);
    return e instanceof RoleError ? e.code : 1;
  }
}

process.exitCode = main(process.argv.slice(2));
