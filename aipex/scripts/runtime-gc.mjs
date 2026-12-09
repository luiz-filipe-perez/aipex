#!/usr/bin/env node
// `aipex runtime gc` (Spec 025): dry-run by default garbage collection of old ~/.aipex/runtime/<version>/ folders.
import fs from 'node:fs';
import { LANGS, L, pick } from './lib/common-i18n.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { userDir, userPath, runtimeDir, legacyUserDir } from './lib/paths.mjs';
import { removeListed as defaultRemoveListed } from './lib/safe-fs.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import {
  readPins, writePins, withPinLock, realpathOrResolve, parseSemver, compareSemverDesc,
} from './lib/runtime-pins.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG_VERSION = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const T = {
  USAGE: [
    'usage: aipex runtime gc [--keep N] [--yes] [--forget <path>] [--forget-guard <version>] [--json] [--lang en|es|pt]',
    'uso: aipex runtime gc [--keep N] [--yes] [--forget <path>] [--forget-guard <version>] [--json] [--lang en|es|pt]',
  ],
  DRY_HEADER: [
    'Dry run: nothing will be removed (pass --yes to apply).',
    'Simulação: nada será removido (passe --yes para aplicar).',
  ],
  APPLY_HEADER: [
    'Applied runtime garbage collection:',
    'Coleta de lixo do runtime aplicada:',
  ],
  LAYOUT_OLD: [
    'User layout migration required. Run `aipex migrate --layer user` first.',
    'Migração do layout do usuário necessária. Rode `aipex migrate --layer user` antes.',
  ],
  PIN_FILE_CHANGED: [
    'Pin file changed during garbage collection; stopped.',
    'Arquivo de pins mudou durante a coleta; interrompido.',
  ],
  PIN_UNREADABLE: [
    'Cannot read runtime-pins.json.',
    'Não foi possível ler runtime-pins.json.',
  ],
  PIN_MALFORMED: [
    'runtime-pins.json is malformed.',
    'runtime-pins.json está malformado.',
  ],
  SCHEMA_NEWER: [
    'runtime-pins.json has a newer schema than this version supports.',
    'runtime-pins.json tem um schema mais novo do que esta versão suporta.',
  ],
};

const T_ES = {
  USAGE: 'uso: aipex runtime gc [--keep N] [--yes] [--forget <path>] [--forget-guard <version>] [--json] [--lang en|es|pt]',
  DRY_HEADER: 'Simulacro: no se eliminará nada (pasa --yes para aplicar).',
  APPLY_HEADER: 'Recolección de basura del runtime aplicada:',
  LAYOUT_OLD: 'Se necesita migrar la estructura del usuario. Ejecuta `aipex migrate --layer user` antes.',
  PIN_FILE_CHANGED: 'El archivo de pins cambió durante la recolección; interrumpido.',
  PIN_UNREADABLE: 'No se pudo leer runtime-pins.json.',
  PIN_MALFORMED: 'runtime-pins.json está mal formado.',
  SCHEMA_NEWER: 'runtime-pins.json tiene un schema más nuevo de lo que esta versión admite.',
};
for (const k of Object.keys(T)) T[k] = [T[k][0], T[k][1], T_ES[k] ?? T[k][0]];

export const I18N_TABLES = { T };

function msgOf(id, fallback) {
  const pair = T[id];
  return pair ? { message_en: pair[0], message_pt: pair[1], message_es: pair[2] } : { message_en: fallback, message_pt: fallback, message_es: fallback };
}

function isRealDir(p) {
  try {
    const st = fs.lstatSync(p);
    return !st.isSymbolicLink() && st.isDirectory();
  } catch {
    return false;
  }
}

function readRuntimeManifest(vDir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(vDir, 'manifest.json'), 'utf8'));
    if (!m || typeof m !== 'object' || !Array.isArray(m.files)) return null;
    if (m.files.some((f) => !f || typeof f.path !== 'string')) return null;
    return m;
  } catch {
    return null;
  }
}

function checkLayoutReady(env) {
  if (!fs.existsSync(legacyUserDir(env))) return;
  let layout = 0;
  try {
    const j = JSON.parse(fs.readFileSync(userPath(env, 'layout'), 'utf8'));
    if (j && Number.isInteger(j.layout)) layout = j.layout;
  } catch {}
  if (layout < 1) {
    const e = new Error('layout migration required');
    e.code = 8;
    e.id = 'LAYOUT_OLD';
    throw e;
  }
}

function applyForgetToData(data, forgetPaths, forgetGuards) {
  const forgotten = [];
  let changed = false;
  for (const rawPath of forgetPaths) {
    const target = realpathOrResolve(rawPath);
    for (const [v, list] of Object.entries(data.pins)) {
      const next = list.filter((p) => p !== target);
      if (next.length !== list.length) {
        data.pins[v] = next;
        changed = true;
        forgotten.push({ version: v, path: target, reason: 'FORGET_PIN' });
      }
    }
  }
  for (const v of forgetGuards) {
    if (data.guard.includes(v)) {
      data.guard = data.guard.filter((x) => x !== v);
      changed = true;
      forgotten.push({ version: v, reason: 'FORGET_GUARD' });
    }
  }
  return { changed, forgotten };
}

/** Pure-ish planner for `aipex runtime gc` (also used by `aipex doctor` for `RUNTIME_OLD`). */
export function planRuntimeGc({ env = process.env, runningVersion = PKG_VERSION(), keep = 2, forget = [], forgetGuard = [] } = {}) {
  checkLayoutReady(env);
  const { present, hash, data } = readPins(env);
  const { forgotten } = applyForgetToData(data, forget, forgetGuard);

  const uDir = userDir(env);
  const rBase = userPath(env, 'runtime');
  const baseSymlink = (fs.existsSync(uDir) && !isRealDir(uDir)) || (fs.existsSync(rBase) && !isRealDir(rBase));

  let versions = [];
  if (fs.existsSync(rBase)) {
    try {
      versions = fs.readdirSync(rBase).filter((n) => parseSemver(n) !== null).sort(compareSemverDesc);
    } catch {}
  }

  const kept = [];
  const skipped = [];
  const unknown = [];
  const stale = [];
  const removable = [];

  for (const v of versions) {
    if (baseSymlink) {
      skipped.push({ version: v, reason: 'SYMLINK_REFUSED' });
      continue;
    }
    if (v === runningVersion) {
      kept.push({ version: v, reason: 'RUNNING_VERSION' });
      continue;
    }
    if (!present || !Object.hasOwn(data.pins, v)) {
      unknown.push({ version: v, reason: 'UNKNOWN_VERSION' });
      continue;
    }
    const pinList = data.pins[v];
    if (pinList.length > 0) {
      for (const p of pinList) {
        if (!fs.existsSync(p)) stale.push({ version: v, path: p, reason: 'STALE_PIN' });
      }
      kept.push({ version: v, reason: 'PINNED' });
      continue;
    }
    if (data.guard.includes(v)) {
      kept.push({ version: v, reason: 'GUARD_LINE_PRINTED' });
      continue;
    }
    const vDir = runtimeDir(env, v);
    if (!isRealDir(vDir)) {
      skipped.push({ version: v, reason: 'SYMLINK_REFUSED' });
      continue;
    }
    if (!readRuntimeManifest(vDir)) {
      kept.push({ version: v, reason: 'RUNTIME_GC_NO_MANIFEST' });
      continue;
    }
    removable.push(v);
  }

  removable.sort(compareSemverDesc);
  const keepSet = new Set(removable.slice(0, keep));
  const candidates = [];
  for (const v of removable) {
    if (keepSet.has(v)) kept.push({ version: v, reason: 'KEEP_NEWEST' });
    else candidates.push({ version: v, reason: 'CANDIDATE' });
  }

  return { hash, candidates, kept, skipped, unknown, stale, forgotten };
}

/** Executes `aipex runtime gc` (dry-run unless `yes: true`). */
export function runRuntimeGc({
  env = process.env, runningVersion = PKG_VERSION(), keep = 2, yes = false,
  forget = [], forgetGuard = [], beforeRemove = null, removeListed = defaultRemoveListed,
} = {}) {
  if (!yes) {
    const plan = planRuntimeGc({ env, runningVersion, keep, forget, forgetGuard });
    return {
      dryRun: true,
      candidates: plan.candidates,
      removed: [],
      kept: plan.kept,
      skipped: plan.skipped,
      unknown: plan.unknown,
      stale: plan.stale,
      forgotten: plan.forgotten,
    };
  }

  let appliedForgotten = [];
  if (forget.length || forgetGuard.length) {
    checkLayoutReady(env);
    appliedForgotten = withPinLock(env, () => {
      const { data } = readPins(env);
      const res = applyForgetToData(data, forget, forgetGuard);
      if (res.changed) writePins(env, data);
      return res.forgotten;
    });
  }

  const plan = planRuntimeGc({ env, runningVersion, keep });
  const removed = [];
  const skipped = [...plan.skipped];

  for (const c of plan.candidates) {
    const v = c.version;
    if (beforeRemove) beforeRemove(v);
    withPinLock(env, () => {
      const cur = readPins(env);
      if (cur.hash !== plan.hash) {
        const e = new Error('pin file changed during gc');
        e.code = 9;
        e.id = 'PIN_FILE_CHANGED';
        e.data = {
          dryRun: false, candidates: plan.candidates, removed,
          kept: plan.kept, skipped, unknown: plan.unknown, stale: plan.stale, forgotten: appliedForgotten,
        };
        throw e;
      }
      const uDir = userDir(env);
      const rBase = userPath(env, 'runtime');
      const vDir = runtimeDir(env, v);
      if (!isRealDir(uDir) || !isRealDir(rBase) || !isRealDir(vDir)) {
        skipped.push({ version: v, reason: 'SYMLINK_REFUSED' });
        return;
      }
      const m = readRuntimeManifest(vDir);
      if (!m) {
        skipped.push({ version: v, reason: 'RUNTIME_GC_NO_MANIFEST' });
        return;
      }
      try {
        removeListed(vDir, [...m.files.map((f) => f.path), 'manifest.json'], vDir);
        if (fs.existsSync(vDir)) skipped.push({ version: v, reason: 'UNLISTED_FILES_REMAIN' });
        else removed.push({ version: v, reason: 'REMOVED' });
      } catch {
        skipped.push({ version: v, reason: 'REMOVE_FAILED' });
      }
    });
  }

  return {
    dryRun: false,
    candidates: plan.candidates,
    removed,
    kept: plan.kept,
    skipped,
    unknown: plan.unknown,
    stale: plan.stale,
    forgotten: appliedForgotten,
  };
}

function parseArgs(argv) {
  const o = { keep: 2, yes: false, forget: [], forgetGuard: [], json: false, lang: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes') o.yes = true;
    else if (a === '--json') o.json = true;
    else if (a === '--keep') {
      const raw = argv[++i];
      if (raw === undefined || !/^\d+$/.test(raw) || Number(raw) < 1) return null;
      o.keep = Number(raw);
    } else if (a === '--forget') {
      if (argv[i + 1] === undefined) return null;
      o.forget.push(argv[++i]);
    } else if (a === '--forget-guard') {
      if (argv[i + 1] === undefined) return null;
      o.forgetGuard.push(argv[++i]);
    } else if (a === '--lang' && LANGS.includes(argv[i + 1])) {
      o.lang = argv[++i];
    } else return null;
  }
  return o;
}

function formatHuman(data, lang) {
  const W = (en, pt, es) => L(lang, en, pt, es);
  const lines = [pick(data.dryRun ? T.DRY_HEADER : T.APPLY_HEADER, lang)];
  const list = (label, items, fmt = (x) => `${x.version} (${x.reason})`) => {
    lines.push(`${label}: ${items.length ? items.map(fmt).join(', ') : W('none', 'nenhum', 'ninguno')}`);
  };
  if (data.dryRun) list(W('Candidates', 'Candidatos', 'Candidatos'), data.candidates);
  else list(W('Removed', 'Removidos', 'Eliminados'), data.removed);
  list(W('Kept', 'Mantidos', 'Conservados'), data.kept);
  if (data.unknown.length) list(W('Unknown', 'Desconhecidos', 'Desconocidos'), data.unknown);
  if (data.stale.length) list(W('Stale pins', 'Pins obsoletos', 'Pins obsoletos'), data.stale, (x) => `${x.version} -> ${x.path}`);
  if (data.skipped.length) list(W('Skipped', 'Ignorados', 'Omitidos'), data.skipped);
  if (data.forgotten.length) list(W('Forgotten', 'Esquecidos', 'Olvidados'), data.forgotten, (x) => (x.path ? `${x.version} (${x.path})` : x.version));
  return lines;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, beforeRemove, runningVersion } = {}) {
  const o = parseArgs(argv);
  const lang = (o && o.lang) || envLang(env);
  const json = (o && o.json) || argv.includes('--json');
  const emit = (ok, data, errors) => log(JSON.stringify({ ok, command: 'runtime gc', schemaVersion: 1, data, warnings: [], errors, needsApproval: null }, null, 2));
  if (!o) {
    const e = { id: 'USAGE', ...msgOf('USAGE', T.USAGE[0]) };
    if (json) emit(false, null, [e]);
    else err(e[`message_${lang}`]);
    return 2;
  }
  try {
    const data = runRuntimeGc({
      env, runningVersion: runningVersion || PKG_VERSION(), keep: o.keep, yes: o.yes,
      forget: o.forget, forgetGuard: o.forgetGuard, beforeRemove,
    });
    if (o.json) emit(true, data, []);
    else for (const l of formatHuman(data, lang)) log(l);
    return 0;
  } catch (e) {
    const code = Number.isInteger(e && e.code) ? e.code : 1;
    const id = (e && e.id) || 'RUNTIME_GC_ERROR';
    const errObj = { id, ...msgOf(id, (e && e.message) || String(e)) };
    if (o.json) emit(false, (e && e.data) || null, [errObj]);
    else err(errObj[`message_${lang}`]);
    return code;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = cli(process.argv.slice(2));
}
