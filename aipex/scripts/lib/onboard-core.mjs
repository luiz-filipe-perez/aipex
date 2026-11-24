// Spec 010 §4: onboarding, pure. Turns the person's answers (typed or from an answers file) into a list of
// key changes for the user layer. No `fs`, no environment, no clock. How an account is paid is always an answer:
// nothing here reads a harness name, a plan label, a key shape or a file to fill it in (A14, 012 A33).
import crypto from 'node:crypto';

export const ANSWERS_SCHEMA = 'aipex/answers/1';
export const BILLING_KINDS = ['subscription', 'api-company', 'api-personal', 'free', 'local', 'unknown'];
export const SECTIONS = ['harnesses', 'accounts', 'leadership', 'profile', 'permissiveness', 'caps', 'approvers', 'mix'];
const PRESETS = ['conservative', 'moderate', 'liberal'];
const PRESET_RANK = Object.fromEntries(PRESETS.map((p, i) => [p, i]));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const clone = (v) => JSON.parse(JSON.stringify(v));
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 016 §3.3: the id of an account is the hash of the harness and the identifier it shows (`default` when none). */
export const accountId = (harness, identifier) => `sha256:${sha(`${harness}:${identifier || 'default'}`)}`;
/** Stable change id from the exact answers: the approval token is issued for it (012 §4.3). */
export const answersChangeId = (answers) => `init-${sha(JSON.stringify(answers)).slice(0, 16)}`;
export const slug = (s) => {
  const k = String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'person';
  return k === 'self' ? 'person-self' : k; // `self` is reserved for "you" (010 §4.2)
};

/** The options of the billing question for a harness: its plan offers first, then the kinds. Never preselected. */
export function billingOptions(offers = []) {
  const list = offers.filter((o) => o && typeof o.id === 'string').map((o) => ({ billing: 'subscription', plan: o.id, offer: o }));
  list.push({ billing: 'subscription', plan: null, text: 'O_SUB_OTHER' });
  for (const [b, t] of [['api-company', 'O_COMPANY'], ['api-personal', 'O_PERSONAL'], ['free', 'O_FREE'], ['local', 'O_LOCAL'], ['unknown', 'O_UNKNOWN']]) list.push({ billing: b, plan: null, text: t });
  return list;
}

/**
 * Indexes of the entries an id names: first the entries whose stored `id` is it, else the entries with no `id`
 * whose derived id (harness plus identifier) is it. Two or more is ambiguous; none means unknown.
 */
export function matchAccounts(entries, id) {
  const stored = entries.map((e, i) => (e && e.id === id ? i : -1)).filter((i) => i >= 0);
  if (stored.length) return stored;
  return entries.map((e, i) => (e && !e.id && typeof e.harness === 'string' && accountId(e.harness, e.identifier) === id ? i : -1)).filter((i) => i >= 0);
}

// ---- answers validation (A14: billing has no default)

const err = (errors, id, key) => { errors.push({ id, key }); };
const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/**
 * `{ errors, value }`. `ctx` = `{ harnesses: [known ids], offers: { harness: [offer] } }`.
 * Accounts need an explicit `billing`; `plan` only on a subscription and only an offered id; `pool` only on company API.
 */
export function validateAnswers(a, ctx) {
  const errors = [];
  if (!isObj(a)) return { errors: [{ id: 'ANSWER_TYPE', key: 'answers' }], value: null };
  if (a.schema !== ANSWERS_SCHEMA) err(errors, 'ANSWER_SCHEMA', 'schema');
  const v = {};
  if (a.harnesses !== undefined) {
    const d = isObj(a.harnesses) ? a.harnesses.disabled : null;
    if (!Array.isArray(d) || d.some((x) => typeof x !== 'string')) err(errors, 'ANSWER_TYPE', 'harnesses.disabled');
    else v.disabled = [...new Set(d)].sort();
  }
  if (a.leadership !== undefined) {
    const l = a.leadership;
    if (!isObj(l)) err(errors, 'ANSWER_TYPE', 'leadership');
    else {
      if (l.mode !== undefined && !['strongest', 'multimodel'].includes(l.mode)) err(errors, 'ANSWER_RANGE', 'leadership.mode');
      if (l.harness != null && !ctx.harnesses.includes(l.harness)) err(errors, 'ANSWER_HARNESS_UNKNOWN', 'leadership.harness');
      if (l.harnesses !== undefined && (!Array.isArray(l.harnesses) || l.harnesses.some((x) => typeof x !== 'string'))) err(errors, 'ANSWER_TYPE', 'leadership.harnesses');
      v.leadership = { mode: l.mode, harness: l.harness, harnesses: l.harnesses };
    }
  }
  if (a.preset !== undefined) { if (!PRESETS.includes(a.preset)) err(errors, 'ANSWER_RANGE', 'preset'); else v.preset = a.preset; }
  if (a.permissiveness !== undefined) { if (!intIn(a.permissiveness, 0, 3)) err(errors, 'ANSWER_RANGE', 'permissiveness'); else v.permissiveness = a.permissiveness; }
  if (a.parallelMax !== undefined) { if (!intIn(a.parallelMax, 1, 99)) err(errors, 'ANSWER_RANGE', 'parallelMax'); else v.parallelMax = a.parallelMax; }
  if (a.neverUse !== undefined) {
    if (!Array.isArray(a.neverUse) || a.neverUse.some((x) => typeof x !== 'string' || !x)) err(errors, 'ANSWER_TYPE', 'neverUse');
    else v.neverUse = [...new Set(a.neverUse)];
  }
  if (a.mix !== undefined) {
    if (!isObj(a.mix)) err(errors, 'ANSWER_TYPE', 'mix');
    else {
      v.mix = {};
      for (const [h, m] of Object.entries(a.mix)) {
        const t = isObj(m) ? m.targets : null;
        if (!isObj(t) || Object.values(t).some((x) => typeof x !== 'number')) { err(errors, 'ANSWER_TYPE', `mix.${h}`); continue; }
        if (Math.abs(Object.values(t).reduce((x, y) => x + y, 0) - 100) > 1e-9) err(errors, 'ANSWER_MIX_SUM', `mix.${h}`);
        v.mix[h] = { targets: clone(t) };
      }
    }
  }
  if (a.accounts !== undefined) {
    if (!Array.isArray(a.accounts)) err(errors, 'ANSWER_TYPE', 'accounts');
    else {
      v.accounts = [];
      a.accounts.forEach((x, i) => {
        const key = `accounts[${i}]`;
        if (!isObj(x) || typeof x.harness !== 'string') return err(errors, 'ANSWER_TYPE', key);
        if (!ctx.harnesses.includes(x.harness)) return err(errors, 'ANSWER_HARNESS_UNKNOWN', `${key}.harness`);
        if (x.billing === undefined || x.billing === null) return err(errors, 'ANSWER_BILLING_MISSING', key);
        if (!BILLING_KINDS.includes(x.billing)) return err(errors, 'ANSWER_BILLING_INVALID', `${key}.billing`);
        if (x.plan != null) {
          if (x.billing !== 'subscription') err(errors, 'ANSWER_PLAN_BILLING', `${key}.plan`);
          else if (!(ctx.offers[x.harness] || []).some((o) => o.id === x.plan)) err(errors, 'ANSWER_PLAN_UNKNOWN', `${key}.plan`);
        }
        if (x.pool === true && x.billing !== 'api-company') err(errors, 'ANSWER_POOL_BILLING', `${key}.pool`);
        if (x.hardLimit != null && !(isObj(x.hardLimit) && typeof x.hardLimit.amount === 'number' && x.hardLimit.amount > 0 && ['day', 'month'].includes(x.hardLimit.per))) err(errors, 'ANSWER_RANGE', `${key}.hardLimit`);
        if (x.approver != null && !(x.approver === 'you' || x.approver === 'nobody' || (isObj(x.approver) && typeof x.approver.label === 'string' && x.approver.label.trim()))) err(errors, 'ANSWER_TYPE', `${key}.approver`);
        v.accounts.push({
          id: typeof x.id === 'string' && x.id ? x.id : undefined, harness: x.harness, identifier: typeof x.identifier === 'string' ? x.identifier : null, label: typeof x.label === 'string' && x.label ? x.label : x.harness, labelAnswered: typeof x.label === 'string' && !!x.label,
          billing: x.billing, plan: x.plan ?? null, pool: x.pool === true, hardLimit: x.hardLimit === undefined ? undefined : x.hardLimit ? { amount: x.hardLimit.amount, per: x.hardLimit.per } : null,
          approver: x.approver === undefined ? undefined : x.approver,
        });
      });
    }
  }
  return { errors, value: errors.length ? null : v };
}

// ---- planning the change

const getAt = (obj, path) => path.reduce((o, k) => (isObj(o) ? o[k] : undefined), obj);
const hasAt = (obj, path) => getAt(obj, path) !== undefined;
export function setAt(obj, path, value) {
  let o = obj;
  path.slice(0, -1).forEach((k) => { if (!isObj(o[k])) o[k] = {}; o = o[k]; });
  o[path[path.length - 1]] = value;
}

/**
 * A key was hand-edited when the user file holds it and the last journaled value for it is absent or different.
 * `last` maps a flat key to the `to` of its latest journal line (012 §6.1).
 */
export const handEdited = (key, current, last) => current !== undefined && !(last.has(key) && same(last.get(key), current));

/**
 * `planChange({ intent, policy, accounts, last, now, offers, mode })`
 * `intent` is the validated answers value; `source` says which keys the person answered (`answered`, a Set of
 * top-level intent keys) and which were derived defaults (the rest, filled only when the key is missing).
 * `policy` and `accounts` are the parsed user files (`{}` when absent). Returns `{ changes, kept, policy, accounts }`
 * with new file objects; `changes` is `[{ file, key, from, to, human, raises }]`.
 */
export function planChange({ intent, derived = {}, policy = {}, accounts = {}, last = new Map(), now, offers = {} }) {
  const P = clone(policy);
  const A = { ...clone(accounts), accounts: clone(Array.isArray(accounts.accounts) ? accounts.accounts : []) };
  const changes = [];
  const kept = [];
  const put = (file, key, path, to, { fill = false, raises = false, human = false } = {}) => {
    // policy.json holds the policy object itself: its keys start below `policy`
    const root = file === 'policy' ? P : A;
    if (file === 'policy') path = path.slice(1);
    const from = getAt(root, path);
    if (from !== undefined && same(from, to)) return;
    if (fill && from !== undefined) { if (handEdited(key, from, last)) kept.push(key); return; }
    setAt(root, path, to);
    changes.push({ file, key, from: from === undefined ? null : clone(from), to: clone(to), human, raises });
  };
  // kept against the file as the person left it, not as this run changes it
  const keep = (key, path) => { const c = getAt(policy, path.slice(1)); if (c !== undefined && handEdited(key, c, last)) kept.push(key); };

  // policy keys: answered ones replace, derived ones only fill a missing key
  const pol = (key, path, to, o) => put('policy', key, path, to, o);
  const D = derived;
  if (intent.disabled) pol('policy.harnesses.disabled', ['policy', 'harnesses', 'disabled'], intent.disabled);
  if (intent.leadership) {
    const l = intent.leadership;
    if (l.mode !== undefined) pol('policy.leadership.mode', ['policy', 'leadership', 'mode'], l.mode);
    if (l.harness !== undefined && l.harness !== null) pol('policy.leadership.harness', ['policy', 'leadership', 'harness'], l.harness);
    if (l.harnesses !== undefined) pol('policy.leadership.harnesses', ['policy', 'leadership', 'harnesses'], l.harnesses);
  }
  if (D.leadership) {
    pol('policy.leadership.mode', ['policy', 'leadership', 'mode'], 'strongest', { fill: true });
    if (D.leadership.harness) pol('policy.leadership.harness', ['policy', 'leadership', 'harness'], D.leadership.harness, { fill: true });
  }
  if (intent.preset) {
    const was = getAt(P, ['policy', 'preset']) ?? 'moderate';
    pol('policy.preset', ['policy', 'preset'], intent.preset, { raises: PRESET_RANK[intent.preset] > PRESET_RANK[was] });
  } else if (D.preset) pol('policy.preset', ['policy', 'preset'], D.preset, { fill: true });
  if (intent.permissiveness !== undefined) {
    const was = getAt(P, ['policy', 'permissiveness']);
    pol('policy.permissiveness', ['policy', 'permissiveness'], intent.permissiveness, { raises: typeof was === 'number' ? intent.permissiveness > was : intent.permissiveness > 1 });
  }
  if (intent.parallelMax !== undefined) {
    const was = getAt(P, ['policy', 'caps', 'parallel', 'max']);
    pol('policy.caps.parallel.max', ['policy', 'caps', 'parallel', 'max'], intent.parallelMax, { raises: typeof was === 'number' && intent.parallelMax > was });
  }
  if (intent.neverUse) {
    const was = getAt(P, ['policy', 'neverUse']) || [];
    pol('policy.neverUse', ['policy', 'neverUse'], intent.neverUse, { raises: was.some((x) => !intent.neverUse.includes(x)) });
  }
  if (intent.mix) for (const [h, m] of Object.entries(intent.mix)) pol(`policy.mix.${h}`, ['policy', 'mix', h], m, { raises: true });
  for (const k of intent.keepKeys || []) keep(k, k.split('.'));

  // accounts: always the person's answer (human fact), stored with who and when
  const approvers = isObj(A.approvers) ? A.approvers : (A.approvers = {});
  for (const x of intent.accounts || []) {
    // the id travels with the answer and is the key; without one it comes from harness and identifier
    const id = x.id || accountId(x.harness, x.identifier);
    const found = matchAccounts(A.accounts, id);
    if (found.length > 1 || (x.id && !found.length)) throw Object.assign(new Error(found.length ? 'ACCOUNT_AMBIGUOUS' : 'ACCOUNT_UNKNOWN'), { code: found.length ? 'ACCOUNT_AMBIGUOUS' : 'ACCOUNT_UNKNOWN' });
    let entry = A.accounts[found[0]];
    const isNew = !entry;
    if (isNew) { entry = { id }; A.accounts.push(entry); }
    const k = (f) => `accounts[${id}].${f}`;
    const set = (f, to, human = true, raises = false, force = false) => {
      const from = entry[f];
      if (from !== undefined && same(from, to)) return;
      if (!force && !isNew && from === undefined && (to === null || to === false || (Array.isArray(to) && !to.length))) return; // an empty answer for a field the entry never had stores nothing
      entry[f] = to;
      changes.push({ file: 'accounts', key: k(f), from: from === undefined ? null : clone(from), to: clone(to), human, raises });
    };
    if (isNew) set('harness', x.harness, false);
    if (isNew || x.labelAnswered) set('label', x.label, false);
    const answersBefore = changes.length;
    set('billing', x.billing);
    const offer = x.plan ? (offers[x.harness] || []).find((o) => o.id === x.plan) : null;
    set('plan', x.plan ?? null);
    set('windows', offer && Array.isArray(offer.windows) ? offer.windows : []);
    set('pool', x.pool === true);
    if (x.hardLimit !== undefined) set('hardLimit', x.hardLimit ?? null);
    if (x.approver !== undefined) {
      let ap = null;
      if (x.approver === 'you') { if (approvers.self !== 'self') { changes.push({ file: 'accounts', key: 'approvers.self', from: approvers.self ?? null, to: 'self', human: true, raises: false }); approvers.self = 'self'; } ap = 'self'; }
      else if (isObj(x.approver)) {
        const name = slug(x.approver.label);
        const to = { label: x.approver.label.trim() };
        if (!same(approvers[name], to)) { changes.push({ file: 'accounts', key: `approvers.${name}`, from: approvers[name] ?? null, to, human: true, raises: false }); approvers[name] = to; }
        ap = name;
      }
      set('approver', ap, true, false, true); // "nobody" is an answer too: stored as null
    }
    if (changes.length > answersBefore || entry.answeredBy !== 'human') { set('answeredAt', now); set('answeredBy', 'human'); } // any changed answer is answered again, now
  }
  if (!A.accounts.length && !Array.isArray(accounts.accounts)) delete A.accounts;
  if (!Object.keys(approvers).length && !isObj(accounts.approvers)) delete A.approvers;
  return { changes, kept: [...new Set(kept)], policy: P, accounts: A };
}
