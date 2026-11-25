// The only place AIPEx writes or removes files. Every call checks assertWritable against its allowed roots.
import fs from 'node:fs';
import path from 'node:path';
import { assertWritable, assertContained } from './paths.mjs';

/**
 * Writes `data` to `file`, inside `roots` only. Default: atomic (temp file + rename).
 * `append` appends; `exclusive` fails with EEXIST when the file exists; `mode` sets permissions.
 */
export function writeGuarded(file, data, roots, { append = false, exclusive = false, mode } = {}) {
  assertWritable(file, { roots });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (mode === undefined) { try { mode = fs.statSync(file).mode & 0o7777; } catch {} } // keep an existing file's mode
  if (append) fs.appendFileSync(file, data);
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
 * The interactive terminal (`/dev/tty`, the Windows console), never stdout or stderr: a writer that writes
 * once and closes, or null when the process has no terminal (Spec 012 §4.3).
 */
export function openTerminal() {
  let fd;
  try { fd = fs.openSync(process.platform === 'win32' ? 'CONOUT$' : '/dev/tty', 'w'); } catch { return null; }
  return (text) => { try { fs.writeSync(fd, text); } finally { fs.closeSync(fd); } };
}

/** Removes one file (missing is fine), inside `roots` only. */
export function removeGuarded(file, roots) {
  assertWritable(file, { roots });
  fs.rmSync(file, { force: true });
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
