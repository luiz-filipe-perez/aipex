// Spec 046 F2: small, fail-closed writers for native adapter fragments.
// They deliberately know no harness path: callers supply an owned JSON group,
// TOML table, or Markdown block and retain the surrounding user file verbatim.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const TEXT = {
  en: { unsafe: "AIPEx refuses an unsafe adapter file.", malformed: "AIPEx refuses malformed adapter configuration.", conflict: "AIPEx refuses to overwrite user-owned adapter configuration." },
  pt: { unsafe: "O AIPEx recusa um arquivo de adaptador inseguro.", malformed: "O AIPEx recusa a configuração de adaptador malformada.", conflict: "O AIPEx recusa sobrescrever a configuração de adaptador do usuário." },
  es: { unsafe: "AIPEx rechaza un archivo de adaptador inseguro.", malformed: "AIPEx rechaza la configuración de adaptador malformada.", conflict: "AIPEx rechaza sobrescribir la configuración de adaptador del usuario." },
};

export class AdapterFileError extends Error {
  constructor(kind, detail = "") {
    const messages = Object.fromEntries(Object.entries(TEXT).map(([lang, table]) => [lang, `${table[kind] || table.malformed}${detail ? ` ${detail}` : ""}`]));
    super(messages.en); this.name = "AdapterFileError"; this.messages = messages;
  }
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ownName = (name) => typeof name === "string" && /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(name) && name.split(".").includes("aipex");
const tableName = (name) => typeof name === "string" && /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(name) && name.split(".").includes("aipex");
const blockName = (name) => typeof name === "string" && /^aipex(?:[-_][A-Za-z0-9_-]+)?$/.test(name);
const marker = (kind, name, edge) => `<!-- aipex:${edge} ${kind} ${name} -->`;
const tomlMarker = (name, edge) => `# aipex:${edge} table ${name}`;
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function checkedSource(source) {
  if (source === undefined) return;
  if (typeof source !== "string" || path.isAbsolute(source)) throw new AdapterFileError("unsafe");
  try { if (fs.lstatSync(source).isSymbolicLink()) throw new AdapterFileError("unsafe"); } catch (e) { if (e instanceof AdapterFileError) throw e; }
}

function checkedTarget(file, source) {
  checkedSource(source);
  if (typeof file !== "string" || !path.isAbsolute(file)) throw new AdapterFileError("unsafe");
  try { if (fs.lstatSync(file).isSymbolicLink()) throw new AdapterFileError("unsafe"); } catch (e) { if (e instanceof AdapterFileError) throw e; }
}

function readText(file, source) {
  checkedTarget(file, source);
  try { return fs.readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return ""; throw e; }
}

function writeText(file, text, { dryRun = false, source } = {}) {
  checkedTarget(file, source);
  if (dryRun) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.aipex-${crypto.randomUUID()}.tmp`);
  try { fs.writeFileSync(temp, text, { mode: 0o600 }); fs.renameSync(temp, file); } finally { try { fs.unlinkSync(temp); } catch { /* absent after rename */ } }
}

function checkedGroups(groups) {
  if (!isObject(groups) || !Object.keys(groups).length) throw new AdapterFileError("malformed");
  for (const [group, value] of Object.entries(groups)) if (!ownName(group) || !isObject(value)) throw new AdapterFileError("malformed");
}

function getParent(root, dotted, create = false) {
  const parts = dotted.split("."); const leaf = parts.pop(); let at = root;
  for (const part of parts) {
    if (!Object.hasOwn(at, part)) { if (!create) return [null, leaf]; at[part] = {}; }
    if (!isObject(at[part])) throw new AdapterFileError("conflict");
    at = at[part];
  }
  return [at, leaf];
}

/** Add only named AIPEx JSON groups. An already different group is user-owned. */
export function applyJsonGroups(file, groups, options = {}) {
  checkedGroups(groups); const before = readText(file, options.source); let data;
  try { data = before ? JSON.parse(before) : {}; } catch { throw new AdapterFileError("malformed"); }
  if (!isObject(data)) throw new AdapterFileError("malformed");
  const next = structuredClone(data);
  for (const [name, value] of Object.entries(groups)) {
    const [parent, leaf] = getParent(next, name, true);
    if (Object.hasOwn(parent, leaf) && !same(parent[leaf], value)) throw new AdapterFileError("conflict");
    parent[leaf] = value;
  }
  const text = `${JSON.stringify(next, null, 2)}\n`; const changed = text !== before;
  if (changed) writeText(file, text, options); return { changed, text };
}

/** Remove only named AIPEx JSON groups; missing groups are already uninstalled. */
export function removeJsonGroups(file, groups, options = {}) {
  if (!Array.isArray(groups) || groups.some((group) => !ownName(group))) throw new AdapterFileError("malformed");
  const before = readText(file, options.source); if (!before) return { changed: false, text: before };
  let data; try { data = JSON.parse(before); } catch { throw new AdapterFileError("malformed"); }
  if (!isObject(data)) throw new AdapterFileError("malformed");
  const next = structuredClone(data);
  for (const name of groups) { const [parent, leaf] = getParent(next, name); if (parent && Object.hasOwn(parent, leaf)) delete parent[leaf]; }
  const text = `${JSON.stringify(next, null, 2)}\n`; const changed = text !== before;
  if (changed) writeText(file, text, options); return { changed, text };
}

function validToml(text) {
  for (const line of text.split("\n")) if (line.trimStart().startsWith("[") && !/^\s*\[\[?[A-Za-z0-9_.-]+\]?\]\s*(?:#.*)?$/.test(line)) return false;
  return true;
}

function markerRange(text, begin, end) {
  const first = text.indexOf(begin); const second = first < 0 ? -1 : text.indexOf(begin, first + begin.length);
  const close = first < 0 ? -1 : text.indexOf(end, first + begin.length);
  if (second >= 0 || (first >= 0 && close < 0) || (close >= 0 && text.indexOf(end, close + end.length) >= 0)) throw new AdapterFileError("malformed");
  return first < 0 ? null : { first, end: close + end.length };
}

/** Legacy Markdown ownership, used by install.mjs without changing its rendered bytes. */
export function upsertOwnedMarkdown(text, begin, end, body) {
  if (![text, begin, end, body].every((value) => typeof value === "string") || !begin.includes("aipex") || !end.includes("aipex")) throw new AdapterFileError("malformed");
  const re = new RegExp(`${escapeRe(begin)}[\\s\\S]*?${escapeRe(end)}\\n?`, "g");
  const matches = [...text.matchAll(re)];
  if (matches.length > 1 || (text.includes(begin) && matches.length !== 1) || (text.includes(end) && matches.length !== 1)) throw new AdapterFileError("malformed");
  const block = `${begin}\n${body.replace(/\n+$/, "")}\n${end}\n`;
  if (matches.length) return text.slice(0, matches[0].index) + block + text.slice(matches[0].index + matches[0][0].length);
  const sep = text === "" ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  return text + sep + block;
}

export function removeOwnedMarkdown(text, begin, end) {
  if (![text, begin, end].every((value) => typeof value === "string") || !begin.includes("aipex") || !end.includes("aipex")) throw new AdapterFileError("malformed");
  const re = new RegExp(`\\n*${escapeRe(begin)}[\\s\\S]*?${escapeRe(end)}\\n?`, "g");
  const matches = [...text.matchAll(re)];
  if (!matches.length) { if (text.includes(begin) || text.includes(end)) throw new AdapterFileError("malformed"); return text; }
  if (matches.length > 1 || (text.includes(begin) && matches.length !== 1) || (text.includes(end) && matches.length !== 1)) throw new AdapterFileError("malformed");
  const hit = matches[0]; const before = text.slice(0, hit.index).replace(/\n+$/, ""); const after = text.slice(hit.index + hit[0].length).replace(/^\n+/, "");
  return (before ? `${before}\n` : "") + after;
}

export function applyTomlTables(file, tables, options = {}) {
  if (!isObject(tables) || !Object.keys(tables).length || Object.entries(tables).some(([name, body]) => !tableName(name) || typeof body !== "string")) throw new AdapterFileError("malformed");
  const before = readText(file, options.source); if (!validToml(before)) throw new AdapterFileError("malformed"); let text = before;
  for (const [name, body] of Object.entries(tables)) {
    const begin = tomlMarker(name, "begin"), end = tomlMarker(name, "end"); const found = markerRange(text, begin, end);
    const rendered = `${begin}\n[${name}]\n${body.endsWith("\n") ? body : `${body}\n`}${end}\n`;
    if (found) { const after = found.end + (text[found.end] === "\n" ? 1 : 0); if (text.slice(found.first, after) !== rendered) throw new AdapterFileError("conflict"); continue; }
    if (new RegExp(`^\\s*\\[${name.replaceAll(".", "\\.")}\\]`, "m").test(text)) throw new AdapterFileError("conflict");
    text += rendered;
  }
  const changed = text !== before; if (changed) writeText(file, text, options); return { changed, text };
}

export function removeTomlTables(file, names, options = {}) {
  if (!Array.isArray(names) || names.some((name) => !tableName(name))) throw new AdapterFileError("malformed");
  const before = readText(file, options.source); if (!validToml(before)) throw new AdapterFileError("malformed"); let text = before;
  for (const name of names) { const found = markerRange(text, tomlMarker(name, "begin"), tomlMarker(name, "end")); if (found) { const after = found.end + (text[found.end] === "\n" ? 1 : 0); text = text.slice(0, found.first) + text.slice(after); } }
  const changed = text !== before; if (changed) writeText(file, text, options); return { changed, text };
}

export function applyMarkdownBlock(file, name, body, options = {}) {
  if (!blockName(name) || typeof body !== "string") throw new AdapterFileError("malformed");
  const before = readText(file, options.source); if (before && !before.endsWith("\n")) throw new AdapterFileError("malformed");
  const begin = marker("block", name, "begin"), end = marker("block", name, "end"); const found = markerRange(before, begin, end);
  const rendered = `${begin}\n${body.endsWith("\n") ? body : `${body}\n`}${end}\n`;
  if (found) { const after = found.end + (before[found.end] === "\n" ? 1 : 0); if (before.slice(found.first, after) !== rendered) throw new AdapterFileError("conflict"); return { changed: false, text: before }; }
  const text = before + rendered; if (text !== before) writeText(file, text, options); return { changed: true, text };
}

export function removeMarkdownBlock(file, name, options = {}) {
  if (!blockName(name)) throw new AdapterFileError("malformed");
  const before = readText(file, options.source); const found = markerRange(before, marker("block", name, "begin"), marker("block", name, "end"));
  if (!found) return { changed: false, text: before };
  const after = found.end + (before[found.end] === "\n" ? 1 : 0);
  const text = before.slice(0, found.first) + before.slice(after); if (text !== before) writeText(file, text, options); return { changed: true, text };
}
