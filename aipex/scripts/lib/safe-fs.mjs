// The only place AIPEx writes or removes files. Every call checks assertWritable against its allowed roots.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { assertWritable, assertContained, inside } from './paths.mjs';
import { SchemaNewerError, newerIn, installSchemaNewerHandler } from './state-schema.mjs';
import { lang as envLang } from './common-i18n.mjs';
import { commandFor } from './win-cmd.mjs';

installSchemaNewerHandler(() => envLang());

// Spec 044 R2: a state file written by a newer AIPEx is never overwritten or appended to. Reads at most 1 MiB (head and tail of a longer log).
const GUARD_BYTES = 1 << 20;
export function refuseNewer(file) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0)); } catch { return; } // O_NONBLOCK: a FIFO here must not hang the open
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return; // a FIFO, socket or device holds no state to protect
    const { size } = st;
    if (!size) return;
    const read = (pos, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, pos); return b.toString('utf8'); };
    const text = size <= GUARD_BYTES ? read(0, size) : `${read(0, GUARD_BYTES / 2)}\n${read(size - GUARD_BYTES / 2, GUARD_BYTES / 2)}`;
    if (newerIn(text)) throw new SchemaNewerError(path.basename(file));
  } catch (e) { if (e instanceof SchemaNewerError) throw e; } finally { fs.closeSync(fd); }
}

/**
 * Writes `data` to `file`, inside `roots` only. Default: atomic (temp file + rename).
 * `append` appends; `exclusive` fails with EEXIST when the file exists; `mode` sets permissions.
 */
export function writeGuarded(file, data, roots, { append = false, exclusive = false, mode } = {}) {
  assertWritable(file, { roots });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!exclusive) refuseNewer(file);
  if (mode === undefined) { try { mode = fs.statSync(file).mode & 0o7777; } catch {} } // keep an existing file's mode
  if (append) {
    // A torn earlier append (no final newline) must never swallow this line: start a fresh one.
    let torn = false;
    try {
      const fd = fs.openSync(file, 'r');
      try {
        const size = fs.fstatSync(fd).size;
        if (size > 0) { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, size - 1); torn = b[0] !== 0x0a; }
      } finally { fs.closeSync(fd); }
    } catch { /* missing or unreadable: plain append */ }
    fs.appendFileSync(file, torn ? (typeof data === 'string' ? `\n${data}` : Buffer.concat([Buffer.from('\n'), data])) : data);
  }
  else if (exclusive) fs.writeFileSync(file, data, { flag: 'wx' });
  else {
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, file);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      throw e;
    }
  }
  if (mode !== undefined) { try { fs.chmodSync(file, mode); } catch {} }
}

/**
 * Reads `file` as text (or, with `raw`, as a Buffer) only when it is a regular file (not a symlink) whose realpath stays inside `dir`; throws otherwise.
 * O_NONBLOCK: a swap to a FIFO between lstat and open cannot hang the open. One descriptor: the checks and the read look at the same inode, so a swap after the check cannot redirect the read.
 */
export function readRegularIn(file, dir, { maxBytes, raw = false } = {}) {
  // lstat must say regular file: a symlink, FIFO, socket or device is refused before open (a FIFO would block forever).
  if (!fs.lstatSync(file).isFile()) throw new Error(`refusing to read a symlink or non-regular file: ${file}`);
  if (!inside(fs.realpathSync(file), fs.realpathSync(dir))) throw new Error(`refusing to read outside ${dir}: ${file}`);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error(`not a regular file: ${file}`);
    if (maxBytes !== undefined && st.size > maxBytes) {
      throw new Error(`file exceeds ${maxBytes} bytes (${st.size} bytes): ${file}`);
    }
    return raw ? fs.readFileSync(fd) : fs.readFileSync(fd, 'utf8'); // `raw`: a Buffer, bytes untouched
  } finally { fs.closeSync(fd); }
}

/**
 * The interactive terminal (`/dev/tty`, the Windows console), never stdout or stderr: a writer that writes
 * once and closes, or null when the process has no terminal (Spec 012 §4.3).
 */
export function openTerminal() {
  let fd;
  try { fd = fs.openSync(process.platform === 'win32' ? 'CONOUT$' : '/dev/tty', 'w'); } catch { return null; }
  return (text) => { try { fs.writeSync(fd, text); } finally { fs.closeSync(fd); } };
}

/** Cuts `file` back to `size` bytes, inside `roots` only (undoes a partial append). */
export function truncateGuarded(file, size, roots) {
  assertWritable(file, { roots });
  fs.truncateSync(file, size);
}

/** Removes one file (missing is fine), inside `roots` only. */
export function removeGuarded(file, roots) {
  assertWritable(file, { roots });
  fs.rmSync(file, { force: true });
}

/** Renames `from` to `to` (a file or a folder), both inside `roots`; the destination's folder is created. Atomic on one file system. */
export function renameGuarded(from, to, roots) {
  assertWritable(from, { roots });
  assertWritable(to, { roots });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
}

/** Creates a symbolic link `link` -> `target` (spec 045): the link's own place is checked against `roots`; an existing path there is never replaced. */
export function symlinkGuarded(target, link, roots) {
  assertWritable(link, { roots });
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : undefined);
}

/** Removes `link` only when it is a symbolic link (spec 045 undo); anything else is left alone. Returns whether it removed one. */
export function removeLinkGuarded(link, roots) {
  assertWritable(link, { roots });
  let st; try { st = fs.lstatSync(link); } catch { return false; }
  if (!st.isSymbolicLink()) return false;
  fs.unlinkSync(link);
  return true;
}

/**
 * Puts `from` back at `to` without ever overwriting: a file is hard-linked (EEXIST if `to` appeared meanwhile, atomically) and the source removed;
 * where hard links are not available it is copied with COPYFILE_EXCL. A folder uses a plain rename, which POSIX refuses over a non-empty folder or a file.
 * Throws EEXIST when something is already at `to`; the source is then left untouched.
 */
export function restoreNoClobber(from, to, roots) {
  assertWritable(from, { roots });
  assertWritable(to, { roots });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (fs.lstatSync(from).isDirectory()) { fs.renameSync(from, to); return; }
  try { fs.linkSync(from, to); } catch (e) {
    if (!['EPERM', 'EXDEV', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK'].includes(e?.code)) throw e;
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
  }
  fs.rmSync(from, { force: true });
}

/** Removes `rels` (relative to `base`) and then the directories left empty, never above `stop`. */
export function removeListed(base, rels, stop) {
  const dirs = new Set();
  for (const rel of rels) {
    const f = path.resolve(base, rel);
    if (path.isAbsolute(rel) || !inside(f, stop) || f === stop) continue;
    removeGuarded(f, [stop]);
    for (let d = path.dirname(f); inside(d, stop); d = path.dirname(d)) { dirs.add(d); if (d === stop) break; }
  }
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) removeEmptyDir(d, [stop]);
}

// ---- short-lived lock files (015 §4.3, 018 §4, 023 §3.11): one protocol for every lock AIPEx takes ----

const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
const sleepMs = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** What a lock file holds right now, read through one descriptor: its identity (dev, ino), bytes and mtime; null when absent. */
function observeLock(file) {
  let fd;
  for (let i = 0; ; i++) {
    try { fd = fs.openSync(file, 'r'); break; } catch (e) {
      if (e.code === 'ENOENT') return null;
      if (!winBusy(e) || i >= 50) throw e;
      sleepMs(5); // Windows: a pending delete clears in a moment
    }
  }
  try {
    const st = fs.fstatSync(fd);
    return { dev: st.dev, ino: st.ino, mtimeMs: st.mtimeMs, text: fs.readFileSync(fd, 'utf8') };
  } finally { fs.closeSync(fd); }
}
// Windows answers EPERM/EACCES/EBUSY, not EEXIST, while a lock being removed by another process is still pending delete.
const winBusy = (e) => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(e.code);
const sameLock = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino && a.text === b.text;

/** Age after which a lock with unreadable content or a holder on another host is stale (015 §4.3.1). */
export const LOCK_STALE_MS = 30 * 1000;
/**
 * Last resort for a lock whose pid is alive on this host but whose holder cannot be told apart from a later process
 * that reused the pid (no start time recorded, or none readable on this OS): stale after this age. These locks guard
 * critical sections of milliseconds, so ten minutes is far past any live holder (015 §4.3.1).
 */
export const LIVE_LOCK_MAX_AGE_MS = 10 * 60 * 1000;

let bootId;
/**
 * When process `pid` started, as `{ start, boot }`: Linux `/proc/<pid>/stat` field 22 (clock ticks since boot) and
 * `/proc/sys/kernel/random/boot_id`. Null where it cannot be read cheaply (macOS, win32, no /proc, the pid gone).
 * The same process always gives the same value; a later process that reuses the pid gives another one.
 */
export function processStart(pid) {
  let stat;
  try { stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); } catch { return null; }
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' '); // after "pid (comm) ": field 3 is fields[0]
  const start = fields[19];
  if (!/^\d+$/.test(start || '')) return null;
  if (bootId === undefined) { try { bootId = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch { bootId = null; } }
  return bootId ? { start, boot: bootId } : { start };
}

/**
 * A lock is stale only when its holder cannot be running. Its holder is the pid (JSON `{ pid, host, start?, boot? }`,
 * or the older `"<pid> <iso>"`) on this host: a dead pid is stale at once; a live pid whose recorded start (or boot id)
 * differs from the running process's is a reused pid, stale at once; a live pid with the same start is never stale,
 * however old the file. When the start cannot be compared (not recorded, or not readable here) a live pid is stale
 * only after `LIVE_LOCK_MAX_AGE_MS`. Unreadable content (a lock being written) or a holder on another host falls back
 * to age: stale after `staleMs`. `startOf` reads a pid's start (injected by tests).
 */
export function lockIsStale(obs, staleMs, now = Date.now(), startOf = processStart) {
  let holder = null;
  try { holder = JSON.parse(obs.text); } catch { const m = /^(\d+)\s/.exec(obs.text); if (m) holder = { pid: Number(m[1]) }; }
  const pid = holder && holder.pid;
  if (Number.isInteger(pid) && pid > 0 && (holder.host === undefined || holder.host === os.hostname())) {
    if (!pidAlive(pid)) return true;
    const running = typeof holder.start === 'string' ? startOf(pid) : null;
    if (running) return running.start !== holder.start || (!!holder.boot && !!running.boot && running.boot !== holder.boot);
    return now - obs.mtimeMs > LIVE_LOCK_MAX_AGE_MS;
  }
  return now - obs.mtimeMs > staleMs;
}

/** The bytes a lock or guard holds: this process's pid, host and, where readable, start time. */
const holderText = (startOf, extra) => JSON.stringify({ pid: process.pid, host: os.hostname(), ...(startOf(process.pid) || {}), ...extra });

/** The guard of one lock instance: named after its identity (dev, ino, bytes), so another instance never shares it. */
export const lockGuardPath = (file, obs) =>
  `${file}.break-${crypto.createHash('sha256').update(`${obs.dev}:${obs.ino}:${obs.text}`).digest('hex').slice(0, 16)}`;

/**
 * Removes the lock instance `obs` saw at `file`, and only that one. The removal runs under a guard file named after that
 * instance (`<file>.break-<id>`, exclusive create): every removal of `file`, a stale break or a holder's own release,
 * goes through the guard of the instance it removes, and `file` is only ever re-created by an exclusive create once it is
 * gone, so while the guard is held and `file` is still that instance nobody else can unlink or replace it. A guard whose
 * holder is dead is broken the same way (at most two levels). Returns whether `obs` was removed.
 */
function removeObservedLock(file, roots, obs, { staleMs, startOf, hooks = {} }, depth = 0) {
  const guard = lockGuardPath(file, obs);
  assertWritable(guard, { roots });
  try {
    fs.writeFileSync(guard, holderText(startOf, { at: new Date().toISOString() }), { flag: 'wx' });
  } catch (e) {
    if (winBusy(e)) return false;
    if (e.code !== 'EEXIST') throw e;
    const g = observeLock(guard);
    if (g && depth < 2 && lockIsStale(g, staleMs, Date.now(), startOf)) removeObservedLock(guard, roots, g, { staleMs, startOf }, depth + 1);
    return false;
  }
  try {
    if (!sameLock(observeLock(file), obs)) return false;
    if (hooks.underGuard) hooks.underGuard(obs); // between the check and the unlink, the window the guard closes
    assertWritable(file, { roots });
    try { fs.unlinkSync(file); } catch (e) { if (winBusy(e)) return false; throw e; }
    return true;
  } catch (e) {
    if (winBusy(e)) return false;
    throw e;
  } finally { fs.rmSync(guard, { force: true }); }
}

/**
 * Takes the lock `file` (inside `roots`) by exclusive create and returns its release function, or null when another
 * live holder still has it after `tries` attempts `waitMs` apart. A stale lock (`lockIsStale`) is removed only through
 * `removeObservedLock`, tied to the instance observed, then the exclusive create is retried; a fresh lock or one with
 * a live holder's is never removed. The release removes this process's own instance the same way, never a later one.
 * `hooks.onStale(obs)` runs between judging a lock stale and breaking it, and `hooks.underGuard(obs)` while the guard
 * is held: tests use them to interleave contenders deterministically. `startOf` reads a pid's start (tests inject it).
 */
export function acquireLock(file, roots, { tries = 50, waitMs = 40, staleMs = LOCK_STALE_MS, at = Date.now(), hooks = {}, startOf = processStart } = {}) {
  const text = holderText(startOf, { at: new Date(at).toISOString(), nonce: crypto.randomBytes(8).toString('hex') }) + '\n';
  let denied = null; // a Windows denial that never clears is a real permission problem, not a busy lock
  for (let i = 0; i < tries; i++) {
    try {
      writeGuarded(file, text, roots, { exclusive: true });
      const own = observeLock(file);
      if (!own || own.text !== text) throw Object.assign(new Error(`lock lost right after it was taken: ${file}`), { code: 'LOCK_LOST' });
      return () => { // a busy answer on Windows would leave our own lock behind: try again while it is still ours
        for (let n = 0; !removeObservedLock(file, roots, own, { staleMs, startOf }) && process.platform === 'win32' && n < 50 && sameLock(observeLock(file), own); n++) sleepMs(5);
      };
    } catch (e) {
      if (winBusy(e)) denied = e; else if (e.code !== 'EEXIST') throw e; else denied = null;
    }
    let obs;
    try { obs = observeLock(file); } catch { sleepMs(waitMs); continue; } // unreadable: never judged stale, so never removed
    if (!obs) continue; // released meanwhile: try the exclusive create again
    if (lockIsStale(obs, staleMs, Date.now(), startOf)) {
      if (hooks.onStale) hooks.onStale(obs);
      if (removeObservedLock(file, roots, obs, { staleMs, startOf, hooks })) continue;
    }
    sleepMs(waitMs);
  }
  if (denied && !fs.existsSync(file)) throw denied;
  return null;
}

/**
 * Spec 015 §4.6, the one exception to "never write in AIPe's folders": checks that `dir` is
 * exactly `<legacyRoot>/mod`, is a real folder (not a symlink), and stays inside `legacyRoot` after realpath.
 */
export function checkLegacyTree(dir, legacyRoot) {
  if (path.resolve(dir) !== path.join(path.resolve(legacyRoot), 'mod')) throw new Error(`not the legacy folder of ${legacyRoot}`);
  if (fs.lstatSync(dir).isSymbolicLink()) throw new Error('the legacy folder is a symlink');
  assertContained(dir, [legacyRoot]);
}

/** Removes the legacy folder after checkLegacyTree passes (checked again here, right before the recursive removal). */
export function removeLegacyTree(dir, legacyRoot) {
  checkLegacyTree(dir, legacyRoot);
  fs.rmSync(dir, { recursive: true });
}

/** Removes `dir` when it is empty, inside `roots` only; returns whether it was removed. */
export function removeEmptyDir(dir, roots) {
  assertWritable(dir, { roots });
  try { fs.rmdirSync(dir); return true; } catch { return false; }
}

/**
 * Removes the folder `dir` and everything in it, inside `roots` only and never `dir` equal to a root. Refuses when `dir`
 * is a symlink or sits behind one (the root included); links inside it are removed as links, never followed.
 */
export function removeTreeGuarded(dir, roots) {
  assertWritable(dir, { roots });
  if (roots.some((r) => path.resolve(r) === path.resolve(dir))) throw new Error(`refusing to remove a root: ${dir}`);
  const root = roots.map((r) => path.resolve(r)).find((r) => path.resolve(dir).startsWith(r + path.sep));
  // the root and every step from it down to `dir` must be a real folder: a link anywhere would send the removal outside
  for (const p of [root, ...path.relative(root, path.resolve(dir)).split(path.sep).map((_, i, a) => path.join(root, ...a.slice(0, i + 1)))]) {
    if (fs.lstatSync(p).isSymbolicLink()) throw new Error(`refusing to remove through a symlink: ${p}`);
  }
  fs.rmSync(dir, { recursive: true });
}

/** Creates an empty directory, inside `roots` only. Unlike `writeGuarded` it may create AIPe's `.aipe/` marker, for throwaway fixtures. */
export function makeDirGuarded(dir, roots) {
  const inside = roots.some((r) => { const rel = path.relative(path.resolve(r), path.resolve(dir)); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); });
  if (!inside) throw Object.assign(new Error(`refusing to create outside the allowed roots: ${dir}`), { code: 'OUTSIDE_ROOTS' });
  fs.mkdirSync(dir, { recursive: true });
}

/**
 * Runs `cmd` (no shell, except for a Windows `.cmd` shim: win-cmd.mjs) with its stdout sent to a fresh temp file and returns that text; throws on any failure (missing binary,
 * timeout, exit != 0). For programs that cut their output at 64 KiB when stdout is a pipe. The temp folder is always removed.
 */
export function execToText(cmd, args, { cwd, env, timeout } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-agentop-'));
  let fd = null;
  try {
    const file = path.join(dir, 'out');
    fd = fs.openSync(file, 'w');
    const c = commandFor(cmd, args, env || process.env);
    execFileSync(c.file, c.args, { cwd, env, timeout, shell: c.shell, stdio: ['ignore', fd, 'ignore'], windowsHide: true });
    fs.closeSync(fd); fd = null;
    return fs.readFileSync(file, 'utf8');
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* already closed */ } }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
