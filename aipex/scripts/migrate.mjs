// aipex migrate: layout step 0 -> 1 (Spec 015 §4). Legacy state is copied, never moved; AIPe's files are never written.
import fs from 'node:fs';
import { LANGS, lang as envLang } from './lib/common-i18n.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { findWorkspace } from './lib/common-workspace.mjs';
import { aipeDir, aipeHomeDir, stateDir, userDir, wsPath, userPath, legacyWsDir, legacyUserDir } from './lib/paths.mjs';
import { SH_BEGIN, SH_END, upsertBlock } from './lib/blocks.mjs';
import { writeGuarded, removeGuarded, removeLegacyTree, checkLegacyTree, acquireLock } from './lib/safe-fs.mjs';

export const LAYOUT = 1;
/** Rows of 015 §3.1 marked "ignored" (015 §3.4). */
export const IGNORED = ['adjustments.local.md', 'roles/', 'router/', 'upstream/', 'nay/', 'reports/', 'cortex/', '.migrate/', '.migrate.lock', 'handoffs/*.lock'];
const FORBIDDEN_KEY = /account|command|secret|token|password|api_?key/i;
const USER_FILES = new Set(['accounts.json', 'policy.json', 'catalog.json', 'plans.json']);

const T = {
  en: {
    nothing: 'Nothing to do: layout {layout} already.',
    newer: 'SCHEMA_NEWER {file}: written by a newer AIPEx (layout {layout}). Update before migrating; nothing written.',
    invalid: 'LAYOUT_INVALID {file}: unreadable layout.json; nothing written.',
    locked: 'Another migration holds {file}; retry when it ends.',
    summary: 'Layout migration {id} ({layer}): {written} written, {skipped} unchanged, {conflicts} conflicts, {unmapped} unmapped.',
    conflict: 'MIGRATE_CONFLICT {rel}{key}: kept the target (source {sourceHash}, target {targetHash}).',
    rejected: '{code} {rel}: not copied.',
    unmapped: 'UNMAPPED {rel}: left in place.',
    moved: 'User-only keys moved to the user config: {keys}.',
    dry: '[dry-run] {kind} {tree}:{rel}',
    summaryDry: 'Layout migration (dry run) ({layer}): would write {written}, {skipped} unchanged, {conflicts} conflicts, {unmapped} unmapped.',
    noRun: 'No migration {id} found.',
    rolledBack: 'Migration {id} ({layer}) already rolled back; nothing to do.',
    rollback: 'Rolled back migration {id} ({layer}).',
    kept: 'kept {rel}: edited after the migration.',
    needYes: 'Removing legacy folders needs --yes in the same command; nothing removed.',
    notMigrated: 'No finished migration for {layer}; run aipex migrate first.',
    refuse: 'Legacy folder {dir} kept: {why}.',
    removed: 'removed {dir}',
    noWorkspace: 'no AIPe workspace found (no .aipe/ here; use --workspace)',
    usage: 'usage: aipex migrate [--workspace <dir>] [--dry-run] [--layer workspace|user] [--rollback <id>] [--remove-legacy --yes] [--lang en|es|pt]',
  },
  pt: {
    nothing: 'Nada a fazer: layout {layout} ja aplicado.',
    newer: 'SCHEMA_NEWER {file}: escrito por um AIPEx mais novo (layout {layout}). Atualize antes de migrar; nada gravado.',
    invalid: 'LAYOUT_INVALID {file}: layout.json ilegivel; nada gravado.',
    locked: 'Outra migracao segura {file}; tente de novo quando ela terminar.',
    summary: 'Migracao de layout {id} ({layer}): {written} gravados, {skipped} sem mudanca, {conflicts} conflitos, {unmapped} nao mapeados.',
    conflict: 'MIGRATE_CONFLICT {rel}{key}: destino mantido (origem {sourceHash}, destino {targetHash}).',
    rejected: '{code} {rel}: nao copiado.',
    unmapped: 'UNMAPPED {rel}: deixado no lugar.',
    moved: 'Chaves so de usuario movidas para a config de usuario: {keys}.',
    dry: '[simulacao] {kind} {tree}:{rel}',
    summaryDry: 'Simulacao da migracao de layout ({layer}): gravaria {written}, {skipped} sem mudanca, {conflicts} conflitos, {unmapped} nao mapeados.',
    noRun: 'Migracao {id} nao encontrada.',
    rolledBack: 'Migracao {id} ({layer}) ja desfeita; nada a fazer.',
    rollback: 'Migracao {id} ({layer}) desfeita.',
    kept: 'mantido {rel}: editado depois da migracao.',
    needYes: 'Remover pastas legadas exige --yes no mesmo comando; nada removido.',
    notMigrated: 'Nenhuma migracao concluida para {layer}; rode aipex migrate antes.',
    refuse: 'Pasta legada {dir} mantida: {why}.',
    removed: 'removido {dir}',
    noWorkspace: 'workspace do AIPe nao encontrado (sem .aipe/ aqui; use --workspace)',
    usage: 'uso: aipex migrate [--workspace <dir>] [--dry-run] [--layer workspace|user] [--rollback <id>] [--remove-legacy --yes] [--lang en|es|pt]',
  },
  es: {
    nothing: 'Nada que hacer: la estructura {layout} ya está aplicada.',
    newer: 'SCHEMA_NEWER {file}: la escribió un AIPEx más nuevo (estructura {layout}). Actualiza antes de migrar; no se escribió nada.',
    invalid: 'LAYOUT_INVALID {file}: layout.json ilegible; no se escribió nada.',
    locked: 'Otra migración tiene {file}; inténtalo de nuevo cuando termine.',
    summary: 'Migración de estructura {id} ({layer}): {written}, {skipped} sin cambios, {conflicts} conflictos, {unmapped} sin mapear.',
    conflict: 'MIGRATE_CONFLICT {rel}{key}: se conservó el destino (origen {sourceHash}, destino {targetHash}).',
    rejected: '{code} {rel}: no se copió.',
    unmapped: 'UNMAPPED {rel}: se dejó en su lugar.',
    moved: 'Claves solo de usuario movidas a la config de usuario: {keys}.',
    dry: '[simulacro] {kind} {tree}:{rel}',
    summaryDry: 'Simulacro de migración de estructura ({layer}): escribiría {written}, {skipped} sin cambios, {conflicts} conflictos, {unmapped} sin mapear.',
    noRun: 'No se encontró la migración {id}.',
    rolledBack: 'La migración {id} ({layer}) ya se deshizo; nada que hacer.',
    rollback: 'Migración {id} ({layer}) deshecha.',
    kept: 'conservado {rel}: editado después de la migración.',
    needYes: 'Eliminar carpetas heredadas exige --yes en el mismo comando; no se eliminó nada.',
    notMigrated: 'No hay una migración terminada para {layer}; ejecuta aipex migrate antes.',
    refuse: 'Carpeta heredada {dir} conservada: {why}.',
    removed: 'eliminado {dir}',
    noWorkspace: 'no se encontró el workspace de AIPe (sin .aipe/ aquí; usa --workspace)',
    usage: 'uso: aipex migrate [--workspace <dir>] [--dry-run] [--layer workspace|user] [--rollback <id>] [--remove-legacy --yes] [--lang en|es|pt]',
  },
};
export const I18N_TABLES = { T };
const tr = (lang, key, vars = {}) => (T[lang] || T.en)[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

export class MigrateError extends Error {
  constructor(m, code) { super(m); this.code = code; }
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const rd = (f) => { try { return fs.readFileSync(f); } catch { return null; } };
const parse = (b) => { try { return JSON.parse(String(b)); } catch { return undefined; } };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const posix = (p) => p.split(path.sep).join('/');
const jsonBuf = (o) => Buffer.from(JSON.stringify(o, null, 2) + '\n');

const writeAtomic = (T, file, buf) => writeGuarded(file, buf, T.roots);

/**
 * The legacy tree, never through a link (015 §4.2.1): `lstat` at every depth, the root included. `files` are regular
 * files with the identity lstat saw; `odd` lists every symlink (or junction) and every other non-folder, never followed.
 */
function walk(dir) {
  const files = [];
  const odd = [];
  let top;
  try { top = fs.lstatSync(dir); } catch { return { files, odd }; }
  if (!top.isDirectory()) { odd.push({ rel: '.', code: top.isSymbolicLink() ? 'SYMLINK' : 'NOT_A_FILE' }); return { files, odd }; }
  const go = (d) => {
    let names;
    try { names = fs.readdirSync(d).sort(); } catch { return; }
    for (const n of names) {
      const p = path.join(d, n);
      const rel = posix(path.relative(dir, p));
      let st;
      try { st = fs.lstatSync(p); } catch { continue; }
      if (st.isSymbolicLink()) odd.push({ rel, code: 'SYMLINK' });
      else if (st.isDirectory()) go(p);
      else if (st.isFile()) files.push({ rel, dev: st.dev, ino: st.ino });
      else odd.push({ rel, code: 'NOT_A_FILE' });
    }
  };
  go(dir);
  return { files, odd };
}

/**
 * Reads one file the walk listed, or null when it is no longer that file: opened without following a final link
 * (O_NOFOLLOW where the platform has it) and kept only when the open file is the inode the walk saw.
 */
function readLegacy(dir, f) {
  let fd;
  try { fd = fs.openSync(path.join(dir, f.rel), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); } catch { return null; }
  try {
    const st = fs.fstatSync(fd);
    return st.isFile() && st.dev === f.dev && st.ino === f.ino ? fs.readFileSync(fd) : null;
  } finally { fs.closeSync(fd); }
}

/** Every file of the legacy tree with its bytes; links and anything changed since the walk become `rejected` rows. */
function sourcesOf(dir, tree, out) {
  const { files, odd } = walk(dir);
  for (const o of odd) out.rejected.push({ code: o.code, tree, rel: o.rel });
  const read = [];
  for (const f of files) {
    const buf = readLegacy(dir, f);
    if (buf === null) out.rejected.push({ code: 'NOT_A_FILE', tree, rel: f.rel });
    else read.push({ r: f.rel, buf });
  }
  return { read, any: files.length + odd.length > 0 };
}

function treesOf(ws, env) {
  const user = { name: 'user', root: userDir(env), p: (n) => userPath(env, n), legacy: legacyUserDir(env), legacyRoot: aipeHomeDir(env), runs: userPath(env, 'migrations') };
  const workspace = ws && fs.existsSync(aipeDir(ws))
    ? { name: 'workspace', root: stateDir(ws), p: (n) => wsPath(ws, n), legacy: legacyWsDir(ws), legacyRoot: aipeDir(ws), runs: wsPath(ws, 'migrate') }
    : null;
  // The only roots this command may write in: the workspace state tree (when present) and the user tree.
  const roots = [workspace && workspace.root, user.root].filter(Boolean);
  user.roots = roots;
  if (workspace) workspace.roots = roots;
  return { workspace, user, roots };
}

/** Layout of a tree: 0 when layout.json is absent, -1 when unreadable. */
export function layoutOf(file) {
  const b = rd(file);
  if (b === null) return 0;
  const j = parse(b);
  return isObj(j) && Number.isInteger(j.layout) ? j.layout : -1;
}

/** For slice 1+ write commands: exit 8 on layout 0, SCHEMA_NEWER (3) above 1. */
export function requireLayout1(layoutFile) {
  const l = layoutOf(layoutFile);
  if (l === LAYOUT) return;
  if (l > LAYOUT) throw new MigrateError(`SCHEMA_NEWER ${layoutFile}`, 3);
  throw new MigrateError('layout 0: run `aipex migrate` first', 8);
}

// ---- planning (015 §4.2) ----
function planner(T) {
  const out = { actions: [], skipped: [], conflicts: [], unmapped: [], rejected: [], sources: [], movedKeys: [] };
  const rel = (tree, target) => posix(path.relative(T[tree].root, target));
  const pending = new Map(); // target -> content already planned in this run (two sources may merge into one file)
  const current = (target) => (pending.has(target) ? pending.get(target) : rd(target));
  const push = (kind, tree, target, content, source, before) => {
    const a = { kind, tree, target, rel: rel(tree, target), source, before, content };
    if (before && before.equals(content)) return out.skipped.push(a);
    const i = out.actions.findIndex((x) => x.target === target);
    if (i >= 0) { a.before = out.actions[i].before; out.actions.splice(i, 1); }
    out.actions.push(a);
    pending.set(target, content);
  };
  const conflict = (tree, target, source, src, dst, key) =>
    out.conflicts.push({ code: 'MIGRATE_CONFLICT', tree, rel: rel(tree, target), source, key, sourceHash: sha(src), targetHash: sha(dst) });
  return {
    out,
    copy(tree, target, content, source) {
      const before = current(target);
      if (before && !before.equals(content)) return conflict(tree, target, source, content, before);
      push('copy', tree, target, content, source, before);
    },
    merge(tree, target, add, source) {
      if (!Object.keys(add).length) return;
      const before = current(target);
      const cur = before ? parse(before) : {};
      if (!isObj(cur)) return conflict(tree, target, source, jsonBuf(add), before);
      const next = { ...cur };
      let added = 0;
      for (const [k, v] of Object.entries(add)) {
        if (!(k in next)) { next[k] = v; added++; } else if (JSON.stringify(next[k]) !== JSON.stringify(v)) {
          conflict(tree, target, source, Buffer.from(JSON.stringify(v)), Buffer.from(JSON.stringify(next[k])), k);
        }
      }
      if (added) push('merge', tree, target, jsonBuf(next), source, before);
    },
    append(tree, target, src, source) {
      const before = current(target);
      const base = before ? String(before) : '';
      const seen = new Set(base.split('\n').filter(Boolean).map((l) => sha(l)));
      const fresh = [];
      for (const l of String(src).split('\n').filter(Boolean)) if (!seen.has(sha(l))) { seen.add(sha(l)); fresh.push(l); }
      if (!fresh.length) return;
      const head = base && !base.endsWith('\n') ? base + '\n' : base;
      push('append', tree, target, Buffer.from(head + fresh.join('\n') + '\n'), source, before);
    },
    block(tree, target) {
      const before = current(target);
      const next = upsertBlock(before ? String(before) : '', SH_BEGIN, SH_END, IGNORED.join('\n'));
      push('block', tree, target, Buffer.from(next), null, before);
    },
    stamp(tree, target, at, legacy) {
      push('stamp', tree, target, jsonBuf({ schema: 'aipex/layout/1', layout: LAYOUT, migratedAt: at, from: legacy ? [0, 'legacy'] : [0] }), null, current(target));
    },
  };
}

const hasForbiddenKey = (v) => isObj(v) ? Object.entries(v).some(([k, x]) => FORBIDDEN_KEY.test(k) || hasForbiddenKey(x))
  : Array.isArray(v) ? v.some(hasForbiddenKey) : false;
const wsKey = (k, v) => k === 'pairs' || k.startsWith('_') || (k === 'agentistics' && isObj(v) && v.mode === 'off');

function planWorkspace(T, at) {
  const P = planner(T);
  const { out } = P;
  const W = T.workspace;
  const U = T.user;
  const src = sourcesOf(W.legacy, 'workspace', out);
  for (const { r, buf } of src.read) {
    out.sources.push({ tree: 'workspace', rel: r, hash: sha(buf) });
    const j = r.endsWith('.json') ? parse(buf) : undefined;
    const reject = (code) => out.rejected.push({ code, tree: 'workspace', rel: r });
    if (r === 'config.json') {
      if (!isObj(j)) { reject('INVALID_JSON'); continue; }
      const ws = {};
      const user = {};
      for (const [k, v] of Object.entries(j)) (wsKey(k, v) ? ws : user)[k] = v;
      P.merge('workspace', W.p('config'), ws, r);
      P.merge('user', U.p('config'), user, r);
      out.movedKeys.push(...Object.keys(user));
    } else if (/^roles\/[^/]+\.json$/.test(r)) {
      if (j === undefined) reject('INVALID_JSON'); else P.copy('workspace', path.join(W.p('roles'), path.basename(r)), buf, r);
    } else if (r === 'router/policy.json') {
      if (!isObj(j)) reject('INVALID_JSON'); else if (hasForbiddenKey(j)) reject('POLICY_REJECTED'); else P.copy('workspace', W.p('policy'), buf, r);
    } else if (r === 'router/catalog.json') {
      if (j === undefined) reject('INVALID_JSON'); else P.copy('user', U.p('catalog'), buf, r);
    } else if (r === 'router/limits.json') {
      if (!isObj(j)) reject('INVALID_JSON'); else P.copy('user', U.p('limits'), jsonBuf({ ...j, stale: true }), r);
    } else if (r === 'router/ledger.jsonl') {
      P.append('workspace', W.p('ledger'), buf, r);
    } else if (r.startsWith('nay/')) {
      P.copy('workspace', path.join(W.p('nay'), r.slice(4)), buf, r);
    } else out.unmapped.push({ tree: 'workspace', rel: r });
  }
  P.block('workspace', W.p('gitignore'));
  P.stamp('workspace', W.p('layout'), at, src.any);
  return out;
}

function planUser(T, at) {
  const P = planner(T);
  const { out } = P;
  const U = T.user;
  const src = sourcesOf(U.legacy, 'user', out);
  for (const { r, buf } of src.read) {
    out.sources.push({ tree: 'user', rel: r, hash: sha(buf) });
    if (r === 'config.json') {
      const j = parse(buf);
      if (!isObj(j)) out.rejected.push({ code: 'INVALID_JSON', tree: 'user', rel: r });
      else P.merge('user', U.p('config'), j, r);
    } else if (USER_FILES.has(r) || /^presets\/[^/]+\.json$/.test(r)) {
      P.copy('user', path.join(U.root, r), buf, r);
    } else out.unmapped.push({ tree: 'user', rel: r });
  }
  P.stamp('user', U.p('layout'), at, src.any);
  return out;
}

// ---- execution (015 §4.3) ----
// The migrate lock (§4.3 step 1): the shared protocol of `acquireLock` in safe-fs.mjs. A lock whose process is gone
// (a crash) is broken, tied to the instance seen, so the rerun finishes the job; a live one exits 9 at once.
function lock(tree, lang) {
  const f = tree.p('lock');
  const release = acquireLock(f, tree.roots, { tries: 2, waitMs: 0 });
  if (!release) throw new MigrateError(tr(lang, 'locked', { file: f }), 9);
  return release;
}

function journal(tree, entry) {
  writeGuarded(tree.p('journal'), JSON.stringify(entry) + '\n', tree.roots, { append: true });
}

const entry = (id, n, at, a, why, from, to) => ({
  schema: 'aipex/journal/1', id: `${id}-${n}`, at, layer: a.tree, key: a.rel, from, to,
  actor: { kind: 'migration', label: 'cli' }, why, via: 'cli', approvedBy: 'none-needed',
  raisesSpend: false, raisesPermissiveness: false, expiresAt: null, revertOf: null,
});

const newId = () => `m-${new Date().toISOString().replace(/[-:.]/g, '')}-${crypto.randomBytes(2).toString('hex')}`;

function apply(layer, T, out, id, at) {
  const run = path.join(T[layer].runs, id);
  const crashAfter = Number(process.env.AIPEX_TEST_CRASH_AFTER) || 0;
  for (const a of out.actions) if (a.before) writeAtomic(T, path.join(run, 'before', a.tree, a.rel), a.before);
  let n = 0;
  for (const a of out.actions) {
    n++;
    const why = `layout 0->1 ${id}: ${a.kind}${a.source ? ` from ${a.source}` : ''}`;
    journal(T[a.tree], entry(id, n, at, a, why, a.before ? sha(a.before) : null, sha(a.content)));
    writeAtomic(T, a.target, a.content);
    if (n === crashAfter) process.exit(70); // test hook: a crash between steps 4 and 6
  }
  const report = {
    schema: 'aipex/migrate-report/1', id, layer, at,
    actions: out.actions.map((a) => ({ kind: a.kind, tree: a.tree, rel: a.rel, source: a.source, created: !a.before,
      before: a.before ? sha(a.before) : null, after: sha(a.content) })),
    skipped: out.skipped.map((a) => ({ tree: a.tree, rel: a.rel, source: a.source })),
    conflicts: out.conflicts, rejected: out.rejected, unmapped: out.unmapped, sources: out.sources,
    movedKeys: out.movedKeys, rolledBack: null,
  };
  writeAtomic(T, path.join(run, "report.json"), jsonBuf(report));
}

function summarize(layer, out, id, lang, log) {
  const es = lang === 'es';
  const dry = id === null;
  log(tr(lang, dry ? 'summaryDry' : 'summary', { id, layer: es && layer === 'user' ? 'usuario' : layer, written: es && !dry ? `${out.actions.length} ${out.actions.length === 1 ? 'escrito' : 'escritos'}` : out.actions.length, skipped: out.skipped.length,
    conflicts: out.conflicts.length + out.rejected.length, unmapped: out.unmapped.length }));
  for (const c of out.conflicts) log(tr(lang, 'conflict', { ...c, key: c.key ? ` ${es ? 'clave' : 'key'} ${c.key}` : '' }));
  for (const r of out.rejected) log(tr(lang, 'rejected', r));
  for (const u of out.unmapped) log(tr(lang, 'unmapped', u));
  if (out.movedKeys.length) log(tr(lang, 'moved', { keys: out.movedKeys.join(', ') }));
}

function locked(T, layers, lang, fn) {
  const names = layers.includes('workspace') ? [...new Set([...layers, 'user'])] : layers;
  const release = [];
  try {
    for (const n of names) if (T[n]) release.push(lock(T[n], lang));
    return fn();
  } finally {
    for (const r of release) r();
  }
}

/** Runs step 0 -> 1 on the workspace tree (when `.aipe/` exists), then the user tree. Returns the exit code. */
export function migrateLayers({ ws, env = process.env, layers = ['workspace', 'user'], dry = false, lang = 'en', log = console.log }) {
  const T = treesOf(ws, env);
  const todo = layers.filter((l) => T[l]);
  for (const l of todo) {
    const file = T[l].p('layout');
    const v = layoutOf(file);
    if (v > LAYOUT) { log(tr(lang, 'newer', { file, layout: v })); return 3; }
    if (v < 0) { log(tr(lang, 'invalid', { file })); return 3; }
  }
  const pending = todo.filter((l) => layoutOf(T[l].p('layout')) < LAYOUT);
  if (!pending.length) { log(tr(lang, 'nothing', { layout: LAYOUT })); return 0; }
  const id = newId();
  const at = new Date().toISOString();
  if (dry) {
    for (const l of pending) {
      const out = l === 'workspace' ? planWorkspace(T, at) : planUser(T, at);
      for (const a of out.actions) log(tr(lang, 'dry', lang === 'es' ? { ...a, kind: { stamp: 'marca', copy: 'copia', merge: 'fusión', move: 'mover' }[a.kind] || a.kind } : a));
      summarize(l, out, null, lang, log);
    }
    return 0;
  }
  try {
    return locked(T, pending, lang, () => {
      let code = 0;
      for (const l of pending) {
        const out = l === 'workspace' ? planWorkspace(T, at) : planUser(T, at);
        apply(l, T, out, id, at);
        summarize(l, out, id, lang, log);
        if (out.conflicts.length || out.rejected.length) code = 3;
      }
      return code;
    });
  } catch (e) {
    if (!(e instanceof MigrateError)) throw e;
    log(e.message);
    return e.code;
  }
}

// ---- rollback (015 §4.4) ----
export function rollback({ ws, env = process.env, id, lang = 'en', log = console.log }) {
  const T = treesOf(ws, env);
  const found = ['user', 'workspace'].filter((l) => T[l] && /^m-[\w-]+$/.test(id || '') && fs.existsSync(path.join(T[l].runs, id, 'report.json')));
  if (!found.length) { log(tr(lang, 'noRun', { id })); return 2; }
  try {
    return locked(T, found, lang, () => {
      for (const l of found) {
        const file = path.join(T[l].runs, id, 'report.json');
        const rep = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (rep.rolledBack) { log(tr(lang, 'rolledBack', { id, layer: l })); continue; }
        const at = new Date().toISOString();
        const kept = [];
        const order = [...rep.actions.filter((a) => a.kind !== 'stamp').reverse(), ...rep.actions.filter((a) => a.kind === 'stamp')];
        let n = 0;
        for (const a of order) {
          const target = path.join(T[a.tree].root, a.rel);
          const cur = rd(target);
          if (cur === null && a.created) continue;
          if (cur === null || sha(cur) !== a.after) { kept.push(a.rel); log(tr(lang, 'kept', a)); continue; }
          const e = entry(`${id}-undo`, ++n, at, a, `rollback ${id}`, a.after, a.created ? null : a.before);
          journal(T[a.tree], { ...e, revertOf: `${id}` });
          if (a.created) removeGuarded(target, T.roots);
          else writeAtomic(T, target, fs.readFileSync(path.join(T[l].runs, id, 'before', a.tree, a.rel)));
        }
        writeAtomic(T, file, jsonBuf({ ...rep, rolledBack: { at, kept } }));
        log(tr(lang, 'rollback', { id, layer: l }));
      }
      return 0;
    });
  } catch (e) {
    if (!(e instanceof MigrateError)) throw e;
    log(e.message);
    return e.code;
  }
}

// ---- removing legacy folders, the one exception (015 §4.6) ----
function latestReport(tree) {
  for (const id of (fs.existsSync(tree.runs) ? fs.readdirSync(tree.runs) : []).sort().reverse()) {
    const rep = parse(rd(path.join(tree.runs, id, 'report.json')) || '');
    if (isObj(rep) && !rep.rolledBack) return rep;
  }
  return null;
}

export function removeLegacy({ ws, env = process.env, yes = false, lang = 'en', log = console.log }) {
  if (!yes) { log(tr(lang, 'needYes')); return 5; }
  const T = treesOf(ws, env);
  const dirs = [];
  for (const l of ['workspace', 'user']) {
    const t = T[l];
    if (!t || !fs.existsSync(t.legacy)) continue;
    try { checkLegacyTree(t.legacy, t.legacyRoot); } catch (e) { log(tr(lang, 'refuse', { dir: t.legacy, why: e.message })); return 3; }
    const rep = latestReport(t);
    if (!rep) { log(tr(lang, 'notMigrated', { layer: l })); return 8; }
    let why = '';
    if (rep.conflicts.length || rep.rejected.length) why = 'MIGRATE_CONFLICT';
    else if (rep.unmapped.length) why = 'UNMAPPED';
    else {
      const { files, odd } = walk(t.legacy);
      if (odd.length) why = `${odd[0].rel}: ${odd[0].code}`;
      for (const f of why ? [] : files) {
        const s = rep.sources.find((x) => x.tree === l && x.rel === f.rel);
        const buf = readLegacy(t.legacy, f);
        if (!s || buf === null || s.hash !== sha(buf)) { why = `${f.rel} changed since the migration`; break; }
      }
    }
    if (why) { log(tr(lang, 'refuse', { dir: t.legacy, why })); return 3; }
    dirs.push(t);
  }
  // The exact legacy folders, built by paths.mjs and contained again right before removal.
  for (const t of dirs) { removeLegacyTree(t.legacy, t.legacyRoot); log(tr(lang, 'removed', { dir: t.legacy })); }
  return 0;
}

/** CLI: `aipex migrate ...` (dispatched by install.mjs). Returns the exit code. */
export function cli(argv, { env = process.env, cwd = process.cwd(), log = console.log, err = console.error } = {}) {
  const o = { layers: ['workspace', 'user'], dry: false, yes: false, removeLegacy: false };
  let lang = envLang(env);
  const li = argv.indexOf('--lang');
  if (li >= 0 && LANGS.includes(argv[li + 1])) lang = argv[li + 1];
  const usage = () => { err(tr(lang, 'usage')); return 2; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined || v.startsWith('--')) throw new MigrateError('', 2); return v; };
    try {
      if (a === '--dry-run') o.dry = true;
      else if (a === '--yes') o.yes = true;
      else if (a === '--remove-legacy') o.removeLegacy = true;
      else if (a === '--workspace') o.ws = path.resolve(cwd, val());
      else if (a === '--rollback') o.rollback = val();
      else if (a === '--lang') { if (!LANGS.includes(val())) return usage(); }
      else if (a === '--layer') { const v = val(); if (v !== 'workspace' && v !== 'user') return usage(); o.layers = [v]; }
      else return usage();
    } catch { return usage(); }
  }
  const ws = o.ws ? (fs.existsSync(aipeDir(o.ws)) ? o.ws : null) : findWorkspace(env, cwd);
  if (!ws && o.layers.includes('workspace') && o.layers.length === 1) { err(tr(lang, 'noWorkspace')); return 3; }
  const args = { ws, env, lang, log };
  if (o.rollback) return rollback({ ...args, id: o.rollback });
  if (o.removeLegacy) return removeLegacy({ ...args, yes: o.yes });
  return migrateLayers({ ...args, layers: o.layers, dry: o.dry });
}
