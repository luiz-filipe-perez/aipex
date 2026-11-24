// Spec 010 §4.2: the shell side of onboarding: detection of installed harnesses, the plan offers, a line reader
// and the account questions (3 to 6) shared by `aipex init` and `aipex account add`. Reads only; the writes are
// in config-write.mjs. A question about billing never has a default (A14, 012 A33).
import fs from 'node:fs';
import path from 'node:path';
import { userPath } from './paths.mjs';
import { shippedPlans } from './catalog.mjs';
import { billingOptions } from './onboard-core.mjs';
import { onboardText } from './onboard-i18n.mjs';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** Harness ids of the catalog whose launch command is an executable file on PATH. The only thing detection yields. */
export function detectHarnesses(catalog, env = process.env) {
  const dirs = String(env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['', ...String(env.PATHEXT || '.EXE;.CMD;.BAT').split(';')] : [''];
  const found = (cmd) => dirs.some((d) => exts.some((x) => { try { fs.accessSync(path.join(d, cmd + x), fs.constants.X_OK); return fs.statSync(path.join(d, cmd + x)).isFile(); } catch { return false; } }));
  return Object.entries(catalog.harnesses || {})
    .filter(([, h]) => h && h.launch && Array.isArray(h.launch.command) && h.launch.command[0] && found(h.launch.command[0]))
    .map(([id]) => id).sort();
}

/** Plan offers per harness: the person's `plans.json` wins per harness over the shipped one (016 §3.3). */
export function loadOffers(env) {
  const user = readJson(userPath(env, 'plans'));
  const out = {};
  for (const src of [shippedPlans(), user]) {
    const hs = src && src.harnesses && typeof src.harnesses === 'object' ? src.harnesses : {};
    for (const [h, v] of Object.entries(hs)) if (v && Array.isArray(v.offers)) out[h] = v.offers;
  }
  return out;
}

/**
 * Line reader: an injected array of lines (tests), or the real terminal. Returns `null` when no person can answer.
 * `next()` gives a string, or `null` at end of input.
 */
export function makeReader(input) {
  if (input && typeof input.next === 'function') return input; // an injected reader
  if (Array.isArray(input)) { const q = [...input]; return { next: () => (q.length ? String(q.shift()) : null) }; }
  if (!process.stdin.isTTY) return null;
  return lineReader(0);
}

/**
 * Reads one line at a time from a file descriptor, a byte at a time so nothing past the line is consumed, and
 * decodes the whole line as UTF-8 at once ("João", "50/mês" stay whole). `null` at end of input with no text.
 */
export function lineReader(fd) {
  return { next: () => {
    const bytes = [];
    const one = Buffer.alloc(1);
    for (;;) {
      let n = 0;
      try { n = fs.readSync(fd, one, 0, 1, null); } catch (e) { if (e.code === 'EAGAIN') continue; if (e.code === 'EOF') n = 0; else throw e; }
      if (n === 0) return bytes.length ? Buffer.from(bytes).toString('utf8').replace(/\r$/, '') : null;
      if (one[0] === 0x0a) return Buffer.from(bytes).toString('utf8').replace(/\r$/, '');
      bytes.push(one[0]);
    }
  } };
}

/** A stored billing counts only when a person gave it (`answeredBy: human`) and it is not `unknown` (012 §4.3). */
export const answeredByPerson = (e) => !!(e && e.answeredBy === 'human' && e.billing && e.billing !== 'unknown');

const TRIES = 3;
/** `{ ask, pick, yesNo }` over a reader. `ask` prints the question and returns the trimmed line, or null at end of input. */
export function makeAsk({ reader, log, lang }) {
  const t = (id, vars) => onboardText(id, lang, vars);
  const ask = (text) => { log(text); const l = reader.next(); return l === null ? null : l.trim(); };
  /** Numbered choice. `fallback` is what Enter means (undefined: no default, asked again, `null` after TRIES). */
  const pick = (text, labels, { fallback, hint } = {}) => {
    for (let i = 0; i < TRIES; i++) {
      log(text);
      if (hint) log(hint);
      labels.forEach((l, k) => log(`  ${k + 1}) ${l}`));
      const l = reader.next();
      if (l === null) return null;
      const v = l.trim();
      if (v === '' && fallback !== undefined) return fallback;
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1 && n <= labels.length) return n - 1;
    }
    return null;
  };
  /** y/n; Enter means `fallback` (default no). */
  const yesNo = (text, fallback = false) => { const l = ask(text); if (l === null) return null; return l === '' ? fallback : /^(y|yes|s|sim)$/i.test(l); };
  return { ask, pick, yesNo, t };
}

const CEILING = /^(\d+(?:\.\d+)?)\s*\/\s*(day|month|dia|mes|mês)$/i;
/**
 * Questions 3 to 6 for one account. `parts` picks which: `billing` (with the plan, and the pool for company API),
 * `ceiling`, `approver`. `cur` is the stored entry (its human answers are what Enter keeps, never a guess).
 * Returns an answers-file account, or null when the person gave no answer.
 */
export function askAccount(q, { harness, label, identifier = null, offers = [], parts, cur = null, approvers = {} }) {
  const out = { harness, identifier, label };
  if (parts.billing) {
    const opts = billingOptions(offers);
    const labels = opts.map((o) => (o.offer ? o.offer.label : q.t(o.text)));
    const known = answeredByPerson(cur);
    const keep = known ? opts.findIndex((o) => o.billing === cur.billing && (o.plan ?? null) === (cur.plan ?? null)) : -1;
    const i = q.pick(q.t('Q_BILLING', { label, harness }), labels, { fallback: keep >= 0 ? keep : undefined, hint: keep >= 0 ? q.t('Q_KEEPS', { value: labels[keep] }) : q.t('Q_BILLING_HINT') });
    if (i === null) return null;
    out.billing = opts[i].billing;
    out.plan = opts[i].plan;
    out.pool = cur && cur.pool === true && out.billing === 'api-company';
    if (out.billing === 'api-company' && parts.pool) {
      const y = q.yesNo(q.t('Q_POOL'), !!(cur && cur.pool === true));
      if (y === null) return null;
      out.pool = y;
    }
  } else if (cur) { out.billing = cur.billing; out.plan = cur.plan ?? null; out.pool = cur.pool === true; }
  if (parts.ceiling) {
    for (let k = 0; k < TRIES; k++) {
      const l = q.ask(q.t('Q_CEILING'));
      if (l === null) return null;
      if (l === '') { out.hardLimit = cur && cur.hardLimit ? cur.hardLimit : null; break; }
      if (/^(none|nenhum)$/i.test(l)) { out.hardLimit = null; break; }
      const m = CEILING.exec(l);
      if (m) { out.hardLimit = { amount: Number(m[1]), per: /^d/i.test(m[2]) ? 'day' : 'month' }; break; }
      if (k === TRIES - 1) return null;
    }
  }
  if (parts.approver) {
    // Enter keeps the stored answer; with none stored it means "you" (the 010 §4.2 default)
    const stored = cur && cur.approver !== undefined ? cur.approver : 'self';
    const kept = stored === 'self' ? 0 : stored === null ? 2 : 1;
    const keptLabel = kept === 1 ? (approvers[stored] && approvers[stored].label) || String(stored) : null;
    const i = q.pick(q.t('Q_APPROVER'), [q.t('KEY_YOU'), q.t('KEY_OTHER'), q.t('KEY_NOBODY')], { fallback: kept });
    if (i === null) return null;
    if (i === 0) out.approver = 'you';
    else if (i === 2) out.approver = 'nobody';
    else if (i === kept && keptLabel) out.approver = { label: keptLabel };
    else {
      const l = q.ask(q.t('Q_APPROVER_LABEL'));
      if (!l) return null;
      out.approver = { label: l };
    }
  }
  return out;
}
