// Spec 013: read side shared by the SessionStart hook and the effective-config loader. Tolerant: any failure is "none".
import fs from 'node:fs';
import { wsPath } from './paths.mjs';
import { parseFile, effective, injection, preferences } from './adjust-core.mjs';

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
function view(ws, at) {
  if (!ws) return null;
  const l = parseFile(read(wsPath(ws, 'adjustmentsLocal')));
  const t = parseFile(read(wsPath(ws, 'adjustments')));
  if (l.errors.length || t.errors.length) return null; // a malformed file is read as a whole or not at all (013 §3.1)
  return effective(l.items, t.items, at);
}
/** The SessionStart block (`id: rule` lines) within `cap` characters, or ''. */
export function loadAdjustments(ws, at, cap) {
  try { const v = view(ws, at); return v ? injection(v, cap).text : ''; } catch { return ''; }
}
/** Spec 016 `preferences[]`. */
export function loadPreferences(ws, at) {
  try { const v = view(ws, at); return v ? preferences(v) : []; } catch { return []; }
}
