// Spec 046 F4 part 2: installs and removes the native hook items of one harness (Codex `.codex/hooks.json`, Gemini
// `.gemini/settings.json`) through the F2 ownership layer. Ownership is the stable id of each item in the manifest, never a word
// in the command text. AIPEx never turns trust on: after an install the person gets `trustNotice` with the manual step.
// Also here: the read-only status of those hooks for doctor and status (no network, no account, nothing is run).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { installJsonItem, removeJsonItem, jsonItemState, AdapterFileError } from './adapter-files.mjs';
import { ADAPTERS, firedLive } from './harness-adapters.mjs';
import { trustNotice } from './native-hook-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = { codex: 'codex-hooks.json', gemini: 'gemini-settings.fragment.json' };
export const HOOK_HARNESSES = Object.freeze(Object.keys(TEMPLATE));

const LINES = {
  en: {
    wrote: (h, n) => `${h}: ${n} native hook(s) written.`, removed: (h, n) => `${h}: ${n} native hook(s) removed.`, inPlace: (h) => `${h}: native hooks already in place.`,
    off: (h, why) => `${h}: native hooks are off (${why}); the instruction block carries the same rules.`,
    hooks: 'native hooks', live: 'installed, proven live', partLive: 'installed, session start proven live, shell guard not proven live', notLive: 'installed, not proven live',
  },
  pt: {
    wrote: (h, n) => `${h}: ${n} hook(s) nativo(s) gravado(s).`, removed: (h, n) => `${h}: ${n} hook(s) nativo(s) removido(s).`, inPlace: (h) => `${h}: os hooks nativos já estão no lugar.`,
    off: (h, why) => `${h}: os hooks nativos estão desligados (${why}); o bloco de instruções traz as mesmas regras.`,
    hooks: 'hooks nativos', live: 'instalados, provados ao vivo', partLive: 'instalados, início de sessão provado ao vivo, guarda do shell não provada ao vivo', notLive: 'instalados, não provados ao vivo',
  },
  es: {
    wrote: (h, n) => `${h}: ${n} hook(s) nativo(s) escrito(s).`, removed: (h, n) => `${h}: ${n} hook(s) nativo(s) eliminado(s).`, inPlace: (h) => `${h}: los hooks nativos ya están en su lugar.`,
    off: (h, why) => `${h}: los hooks nativos están apagados (${why}); el bloque de instrucciones lleva las mismas reglas.`,
    hooks: 'hooks nativos', live: 'instalados, probados en vivo', partLive: 'instalados, inicio de sesión probado en vivo, guarda del shell no probada en vivo', notLive: 'instalados, no probados en vivo',
  },
};
const text = (lang) => LINES[lang] || LINES.en;

/** The template items of `harness` with `{{RUNTIME}}` rendered to `runtime`. Throws only when a shipped file is missing (a broken install). */
export function hookItems(harness, runtime, root = ROOT) {
  const raw = fs.readFileSync(path.join(root, 'templates', TEMPLATE[harness]), 'utf8');
  return JSON.parse(raw.replaceAll('{{RUNTIME}}', () => runtime)).items;
}

/** The workspace-relative file of the harness's hooks, or null when the proof table does not make hooks native. */
export const hookFile = (harness) => ADAPTERS[harness]?.native?.hooks?.path || null;

/**
 * Applies (or removes) the hook items of one harness. A real run first makes a dry pass over every item, so a collision, an
 * edited item or a symlink refuses before the first byte is written. Returns the report lines (`trustNotice` last on an install).
 */
export function applyNativeHooks(ws, harness, { uninstall = false, dry = false, lang = 'en', runtime, root } = {}) {
  const rel = hookFile(harness);
  if (!HOOK_HARNESSES.includes(harness)) return { harness, changed: 0, lines: [] };
  const t = text(lang);
  if (!rel) return { harness, changed: 0, lines: uninstall ? [] : [t.off(harness, 'no native hooks proof')] };
  const items = hookItems(harness, runtime, root);
  const run = (o) => items.reduce((n, it) => n + ((uninstall ? removeJsonItem(ws, rel, { id: it.id }, { ...o, uninstall: true }) : installJsonItem(ws, rel, it, o)).changed ? 1 : 0), 0);
  const planned = run({ dryRun: true });
  if (dry) return { harness, changed: planned, lines: [] };
  const changed = run({});
  const lines = [];
  if (uninstall) { if (changed) lines.push(t.removed(harness, changed)); } else {
    lines.push(changed ? t.wrote(harness, changed) : t.inPlace(harness));
    lines.push(trustNotice(harness, lang));
    if (process.platform === 'win32') lines.push(WIN_NOTE[lang] || WIN_NOTE.en); // the command uses POSIX `${...}` expansion
  }
  return { harness, changed, lines };
}

const WIN_NOTE = {
  en: 'Windows: these hooks were not verified there; the command expects a POSIX shell.',
  pt: 'Windows: estes hooks não foram verificados nele; o comando espera um shell POSIX.',
  es: 'Windows: estos hooks no fueron verificados allí; el comando espera una shell POSIX.',
};

// ---- read-only status ---------------------------------------------------------------------------------------------------

export const ABSENT = Symbol('absent'), UNREADABLE = Symbol('unreadable');
/** Text of a regular file (a symlink to one counts: `stat` follows it); ABSENT only when nothing is there (ENOENT, not a dangling link); UNREADABLE for anything else (folder, FIFO, EACCES, dangling link): never opened blind, so a FIFO cannot hang the doctor. */
export const readText = (f) => {
  try {
    if (!fs.statSync(f).isFile()) return UNREADABLE;
    return fs.readFileSync(f, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') { try { fs.lstatSync(f); return UNREADABLE; } catch { return ABSENT; } }
    return UNREADABLE;
  }
};
const ancestors = (dir) => { const out = []; for (let d = path.resolve(dir); ; d = path.dirname(d)) { out.push(d); if (path.dirname(d) === d) return out; } };

/** Whether the harness trusts the workspace folder, from its own trust file under `home`: 'trusted', 'not-trusted' or 'unknown'. Reads one file; changes nothing. */
export function folderTrust(harness, ws, home) {
  if (!home) return 'unknown';
  if (harness === 'gemini') {
    // Gemini 0.65.0: with `security.folderTrust.enabled: false` in the user settings every folder counts as trusted (the default is on).
    const us = readText(path.join(home, '.gemini', 'settings.json'));
    if (typeof us === 'string') { try { if (JSON.parse(us)?.security?.folderTrust?.enabled === false) return 'trusted'; } catch { /* malformed: Gemini falls back to the default (on) */ } }
    const raw = readText(path.join(home, '.gemini', 'trustedFolders.json'));
    if (raw === UNREADABLE) return 'unknown';
    if (raw === ABSENT) return 'not-trusted';
    let map; try { map = JSON.parse(raw); } catch { return 'unknown'; }
    if (!map || typeof map !== 'object' || Array.isArray(map)) return 'unknown';
    // The closest matching rule decides: TRUST_FOLDER covers the folder, TRUST_PARENT its parent; anything else (DO_NOT_TRUST) does not.
    const hit = Object.keys(map).filter((k) => ancestors(ws).includes(path.resolve(map[k] === 'TRUST_PARENT' ? path.dirname(k) : k)) || ancestors(ws).includes(path.resolve(k))).sort((x, y) => y.length - x.length)[0];
    return hit && (map[hit] === 'TRUST_FOLDER' || map[hit] === 'TRUST_PARENT') ? 'trusted' : 'not-trusted';
  }
  const raw = readText(path.join(home, '.codex', 'config.toml'));
  if (raw === UNREADABLE) return 'unknown';
  if (raw === ABSENT) return 'not-trusted';
  const trusted = new Set();
  for (const m of raw.matchAll(/^\s*\[projects\.(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\]\s*\n((?:(?!\s*\[).*\n?)*)/gm)) {
    if (/^\s*trust_level\s*=\s*["']trusted["']/m.test(m[3])) trusted.add(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]); // a literal '…' key has no escapes (Windows paths)
  }
  return ancestors(ws).some((d) => trusted.has(d)) ? 'trusted' : 'not-trusted';
}

/** One entry per native hook harness whose hooks AIPEx installed in `ws`: `{ harness, trust, sessionStart, preTool }`; `sessionStart`/`preTool` are 'live' or 'not-proven'. Reads the ownership manifest, the hooks file and one trust file. */
export function hookStatus(ws, env = process.env) {
  const out = [];
  if (!ws) return out;
  const home = env.HOME || env.USERPROFILE || os.homedir();
  for (const harness of HOOK_HARNESSES) {
    const rel = hookFile(harness);
    let installed = false;
    try { installed = !!rel && hookItems(harness, '').every((it) => jsonItemState(ws, rel, it.id) === 'present'); } catch { installed = false; }
    if (!installed) continue;
    out.push({ harness, trust: folderTrust(harness, ws, home), sessionStart: firedLive(harness, 'sessionStart') ? 'live' : 'not-proven', preTool: firedLive(harness, 'preTool') ? 'live' : 'not-proven' });
  }
  return out;
}

const WORDS = {
  en: { trusted: 'folder trusted', 'not-trusted': 'folder not trusted', unknown: 'folder trust unknown', review: 'Codex still asks you to review each hook' },
  pt: { trusted: 'pasta confiável', 'not-trusted': 'pasta não confiável', unknown: 'confiança da pasta desconhecida', review: 'o Codex ainda pede que você revise cada hook' },
  es: { trusted: 'carpeta de confianza', 'not-trusted': 'carpeta sin confianza', unknown: 'confianza de la carpeta desconocida', review: 'Codex aún te pide revisar cada hook' },
};

/** One printable line per installed native hook harness (doctor and status), in one language. */
export function hookStatusLines(entries, lang = 'en') {
  const t = text(lang); const w = WORDS[lang] || WORDS.en;
  return entries.map((e) => `${e.harness}: ${t.hooks} ${e.sessionStart === 'live' && e.preTool === 'live' ? t.live : e.sessionStart === 'live' ? t.partLive : t.notLive}; ${w[e.trust]}${e.harness === 'codex' ? `; ${w.review}` : ''}.`);
}

export { AdapterFileError };
