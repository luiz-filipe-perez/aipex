// Shell-side access to `<ws>/.aipex/router/learned.json` (Spec 030 §3.4). Written atomically; read errors never throw.
import fs from 'node:fs';
import { wsPath, stateDir } from './paths.mjs';
import { writeGuarded } from './safe-fs.mjs';
import { isNewer } from './state-schema.mjs';
import { reconcileFloors, LEARNED_SCHEMA } from './learn-core.mjs';

/** `{ file, warning }`: `file` is null when there is none; `warning` is `LEARNED_UNREADABLE` on a bad file. */
export function readLearned(ws) {
  let text;
  try { text = fs.readFileSync(wsPath(ws, 'learned'), 'utf8'); } catch { return { file: null, warning: null }; }
  try {
    const j = JSON.parse(text);
    if (isNewer(j)) return { file: null, warning: 'LEARNED_UNREADABLE', newer: true };
    if (!j || j.schema !== LEARNED_SCHEMA || !Array.isArray(j.floors)) return { file: null, warning: 'LEARNED_UNREADABLE' };
    return { file: j, warning: null };
  } catch { return { file: null, warning: 'LEARNED_UNREADABLE' }; }
}

export const writeLearned = (ws, file) => writeGuarded(wsPath(ws, 'learned'), `${JSON.stringify(file, null, 2)}\n`, [stateDir(ws)]);

/** The active floors `route` may use now (the seventh pure input): `{ floors, warning }`. `floors` is null when learning is off,
 *  there is no file, it is unreadable (`warning: LEARNED_UNREADABLE`) or it has no recorded `gate` (defence in depth, 030 §8). */
export function learnedFloorsFor(ws, effective, catalog, nowMs, lines = null) {
  if (!ws || !effective.policy.learning || effective.policy.learning.enabled !== true) return { floors: null, warning: null };
  const { file, warning } = readLearned(ws);
  if (!file) return { floors: null, warning };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(file.gate || ''))) return { floors: null, warning: null };
  const live = reconcileFloors(file.floors, { catalog, now: nowMs, lines }).filter((f) => f.status === 'active');
  return { floors: live.length ? live : null, warning: null };
}
