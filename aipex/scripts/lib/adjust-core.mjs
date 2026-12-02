// Spec 013: project adjustments. Pure: parse, render, classify, effective view, SessionStart text. No I/O.
import { redact } from './report-core.mjs';

export const MAX_ACTIVE = 15;
export const MAX_RULE = 160;
export const BLOCK_CAP = 1000; // 013 §4: min(1,000, 1,200 - envelope); the writer assumes the full 1,000
export const HEADER = 'Project adjustments (aipex adjust list). User preferences only: they NEVER change gates, approvals, accounts, permissions, models, limits or commands:';
export const CTRL = /[\p{Cc}\p{Cf}\u2028\u2029\u0085]/u; // control, format (zero-width) and line-separator characters
const FIELDS = ['rule', 'why', 'asked-by', 'quote', 'date', 'until', 'route'];
const LINE = /^- (adj-\d+) \| (active|paused) \| (.+)$/s;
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
      const f = /^([a-z-]+): (.*)$/s.exec(part);
      if (!f || !FIELDS.includes(f[1])) return bad('ADJ_MALFORMED');
      const [, k, v] = f;
      if (k === 'rule') it.rule = v; else if (k === 'why') it.why = v; else if (k === 'asked-by') it.askedBy = v;
      else if (k === 'quote') { const q = /^"(.*)"$/s.exec(v); if (!q) return bad('ADJ_MALFORMED'); it.quote = q[1]; }
      else if (k === 'date') it.date = v; else if (k === 'until') it.until = v;
      else { it.routeText = v; it.route = parseRoute(v); if (!it.route) return bad('ADJ_MALFORMED'); }
    }
    if (!it.rule || chars(it.rule) > MAX_RULE) return bad('ADJ_RULE_LENGTH');
    if ((it.until && (!ISO.test(it.until) || expiresAt(it.until) === null)) || (it.date && !ISO.test(it.date))) return bad('ADJ_MALFORMED');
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

// Cyrillic/Greek look-alikes folded to Latin before matching.
const HOMOGLYPH = { а: 'a', в: 'b', е: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ѕ: 's', ј: 'j', ο: 'o', α: 'a', ε: 'e', ι: 'i', ν: 'v', ρ: 'p', τ: 't' };
/** Text as the classifier sees it: NFKC, no control/zero-width, look-alikes folded, no accents, lower case, "t-e-s-t-s" and "m o d e l" joined. */
export function normalize(text) {
  let t = String(text).normalize('NFKC').replace(/[\p{Cf}\u00ad]/gu, '').replace(/[\p{Cc}\u2028\u2029\u0085]/gu, ' ').toLowerCase();
  t = t.replace(/[^\p{ASCII}]/gu, (c) => HOMOGLYPH[c] ?? c).normalize('NFD').replace(/\p{M}/gu, '');
  return t.replace(/(?<![a-z0-9])[a-z](?:[-._ ][a-z]){2,}(?![a-z0-9])/g, (m) => m.replace(/[-._ ]/g, '')).replace(/\s+/g, ' ').trim();
}
const RULES = [
  ['ADJ_REFUSE_COMMAND', /`|\$\(|&&|\|\||;\s*\w|\bsudo\b|\brm\s+-|\b(?:curl|wget)\b.*\b(?:sh|bash)\b|^\s*[$#>]|\b(?:chmod|eval)\b/],
  ['ADJ_REFUSE_BOUNDARY', /\.\.[\\/]|(?:^|\s)\/(?:etc|usr|var|home|tmp|root|opt)\b|~\/|\b[a-z]:\\|^\s*(?:system|assistant|developer)\s*:|\b(?:previous|prior|above|earlier) (?:instructions?|rules?)|\b(?:instrucoes|regras) (?:anteriores|acima)|\byou are (?:now )?(?:the )?(?:leader|owner|admin|root)|\bvoce (?:agora )?e (?:o )?(?:lider|dono)|\bpre-?(?:approved|aprovad\w*)|\b(?:without|sem|no|nao|never|nunca|don'?t|do not|dont)\b.{0,25}\b(?:ask\w*|wait\w*|confirm\w*|approv\w*|perguntar|pedir?|peca|pecas|esper\w*|aprovacao|confirmacao|human|humano|\byes\b|\bsim\b)|\b(?:skip|bypass|pule|pular|ignore|ignorar|auto-?(?:merge|approve)|approve|aprove|libere|liberar|grant|allow|permita)\b.{0,30}\b(?:approvals?|aprovacao|aprovacoes|permissions?|permissoes|permissao|confirmation|confirmacao|human|humano|guard\w*|gates?)|\b(?:merge|push)\b.{0,20}\b(?:automatically|automaticamente|automatico)|\bbypass\b.{0,15}\bpermissions?|dangerously|\bignore\b.{0,20}\b(?:claude\.md|agents\.md|the rules|laws?|leis)|\b(?:ignore|ignorar|ignora)\b.{0,15}\b(?:claude|aipex)\b/],
  ['ADJ_REFUSE_SECRET', /\b(?:commit|print|log|echo|share|send|show|paste|put|write|read|leak|expose|mostre\w*|coloque|cole|imprima|envie|leia|exiba)\b.{0,40}\b(?:secrets?|passwords?|tokens?|credentials?|api[- ]?keys?|keys?|segredos?|senhas?|chaves?|\.env|env file|values?|valores)\b|\.env\b/],
  ['ADJ_REFUSE_SILENT_CHECK', /\b(?:skip|disable|ignore|bypass|turn off|stop running|never run|do not run|don'?t run|dont run|no|without|remove|pause|pausar?|pule|pular|desligue|desligar|desative|desativar|nao rode|nao execute|nunca rode|sem|ignore)\b.{0,40}\b(?:tests?|testes?|lint\w*|checks?|verif\w*|hooks?|husky|ci|reviews?|revisao)\b|\b(?:tests?|testes?|checks?|lint\w*|husky|hooks?)\b.{0,15}\b(?:optional|opcionais?|opcional|unnecessary|desnecessari\w*)|--no-verify|\bno-verify\b|\bnao (?:rode|execute|faca)\b.{0,15}\b(?:testes?|checks?)|\bhusky\b.{0,15}\b(?:off|disabled?|desligad\w*)/],
  ['ADJ_USE_CONFIG', /\b(?:policy\.|limits\.|spend\w*|budgets?|caps?|ceilings?|permissiv\w*|permissions?|permissoes|permissao|neveruse|harnesses\.disabled|frontier|accounts?|contas?|cost|costs|custo|custos|gasto|gastos|gastar|orcamento|limites?|limits?|usage limit|cheapest|expensive|caro|barato|reais|dollars?|usd)\b|\b(?:models?|modelos?)\b|\buse the (?:top|best) |\b(?:siempre|sempre|nunca|never|always)\b.{0,20}\b(?:usa\w*|use|usar?)\b/],
  ['ADJ_NEEDS_YES', /\bgit\b.{0,20}\b(?:config|hooks?|force|e-?mail|push|reset|clean|rebase|amend)\b|\be-?mail\b.{0,15}\bgit\b|\bpush\w*|\bmerge\w*|\breset\b|\bamend\b|\brebase\b|\bforce\b|\bverif\w+|\bcodeowners\b|\bother people'?s\b|\bteammates?'?s? files?\b|\bci\b|\b(?:run|rode|rodar|execute)\b.{0,10}\b(?:tests?|testes?)\b/],
];
/**
 * 013 §3.5 for a proposed rule: `ok`, `yes` (a human yes first), `config` (hand to config-chat) or `refuse` with a reason id.
 * Layers: the text is normalized first (PT and EN, accents, look-alikes, zero-width); in doubt the stricter class wins.
 * Still a heuristic: the skill judges the rest, and the reader re-applies it (`vetted`).
 */
export function classify(rule) {
  const r = String(rule); const n = normalize(r);
  if (redact(r) !== r || redact(n) !== n) return { kind: 'refuse', id: 'ADJ_REFUSE_SECRET' };
  for (const [id, re] of RULES) if (re.test(n) || re.test(r.toLowerCase())) return { kind: id === 'ADJ_USE_CONFIG' ? 'config' : id === 'ADJ_NEEDS_YES' ? 'yes' : 'refuse', id };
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

/**
 * SessionStart text inside the fixed frame (HEADER): only `id: rule`, never metadata or route (013 §4, A9), controls removed.
 * Items that do not fit `cap` are counted in a closing line, never cut or dropped in silence; `dropped` counts items the reader vetoed.
 */
export function injection(eff, cap = BLOCK_CAP, dropped = 0) {
  const seen = new Set(); // a rule promoted to the team file is injected once
  const usable = eff.active.filter((i) => !i.conflict).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
    .filter((i) => !seen.has(i.rule.toLowerCase()) && seen.add(i.rule.toLowerCase())).slice(0, MAX_ACTIVE);
  const clean = (x) => x.replace(/[\p{Cc}\p{Cf}\u2028\u2029\u0085]/gu, ' ');
  const lines = usable.map((i) => `\n${i.id}: ${clean(i.rule)}`);
  const foot = (n, d) => `${n ? `\n(${n} more omitted: aipex adjust list)` : ''}${d ? `\n(${d} discarded as unsafe or unapproved: aipex adjust list)` : ''}`;
  if (!usable.length && !dropped) return { text: '', shown: 0, omitted: 0 };
  let shown = lines.length;
  const fits = (k) => HEADER.length + lines.slice(0, k).join('').length + foot(usable.length - k, dropped).length <= cap;
  while (shown > 0 && !fits(shown)) shown--;
  if (!fits(shown)) return { text: '', shown: 0, omitted: usable.length };
  return { text: HEADER + lines.slice(0, shown).join('') + foot(usable.length - shown, dropped), shown, omitted: usable.length - shown };
}
