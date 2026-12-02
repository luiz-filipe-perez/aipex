// Spec 013: read side shared by the SessionStart hook and the effective-config loader. Tolerant: any failure is "none".
// Gate (QA-013-r2): an item is injected only if the USER's own journal (outside the repo) holds an approval for its
// workspace, id and hash (rule + kind). The repo's files and journal never count; unapproved items are listed, not injected.
import fs from 'node:fs';
import { wsPath, userPath } from './paths.mjs';
import { parseFile, effective, injection, preferences, approvalHash } from './adjust-core.mjs';

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
export function workspaceId(ws) { try { const w = JSON.parse(read(wsPath(ws, 'workspace'))); return typeof w.id === 'string' ? w.id : null; } catch { return null; } }
/** `id -> approved hash` from the user journal, this workspace only; the last entry carrying `approval` wins (null = revoked). */
export function approvals(ws, env, wsId = workspaceId(ws)) {
  const m = new Map();
  for (const l of read(userPath(env, 'journal')).split('\n')) {
    try { const e = JSON.parse(l); if (e.workspace === wsId && typeof e.key === 'string' && e.key.startsWith('adjustments.') && (e.approval === null || typeof e.approval === 'string')) m.set(e.key.slice(12), e.approval); } catch {}
  }
  return m;
}
function view(ws, at, env = process.env) {
  if (!ws) return null;
  const files = [['adjustments.local.md', parseFile(read(wsPath(ws, 'adjustmentsLocal')))], ['adjustments.md', parseFile(read(wsPath(ws, 'adjustments')))]];
  const wsId = workspaceId(ws); const ap = approvals(ws, env, wsId);
  let pending = 0;
  const keep = (list) => list.filter((it) => { if (it.state !== 'active') return true; if (ap.get(it.id) === approvalHash(wsId, it)) return true; pending++; return false; });
  const [l, t] = files.map(([, p]) => keep(p.items));
  const notes = files.flatMap(([f, p]) => p.errors.map((e) => `${e.id} ${f}:${e.line} ignored: aipex adjust list`));
  return { eff: effective(l, t, at), pending, notes };
}
/** The SessionStart block (framed `id: rule` lines) within `cap` characters, or ''. */
export function loadAdjustments(ws, at, cap, env = process.env) {
  try { const v = view(ws, at, env); return v ? injection(v.eff, cap, v.pending, v.notes).text : ''; } catch { return ''; }
}
/** Spec 016 `preferences[]`. */
export function loadPreferences(ws, at, env = process.env) {
  try { const v = view(ws, at, env); return v ? preferences(v.eff) : []; } catch { return []; }
}
