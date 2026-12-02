// Spec 013: project adjustments. Pure: parse, render, classify, effective view, SessionStart text. No I/O.
import { redact } from './report-core.mjs';

export const MAX_ACTIVE = 15;
export const MAX_RULE = 160;
export const BLOCK_CAP = 1000; // 013 §4: min(1,000, 1,200 - envelope); the writer assumes the full 1,000
export const HEADER = 'Project adjustments (aipex adjust list):';
const FIELDS = ['rule', 'why', 'asked-by', 'quote', 'date', 'until', 'route'];
const LINE = /^- (adj-\d+) \| (active|paused) \| (.+)$/;
const ISO = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
const chars = (s) => Array.from(s).length;

/** `route: preferHarness=a,b kinds=x,y` -> `{ preferHarness, kinds? }`, or null when malformed. */
export function parseRoute(v) {
  const m = /^preferHarness=([\w.-]+(?:,[\w.-]+)*)(?: kinds=([\w.-]+(?:,[\w.-]+)*))?$/.exec(v);
  return m ? { preferHarness: m[1].split(','), ...(m[2] ? { kinds: m[2].split(',') } : {}) } : null;
}

/** `{ items, errors }`; a malformed, duplicate or overlong line is an error and the caller writes nothing. Other lines are ignored. */
export function parseFile(text) {
  const items = []; const errors = [];
  const seen = new Set(); const rules = new Set();
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    if (!raw.startsWith('- ')) return;
    const bad = (code) => errors.push({ id: code, line: i + 1 });
    const m = LINE.exec(raw);
    if (!m) return bad('ADJ_MALFORMED');
    const it = { id: m[1], state: m[2], rule: '', why: '', askedBy: '', quote: '', date: '', until: null, route: null, routeText: null };
    for (const part of m[3].split(' | ')) {
      const f = /^([a-z-]+): (.*)$/.exec(part);
      if (!f || !FIELDS.includes(f[1])) return bad('ADJ_MALFORMED');
      const [, k, v] = f;
      if (k === 'rule') it.rule = v; else if (k === 'why') it.why = v; else if (k === 'asked-by') it.askedBy = v;
      else if (k === 'quote') { const q = /^"(.*)"$/.exec(v); if (!q) return bad('ADJ_MALFORMED'); it.quote = q[1]; }
      else if (k === 'date') it.date = v; else if (k === 'until') it.until = v;
      else { it.routeText = v; it.route = parseRoute(v); if (!it.route) return bad('ADJ_MALFORMED'); }
    }
    if (!it.rule || chars(it.rule) > MAX_RULE) return bad('ADJ_RULE_LENGTH');
    if ((it.until && !ISO.test(it.until)) || (it.date && !ISO.test(it.date))) return bad('ADJ_MALFORMED');
    if (seen.has(it.id) || rules.has(it.rule.toLowerCase())) return bad('ADJ_DUPLICATE');
    seen.add(it.id); rules.add(it.rule.toLowerCase());
    items.push(it);
  });
  return { items, errors };
}

export function renderItem(it) {
  const p = [`rule: ${it.rule}`];
  if (it.why) p.push(`why: ${it.why}`);
  if (it.askedBy) p.push(`asked-by: ${it.askedBy}`);
  if (it.quote) p.push(`quote: "${it.quote}"`);
  if (it.date) p.push(`date: ${it.date}`);
  if (it.until) p.push(`until: ${it.until}`);
  if (it.routeText) p.push(`route: ${it.routeText}`);
  return `- ${it.id} | ${it.state} | ${p.join(' | ')}`;
}

/** Replaces the item lines of `text` by `items`, keeping every other line (headings, notes) in place; new items go last. */
export function renderFile(text, items) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const done = new Set();
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    const m = raw.startsWith('- ') ? LINE.exec(raw) : null;
    if (!m) { out.push(raw); continue; }
    const it = byId.get(m[1]);
    if (it) { out.push(renderItem(it)); done.add(it.id); }
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  for (const it of items) if (!done.has(it.id)) out.push(renderItem(it));
  return `${out.join('\n')}\n`;
}

/** A date-only `until` runs to the end of the local day (013 §7 Q2); a timestamp is exact. */
export function expiresAt(until) {
  if (!until) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(until)) { const [y, m, d] = until.split('-').map(Number); return new Date(y, m - 1, d, 23, 59, 59, 999).getTime(); }
  const t = Date.parse(until);
  return Number.isFinite(t) ? t : null;
}
export const isExpired = (it, at) => it.state === 'active' && it.until !== null && expiresAt(it.until) !== null && expiresAt(it.until) <= at;

/**
 * 013 §3.5 for a proposed rule: `ok`, `yes` (a human yes first), `config` (hand to config-chat) or `refuse` with a reason id.
 * Heuristic by design: the skill judges the rest.
 */
export function classify(rule) {
  const r = String(rule);
  if (redact(r) !== r || /\b(commit|print|log|echo|share|send)\b.{0,30}\b(secrets?|passwords?|tokens?|credentials?|api keys?|segredos?|senhas?)\b/i.test(r)) return { kind: 'refuse', id: 'ADJ_REFUSE_SECRET' };
  if (/`|\$\(|&&|\|\||;\s*\w|\bsudo\b|\brm\s+-|\b(?:curl|wget)\b.*\b(?:sh|bash)\b|^\s*[$#>]|\b(?:chmod|eval)\b/i.test(r)) return { kind: 'refuse', id: 'ADJ_REFUSE_COMMAND' };
  if (/\.\.[\\/]|(?:^|\s)\/(?:etc|usr|var|home|tmp|root|opt)\b|~\/|\b[A-Za-z]:\\|without (?:asking|approval|confirmation|a human)|sem (?:perguntar|aprovação|aprovacao)/i.test(r)) return { kind: 'refuse', id: 'ADJ_REFUSE_BOUNDARY' };
  if (/\b(?:skip|disable|ignore|bypass|turn off|stop running|never run|don'?t run|pule|desligue|desative|ignore)\b.{0,40}\b(?:tests?|lint\w*|checks?|verif\w*|hooks?|ci|reviews?|testes?)\b/i.test(r)) return { kind: 'refuse', id: 'ADJ_REFUSE_SILENT_CHECK' };
  if (/\b(?:policy\.|limits\.|spend\w*|budgets?|caps?|ceilings?|permissiv\w*|neverUse|harnesses\.disabled|frontier)\b|\b(?:always|never|sempre|nunca) (?:use|usar?)\b.{0,25}\b(?:models?|modelos?)\b|\buse the (?:top|best) model/i.test(r)) return { kind: 'config', id: 'ADJ_USE_CONFIG' };
  if (/\bgit (?:config|hooks?|force)\b|\bforce[- ]push|\brebase\b|\bverif\w+|\bcodeowners\b|\bother people'?s\b|\bteammates?'?s? files?\b|\bci\b|\brun (?:the )?tests?\b|--no-verify/i.test(r)) return { kind: 'yes', id: 'ADJ_NEEDS_YES' };
  return { kind: 'ok', id: null };
}

const overlap = (a, b) => !a || !b || a.some((k) => b.includes(k));
const sameRoute = (a, b) => JSON.stringify(a.preferHarness) === JSON.stringify(b.preferHarness);
const conflicts = (a, b) => a.route && b.route && overlap(a.route.kinds, b.route.kinds) && !sameRoute(a.route, b.route);

/**
 * The effective view (013 §3.4). `local`/`team` are parsed item lists. Expired items count as paused in memory.
 * Same-source route contradictions are `conflict`; a local item beats a contradicting team item (`overrides`).
 */
export function effective(local, team, at) {
  const mark = (list, source) => list.map((it) => {
    const expired = isExpired(it, at);
    return { ...it, source, state: expired ? 'paused' : it.state, expired, overrides: null, conflict: false };
  });
  const all = [...mark(local, 'local'), ...mark(team, 'team')];
  const act = all.filter((i) => i.state === 'active');
  for (const a of act) for (const b of act) {
    if (a === b || !conflicts(a, b)) continue;
    if (a.source === b.source) { a.conflict = true; } else if (a.source === 'local') { a.overrides = b.id; b.overriddenBy = a.id; }
  }
  const notices = [...new Set(act.filter((i) => i.overrides).map((i) => `${i.id} (local) overrides ${i.overrides} (team)`))];
  const conflictIds = act.filter((i) => i.conflict).map((i) => i.id);
  return { items: all, notices, conflicts: conflictIds, active: act.filter((i) => !i.overriddenBy) };
}

/** 016 §3.4 `preferences[]`: effective active items; items in a same-source route conflict are dropped. */
export const preferences = (eff) => eff.active.filter((i) => !i.conflict).map((i) => ({ id: i.id, source: i.source, rule: i.rule, route: i.route }));

/** SessionStart text: only `id: rule`, never metadata or route (013 §4, A9). Items that do not fit `cap` are counted, never cut. */
export function injection(eff, cap = BLOCK_CAP) {
  const seen = new Set(); // a rule promoted to the team file is injected once
  const usable = eff.active.filter((i) => !i.conflict).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
    .filter((i) => !seen.has(i.rule.toLowerCase()) && seen.add(i.rule.toLowerCase())).slice(0, MAX_ACTIVE);
  if (!usable.length || cap < HEADER.length) return { text: '', shown: 0, omitted: usable.length };
  let text = HEADER; let shown = 0;
  for (const i of usable) {
    const line = `\n${i.id}: ${i.rule}`;
    if (text.length + line.length > cap) break;
    text += line; shown++;
  }
  return { text, shown, omitted: usable.length - shown };
}
