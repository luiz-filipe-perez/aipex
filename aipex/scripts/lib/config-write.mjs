// Spec 012 §3: the one writer of user-layer configuration for onboarding. A change is journaled first (one line per
// key, one change id, `via: init`), the previous files are snapshotted, then the files are written and the whole
// configuration is loaded again; a load that fails puts the old files back. Every write goes through safe-fs.
// Only the user layer: the workspace layer is never written here (010 §4.2).
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { userDir, userPath, wsPath, stateDir } from './paths.mjs';
import { writeGuarded, removeGuarded, acquireLock } from './safe-fs.mjs';
import { loadEffectiveConfig } from './config-core.mjs';

const FILES = { policy: 'aipex/policy/1', accounts: 'aipex/accounts/1', catalog: 'aipex/catalog/1', config: 'aipex/config/1' };
const hash = (t) => (t === null ? null : crypto.createHash('sha256').update(t).digest('hex'));
const readRaw = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

/** The user files as the planner needs them: parsed content without schema/version, and the raw hash. */
export function readUserFiles(env) {
  const out = {};
  for (const name of Object.keys(FILES)) {
    const raw = readRaw(userPath(env, name));
    let obj = {};
    let bad = false;
    if (raw !== null) {
      try { const j = JSON.parse(raw); if (j && typeof j === 'object' && !Array.isArray(j)) { const { schema, version, ...rest } = j; obj = rest; } else bad = true; } catch { bad = true; }
    }
    out[name] = { obj, hash: hash(raw), bad };
  }
  return out;
}

/** Latest non-reverted journaled `{ to, at }` per key (user layer) (012 §6.1, 028 §3.6). */
export function lastJournaledMeta(env) {
  const entries = [];
  const reverted = new Set();
  const raw = readRaw(userPath(env, 'journal'));
  for (const line of raw ? raw.split('\n') : []) {
    if (!line) continue;
    try {
      const e = JSON.parse(line);
      if (e && e.layer === 'user' && e.revertOf) reverted.add(e.revertOf);
      else if (e && e.layer === 'user' && typeof e.key === 'string') entries.push(e);
    } catch { /* a torn line is skipped */ }
  }
  const last = new Map();
  for (const e of entries) if (!reverted.has(e.change)) last.set(e.key, { to: e.to, at: e.at }); // a rolled back change never happened
  return last;
}

/** Latest journaled `to` per key (user layer), so hand edits can be told from AIPEX's own writes (012 §6.1). */
export function lastJournaled(env) {
  const last = new Map();
  for (const [k, v] of lastJournaledMeta(env)) last.set(k, v.to);
  return last;
}

export const fileBody = (name, obj) => `${JSON.stringify({ schema: FILES[name], version: 1, ...obj }, null, 2)}\n`;

/** The one text of `CONFIG_BUSY` (en, pt, es): config-cmd, onboard-i18n and catalog show this same pair. */
export const CONFIG_BUSY_TEXT = ['Another aipex process is writing the configuration right now; run this again in a moment.', 'Outro processo do aipex está gravando a configuração agora; rode de novo em instantes.', 'Otro proceso de aipex está escribiendo la configuración ahora mismo; ejecútalo de nuevo en un momento.'];

const heldConfigLocks = new Map(); // lock file -> depth, so one process may nest the common lock (R2-N5)

/**
 * The common configuration lock `state/config.lock` (012 R2-N5): taken by `applyChange` (so init, pause, value, catalog and undo),
 * `writeLayer`, `reset --all-state` and its undo, and `hints off`; each takes it first, then the specific locks
 * (approvals, overrides) in alphabetical order, so there is no cycle. Writers that take only their own specific lock
 * (`writeOverrides`, `consumeApproval`/`issueApproval`, runtime pins, value record/delete, handoff, cortex) never take the
 * common one afterwards, which is what keeps it cycle free; `migrate` is a one-off with its own lock. Reentrant inside one process (a nested take only counts); across processes it
 * is `acquireLock`'s protocol (dead pid, stale lock). Returns the release, or null when another live holder keeps it.
 * Never hold it while waiting for a person.
 */
export function acquireConfigLock(env) {
  const file = path.join(userDir(env), 'state', 'config.lock');
  const depth = heldConfigLocks.get(file) || 0;
  let release = null;
  if (!depth) { release = acquireLock(file, [userDir(env)]); if (!release) return null; }
  heldConfigLocks.set(file, depth + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = heldConfigLocks.get(file) - 1;
    if (left > 0) { heldConfigLocks.set(file, left); return; }
    heldConfigLocks.delete(file);
    if (release) release();
  };
}

/**
 * `applyChange({ env, workspace, files, before, changes, via, why, now })` -> `{ ok, id }` or `{ ok: false, id: <code> }`.
 * `files` is `{ policy, accounts }` (new parsed objects), `before` the hashes read when the plan was made (exit 9 on drift).
 * `tolerateExisting` (the owner's pause, 012 §2.3): errors the configuration already had before this write, in files this
 * change does not touch, do not undo it; only an error the write itself adds does.
 */
export function applyChange(args) {
  const release = acquireConfigLock(args.env);
  if (!release) return { ok: false, id: 'CONFIG_BUSY' }; // another writer holds the common lock: nothing is written
  try { return applyChangeLocked(args); } finally { try { release(); } catch { /* a failed release must not hide the result or the real error */ } }
}

function applyChangeLocked({ env, workspace = null, files, before, changes, via = 'init', why = 'onboarding', now, tolerateExisting = false,
  layer = 'user', actor = { kind: 'human', label: 'cli' }, approvedBy = 'human', revertOf = null, extra = {} }) {
  // Spec 012 §3: workspace changes journal in the workspace; snapshots always stay in the user directory.
  const at_ = (name) => (layer === 'workspace' ? wsPath(workspace, name) : userPath(env, name));
  const roots = [userDir(env), ...(layer === 'workspace' ? [stateDir(workspace)] : [])];
  const at = new Date(now).toISOString();
  const id = `ch-${at.replace(/[-:]/g, '').slice(0, 15)}-${crypto.randomBytes(2).toString('hex')}`;
  const old = {};
  for (const name of Object.keys(FILES).filter((n) => n in before)) { // a caller lists the files it read
    old[name] = readRaw(at_(name));
    if (hash(old[name]) !== before[name]) return { ok: false, id: 'CONFIG_CONCURRENT' };
  }
  const known = tolerateExisting ? new Set(loadEffectiveConfig({ workspace, env, now }).errors.map((e) => `${e.id}|${e.key}`)) : null;
  const touched = Object.keys(old).filter((n) => changes.some((c) => c.file === n));
  if (!touched.length) return { ok: true, id: null };
  // snapshot of what is about to change (the journal says which snapshot)
  for (const n of touched) if (old[n] !== null) writeGuarded(`${userPath(env, 'snapshots')}/${id}/${n}.json`, old[n], roots);
  // journal first: a failed journal write aborts before any file changes
  const lines = changes.map((c, i) => JSON.stringify({
    schema: 'aipex/journal/1', id: `${id}-${i + 1}`, change: id, at, layer, key: c.key, from: c.from, to: c.to,
    actor, why, via, approvedBy, raisesSpend: !!(c.raisesSpend ?? c.raises), raisesPermissiveness: !!(c.raisesPermissiveness ?? c.raises),
    expiresAt: null, revertOf, ...extra,
  })).join('\n');
  writeGuarded(at_('journal'), `${lines}\n`, roots, { append: true });
  for (const n of touched) writeGuarded(at_(n), fileBody(n, files[n]), roots);
  const check = loadEffectiveConfig({ workspace, env, now });
  if (!check.ok && !(known && check.errors.every((e) => known.has(`${e.id}|${e.key}`)))) {
    for (const n of touched) { if (old[n] === null) removeGuarded(at_(n), roots); else writeGuarded(at_(n), old[n], roots); }
    writeGuarded(at_('journal'), `${JSON.stringify({ schema: 'aipex/journal/1', id: `${id}-undo`, change: id, at, layer, key: '*', from: null, to: null, actor: { kind: 'human', label: 'cli' }, why: 'config did not validate', via, approvedBy: 'none-needed', raisesSpend: false, raisesPermissiveness: false, expiresAt: null, revertOf: id })}\n`, roots, { append: true });
    return { ok: false, id: 'CONFIG_INVALID', errors: check.errors };
  }
  return { ok: true, id };
}
