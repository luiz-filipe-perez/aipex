// `aipex account add` (Spec 010 §4.2 questions 3 to 6 for one account; 012 §6.2; the `store` command of the exit 12
// question, 010 §4.3). Same writer, same human yes as `aipex init`; billing is asked, never filled in (A14).
import { lang as envLang } from './lib/common-i18n.mjs';
import { nowMs } from './lib/config-core.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { readUserFiles, lastJournaled } from './lib/config-write.mjs';
import { onboardMessages, onboardText } from './lib/onboard-i18n.mjs';
import { accountId, ANSWERS_SCHEMA } from './lib/onboard-core.mjs';
import { loadOffers, makeReader, makeAsk, askAccount } from './lib/onboard-ask.mjs';
import { commit } from './init.mjs';

const VALUE = { '--id': 'id', '--harness': 'harness', '--identifier': 'identifier', '--label': 'label', '--lang': 'lang' };
const FLAG = { '--dry-run': 'dryRun', '--json': 'json' };

function parse(argv) {
  const o = {};
  if (argv[0] !== 'add') return null;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (FLAG[a]) o[FLAG[a]] = true;
    else if (VALUE[a] && argv[i + 1] !== undefined) o[VALUE[a]] = argv[++i];
    else return null;
  }
  if ((o.lang && !['en', 'pt'].includes(o.lang)) || (!o.id && !o.harness) || (o.id && o.harness)) return null;
  return o;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, input, terminal } = {}) {
  const o = parse(argv);
  const lang = (o && o.lang) || envLang(env);
  const emit = (ok, data, errors, needsApproval = null) => log(JSON.stringify({ ok, command: 'account add', schemaVersion: 1, data, warnings: [], errors, needsApproval }, null, 2));
  const fail = (code, id, vars) => {
    const e = { id, ...onboardMessages(id, vars) };
    if (o && o.json) emit(false, null, [e]); else err(`${id}: ${e[`message_${lang}`]}`);
    return code;
  };
  if (!o) { err(onboardText('ACCOUNT_USAGE', lang)); return 2; }
  const cat = loadCatalog({ env });
  if (!cat.ok) return fail(3, cat.errors[0].id);
  const known = Object.keys(cat.catalog.harnesses || {});
  const files = readUserFiles(env);
  if (files.policy.bad || files.accounts.bad) return fail(3, 'CONFIG_INVALID');
  const entries = Array.isArray(files.accounts.obj.accounts) ? files.accounts.obj.accounts.filter((e) => e && typeof e.harness === 'string') : [];
  let target = null;
  if (o.id) {
    const e = entries.find((x) => (x.id || accountId(x.harness, x.identifier)) === o.id);
    if (e) target = { harness: e.harness, identifier: e.identifier ?? null, label: typeof e.label === 'string' ? e.label : e.harness, cur: e };
    else { const h = known.find((x) => accountId(x, null) === o.id); if (h) target = { harness: h, identifier: null, label: h, cur: null }; }
  } else if (known.includes(o.harness)) {
    const id = accountId(o.harness, o.identifier);
    const e = entries.find((x) => (x.id || accountId(x.harness, x.identifier)) === id) || null;
    target = { harness: o.harness, identifier: o.identifier ?? null, label: o.label || (e && e.label) || o.harness, cur: e };
  }
  if (!target) return fail(2, 'ACCOUNT_UNKNOWN');
  const reader = makeReader(input);
  if (!reader) return fail(5, 'NO_TERMINAL');
  const q = makeAsk({ reader, log: o.json ? err : log, lang }); // with --json stdout carries the envelope only
  const offers = loadOffers(env);
  const parts = { billing: true, pool: true, ceiling: true, approver: true }; // questions 3 to 6
  const a = askAccount(q, { harness: target.harness, label: target.label, identifier: target.identifier, offers: offers[target.harness] || [], parts, cur: target.cur, approvers: files.accounts.obj.approvers || {} });
  if (!a) return fail(5, 'NO_ANSWER');
  if (o.label) a.label = o.label; else if (target.cur && typeof target.cur.label === 'string') a.label = target.cur.label;
  o.reader = q;
  return commit({
    o, env, lang, now: nowMs(undefined, env), log, err, terminal, files, last: lastJournaled(env), ctx: { harnesses: known, offers },
    offers, answers: { schema: ANSWERS_SCHEMA, accounts: [a] }, asked: 1, fail, emit, derivedOff: true,
  });
}
