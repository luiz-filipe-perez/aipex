// Spec 032 §3: pure helpers for `aipex package` (no fs, env or clock): front matter, manifest, version and path
// rules, compat note, privacy search. Channels: gemini, cursor, copilot.
export const GEMINI_FIELDS = Object.freeze(['name', 'version', 'description', 'contextFileName']);
export const PLUGIN_FIELDS = Object.freeze(['name', 'version', 'description', 'author', 'license', 'repository', 'logo']);
// Front matter allowed per channel (020 §3.1, 032 §3.2-3.4). Claude-only `model`/`effort` are omitted, not guessed.
export const GEMINI_FM = Object.freeze(['name', 'description']);
export const CURSOR_FM = Object.freeze(['name', 'description']);
// `tools` is omitted for Copilot: the source holds Claude tool names and the Copilot mapping is **verify** (032 §6 step 1).
export const COPILOT_FM = Object.freeze(['name', 'description']);
export const CODEX_FM = Object.freeze(['name', 'description']);
export const CHANNEL_RULES = Object.freeze({
  gemini: {
    manifestPath: 'gemini-extension.json', fields: GEMINI_FIELDS, required: ['name', 'version', 'contextFileName'],
    fileFields: ['contextFileName'], fm: GEMINI_FM, agentRe: /^agents\/[^/]+\.md$/, contextPath: 'GEMINI.md'
  },
  cursor: {
    manifestPath: '.cursor-plugin/plugin.json', fields: PLUGIN_FIELDS, required: ['name', 'version'],
    fileFields: ['logo'], fm: CURSOR_FM, agentRe: /^agents\/[^/]+\.md$/, contextPath: 'rules/aipex.mdc'
  },
  // F8 (046): feature-gated (off by default, see package.mjs). Codex plugins are installed with `codex plugin`; hooks do not ship in a Codex plugin (plugin.hooks unsupported).
  codex: {
    manifestPath: '.codex-plugin/plugin.json', fields: PLUGIN_FIELDS, required: ['name', 'version'],
    fileFields: ['logo'], fm: CODEX_FM, agentRe: /^agents\/[^/]+\.md$/, contextPath: 'AGENTS.md'
  },
  copilot: {
    manifestPath: 'plugin.json', fields: PLUGIN_FIELDS, required: ['name', 'version'],
    fileFields: ['logo'], fm: COPILOT_FM, agentRe: /^agents\/[^/]+\.agent\.md$/, contextPath: 'copilot-instructions.md'
  },
});
const ICON = 'assets/icon.png';
const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n';
const PNG_CHUNKS = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'pHYs', 'bKGD', 'sBIT']);
/** Icon (latin1 text of the file) -> why it is refused, or null. Only pixel and colour chunks are allowed: no text, EXIF or profile can carry private data. */
const PNG_SIZES = { IHDR: [13], gAMA: [4], pHYs: [9], sRGB: [1], cHRM: [32], bKGD: [1, 2, 6], sBIT: [1, 2, 3, 4], IEND: [0] };
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (t, from, to) => { let c = 0xffffffff; for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ t.charCodeAt(i)) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** Icon (latin1 text of the file) -> why it is refused, or null. Only pixel and colour chunks are allowed, in shape: IHDR first, IEND last, fixed sizes for the small ones, a good CRC. No text, EXIF or profile can carry private data. */
export function pngProblem(t) {
  if (!t.startsWith(PNG_SIGNATURE)) return 'not a PNG';
  let i = 8; let first = true; let seenEnd = false;
  while (i < t.length) {
    if (seenEnd) return 'data after IEND';
    if (i + 12 > t.length) return 'truncated chunk';
    const len = ((t.charCodeAt(i) << 24) | (t.charCodeAt(i + 1) << 16) | (t.charCodeAt(i + 2) << 8) | t.charCodeAt(i + 3)) >>> 0;
    const type = t.slice(i + 4, i + 8);
    if (!PNG_CHUNKS.has(type)) return `chunk ${JSON.stringify(type)} is not allowed`;
    if (first !== (type === 'IHDR')) return first ? 'IHDR is not the first chunk' : 'a second IHDR';
    if (i + 12 + len > t.length) return 'truncated chunk';
    if (PNG_SIZES[type] && !PNG_SIZES[type].includes(len)) return `chunk ${type} has a wrong size`;
    if (type === 'PLTE' && (len % 3 || len > 768 || !len)) return 'chunk PLTE has a wrong size';
    const crc = ((t.charCodeAt(i + 8 + len) << 24) | (t.charCodeAt(i + 9 + len) << 16) | (t.charCodeAt(i + 10 + len) << 8) | t.charCodeAt(i + 11 + len)) >>> 0;
    if (crc !== crc32(t, i + 4, i + 8 + len)) return `chunk ${type} has a bad CRC`;
    first = false; i += 12 + len;
    if (type === 'IEND') seenEnd = true;
  }
  return seenEnd ? null : 'truncated or trailing data';
}
export const SIZE_MAX = 2 * 1024 * 1024;
export const CONTEXT_MAX_LINES = 40; // Spec 014 `block` cap, same as the installer block
export const DESC_MAX = 300;
export const DESC_TOTAL_MAX = 3000;

const FM_RE = /^---\n([\s\S]*?)\n---\n?/;

export function parseFrontMatter(text) {
  const m = FM_RE.exec(text);
  if (!m) return { keys: [], fields: {}, head: '', body: text };
  const fields = {}; const keys = [];
  for (const line of m[1].split('\n')) {
    const k = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (k) { keys.push(k[1]); fields[k[1]] = k[2].trim().replace(/^(['"])(.*)\1$/, '$2'); }
  }
  return { keys, fields, head: m[0], body: text.slice(m[0].length) };
}

/** Keeps only the `allowed` top-level keys (lines of dropped keys and their indented continuations go). */
export function filterFrontMatter(text, allowed) {
  const m = FM_RE.exec(text);
  if (!m) return text;
  const kept = []; let keep = false;
  for (const line of m[1].split('\n')) {
    const k = /^([A-Za-z][\w-]*):/.exec(line);
    if (k) keep = allowed.includes(k[1]);
    if (keep) kept.push(line);
  }
  return `---\n${kept.join('\n')}\n---\n${text.slice(m[0].length)}`;
}

/** Every channel reads front matter as YAML (Gemini is strict): an unquoted value holding ": " or " #" fails to load (seen live, 2026-11-26). Such values are re-emitted as JSON strings. */
export function quoteFrontMatterValues(text) {
  const m = FM_RE.exec(text);
  if (!m) return text;
  const src = m[1].split('\n'); const lines = [];
  for (let n = 0; n < src.length; n++) {
    const line = src[n];
    const k = /^([A-Za-z][\w-]*):\s+(.*)$/.exec(line);
    if (!k) { lines.push(line); continue; }
    if (IDENT_KEYS.includes(k[1])) {
      // QA-032-r3 N1: `>-`, `|` or a continuation line becomes one JSON string on one line, never broken YAML
      // blank lines inside the block (a `|` paragraph break) are skipped, never end it (QA r5 N1)
      const cont = []; const more = () => { let j = n + 1; while (j < src.length && !src[j].trim()) j++; return j < src.length && /^\s+\S/.test(src[j]) ? j : -1; };
      for (let j = more(); j > 0; j = more()) { cont.push(src[j].trim()); n = j; }
      if (!cont.length) { lines.push(quotedOk(k[2]) ? line : `${k[1]}: ${JSON.stringify(k[2])}`); continue; }
      // a quoted value broken over two lines: the outer quotes go, the one-line JSON string is the only emitted form
      const head = k[2].replace(/^[|>](?:[+-]?\d*|\d+[+-])$/, '');
      let joined = [head, ...cont].filter(Boolean).join(' ');
      if (/^["']/.test(k[2])) joined = joined.replace(/^(["'])([\s\S]*)\1$/, '$2'); // only a value that started quoted loses its outer quotes (QA r5 N1)
      lines.push(`${k[1]}: ${JSON.stringify(joined)}`); continue;
    }
    lines.push(/^["'[{|>]/.test(k[2]) || !yamlUnsafe(k[2]) ? line : `${k[1]}: ${JSON.stringify(k[2])}`);
  }
  return `---\n${lines.join('\n')}\n---\n${text.slice(m[0].length)}`;
}
// name and description are always emitted as a quoted string: no plain-scalar guessing (QA-032 r2 N1)
const IDENT_KEYS = ['name', 'description'];
const quotedOk = (v) => { try { return typeof JSON.parse(v) === 'string'; } catch { return /^'(?:[^']|'')*'$/.test(v); } };
const yamlUnsafe = (v) => /: |:$| #/.test(v);

export function geminiManifest(meta, compat) {
  const desc = [meta.description, compat].filter(Boolean).join(' ');
  return { name: meta.name, version: meta.version, description: desc, contextFileName: 'GEMINI.md' };
}

export function pluginManifest(meta, compat, { logo } = {}) {
  const desc = [meta.description, compat].filter(Boolean).join(' ');
  const m = { name: meta.name, version: meta.version, description: desc };
  if (meta.author) m.author = meta.author;
  if (meta.license) m.license = meta.license;
  if (meta.repository) m.repository = meta.repository;
  if (logo) m.logo = logo;
  return m;
}

/** Principle 2 / 3.6: one version. `manifest` is optional (checked on a built package). Problems name the field. */
export function versionProblems({ plugin, pkg, manifest }) {
  const out = [];
  if (typeof plugin !== 'string' || !plugin) return [{ field: '.claude-plugin/plugin.json version', detail: 'missing' }];
  if (pkg !== plugin) out.push({ field: 'package.json version', detail: `${pkg ?? 'missing'} differs from ${plugin}` });
  if (manifest !== undefined && manifest !== plugin) out.push({ field: 'manifest version', detail: `${manifest} differs from ${plugin}` });
  return out;
}

export function unsafePath(p) {
  if (typeof p !== 'string' || p === '') return true;
  if (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.includes('\\')) return true;
  return p.split('/').some((s) => s === '..');
}

/** 3.6: before the fork there is no UPSTREAM.md and the note says so; after it, the file and its compat line are required. */
export function compatNote(upstreamText, { postFork }) {
  if (upstreamText == null || upstreamText === '') {
    return postFork ? { error: true, detail: 'UPSTREAM.md is missing' } : { note: 'AIPe compat: none (pre-fork)' };
  }
  const m = /tested against AIPe\s+v?(\d+\.\d+\.\d+[\w.+-]*)/i.exec(upstreamText);
  if (m) return { note: `AIPe compat: ${m[1]}` };
  return postFork ? { error: true, detail: 'no "tested against AIPe x.y.z" line' } : { note: 'AIPe compat: none (pre-fork)' };
}

const PATTERNS = [
  [/\/home\/[A-Za-z0-9._-]+/, 'home path'],
  [/\/Users\/[A-Za-z0-9._-]+/, 'home path'],
  [/[A-Za-z]:\\{1,2}Users\\{1,2}/, 'home path'],
  [/[\w.+-]+@[\w-]+\.[\w.-]*[A-Za-z]/, 'email'],
  [/\\home\\[A-Za-z0-9._-]+/i, 'home path'],
  [/\\\\wsl[.$]/i, 'WSL path'],
  [/(^|[^\w.\/-])\/root\/[\w.-]/, 'home path'],
];

/**
 * Spec 029 §7.4 over a package. `files` maps path to text. Hits: home paths, emails, `deny` terms (case-insensitive),
 * and the author and repository values wherever they appear, except in the top-level `author` / `repository` field of
 * a JSON manifest (principle 6: those two fields only, by name).
 */
export function privacyFindings(files, { author, repository, deny = [] } = {}) {
  const out = []; const terms = [...deny, author, repository].filter((t) => typeof t === 'string' && t.trim()).map((t) => t.toLowerCase().trim().replace(/\s+/g, ' '));
  for (const [file, raw] of Object.entries(files)) {
    let text = raw;
    if (file.endsWith('.json')) {
      try { const o = JSON.parse(raw); if (o && typeof o === 'object') { delete o.author; delete o.repository; text = JSON.stringify(o); } } catch { /* scanned as text */ }
    }
    // QA-032-r3 N4: also look at the text with percent-escapes decoded once and spaces folded, and at the file name for terms
    // a stray `%` ("50%") must not switch decoding off for the whole file (QA r5 N2): decode only the valid escape runs
    const dec = text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (r) => { try { return decodeURIComponent(r); } catch { return r; } });
    for (const [re, label] of PATTERNS) if (re.test(text) || re.test(dec) || re.test(file)) out.push({ file, detail: label });
    const fold = (x) => x.toLowerCase().replace(/\s+/g, ' ');
    const hay = [fold(text), fold(dec), fold(file)];
    for (const t of terms) if (hay.some((h) => h.includes(t))) out.push({ file, detail: 'private term' });
  }
  return out;
}

/** Problems of a built package for `channel` read as `{ path: text }` plus symlink and size facts. */
export function checkPackageFiles(channel, { files, links = [], bytes = {} }, meta, { aipeSkills = [] } = {}) {
  const rule = CHANNEL_RULES[channel];
  if (!rule) return [{ code: 'PKG_ADAPTER_MISSING', channel }];
  const p = [];
  const add = (code, extra = {}) => p.push({ code, ...extra });
  const man = (() => { try { return JSON.parse(files[rule.manifestPath]); } catch { return null; } })();
  if (!man || typeof man !== 'object') add('PKG_MANIFEST', { file: rule.manifestPath, detail: 'missing or not valid JSON' });
  else {
    for (const k of Object.keys(man)) if (!rule.fields.includes(k)) add('PKG_MANIFEST', { file: rule.manifestPath, detail: `field ${k} is not recorded for this channel` });
    for (const k of rule.required) if (typeof man[k] !== 'string' || !man[k]) add('PKG_MANIFEST', { file: rule.manifestPath, detail: `${k} missing` });
    if (man.name !== meta.name) add('PKG_MANIFEST', { file: rule.manifestPath, detail: `name ${man.name} differs from ${meta.name}` });
    for (const v of versionProblems({ plugin: meta.version, pkg: meta.version, manifest: man.version })) add('PKG_VERSION', v);
    for (const k of rule.fileFields) {
      if (typeof man[k] === 'string') {
        if (unsafePath(man[k])) add('PKG_PATH_ESCAPE', { file: man[k] });
        else if (!(man[k] in files)) add('PKG_MISSING_FILE', { file: man[k] });
      }
    }
  }
  for (const l of links) add('PKG_PATH_ESCAPE', { file: l });
  let total = 0;
  for (const n of Object.values(bytes)) total += n;
  if (total > SIZE_MAX) add('PKG_SIZE', { detail: `${(total / 1048576).toFixed(1)} MB` });
  let descs = 0;
  for (const [f, text] of Object.entries(files)) {
    // the icon is the one allowed binary (3.7 item 6), read as latin1, and only if it really is a PNG
    if (f === ICON) { const why = pngProblem(text); if (why) add('PKG_ICON', { file: f, detail: why }); }
    else if (text.includes('\0')) add('PKG_BINARY', { file: f });
    const isAgent = rule.agentRe.test(f); const isSkill = /^skills\/[^/]+\/SKILL\.md$/.test(f);
    if (isAgent || isSkill) {
      const fm = parseFrontMatter(text);
      const extra = fm.keys.filter((k) => !rule.fm.includes(k));
      if (extra.length) add('PKG_FRONTMATTER', { file: f, detail: `field ${extra.join(', ')} not allowed` });
      let prevIdent = false;
      for (const l of fm.head.split('\n').slice(1, -2)) {
        if (!l.trim()) continue; // a blank line does not end a block scalar (QA r5 N1)
        if (prevIdent && /^\s+\S/.test(l)) { add('PKG_FRONTMATTER', { file: f, detail: 'name or description continues on another line (YAML)' }); continue; }
        prevIdent = IDENT_KEYS.includes(/^([A-Za-z][\w-]*):/.exec(l)?.[1]);
        const k = /^[A-Za-z][\w-]*:\s+(.*)$/.exec(l);
        const key = /^([A-Za-z][\w-]*):/.exec(l);
        if (k && key && IDENT_KEYS.includes(key[1]) && !quotedOk(k[1])) add('PKG_FRONTMATTER', { file: f, detail: `${key[1]} is not a quoted string (YAML)` });
        else if (k && key && !IDENT_KEYS.includes(key[1]) && !/^["'[{|>]/.test(k[1]) && yamlUnsafe(k[1])) add('PKG_FRONTMATTER', { file: f, detail: 'unquoted value that YAML cannot parse' });
      }
      for (const k of ['name', 'description']) if (!fm.fields[k]) add('PKG_FRONTMATTER', { file: f, detail: `field ${k} missing` });
      if (fm.fields.description) {
        descs += fm.fields.description.length;
        if (fm.fields.description.length > DESC_MAX) add('PKG_CONTEXT_BUDGET', { file: f, detail: `description ${fm.fields.description.length} over ${DESC_MAX}` });
      }
      if (isSkill && aipeSkills.includes(fm.fields.name)) add('PKG_COLLISION', { file: f, detail: fm.fields.name });
    }
  }
  if (descs > DESC_TOTAL_MAX) add('PKG_CONTEXT_BUDGET', { file: 'descriptions', detail: `combined ${descs} over ${DESC_TOTAL_MAX}` });
  const ctxName = (channel === 'gemini' && man && typeof man.contextFileName === 'string') ? man.contextFileName : rule.contextPath;
  if (typeof files[ctxName] === 'string') {
    const lines = files[ctxName].replace(/\n+$/, '').split('\n').length;
    if (lines > CONTEXT_MAX_LINES) add('PKG_CONTEXT_BUDGET', { file: ctxName, detail: `${lines} lines over ${CONTEXT_MAX_LINES}` });
  }
  return p;
}

export const checkGeminiFiles = (pkg, meta, opts) => checkPackageFiles('gemini', pkg, meta, opts);
