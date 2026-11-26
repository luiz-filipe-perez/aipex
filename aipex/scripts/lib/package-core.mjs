// Spec 032 §3: pure helpers for `aipex package` (no fs, env or clock): front matter, manifest, version and path
// rules, compat note, privacy search. The v1 channel is Gemini; Cursor and Copilot wait on Spec 031 (principle 8).
export const GEMINI_FIELDS = Object.freeze(['name', 'version', 'description', 'contextFileName']);
// Front matter a Gemini extension may carry on skills and agents. `tools` and `model` hold Claude-only values
// (tool and model names differ per harness, 020 §3.1) and `effort` is unknown to Gemini: all three are dropped, not guessed.
export const GEMINI_FM = Object.freeze(['name', 'description']);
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

/** Gemini parses front matter as strict YAML: an unquoted value holding ": " or " #" fails to load (seen live, 2026-11-26). Such values are re-emitted as JSON strings. */
export function quoteFrontMatterValues(text) {
  const m = FM_RE.exec(text);
  if (!m) return text;
  const lines = m[1].split('\n').map((line) => {
    const k = /^([A-Za-z][\w-]*):\s+(.*)$/.exec(line);
    if (!k || /^["'[{|>]/.test(k[2]) || !yamlUnsafe(k[2])) return line;
    return `${k[1]}: ${JSON.stringify(k[2])}`;
  });
  return `---\n${lines.join('\n')}\n---\n${text.slice(m[0].length)}`;
}
const yamlUnsafe = (v) => /: |:$| #/.test(v);

export function geminiManifest(meta, compat) {
  const desc = [meta.description, compat].filter(Boolean).join(' ');
  return { name: meta.name, version: meta.version, description: desc, contextFileName: 'GEMINI.md' };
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
  [/[A-Za-z]:\\Users\\/, 'home path'],
  [/[\w.+-]+@[\w-]+\.[\w.-]*[A-Za-z]/, 'email'],
];

/**
 * Spec 029 §7.4 over a package. `files` maps path to text. Hits: home paths, emails, `deny` terms (case-insensitive),
 * and the author and repository values wherever they appear, except in the top-level `author` / `repository` field of
 * a JSON manifest (principle 6: those two fields only, by name).
 */
export function privacyFindings(files, { author, repository, deny = [] } = {}) {
  const out = []; const terms = [...deny, author, repository].filter((t) => typeof t === 'string' && t.trim()).map((t) => t.toLowerCase());
  for (const [file, raw] of Object.entries(files)) {
    let text = raw;
    if (file.endsWith('.json')) {
      try { const o = JSON.parse(raw); if (o && typeof o === 'object') { delete o.author; delete o.repository; text = JSON.stringify(o); } } catch { /* scanned as text */ }
    }
    for (const [re, label] of PATTERNS) if (re.test(text)) out.push({ file, detail: label });
    const low = text.toLowerCase();
    for (const t of terms) if (low.includes(t)) out.push({ file, detail: 'private term' });
  }
  return out;
}

/** Problems of a built Gemini package read as `{ path: text }` plus the symlink and size facts (the shell gathers them). */
export function checkGeminiFiles({ files, links = [], bytes = {} }, meta, { aipeSkills = [] } = {}) {
  const p = [];
  const add = (code, extra = {}) => p.push({ code, ...extra });
  const man = (() => { try { return JSON.parse(files['gemini-extension.json']); } catch { return null; } })();
  if (!man || typeof man !== 'object') add('PKG_MANIFEST', { file: 'gemini-extension.json', detail: 'missing or not valid JSON' });
  else {
    for (const k of Object.keys(man)) if (!GEMINI_FIELDS.includes(k)) add('PKG_MANIFEST', { file: 'gemini-extension.json', detail: `field ${k} is not recorded for this channel` });
    for (const k of ['name', 'version', 'contextFileName']) if (typeof man[k] !== 'string' || !man[k]) add('PKG_MANIFEST', { file: 'gemini-extension.json', detail: `${k} missing` });
    if (man.name !== meta.name) add('PKG_MANIFEST', { file: 'gemini-extension.json', detail: `name ${man.name} differs from ${meta.name}` });
    for (const v of versionProblems({ plugin: meta.version, pkg: meta.version, manifest: man.version })) add('PKG_VERSION', v);
    if (typeof man.contextFileName === 'string') {
      if (unsafePath(man.contextFileName)) add('PKG_PATH_ESCAPE', { file: man.contextFileName });
      else if (!(man.contextFileName in files)) add('PKG_MISSING_FILE', { file: man.contextFileName });
    }
  }
  for (const l of links) add('PKG_PATH_ESCAPE', { file: l });
  let total = 0;
  for (const [f, n] of Object.entries(bytes)) { total += n; }
  if (total > SIZE_MAX) add('PKG_SIZE', { detail: `${(total / 1048576).toFixed(1)} MB` });
  let descs = 0;
  for (const [f, text] of Object.entries(files)) {
    if (text.includes('\0')) add('PKG_BINARY', { file: f });
    const isAgent = /^agents\/[^/]+\.md$/.test(f); const isSkill = /^skills\/[^/]+\/SKILL\.md$/.test(f);
    if (isAgent || isSkill) {
      const fm = parseFrontMatter(text);
      const extra = fm.keys.filter((k) => !GEMINI_FM.includes(k));
      if (extra.length) add('PKG_FRONTMATTER', { file: f, detail: `field ${extra.join(', ')} not allowed` });
      for (const l of fm.head.split('\n').slice(1, -2)) {
        const k = /^[A-Za-z][\w-]*:\s+(.*)$/.exec(l);
        if (k && !/^["'[{|>]/.test(k[1]) && yamlUnsafe(k[1])) add('PKG_FRONTMATTER', { file: f, detail: 'unquoted value that YAML cannot parse' });
      }
      for (const k of GEMINI_FM) if (!fm.fields[k]) add('PKG_FRONTMATTER', { file: f, detail: `field ${k} missing` });
      if (fm.fields.description) {
        descs += fm.fields.description.length;
        if (fm.fields.description.length > DESC_MAX) add('PKG_CONTEXT_BUDGET', { file: f, detail: `description ${fm.fields.description.length} over ${DESC_MAX}` });
      }
      if (isSkill && aipeSkills.includes(fm.fields.name)) add('PKG_COLLISION', { file: f, detail: fm.fields.name });
    }
  }
  if (descs > DESC_TOTAL_MAX) add('PKG_CONTEXT_BUDGET', { file: 'descriptions', detail: `combined ${descs} over ${DESC_TOTAL_MAX}` });
  const ctxName = man && typeof man.contextFileName === 'string' ? man.contextFileName : 'GEMINI.md';
  if (typeof files[ctxName] === 'string') {
    const lines = files[ctxName].replace(/\n+$/, '').split('\n').length;
    if (lines > CONTEXT_MAX_LINES) add('PKG_CONTEXT_BUDGET', { file: ctxName, detail: `${lines} lines over ${CONTEXT_MAX_LINES}` });
  }
  return p;
}
