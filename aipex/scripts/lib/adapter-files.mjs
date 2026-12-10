// Spec 046 F2: fail-closed ownership layer for native adapter files.
// Ownership is either a WHOLE FILE the AIPEx wrote (name starts with `aipex-`) or one ITEM of a JSON array inside a
// shared file (a hook entry). Nothing is ever written between markers inside a user's TOML. Every write and removal goes
// through safe-fs with the workspace as the only root; what was created (file, hash, folders) is kept in an ownership
// manifest in the workspace state folder, and only that is ever removed.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { writeGuarded, removeGuarded, removeEmptyDir, readRegularIn } from "./safe-fs.mjs";
import { stateDir } from "./paths.mjs";

const MANIFEST = "native-ownership.json";
const MANIFEST_SCHEMA = "aipex/native-ownership/1";

const TEXT = {
  en: {
    unsafe: (f) => `AIPEx refuses an unsafe adapter path: ${f}. Nothing was written.`,
    malformed: (f) => `AIPEx refuses malformed adapter configuration in ${f}. Fix or remove that file by hand, then run the installer again. Nothing was written.`,
    conflict: (f) => `${f} already holds something with the same name that AIPEx did not install. Rename or remove it by hand, then run the installer again. Nothing was written.`,
    edited: (f) => `${f} was edited after AIPEx installed it, so AIPEx keeps it. Remove the AIPEx entry by hand if you want it gone.`,
    format: (f) => `${f} uses formatting AIPEx cannot rewrite byte for byte (indent, line endings, big numbers or escapes). Nothing was written; add or remove the AIPEx entry by hand.`,
  },
  pt: {
    unsafe: (f) => `O AIPEx recusa um caminho de adaptador inseguro: ${f}. Nada foi gravado.`,
    malformed: (f) => `O AIPEx recusa a configuração de adaptador malformada em ${f}. Corrija ou remova esse arquivo à mão e rode o instalador de novo. Nada foi gravado.`,
    conflict: (f) => `${f} já tem algo com o mesmo nome que o AIPEx não instalou. Renomeie ou remova à mão e rode o instalador de novo. Nada foi gravado.`,
    edited: (f) => `${f} foi editado depois que o AIPEx o instalou, então o AIPEx o mantém. Remova a entrada do AIPEx à mão se quiser tirá-la.`,
    format: (f) => `${f} usa uma formatação que o AIPEx não consegue reescrever byte a byte (recuo, fim de linha, números grandes ou escapes). Nada foi gravado; adicione ou remova a entrada do AIPEx à mão.`,
  },
  es: {
    unsafe: (f) => `AIPEx rechaza una ruta de adaptador insegura: ${f}. No se escribió nada.`,
    malformed: (f) => `AIPEx rechaza la configuración de adaptador malformada en ${f}. Corrige o elimina ese archivo a mano y ejecuta el instalador otra vez. No se escribió nada.`,
    conflict: (f) => `${f} ya contiene algo con el mismo nombre que AIPEx no instaló. Renómbralo o elimínalo a mano y ejecuta el instalador otra vez. No se escribió nada.`,
    edited: (f) => `${f} se editó después de que AIPEx lo instalara, así que AIPEx lo conserva. Elimina la entrada de AIPEx a mano si quieres quitarla.`,
    format: (f) => `${f} usa un formato que AIPEx no puede reescribir byte a byte (sangría, fin de línea, números grandes o escapes). No se escribió nada; añade o elimina la entrada de AIPEx a mano.`,
  },
};

export class AdapterFileError extends Error {
  constructor(kind, file = "") {
    const k = TEXT.en[kind] ? kind : "malformed";
    const messages = Object.fromEntries(Object.entries(TEXT).map(([lang, t]) => [lang, t[k](file)]));
    super(messages.en); this.name = "AdapterFileError"; this.kind = k; this.file = file; this.messages = messages;
  }
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- paths: relative to the workspace, no '..', no absolute, no symlink component (file or folder) -------------------

function target(ws, rel) {
  if (typeof ws !== "string" || !path.isAbsolute(ws) || typeof rel !== "string" || !rel || path.isAbsolute(rel)
    || rel.includes("\\") || rel.split("/").some((s) => s === ".." || s === "." || s === "") || rel.split("/")[0] === ".git") throw new AdapterFileError("unsafe", String(rel));
  let at = ws;
  for (const part of rel.split("/")) {
    at = path.join(at, part);
    let st; try { st = fs.lstatSync(at); } catch (e) { if (e.code === "ENOENT") continue; throw e; }
    if (st.isSymbolicLink()) throw new AdapterFileError("unsafe", rel);
  }
  return at;
}

function readBytes(ws, rel) {
  const abs = target(ws, rel);
  try { return readRegularIn(abs, ws, { raw: true }); } catch (e) {
    if (e.code === "ENOENT") return null;
    throw new AdapterFileError("unsafe", rel);
  }
}

/** Folders of `rel` that do not exist yet, outermost first (relative to ws). */
function missingDirs(ws, rel) {
  const parts = rel.split("/").slice(0, -1); const out = [];
  for (let i = 1; i <= parts.length; i++) { const r = parts.slice(0, i).join("/"); if (!fs.existsSync(path.join(ws, r))) out.push(r); }
  return out;
}

function dropDirs(ws, dirs) {
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) removeEmptyDir(path.join(ws, d), [ws]);
}

// ---- ownership manifest ----------------------------------------------------------------------------------------------

const manifestRel = (ws) => path.relative(ws, path.join(stateDir(ws), MANIFEST)).split(path.sep).join("/");

function loadManifest(ws) {
  const bytes = readBytes(ws, manifestRel(ws));
  if (!bytes) return { schema: MANIFEST_SCHEMA, entries: {}, createdDirs: [] };
  let m; try { m = JSON.parse(bytes.toString("utf8")); } catch { throw new AdapterFileError("malformed", manifestRel(ws)); }
  if (!isObject(m) || m.schema !== MANIFEST_SCHEMA || !isObject(m.entries)) throw new AdapterFileError("malformed", manifestRel(ws));
  m.createdDirs ||= []; return m;
}

function saveManifest(ws, m, dryRun) {
  if (dryRun) return;
  const rel = manifestRel(ws); const abs = path.join(ws, rel);
  if (!Object.keys(m.entries).length) {
    removeGuarded(abs, [ws]); dropDirs(ws, m.createdDirs); return;
  }
  const dirs = missingDirs(ws, rel);
  m.createdDirs = [...new Set([...m.createdDirs, ...dirs])];
  writeGuarded(abs, `${JSON.stringify(m, null, 2)}\n`, [ws]);
}

// ---- whole files owned by AIPEx (agents, skills) ---------------------------------------------------------------------

const ownedName = (rel) => rel.split("/").slice(-2).some((s) => /^aipex-[A-Za-z0-9._-]+/.test(s));

/** Writes a file AIPEx owns entirely. A file there that AIPEx did not write, or that the user edited since, is never replaced. */
export function installOwnedFile(ws, rel, content, { dryRun = false } = {}) {
  const abs = target(ws, rel);
  if (!ownedName(rel) || typeof content !== "string") throw new AdapterFileError("unsafe", rel);
  const m = loadManifest(ws); const cur = readBytes(ws, rel); const mine = m.entries[rel];
  const next = Buffer.from(content, "utf8");
  if (cur) {
    if (!mine) throw new AdapterFileError("conflict", rel);
    if (sha(cur) !== mine.hash) throw new AdapterFileError("edited", rel);
    if (cur.equals(next)) return { changed: false };
  }
  if (dryRun) return { changed: true };
  const dirs = mine ? mine.createdDirs : missingDirs(ws, rel);
  writeGuarded(abs, content, [ws]);
  m.entries[rel] = { kind: "file", hash: sha(next), createdDirs: dirs };
  saveManifest(ws, m, dryRun); return { changed: true };
}

/** Removes a file only when the manifest says AIPEx wrote it and its bytes are still the ones installed. */
export function removeOwnedFile(ws, rel, { dryRun = false } = {}) {
  const abs = target(ws, rel); const m = loadManifest(ws); const mine = m.entries[rel];
  if (!mine || mine.kind !== "file") return { changed: false };
  const cur = readBytes(ws, rel);
  if (cur && sha(cur) !== mine.hash) throw new AdapterFileError("edited", rel);
  if (dryRun) return { changed: !!cur };
  if (cur) removeGuarded(abs, [ws]);
  dropDirs(ws, mine.createdDirs);
  delete m.entries[rel]; saveManifest(ws, m, dryRun); return { changed: !!cur };
}

// ---- one item of a JSON array inside a shared file (hooks) -----------------------------------------------------------

/** First string inside `item` that names AIPEx: how an edited copy of an installed item is recognised. */
function marker(item) {
  if (typeof item === "string") return item.includes("aipex") ? item : null;
  if (item && typeof item === "object") for (const v of Object.values(item)) { const x = marker(v); if (x) return x; }
  return null;
}

function layout(text) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const m = /\n[ \t]+\S/.exec(text); const indent = m ? m[0].slice(1, -1).slice(0, 10) : "  ";
  return { eol, indent, final: text.endsWith("\n") };
}
const render = (data, { eol, indent, final }) => JSON.stringify(data, null, indent).replace(/\n/g, eol) + (final ? eol : "");

/** Parses `bytes` only when re-rendering it with its own indent and line endings gives the same bytes back. */
function parseExact(bytes, rel) {
  const text = bytes.toString("utf8"); let data;
  try { data = JSON.parse(text); } catch { throw new AdapterFileError("malformed", rel); }
  if (!isObject(data)) throw new AdapterFileError("malformed", rel);
  const lay = layout(text);
  if (!Buffer.from(render(data, lay), "utf8").equals(bytes)) throw new AdapterFileError("format", rel);
  return { data, lay };
}

const spec = (at, item, rel) => {
  if (!Array.isArray(at) || !at.length || at.some((s) => typeof s !== "string" || !s || s === "__proto__") || !isObject(item) || !marker(item)) throw new AdapterFileError("unsafe", rel);
  return `${rel}#${at.join(".")}#${sha(JSON.stringify(item)).slice(0, 16)}`;
};

/** Adds `item` at the end of the array at `at` (a key path such as ["hooks","PreToolUse"]) in the JSON file `rel`; the rest of the file keeps its bytes. */
export function installJsonItem(ws, rel, { at, item }, { dryRun = false } = {}) {
  const key = spec(at, item, rel); const abs = target(ws, rel); const m = loadManifest(ws);
  const bytes = readBytes(ws, rel); if (bytes && !bytes.toString("utf8").trim()) throw new AdapterFileError("malformed", rel);
  const { data, lay } = bytes ? parseExact(bytes, rel) : { data: {}, lay: { eol: "\n", indent: "  ", final: true } };
  let node = data; let createdFrom = at.length;
  at.forEach((part, i) => {
    const last = i === at.length - 1;
    if (!Object.hasOwn(node, part)) { if (createdFrom > i) createdFrom = i; node[part] = last ? [] : {}; }
    if (last ? !Array.isArray(node[part]) : !isObject(node[part])) throw new AdapterFileError("conflict", rel);
    node = node[part];
  });
  if (node.some((x) => same(x, item))) { if (m.entries[key]) return { changed: false }; throw new AdapterFileError("conflict", rel); }
  if (m.entries[key]) throw new AdapterFileError("edited", rel);
  node.push(item);
  if (dryRun) return { changed: true };
  const dirs = bytes ? [] : missingDirs(ws, rel);
  writeGuarded(abs, render(data, lay), [ws]);
  m.entries[key] = { kind: "json-item", rel, at, item, hash: sha(JSON.stringify(item)), createdFile: !bytes, createdFrom, createdDirs: dirs };
  saveManifest(ws, m, dryRun); return { changed: true };
}

/** Removes the item AIPEx installed. Missing: nothing to do. Edited by the user: refused. Anything else in the file is untouched. */
export function removeJsonItem(ws, rel, { at, item }, { dryRun = false } = {}) {
  const key = spec(at, item, rel); const abs = target(ws, rel); const m = loadManifest(ws); const mine = m.entries[key];
  if (!mine) return { changed: false };
  const bytes = readBytes(ws, rel);
  const forget = () => { delete m.entries[key]; saveManifest(ws, m, dryRun); };
  if (!bytes) { if (!dryRun) { dropDirs(ws, mine.createdDirs); forget(); } return { changed: false }; }
  const { data, lay } = parseExact(bytes, rel);
  const path0 = []; let node = data;
  for (const part of at) { if (!isObject(node) || !Object.hasOwn(node, part)) { node = null; break; } path0.push(node); node = node[part]; }
  if (!Array.isArray(node)) { if (!dryRun) forget(); return { changed: false }; }
  const i = node.findIndex((x) => same(x, mine.item));
  if (i < 0) {
    const tag = marker(mine.item);
    if (node.some((x) => marker(x) === tag)) throw new AdapterFileError("edited", rel);
    if (!dryRun) forget(); return { changed: false };
  }
  node.splice(i, 1);
  const peers = Object.values(m.entries).filter((e) => e.kind === "json-item" && e.rel === rel);
  const owned = (depth) => peers.some((e) => e.createdFrom <= depth && at.slice(0, depth + 1).every((s, k) => e.at[k] === s));
  for (let d = at.length - 1; d >= 0; d--) {
    const holder = d === 0 ? data : path0[d]; const v = holder[at[d]];
    const empty = Array.isArray(v) ? v.length === 0 : isObject(v) && !Object.keys(v).length;
    if (!empty || !owned(d)) break;
    delete holder[at[d]];
  }
  if (dryRun) return { changed: true };
  const mineFile = peers.some((e) => e.createdFile);
  if (mineFile && !Object.keys(data).length) { removeGuarded(abs, [ws]); dropDirs(ws, peers.flatMap((e) => e.createdDirs)); }
  else writeGuarded(abs, render(data, lay), [ws]);
  handOver(m, key); forget(); return { changed: true };
}

/** What `key` created (the file, folders, the first missing keys) passes to the AIPEx items still in the same file, so the last one out cleans up. */
function handOver(m, key) {
  const gone = m.entries[key]; const rest = Object.entries(m.entries).filter(([k, e]) => k !== key && e.kind === "json-item" && e.rel === gone.rel);
  rest.forEach(([, e], n) => {
    if (n === 0) { e.createdFile ||= gone.createdFile; e.createdDirs = [...new Set([...e.createdDirs, ...gone.createdDirs])]; }
    if (gone.createdFrom < gone.at.length && gone.at.slice(0, gone.createdFrom + 1).every((x, k) => e.at[k] === x)) e.createdFrom = Math.min(e.createdFrom, gone.createdFrom);
  });
}

// ---- Markdown instruction block (legacy path used by install.mjs; bytes unchanged) --------------------------------

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
