// Spec 013: read side shared by the SessionStart hook and the effective-config loader. Tolerant: any failure is "none".
// Gate (QA-013-r2): an item is injected only if the USER's own journal (outside the repo) holds an approval for its
// workspace, id and hash (rule + kind). The repo's files and journal never count; unapproved items are listed, not injected.
import fs from 'node:fs';
import { wsPath, userPath } from './paths.mjs';
import { parseFile, effective, injection, preferences, approvalHash, positive } from './adjust-core.mjs';

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
export function workspaceId(ws) { try { const w = JSON.parse(read(wsPath(ws, 'workspace'))); return typeof w.id === 'string' ? w.id : null; } catch { return null; } }
/** The real path of the workspace: an approval is bound to this machine's folder, not to an id anyone can copy (QA-013-r3 N2). */
export function rootOf(ws) { try { return fs.realpathSync(ws); } catch { return String(ws); } }
/** `id -> { hash, by }` from the user journal, this workspace id AND folder only; the last entry carrying `approval` wins (null = revoked). */
export function approvals(ws, env, wsId = workspaceId(ws)) {
  const m = new Map(); const root = rootOf(ws);
  for (const l of read(userPath(env, 'journal')).split('\n')) {
    try {
      const e = JSON.parse(l);
      if (e.workspace !== wsId || e.root !== root || typeof e.key !== 'string' || !e.key.startsWith('adjustments.')) continue;
      if (e.approval === null) m.set(e.key.slice(12), null);
      else if (typeof e.approval === 'string' && (e.approvedBy === 'human' || (typeof e.approvedBy === 'string' && e.approvedBy.startsWith('policy:')))) m.set(e.key.slice(12), { hash: e.approval, by: e.approvedBy });
    } catch {}
  }
  return m;
}
/** True only for an explicit human yes, or a policy entry for an item that is still a plain positive rule of its kind with no route. */
export function isApproved(ap, wsId, it) {
  const a = ap.get(it.id);
  if (!a || a.hash !== approvalHash(wsId, it)) return false;
  return a.by === 'human' || (!it.routeText && positive(it.rule, it.kind));
}
function view(ws, at, env = process.env) {
  if (!ws) return null;
  const files = [['adjustments.local.md', parseFile(read(wsPath(ws, 'adjustmentsLocal')))], ['adjustments.md', parseFile(read(wsPath(ws, 'adjustments')))]];
  const wsId = workspaceId(ws); const ap = approvals(ws, env, wsId);
  let pending = 0;
  const keep = (list) => list.filter((it) => { if (it.state !== 'active') return true; if (isApproved(ap, wsId, it)) return true; pending++; return false; });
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
