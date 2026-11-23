#!/usr/bin/env node
// Role registry: who is manager / leader / worker in this workspace.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { makeT } from './lib/common-i18n.mjs';
import { findWorkspace, atomicWriteJson } from './lib/common-workspace.mjs';

const ROLES = ['manager', 'leader', 'worker'];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_RE = /^[\p{L}\p{N} ._-]{1,40}$/u;
const MAX_CTX = 10000;
const LAWS = 'Mod laws: load skills operate-laws and leadership before operating.';

const T = makeT({
  en: {
    badId: '{field} missing or invalid',
    badRole: 'role must be manager, leader or worker',
    badName: '{field} invalid',
    same: 'new and old session are the same',
    oldMissing: 'role of old session "{id}" not found',
    unreadable: 'unreadable role file {file}',
    unknownCmd: 'usage: role.mjs set|get|inherit|roster|context',
    unknownLive: 'liveness unknown (no liveSessionsCommand in .aipe/mod/config.json); showing all',
    none: '(no roles registered)',
    ctxFail: 'Role of this session could not be read; assume arrangement A: report to the PE.',
    ctxNoId: 'No session id available; assume arrangement A: report to the PE.',
    ctxNoRole: 'This session has no registered role.',
    ctxRole: 'This session is {role}{front}{product}.',
    ctxFront: ' of front "{front}"',
    ctxProduct: ' (product "{product}")',
    ctxSup: 'Superior: session {sup}; report to it, not to the PE.',
    ctxSupDead: 'Warning: superior {sup} is not live; ask the PE who replaces it.',
    ctxA: 'Arrangement A: report to the PE.',
  },
  pt: {
    badId: '{field} ausente ou invalido',
    badRole: 'papel deve ser manager, leader ou worker',
    badName: '{field} invalido',
    same: 'sessao nova e antiga sao iguais',
    oldMissing: 'papel da sessao antiga "{id}" nao encontrado',
    unreadable: 'arquivo de papel ilegivel {file}',
    unknownCmd: 'uso: role.mjs set|get|inherit|roster|context',
    unknownLive: 'vivacidade desconhecida (sem liveSessionsCommand em .aipe/mod/config.json); mostrando tudo',
    none: '(nenhum papel registrado)',
    ctxFail: 'O papel desta sessao nao pode ser lido; assuma o arranjo A: responda ao PE.',
    ctxNoId: 'Sem id de sessao; assuma o arranjo A: responda ao PE.',
    ctxNoRole: 'Esta sessao nao tem papel registrado.',
    ctxRole: 'Esta sessao e {role}{front}{product}.',
    ctxFront: ' da frente "{front}"',
    ctxProduct: ' (produto "{product}")',
    ctxSup: 'Superior: sessao {sup}; responda a ela, nao ao PE.',
    ctxSupDead: 'Aviso: o superior {sup} nao esta vivo; pergunte ao PE quem o substitui.',
    ctxA: 'Arranjo A: responda ao PE.',
  },
});

class RoleError extends Error {
  constructor(msg, code = 2) { super(msg); this.code = code; }
}

const rolesDir = (ws) => path.join(ws, '.aipe', 'mod', 'roles');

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
const writeRecord = (ws, r) => atomicWriteJson(path.join(rolesDir(ws), `${r.id}.json`), r);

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
function liveIds(ws) {
  let cmd;
  try {
    cmd = JSON.parse(fs.readFileSync(path.join(ws, '.aipe', 'mod', 'config.json'), 'utf8')).liveSessionsCommand;
  } catch { return null; }
  if (!cmd || typeof cmd !== 'string') return null;
  try {
    const out = execSync(cmd, { cwd: ws, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    return new Set(out.split(/[\s,]+/).filter((x) => ID_RE.test(x)));
  } catch { return null; }
}

function sessionId(explicit, stdinJson) {
  const e = process.env;
  const v = explicit || e.AIPE_MOD_SESSION_ID || e.AGENTOP_MANAGED_ID || e.CLAUDE_SESSION_ID || (stdinJson && stdinJson.session_id) || '';
  return v;
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new RoleError(T('unknownCmd'), 2);
    const eq = a.indexOf('=');
    const k = (eq > 0 ? a.slice(2, eq) : a.slice(2));
    if (k === 'all') { o.all = true; continue; }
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
  if (!live) console.log(T('unknownLive'));
  if (rows.length === 1) console.log(T('none'));
  const w = rows[0].map((_, i) => Math.max(...rows.map((x) => x[i].length)));
  if (rows.length > 1) for (const x of rows) console.log(x.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd());
}

function buildContext(ws, stdinJson) {
  const id = sessionId('', stdinJson);
  if (!ID_RE.test(id)) return [T('ctxNoId')];
  const r = readRecord(ws, id);
  if (!r) return [T('ctxNoRole')];
  const lines = [T('ctxRole', {
    role: r.role,
    front: r.front ? T('ctxFront', { front: r.front }) : '',
    product: r.product ? T('ctxProduct', { product: r.product }) : '',
  })];
  if (r.superior) {
    lines.push(T('ctxSup', { sup: r.superior }));
    const live = liveIds(ws);
    if (live && !live.has(r.superior)) lines.push(T('ctxSupDead', { sup: r.superior }));
  } else lines.push(T('ctxA'));
  return lines;
}

function cmdContext() {
  let lines;
  try {
    const ws = findWorkspace();
    const stdinJson = sessionId('', null) ? null : readStdinJson();
    lines = buildContext(ws, stdinJson);
  } catch {
    lines = [T('ctxFail')];
  }
  lines.push(LAWS);
  const text = lines.join('\n').slice(0, MAX_CTX);
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }) + '\n');
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'context') { cmdContext(); return 0; }
  try {
    const o = parseArgs(rest);
    const ws = findWorkspace();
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
