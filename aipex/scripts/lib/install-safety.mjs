// Spec 044 R9-R12 (slice F2): what the installer does so an update can always be undone.
// - a dated backup of the person's state before an install over an existing one;
// - a runtime folder that is never overwritten in place (the old content is kept as `<version>-prev.<hash>`);
// - the pointer `state/runtime-current.json` that says which runtime is current and which one came before (for --rollback).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { userDir, userPath, stateDir, assertWritable } from './paths.mjs';
import { writeGuarded, renameGuarded, removeTreeGuarded, refuseNewer } from './safe-fs.mjs';
import { SchemaNewerError, newerIn } from './state-schema.mjs';

export const BACKUP_SCHEMA = 'aipex/backup/1';
export const POINTER_SCHEMA = 'aipex/runtime-current/1';
export const KEEP_BACKUPS = 3;

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const posix = (p) => p.split(path.sep).join('/');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const isDir = (p) => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };

/** Every regular file under `base` (relative, posix), skipping what `skip(rel)` says. Symlinks are never followed or listed. */
export function walkFiles(base, skip = () => false) {
  const out = [];
  const go = (rel) => {
    for (const n of fs.readdirSync(path.join(base, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${n.name}` : n.name;
      if (skip(r)) continue;
      if (n.isDirectory()) go(r); else if (n.isFile()) out.push(r);
    }
  };
  if (isDir(base)) go('');
  return out;
}

// ---- backup ---------------------------------------------------------------------------------------------------------

export const backupsDir = (env) => path.join(userDir(env), 'backups');
// Not state: the runtime copies, the backups themselves, fetched sources, locks and half-written temp files.
const userSkip = (rel) => /^(runtime|backups|src)(\/|$)/.test(rel) || /(^|\/)[^/]*\.lock$/.test(rel) || /\.tmp$/.test(rel);
const wsSkip = (rel) => /(^|\/)[^/]*\.lock$/.test(rel) || /\.tmp$/.test(rel);

/** What would be backed up: `{ root: 'user'|'workspace', path }` for every state file of the user folder and of the workspace's `.aipex/`. */
export function stateFiles(env, ws) {
  const files = walkFiles(userDir(env), userSkip).map((p) => ({ root: 'user', path: p }));
  if (ws) files.push(...walkFiles(stateDir(ws), wsSkip).map((p) => ({ root: 'workspace', path: p })));
  return files;
}
const baseOf = (root, env, ws) => (root === 'user' ? userDir(env) : stateDir(ws));

// yyyymmdd-hhmmss.mmm: two backups in the same second still sort by time (a counter `-2` only breaks a tie inside one millisecond).
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/Z$/, '').replace('T', '-');
const safeName = (s) => String(s).replace(/[^0-9A-Za-z.+_-]/g, '_');

const BACKUP_NAME = /^(\d{8}-\d{6}(?:\.\d{3})?)(?:-(\d+))?-(rollback-)?from-/;
const backupKey = (n) => { const m = BACKUP_NAME.exec(n); return { t: m[1], c: m[2] ? Number(m[2]) : 1 }; };

/** Backup folders, newest first. `rollback` ones (taken before a state restore) are marked in the name. */
export function listBackups(env) {
  const d = backupsDir(env);
  let names = [];
  try { names = fs.readdirSync(d); } catch { return []; }
  return names.filter((n) => BACKUP_NAME.test(n) && isDir(path.join(d, n)))
    .sort((a, b) => { const x = backupKey(a), y = backupKey(b); return x.t < y.t ? -1 : x.t > y.t ? 1 : x.c - y.c; }).reverse()
    .map((n) => ({ name: n, dir: path.join(d, n), rollback: /-rollback-from-/.test(n) }));
}

/**
 * Copies the state to `<user>/backups/<date-time>-from-<version>/` with a manifest (path + sha256 of every file).
 * Returns `null` when there is no state (a new install), `{ skipped: true, dir }` when the newest backup already holds exactly this state,
 * or `{ dir, files }`. Throws before the install writes anything when it cannot finish; a partial folder is removed.
 */
export function makeBackup({ env = process.env, ws = null, fromVersion = 'unknown', kind = '', rotate = true } = {}) {
  const list = stateFiles(env, ws);
  if (!list.length) return null;
  const entries = list.map((f) => {
    const buf = fs.readFileSync(path.join(baseOf(f.root, env, ws), f.path));
    return { root: f.root, path: f.path, sha256: sha(buf), size: buf.length, buf };
  });
  const key = (arr) => JSON.stringify(arr.map((e) => [e.root, e.path, e.sha256]));
  const newest = listBackups(env).find((b) => !b.rollback === !kind);
  const prev = newest && readJson(path.join(newest.dir, 'manifest.json'));
  if (prev && Array.isArray(prev.files) && key(prev.files) === key(entries)) return { skipped: true, dir: newest.dir };

  const root = backupsDir(env);
  const label = `from-${safeName(fromVersion)}`;
  const base = stamp(new Date());
  // The same instant as a backup that exists: the counter goes one above the highest seen, so the new one sorts newest.
  const used = listBackups(env).map((x) => x.name).filter((n) => n.startsWith(`${base}-`)).map((n) => backupKey(n).c);
  let name = used.length ? `${base}-${Math.max(...used) + 1}-${kind}${label}` : `${base}-${kind}${label}`;
  const dir = path.join(root, name);
  const roots = [userDir(env)];
  try {
    for (const e of entries) writeGuarded(path.join(dir, e.root, e.path), e.buf, roots, { mode: 0o600 });
    const manifest = { schema: BACKUP_SCHEMA, createdAt: new Date().toISOString(), fromVersion, kind: kind ? 'rollback' : 'install',
      files: entries.map(({ root: r, path: p, sha256, size }) => ({ root: r, path: p, sha256, size })) };
    writeGuarded(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', roots);
  } catch (e) {
    try { removeTreeGuarded(dir, roots); } catch {}
    throw e;
  }
  if (rotate) rotateBackups(env);
  return { dir, files: entries.length, created: true };
}

/** Keeps the newest KEEP_BACKUPS folders (by the time in the name, not by what is listed first). */
export function rotateBackups(env) {
  for (const old of listBackups(env).slice(KEEP_BACKUPS)) { try { removeTreeGuarded(old.dir, [userDir(env)]); } catch {} }
}

/**
 * Closes a backup taken with `rotate: false` once the install is over: when the state turned out byte-identical to what was copied
 * (the install wrote nothing to it), the copy is dropped, so an idempotent install leaves no new backup; otherwise the old ones are rotated.
 */
export function settleBackup(r, { env = process.env, ws = null } = {}) {
  if (!r || !r.created) return 'skipped';
  const m = readJson(path.join(r.dir, 'manifest.json'));
  const now = stateFiles(env, ws).map((f) => [f.root, f.path, sha(fs.readFileSync(path.join(baseOf(f.root, env, ws), f.path)))]);
  const was = m && Array.isArray(m.files) ? m.files.map((e) => [e.root, e.path, e.sha256]) : null;
  if (was && JSON.stringify(was) === JSON.stringify(now)) { try { removeTreeGuarded(r.dir, [userDir(env)]); } catch {} return 'dropped'; }
  rotateBackups(env);
  return 'kept';
}

/** The newest backup an install (not a rollback) made, with its manifest checked against the bytes on disk; `null` when none. */
export function newestBackup(env) {
  const b = listBackups(env).find((x) => !x.rollback);
  if (!b) return null;
  const m = readJson(path.join(b.dir, 'manifest.json'));
  if (!m || m.schema !== BACKUP_SCHEMA || !Array.isArray(m.files)) return { ...b, bad: 'manifest' };
  for (const f of m.files) {
    let buf;
    try { buf = fs.readFileSync(path.join(b.dir, f.root, f.path)); } catch { return { ...b, manifest: m, bad: `${f.root}/${f.path}` }; }
    if (sha(buf) !== f.sha256) return { ...b, manifest: m, bad: `${f.root}/${f.path}` };
  }
  return { ...b, manifest: m };
}

const restoreTargets = (b, env, ws) => b.manifest.files.filter((f) => !(f.root === 'workspace' && !ws)).map((f) => {
  const root = f.root === 'user' ? userDir(env) : stateDir(ws);
  return { from: path.join(b.dir, f.root, f.path), to: path.join(baseOf(f.root, env, ws), f.path), root };
});

/**
 * Checks, before anything is written, that every destination is writable and that neither the file there nor the bytes to put there
 * carry a schema newer than this AIPEx understands (throws SchemaNewerError). A restore is all or nothing.
 */
export function preflightRestore(b, { env = process.env, ws = null } = {}) {
  for (const t of restoreTargets(b, env, ws)) {
    assertWritable(t.to, { roots: [t.root] });
    refuseNewer(t.to);
    if (newerIn(fs.readFileSync(t.from, 'utf8'))) throw new SchemaNewerError(path.basename(t.to));
  }
}

/** Puts the files of a verified backup back (atomic write per file) after a preflight of all of them. Files created after the backup are left alone. Returns the count. */
export function restoreBackup(b, { env = process.env, ws = null } = {}) {
  preflightRestore(b, { env, ws });
  let n = 0;
  for (const t of restoreTargets(b, env, ws)) { writeGuarded(t.to, fs.readFileSync(t.from), [t.root]); n++; }
  return n;
}

// ---- runtime folders --------------------------------------------------------------------------------------------------

export const runtimeBase = (env) => userPath(env, 'runtime');
export const runtimeManifestOf = (dir) => readJson(path.join(dir, 'manifest.json'));

/** `'absent'`, `'same'` (every file equal and no extra file) or `'different'` for the runtime folder `dest` against `src` = `{ rel: Buffer }`. */
export function runtimeStatus(dest, src) {
  if (!fs.existsSync(dest)) return 'absent';
  if (!isDir(dest) || !runtimeManifestOf(dest)) return 'different';
  const have = walkFiles(dest);
  const want = [...Object.keys(src), 'manifest.json'].sort();
  if (have.length !== want.length || have.some((r, i) => r !== want[i])) return 'different';
  for (const [rel, buf] of Object.entries(src)) { try { if (!fs.readFileSync(path.join(dest, rel)).equals(buf)) return 'different'; } catch { return 'different'; } }
  return 'same';
}

/** A short hash of a folder's files (not its manifest, which carries a date),  for the `<version>-prev.<hash>` name. */
export function contentHash(dir) {
  const h = crypto.createHash('sha256');
  for (const rel of walkFiles(dir, (r) => r === 'manifest.json')) { h.update(rel); h.update('\0'); h.update(fs.readFileSync(path.join(dir, rel))); h.update('\0'); }
  return h.digest('hex').slice(0, 12);
}

/** Moves the runtime folder `dest` aside (never deletes different content). Returns the new folder name. */
export function preserveRuntime(dest, version, env) {
  const name = `${version}-prev.${contentHash(dest)}`;
  const to = path.join(runtimeBase(env), name);
  const roots = [userDir(env)];
  if (fs.existsSync(to)) removeTreeGuarded(dest, roots); // the same bytes are already kept under that name
  else renameGuarded(dest, to, roots);
  return name;
}

/** The runtime folder with the newest manifest `installedAt` (names only), or null. Used once, when no pointer exists yet. */
export function newestRuntimeDir(env) {
  let best = null;
  let names = [];
  try { names = fs.readdirSync(runtimeBase(env)); } catch { return null; }
  for (const n of names) {
    const m = runtimeManifestOf(path.join(runtimeBase(env), n));
    const at = m && typeof m.installedAt === 'string' ? m.installedAt : null;
    if (at && (!best || at > best.at)) best = { name: n, at };
  }
  return best && best.name;
}

export function readPointer(env) {
  const j = readJson(userPath(env, 'runtimeCurrent'));
  if (!j || j.schema !== POINTER_SCHEMA || typeof j.current !== 'string') return null;
  return { current: j.current, previous: typeof j.previous === 'string' ? j.previous : null };
}

/** Writes the pointer unless it already says this. */
export function writePointer(env, current, previous) {
  const cur = readPointer(env);
  if (cur && cur.current === current && cur.previous === previous) return;
  writeGuarded(userPath(env, 'runtimeCurrent'), JSON.stringify({ schema: POINTER_SCHEMA, current, previous }, null, 2) + '\n', [userDir(env)]);
}

export { posix, sha };

/** Removes a folder inside the user dir when it exists (staging and temp folders); never throws on a missing one. */
export function dropTree(dir, env) {
  if (fs.existsSync(dir)) removeTreeGuarded(dir, [userDir(env)]);
}
