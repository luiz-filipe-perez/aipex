// Runtime version pins and global-hook guard store (`~/.aipex/state/runtime-pins.json`, Spec 025 §3.2).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { userDir, userPath } from './paths.mjs';
import { atomicWriteJson } from './common-workspace.mjs';
import { acquireLock } from './safe-fs.mjs';

export const PIN_SCHEMA = 'aipex/runtime-pins/1';

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const isPlainObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const errWith = (code, id, msg) => { const e = new Error(msg); e.code = code; e.id = id; return e; };

export function pinLockFile(env = process.env) {
  return path.join(path.dirname(userPath(env, 'runtimePins')), 'runtime-pins.lock');
}

export function realpathOrResolve(p) {
  const abs = path.resolve(String(p));
  try { return fs.realpathSync(abs); } catch { return abs; }
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
export function parseSemver(v) {
  const m = SEMVER_RE.exec(String(v));
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || null };
}

export function compareSemverDesc(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return String(b).localeCompare(String(a));
  if (pa.major !== pb.major) return pb.major - pa.major;
  if (pa.minor !== pb.minor) return pb.minor - pa.minor;
  if (pa.patch !== pb.patch) return pb.patch - pa.patch;
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return -1;
  if (!pb.pre) return 1;
  return pb.pre.localeCompare(pa.pre);
}

/** Reads and validates `state/runtime-pins.json`. Absent -> empty; unreadable -> exit 1; malformed -> exit 3; newer schema -> exit 8. */
export function readPins(env = process.env) {
  const file = userPath(env, 'runtimePins');
  let raw;
  try {
    raw = fs.readFileSync(file);
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      return { present: false, hash: '', data: { schema: PIN_SCHEMA, pins: {}, guard: [] } };
    }
    throw errWith(1, 'PIN_UNREADABLE', `cannot read runtime pins: ${e.message}`);
  }
  const hash = sha(raw);
  let j;
  try { j = JSON.parse(raw.toString('utf8')); } catch { throw errWith(3, 'PIN_MALFORMED', 'runtime-pins.json is not valid JSON'); }
  if (!isPlainObj(j) || typeof j.schema !== 'string') throw errWith(3, 'PIN_MALFORMED', 'runtime-pins.json missing schema');
  const sm = /^aipex\/runtime-pins\/(\d+)$/.exec(j.schema);
  if (!sm) throw errWith(3, 'PIN_MALFORMED', `invalid runtime-pins schema: ${j.schema}`);
  const ver = Number(sm[1]);
  if (ver > 1) throw errWith(8, 'SCHEMA_NEWER', `runtime-pins schema ${j.schema} is newer than supported`);
  if (ver !== 1) throw errWith(3, 'PIN_MALFORMED', `invalid runtime-pins schema: ${j.schema}`);
  if (!isPlainObj(j.pins) || !Array.isArray(j.guard)) throw errWith(3, 'PIN_MALFORMED', 'runtime-pins.json pins/guard invalid');
  const pins = {};
  for (const [k, v] of Object.entries(j.pins)) {
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw errWith(3, 'PIN_MALFORMED', `runtime-pins.json pins[${k}] invalid`);
    pins[k] = [...v];
  }
  if (j.guard.some((x) => typeof x !== 'string')) throw errWith(3, 'PIN_MALFORMED', 'runtime-pins.json guard invalid');
  return { present: true, hash, data: { schema: PIN_SCHEMA, pins, guard: [...j.guard] } };
}

export function writePins(env, data) {
  atomicWriteJson(userPath(env, 'runtimePins'), data, [userDir(env)]);
}

export const INSTALLED_SCHEMA = 'aipex/installed/1';

/** The harnesses the installer was run for, in the order first chosen (Spec 038 R10). Absent or unreadable -> []. */
export function readInstalled(env = process.env) {
  try {
    const j = JSON.parse(fs.readFileSync(userPath(env, 'installed'), 'utf8'));
    return j.schema === INSTALLED_SCHEMA && Array.isArray(j.harnesses) ? j.harnesses.filter((h) => typeof h === 'string') : [];
  } catch { return []; }
}

/** Adds (only the first time when `explicit` is false) or removes harnesses; writes only on a change. */
export function recordInstalled(harnesses, { env = process.env, explicit = true, remove = false } = {}) {
  return withPinLock(env, () => {
    const cur = readInstalled(env);
    if (!explicit && !remove && cur.length) return;
    const next = remove ? cur.filter((h) => !harnesses.includes(h)) : [...new Set([...cur, ...harnesses])];
    if (next.join() !== cur.join()) atomicWriteJson(userPath(env, 'installed'), { schema: INSTALLED_SCHEMA, harnesses: next }, [userDir(env)]);
  });
}

export function withPinLock(env, fn) {
  const release = acquireLock(pinLockFile(env), [userDir(env)]);
  if (!release) throw errWith(1, 'PIN_LOCK_TIMEOUT', 'could not acquire runtime-pins.lock');
  try { return fn(); } finally { release(); }
}

/** Records `ws` (realpath'd) under `ver` and removes it from all other versions (keeping empty lists). */
export function recordInstallPin(ws, ver, { env = process.env, guard = false } = {}) {
  const target = realpathOrResolve(ws);
  return withPinLock(env, () => {
    const { data } = readPins(env);
    let changed = !Object.hasOwn(data.pins, ver);
    if (!Object.hasOwn(data.pins, ver)) data.pins[ver] = [];
    for (const [k, list] of Object.entries(data.pins)) {
      if (k === ver) continue;
      const next = list.filter((p) => p !== target);
      if (next.length !== list.length) { data.pins[k] = next; changed = true; }
    }
    if (!data.pins[ver].includes(target)) {
      data.pins[ver] = [...data.pins[ver], target].sort();
      changed = true;
    }
    if (guard && !data.guard.includes(ver)) {
      data.guard = [...data.guard, ver].sort();
      changed = true;
    }
    if (changed) writePins(env, data);
    return data;
  });
}

/** Adds `ver` to `guard` in `state/runtime-pins.json`. */
export function recordGuardPin(ver, { env = process.env } = {}) {
  return withPinLock(env, () => {
    const { data } = readPins(env);
    if (!data.guard.includes(ver)) {
      data.guard = [...data.guard, ver].sort();
      writePins(env, data);
    }
    return data;
  });
}

/** Peeks remaining pin count for `ver` if `ws` were uninstalled, without writing. */
export function peekRemainingPins(ws, ver, { env = process.env } = {}) {
  const target = realpathOrResolve(ws);
  const { present, data } = readPins(env);
  if (!present) return { remainingPins: 0 };
  return { remainingPins: (data.pins[ver] || []).filter((p) => p !== target).length };
}

/** Removes `ws` from all versions in `state/runtime-pins.json` and returns remaining pin count for `ver`. */
export function removeUninstallPin(ws, ver, { env = process.env } = {}) {
  const target = realpathOrResolve(ws);
  return withPinLock(env, () => {
    const { present, data } = readPins(env);
    if (!present) return { remainingPins: 0 };
    let changed = false;
    for (const [k, list] of Object.entries(data.pins)) {
      const next = list.filter((p) => p !== target);
      if (next.length !== list.length) { data.pins[k] = next; changed = true; }
    }
    if (changed) writePins(env, data);
    return { remainingPins: (data.pins[ver] || []).length };
  });
}
