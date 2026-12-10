// Spec 046 F2: fail-closed ownership layer for native adapter files.
// Ownership is either a WHOLE FILE the AIPEx wrote (name starts with `aipex-`) or one ITEM of a JSON array inside a
// shared file (a hook entry). Nothing is ever written between markers inside a user's TOML. Every write and removal goes
// through safe-fs with the workspace as the only root; what was created (file, hash, folders) is kept in an ownership
// manifest in the workspace state folder, and only that is ever removed.
//
// Every install and uninstall runs under a lock on the manifest, and records its INTENT in the manifest first
// (state "pending" with the hash about to be written, or "removing"), then touches the file, then marks the entry "done".
// Opening the manifest reconciles any entry left half-done by a crash: it follows what is really on disk and never
// removes content it cannot prove it wrote.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { writeGuarded, removeGuarded, removeEmptyDir, readRegularIn, acquireLock } from "./safe-fs.mjs";
import { stateDir } from "./paths.mjs";

const MANIFEST = "native-ownership.json";
const LOCK = "native-ownership.lock";
const MANIFEST_SCHEMA = "aipex/native-ownership/1";

const TEXT = {
  en: {
    unsafe: (f) => `AIPEx refuses an unsafe adapter path: ${f}. Nothing was written.`,
    malformed: (f) => `AIPEx refuses malformed adapter configuration in ${f}. Fix or remove that file by hand, then run the installer again. Nothing was written.`,
    conflict: (f) => `${f} already holds something with the same name that AIPEx did not install. Rename or remove it by hand, then run the installer again. Nothing was written.`,
    edited: (f, d) => `${f} was edited after AIPEx installed it, so AIPEx keeps it. Remove the AIPEx entry by hand if you want it gone.${d === "uninstall" ? " The uninstall stopped here: nothing was removed, and the Markdown block stays; run it again once that file is dealt with." : ""}`,
    removed: (f) => `The AIPEx entry in ${f} is no longer there (it was removed by hand). AIPEx will not add it back silently: run the uninstaller to forget it, then install again. Nothing was written.`,
    format: (f) => `${f} uses formatting AIPEx cannot rewrite byte for byte (indent, line endings, big numbers or escapes). Nothing was written; add or remove the AIPEx entry by hand.`,
    busy: (f) => `Another AIPEx install or uninstall is still working on ${f}. Wait for it and try again. Nothing was written.`,
    io: (f, c) => `AIPEx could not change ${f} (${c}). Check the permissions of that file and its folder, then try again.`,
  },
  pt: {
    unsafe: (f) => `O AIPEx recusa um caminho de adaptador inseguro: ${f}. Nada foi gravado.`,
    malformed: (f) => `O AIPEx recusa a configuração de adaptador malformada em ${f}. Corrija ou remova esse arquivo à mão e rode o instalador de novo. Nada foi gravado.`,
    conflict: (f) => `${f} já tem algo com o mesmo nome que o AIPEx não instalou. Renomeie ou remova à mão e rode o instalador de novo. Nada foi gravado.`,
    edited: (f, d) => `${f} foi editado depois que o AIPEx o instalou, então o AIPEx o mantém. Remova a entrada do AIPEx à mão se quiser tirá-la.${d === "uninstall" ? " A desinstalação parou aqui: nada foi removido e o bloco Markdown fica; rode-a de novo depois de resolver esse arquivo." : ""}`,
    removed: (f) => `A entrada do AIPEx em ${f} não está mais lá (foi removida à mão). O AIPEx não a recoloca em silêncio: rode o desinstalador para esquecê-la e instale de novo. Nada foi gravado.`,
    format: (f) => `${f} usa uma formatação que o AIPEx não consegue reescrever byte a byte (recuo, fim de linha, números grandes ou escapes). Nada foi gravado; adicione ou remova a entrada do AIPEx à mão.`,
    busy: (f) => `Outra instalação ou desinstalação do AIPEx ainda está trabalhando em ${f}. Espere terminar e tente de novo. Nada foi gravado.`,
    io: (f, c) => `O AIPEx não conseguiu alterar ${f} (${c}). Confira as permissões desse arquivo e da pasta dele e tente de novo.`,
  },
  es: {
    unsafe: (f) => `AIPEx rechaza una ruta de adaptador insegura: ${f}. No se escribió nada.`,
    malformed: (f) => `AIPEx rechaza la configuración de adaptador malformada en ${f}. Corrige o elimina ese archivo a mano y ejecuta el instalador otra vez. No se escribió nada.`,
    conflict: (f) => `${f} ya contiene algo con el mismo nombre que AIPEx no instaló. Renómbralo o elimínalo a mano y ejecuta el instalador otra vez. No se escribió nada.`,
    edited: (f, d) => `${f} se editó después de que AIPEx lo instalara, así que AIPEx lo conserva. Elimina la entrada de AIPEx a mano si quieres quitarla.${d === "uninstall" ? " La desinstalación se detuvo aquí: no se eliminó nada y el bloque Markdown se queda; ejecútala de nuevo cuando resuelvas ese archivo." : ""}`,
    removed: (f) => `La entrada de AIPEx en ${f} ya no está (se eliminó a mano). AIPEx no la vuelve a poner en silencio: ejecuta el desinstalador para olvidarla e instala otra vez. No se escribió nada.`,
    format: (f) => `${f} usa un formato que AIPEx no puede reescribir byte a byte (sangría, fin de línea, números grandes o escapes). No se escribió nada; añade o elimina la entrada de AIPEx a mano.`,
    busy: (f) => `Otra instalación o desinstalación de AIPEx sigue trabajando en ${f}. Espera a que termine e inténtalo de nuevo. No se escribió nada.`,
    io: (f, c) => `AIPEx no pudo cambiar ${f} (${c}). Revisa los permisos de ese archivo y de su carpeta e inténtalo de nuevo.`,
  },
};

export class AdapterFileError extends Error {
  constructor(kind, file = "", detail = "error") {
    const k = TEXT.en[kind] ? kind : "malformed";
    const messages = Object.fromEntries(Object.entries(TEXT).map(([lang, t]) => [lang, t[k](file, detail)]));
    super(messages.en); this.name = "AdapterFileError"; this.kind = k; this.file = file; this.messages = messages;
  }
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const HEX = /^[0-9a-f]{64}$/;
const PASS = Symbol("aipex-pass-through");

/** Any error that is not already an AdapterFileError (EACCES, OUTSIDE_ROOTS, ...) becomes one that names the file. */
function guarded(rel, fn) {
  try { return fn(); } catch (e) {
    if (e instanceof AdapterFileError || (e && e[PASS])) throw e;
    throw new AdapterFileError("io", rel, typeof e?.code === "string" ? e.code : "error");
  }
}

/** Test seam: `onStep(name)` runs between the steps of an operation so a crash can be simulated at each one. */
function step(opts, name) {
  if (!opts.onStep) return;
  try { opts.onStep(name); } catch (e) { if (e && typeof e === "object") e[PASS] = true; throw e; }
}

// ---- paths: relative to the workspace, no '..', no absolute, no '.git', no symlink component, no hardlinked file ------

const relOk = (rel) => typeof rel === "string" && !!rel && !path.isAbsolute(rel) && !rel.includes("\\")
  && rel.split("/").every((s) => s && s !== ".." && s !== "." && s.toLowerCase() !== ".git");

function target(ws, rel) {
  if (typeof ws !== "string" || !path.isAbsolute(ws) || !relOk(rel)) throw new AdapterFileError("unsafe", String(rel));
  let at = ws;
  for (const part of rel.split("/")) {
    at = path.join(at, part);
    let st; try { st = fs.lstatSync(at); } catch (e) { if (e.code === "ENOENT") continue; throw e; }
    if (st.isSymbolicLink()) throw new AdapterFileError("unsafe", rel);
    if (st.isFile() && st.nlink > 1) throw new AdapterFileError("unsafe", rel); // a hardlink would be cut loose by the rename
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
const lockRel = (ws) => path.relative(ws, path.join(stateDir(ws), LOCK)).split(path.sep).join("/");
const itemKey = (rel, id) => `${rel}#${id}`;

function loadManifest(ws) {
  const bytes = readBytes(ws, manifestRel(ws)); const bad = () => new AdapterFileError("malformed", manifestRel(ws));
  if (!bytes) return { schema: MANIFEST_SCHEMA, entries: {}, createdDirs: [] };
  let m; try { m = JSON.parse(bytes.toString("utf8")); } catch { throw bad(); }
  if (!isObject(m) || m.schema !== MANIFEST_SCHEMA || !isObject(m.entries)) throw bad();
  m.createdDirs ||= [];
  if (m.users !== undefined && (!isObject(m.users) || !Object.values(m.users).every((u) => Array.isArray(u) && u.every((x) => typeof x === "string" && /^[a-z0-9-]+$/.test(x))) || Object.keys(m.users).some((g) => g === "__proto__" || !relOk(g)))) throw bad();
  const dirsOk = (d) => Array.isArray(d) && d.every(relOk);
  if (!dirsOk(m.createdDirs)) throw bad();
  for (const [key, e] of Object.entries(m.entries)) {
    if (!isObject(e) || !HEX.test(e.hash || "") || !dirsOk(e.createdDirs ?? []) || !["pending", "removing", "done"].includes(e.state ??= "done")) throw bad();
    e.createdDirs ??= [];
    if (e.kind === "file") { if (!relOk(key) || (e.prev && !HEX.test(e.prev.hash || ""))) throw bad(); }
    else if (e.kind === "json-item") {
      const okAt = Array.isArray(e.at) && e.at.length && e.at.every((x) => typeof x === "string" && x && x !== "__proto__");
      if (!relOk(e.rel) || typeof e.id !== "string" || key !== itemKey(e.rel, e.id) || !okAt || !isObject(e.item) || e.hash !== sha(JSON.stringify(e.item))
        || (e.prev && (!isObject(e.prev.item) || e.prev.hash !== sha(JSON.stringify(e.prev.item))))) throw bad();
    } else throw bad();
  }
  return m;
}

function saveManifest(ws, m, ctx) {
  if (ctx.dry) return;
  const rel = manifestRel(ws); const abs = path.join(ws, rel);
  if (!Object.keys(m.entries).length && !Object.keys(m.users || {}).length) {
    // Folders that do not hold the manifest or the lock go BEFORE the manifest: a crash after it is gone leaves no record to find them by.
    const all = [...new Set([...m.createdDirs, ...ctx.pre])]; const state = [manifestRel(ws), lockRel(ws)];
    const early = all.filter((d) => !state.some((f) => f.startsWith(`${d}/`)));
    try { dropDirs(ws, early); } catch { /* best effort: a folder that cannot be removed (symlink out of the workspace, ...) never stops the uninstall; the link is never followed */ }
    removeGuarded(abs, [ws]); ctx.drop = all.filter((d) => !early.includes(d)); return;
  }
  m.createdDirs = [...new Set([...m.createdDirs, ...ctx.pre, ...missingDirs(ws, rel)])];
  writeGuarded(abs, `${JSON.stringify(m, null, 2)}\n`, [ws]);
}

/** The JSON array at `at` in the file of a manifest entry: array, null (file or array missing) or undefined (cannot be read now). */
function itemsAt(ws, e) {
  let bytes; try { bytes = readBytes(ws, e.rel); } catch { return undefined; }
  if (!bytes) return null;
  let node; try { node = JSON.parse(bytes.toString("utf8")); } catch { return undefined; }
  for (const part of e.at) { if (!isObject(node) || !Object.hasOwn(node, part)) return null; node = node[part]; }
  return Array.isArray(node) ? node : null;
}

/** What a removed or abandoned entry leaves to its peers: the file/folders it created pass to the AIPEx items still in the same file. */
function handOver(m, key) {
  const gone = m.entries[key]; const rest = Object.entries(m.entries).filter(([k, e]) => k !== key && e.kind === "json-item" && e.rel === gone.rel);
  rest.forEach(([, e], n) => {
    if (n === 0) e.createdFile ||= gone.createdFile;
    if (gone.createdFrom < gone.at.length && gone.at.slice(0, gone.createdFrom + 1).every((x, k) => e.at[k] === x)) e.createdFrom = Math.min(e.createdFrom, gone.createdFrom);
  });
}

/**
 * Forgets entry `key`: peers inherit what it created in the file, and the folders it created are removed as far as they are
 * empty; the ones still holding something go to the manifest's own list, which is cleaned when the last entry leaves.
 */
function forgetEntry(ws, m, key) {
  const gone = m.entries[key];
  if (gone.kind === "json-item") handOver(m, key);
  delete m.entries[key];
  const left = [];
  for (const d of [...gone.createdDirs].sort((a, b) => b.length - a.length)) if (!removeEmptyDir(path.join(ws, d), [ws]) && fs.existsSync(path.join(ws, d))) left.push(d);
  m.createdDirs = [...new Set([...m.createdDirs, ...left])];
}

/** Runs the file write of an operation; when it fails (permissions, ...) the intent just recorded is reconciled away so nothing half-done is left. */
function writing(ws, m, ctx, write) {
  try { write(); } catch (e) {
    if (!(e && e[PASS])) { try { if (reconcile(ws, m)) saveManifest(ws, m, ctx); } catch { /* the next run reconciles */ } }
    throw e;
  }
}

/**
 * Brings entries left half-done by a crash in line with what is on disk, without ever deleting a user's content:
 * "pending" becomes done when the new content is there, goes back to the previous one when that is still there, and is
 * dropped otherwise; "removing" is finished when the content is gone and goes back to done when it is still there.
 */
function reconcile(ws, m) {
  let changed = false;
  for (const [key, e] of Object.entries(m.entries)) {
    if (e.state === "done") continue;
    if (e.kind === "file") {
      let cur; try { cur = readBytes(ws, key); } catch { continue; }
      const h = cur && sha(cur);
      if (e.state === "removing") { if (cur) e.state = "done"; else forgetEntry(ws, m, key); }
      else if (h === e.hash) { e.state = "done"; delete e.prev; }
      else if (e.prev && h === e.prev.hash) { e.hash = e.prev.hash; e.state = "done"; delete e.prev; }
      else forgetEntry(ws, m, key);
    } else {
      const arr = itemsAt(ws, e); if (arr === undefined) continue;
      const has = (item) => !!arr && arr.some((x) => same(x, item));
      if (e.state === "removing") { if (has(e.item)) e.state = "done"; else forgetEntry(ws, m, key); }
      else if (has(e.item)) { e.state = "done"; delete e.prev; }
      else if (e.prev && has(e.prev.item)) { e.item = e.prev.item; e.hash = e.prev.hash; e.state = "done"; delete e.prev; }
      else forgetEntry(ws, m, key);
    }
    changed = true;
  }
  return changed;
}

/** Runs `fn(manifest, ctx)` holding the manifest lock (read-only dry runs take none), with the manifest already reconciled. */
function locked(ws, opts, fn) {
  if (opts.dryRun) { const m = loadManifest(ws); reconcile(ws, m); return fn(m, { dry: true, pre: [] }); }
  const lockAbs = path.join(ws, lockRel(ws)); target(ws, lockRel(ws));
  let st = null; try { st = fs.lstatSync(lockAbs); } catch (e) { if (e.code !== "ENOENT") throw e; }
  if (st && !st.isFile()) throw new AdapterFileError("io", lockRel(ws), "not a regular file"); // a folder or device in its place never frees up
  const pre = missingDirs(ws, lockRel(ws)); const ctx = { dry: false, pre };
  let release = null;
  for (let n = 0; n < 3 && !release; n++) {
    try { release = acquireLock(lockAbs, [ws]); if (!release) break; } catch (e) { if (e.code !== "ENOENT" || n === 2) throw e; }
  }
  if (!release) throw new AdapterFileError("busy", manifestRel(ws));
  try {
    const m = loadManifest(ws);
    if (reconcile(ws, m)) saveManifest(ws, m, ctx);
    return fn(m, ctx);
  } finally {
    release();
    try { if (!fs.existsSync(path.join(ws, manifestRel(ws)))) dropDirs(ws, [...new Set([...pre, ...(ctx.drop || [])])]); } catch { /* leftover empty folder only */ }
  }
}

// ---- whole files owned by AIPEx (agents, skills) ---------------------------------------------------------------------

const ownedName = (rel) => rel.split("/").slice(-2).some((s) => /^aipex-[A-Za-z0-9._-]+/.test(s));

/** Writes a file AIPEx owns entirely. A file there that AIPEx did not write, or that the user edited since, is never replaced. */
export function installOwnedFile(ws, rel, content, opts = {}) {
  return guarded(rel, () => {
    const abs = target(ws, rel);
    if (!ownedName(rel) || typeof content !== "string") throw new AdapterFileError("unsafe", rel);
    return locked(ws, opts, (m, ctx) => {
      const cur = readBytes(ws, rel); const mine = m.entries[rel];
      if (mine && (mine.kind !== "file" || mine.state !== "done")) throw new AdapterFileError("malformed", manifestRel(ws));
      const next = Buffer.from(content, "utf8");
      if (cur) {
        if (!mine) throw new AdapterFileError("conflict", rel);
        if (sha(cur) !== mine.hash) throw new AdapterFileError("edited", rel);
        if (cur.equals(next)) return { changed: false };
      }
      if (opts.dryRun) return { changed: true };
      const entry = { kind: "file", hash: sha(next), state: "pending", createdDirs: mine ? mine.createdDirs : missingDirs(ws, rel) };
      if (mine) entry.prev = { hash: mine.hash };
      m.entries[rel] = entry; saveManifest(ws, m, ctx); step(opts, "intent");
      writing(ws, m, ctx, () => writeGuarded(abs, content, [ws])); step(opts, "written");
      entry.state = "done"; delete entry.prev; saveManifest(ws, m, ctx); step(opts, "done");
      return { changed: true };
    });
  });
}

/** Removes a file only when the manifest says AIPEx wrote it and its bytes are still the ones installed. */
export function removeOwnedFile(ws, rel, opts = {}) {
  return guarded(rel, () => {
    return locked(ws, opts, (m, ctx) => {
      const mine = m.entries[rel];
      if (!mine || mine.kind !== "file") return { changed: false }; // not ours: no path check, nothing to touch
      const abs = target(ws, rel); // ours: a symlink on the way is still refused
      if (mine.state !== "done") throw new AdapterFileError("malformed", manifestRel(ws));
      const cur = readBytes(ws, rel);
      if (cur && sha(cur) !== mine.hash) throw new AdapterFileError("edited", rel, opts.uninstall ? "uninstall" : "install");
      if (opts.dryRun) return { changed: !!cur };
      mine.state = "removing"; saveManifest(ws, m, ctx); step(opts, "intent");
      writing(ws, m, ctx, () => { if (cur) removeGuarded(abs, [ws]); });
      step(opts, "written");
      forgetEntry(ws, m, rel); saveManifest(ws, m, ctx); step(opts, "done");
      return { changed: !!cur };
    });
  });
}

// ---- who uses a shared folder (the skills both Codex and Gemini read) ------------------------------------------------

/** Harnesses registered as users of folder `group` (a workspace-relative path), or null when nothing was ever registered there. Read-only. */
export function folderUsers(ws, group) {
  return guarded(group, () => { const u = loadManifest(ws).users?.[group]; return Array.isArray(u) ? [...u] : null; });
}

/** True when the ownership manifest holds a file or item whose path starts with `prefix/`. Read-only. */
export function ownsUnder(ws, prefix) {
  return guarded(prefix, () => Object.keys(loadManifest(ws).entries).some((k) => k.startsWith(`${prefix}/`)));
}

/** True when the manifest holds a finished JSON item `id` for `rel`. Read-only: the manifest is read, nothing is reconciled or written. */
export function ownsJsonItem(ws, rel, id) {
  return guarded(rel, () => Object.values(loadManifest(ws).entries).some((e) => e && e.kind === "json-item" && e.rel === rel && e.id === id && e.state === "done"));
}

/**
 * What is on disk for the JSON item `id` of `rel`: 'unowned' (the manifest holds no finished item), 'present' (still exactly what
 * AIPEx wrote), 'edited' (recognisably ours but changed), 'removed' (file, array or item gone) or 'unreadable' (the file cannot be
 * parsed or is not a plain file). Read-only: nothing is reconciled or written. A bad manifest throws (`.file` names it).
 */
export function jsonItemState(ws, rel, id) {
  return guarded(rel, () => {
    const m = loadManifest(ws); const mine = m.entries[itemKey(rel, id)];
    if (!mine || mine.kind !== "json-item" || mine.state !== "done") return "unowned";
    let arr; try { arr = itemsAt(ws, mine); } catch { return "unreadable"; }
    if (arr === undefined) return "unreadable";
    if (!arr) return "removed";
    if (arr.some((x) => same(x, mine.item))) return "present";
    return looksEdited(m, rel, arr, mine) ? "edited" : "removed";
  });
}

/**
 * Sets the users of `group` to `next(current)` (current is null when there is no record yet). A group left with no user is
 * forgotten. Does nothing in a dry run; the manifest goes when it holds no entry and no record (a record may be written before the first file, so a crash leaves the safe side).
 */
export function setFolderUsers(ws, group, next, opts = {}) {
  return guarded(group, () => {
    return locked(ws, opts, (m, ctx) => {
      const cur = Array.isArray(m.users?.[group]) ? m.users[group] : null;
      const to = [...new Set(next(cur ? [...cur] : null))].sort();
      if (same(cur, to.length ? to : null)) return { changed: false }; // nothing recorded, nothing to change: no path check
      target(ws, group);
      if (opts.dryRun) return { changed: false };
      m.users ||= {};
      if (to.length) m.users[group] = to; else delete m.users[group];
      if (!Object.keys(m.users).length) delete m.users;
      saveManifest(ws, m, ctx);
      return { changed: true };
    });
  });
}

// ---- one item of a JSON array inside a shared file (hooks) -----------------------------------------------------------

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

const checkId = (rel, id) => {
  if (typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,120}$/.test(id) || !relOk(rel)) throw new AdapterFileError("unsafe", String(rel));
  return itemKey(rel, id);
};
const checkItem = (rel, at, item) => {
  if (!Array.isArray(at) || !at.length || at.some((s) => typeof s !== "string" || !s || s === "__proto__") || !isObject(item) || !Object.keys(item).length) throw new AdapterFileError("unsafe", rel);
};

/** Every whitespace-separated word, in any string of `item`, that names AIPEx or a script file (the script path inside a hook command). Used only to tell an EDITED copy from a removed one: ownership itself is the stable id in the manifest. */
function aipexTokens(item, out = new Set()) {
  if (typeof item === "string") item.split(/\s+/).forEach((w) => { if (w.includes("aipex") || /\.mjs"?$/.test(w)) out.add(w); });
  else if (item && typeof item === "object") Object.values(item).forEach((v) => aipexTokens(v, out));
  return out;
}

/**
 * True when `node` holds an item that is recognisably the AIPEx entry `mine` (it shares the AIPEx program/script word, or the
 * same `id`) and that no other AIPEx entry accounts for: the user edited it, so it must not be replaced, duplicated or forgotten.
 */
function looksEdited(m, rel, node, mine) {
  const tokens = aipexTokens(mine.item);
  const others = Object.values(m.entries).filter((e) => e !== mine && e.kind === "json-item" && e.rel === rel).map((e) => e.item);
  const theirs = (x) => (isObject(x) && x.id === mine.id) || [...aipexTokens(x)].some((w) => tokens.has(w));
  return node.some((x) => theirs(x) && !others.some((o) => same(o, x)));
}

/**
 * Adds `item` at the end of the array at `at` (a key path such as ["hooks","PreToolUse"]) in the JSON file `rel`; the rest of the
 * file keeps its bytes. `id` is the item's stable identity (a logical key such as "claude.PreToolUse.guard"): installing a newer
 * version under the same id REPLACES the old item when the old one is still exactly what AIPEx wrote.
 */
export function installJsonItem(ws, rel, { at, id, item }, opts = {}) {
  return guarded(rel, () => {
    const key = checkId(rel, id); checkItem(rel, at, item); const abs = target(ws, rel);
    return locked(ws, opts, (m, ctx) => {
      const mine = m.entries[key];
      if (mine && (mine.kind !== "json-item" || mine.state !== "done")) throw new AdapterFileError("malformed", manifestRel(ws));
      const bytes = readBytes(ws, rel); if (bytes && !bytes.toString("utf8").trim()) throw new AdapterFileError("malformed", rel);
      const { data, lay } = bytes ? parseExact(bytes, rel) : { data: {}, lay: { eol: "\n", indent: "  ", final: true } };
      let node = data; let createdFrom = at.length;
      at.forEach((part, i) => {
        const last = i === at.length - 1;
        if (!Object.hasOwn(node, part)) { if (createdFrom > i) createdFrom = i; node[part] = last ? [] : {}; }
        if (last ? !Array.isArray(node[part]) : !isObject(node[part])) throw new AdapterFileError("conflict", rel);
        node = node[part];
      });
      let entry;
      if (mine) {
        if (!same(mine.at, at)) throw new AdapterFileError("conflict", rel);
        const i = createdFrom < at.length ? -1 : node.findIndex((x) => same(x, mine.item));
        if (i < 0) throw new AdapterFileError(createdFrom >= at.length && looksEdited(m, rel, node, mine) ? "edited" : "removed", rel);
        if (same(mine.item, item)) return { changed: false };
        if (node.some((x, j) => j !== i && same(x, item))) throw new AdapterFileError("conflict", rel);
        node[i] = item;
        entry = { ...mine, item, hash: sha(JSON.stringify(item)), state: "pending", prev: { item: mine.item, hash: mine.hash } };
      } else {
        if (node.some((x) => same(x, item))) throw new AdapterFileError("conflict", rel);
        node.push(item);
        entry = { kind: "json-item", rel, id, at, item, hash: sha(JSON.stringify(item)), state: "pending", createdFile: !bytes, createdFrom, createdDirs: bytes ? [] : missingDirs(ws, rel) };
      }
      if (opts.dryRun) return { changed: true };
      m.entries[key] = entry; saveManifest(ws, m, ctx); step(opts, "intent");
      writing(ws, m, ctx, () => writeGuarded(abs, render(data, lay), [ws])); step(opts, "written");
      entry.state = "done"; delete entry.prev; saveManifest(ws, m, ctx); step(opts, "done");
      return { changed: true };
    });
  });
}

/**
 * Removes the item AIPEx installed under `id`. Missing: nothing to do. Edited by the user: refused. Anything else in the
 * file is untouched. Keys and arrays AIPEx created and that are empty afterwards go too, also when the user had already
 * removed the item by hand.
 */
export function removeJsonItem(ws, rel, { id }, opts = {}) {
  return guarded(rel, () => {
    const key = checkId(rel, id);
    return locked(ws, opts, (m, ctx) => {
      const mine = m.entries[key];
      if (!mine || mine.kind !== "json-item") return { changed: false };
      const abs = target(ws, rel);
      if (mine.state !== "done") throw new AdapterFileError("malformed", manifestRel(ws));
      const forget = () => { if (!opts.dryRun) { forgetEntry(ws, m, key); saveManifest(ws, m, ctx); } return { changed: false }; };
      const bytes = readBytes(ws, rel); if (!bytes) return forget();
      const { data, lay } = parseExact(bytes, rel);
      const path0 = []; let node = data;
      for (const part of mine.at) { if (!isObject(node) || !Object.hasOwn(node, part)) { node = null; break; } path0.push(node); node = node[part]; }
      if (!Array.isArray(node)) return forget();
      const i = node.findIndex((x) => same(x, mine.item));
      if (i >= 0) node.splice(i, 1); else if (looksEdited(m, rel, node, mine)) throw new AdapterFileError("edited", rel, opts.uninstall ? "uninstall" : "install");
      const peers = Object.values(m.entries).filter((e) => e.kind === "json-item" && e.rel === rel);
      const owned = (depth) => peers.some((e) => e.createdFrom <= depth && mine.at.slice(0, depth + 1).every((s, k) => e.at[k] === s));
      let tidied = false;
      for (let d = mine.at.length - 1; d >= 0; d--) {
        const holder = d === 0 ? data : path0[d]; const v = holder[mine.at[d]];
        const empty = Array.isArray(v) ? v.length === 0 : isObject(v) && !Object.keys(v).length;
        if (!empty || !owned(d)) break;
        delete holder[mine.at[d]]; tidied = true;
      }
      const dropFile = peers.some((e) => e.createdFile) && !Object.keys(data).length;
      if (i < 0 && !tidied) return forget();
      if (opts.dryRun) return { changed: true };
      mine.state = "removing"; saveManifest(ws, m, ctx); step(opts, "intent");
      writing(ws, m, ctx, () => { if (dropFile) removeGuarded(abs, [ws]); else writeGuarded(abs, render(data, lay), [ws]); });
      step(opts, "written");
      forgetEntry(ws, m, key); saveManifest(ws, m, ctx); step(opts, "done");
      return { changed: true };
    });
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
