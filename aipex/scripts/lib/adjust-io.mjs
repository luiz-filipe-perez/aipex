// Spec 013: read side shared by the SessionStart hook and the effective-config loader. Tolerant: any failure is "none".
import fs from 'node:fs';
import { wsPath, userPath } from './paths.mjs';
import { parseFile, effective, injection, preferences, classify } from './adjust-core.mjs';

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
/** Rules a human said yes to, from the journals (`approvedBy: human`). */
function approvedRules(ws, env) {
  const set = new Set();
  for (const f of [userPath(env, 'journal'), wsPath(ws, 'journal')]) for (const l of read(f).split('\n')) {
    try { const e = JSON.parse(l); if (e.approvedBy === 'human' && e.to) for (const it of parseFile(e.to).items) set.add(it.rule.toLowerCase()); } catch {}
  }
  return set;
}
/** Re-applies `classify` on read (013 §3.5): refusals and config are dropped; a `yes` rule needs its journaled human yes. */
function vet(list, approved) {
  const keep = []; let dropped = 0;
  for (const it of list) {
    const k = classify(it.rule).kind;
    if (it.state !== 'active' || k === 'ok' || (k === 'yes' && approved.has(it.rule.toLowerCase()))) keep.push(it); else dropped++;
  }
  return { keep, dropped };
}
function view(ws, at, env = process.env, vetted = true) {
  if (!ws) return null;
  const l = parseFile(read(wsPath(ws, 'adjustmentsLocal')));
  const t = parseFile(read(wsPath(ws, 'adjustments')));
  if (l.errors.length || t.errors.length) return null; // a malformed file is read as a whole or not at all (013 §3.1)
  if (!vetted) return { eff: effective(l.items, t.items, at), dropped: 0 };
  const ap = approvedRules(ws, env); const a = vet(l.items, ap); const b = vet(t.items, ap);
  return { eff: effective(a.keep, b.keep, at), dropped: a.dropped + b.dropped };
}
/** The SessionStart block (framed `id: rule` lines) within `cap` characters, or ''. */
export function loadAdjustments(ws, at, cap, env = process.env) {
  try { const v = view(ws, at, env); return v ? injection(v.eff, cap, v.dropped).text : ''; } catch { return ''; }
}
/** Spec 016 `preferences[]`. */
export function loadPreferences(ws, at, env = process.env) {
  try { const v = view(ws, at, env); return v ? preferences(v.eff) : []; } catch { return []; }
}
