// `aipex account add` (Spec 010 §4.2 questions 3 to 6 for one account; 012 §6.2; the `store` command of the exit 12
// question, 010 §4.3). Same writer, same human yes as `aipex init`; billing is asked, never filled in (A14).
import { lang as envLang } from './lib/common-i18n.mjs';
import { LANGS, L } from './lib/common-i18n.mjs';
import { nowMs } from './lib/config-core.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { readUserFiles, lastJournaled } from './lib/config-write.mjs';
import { onboardMessages, onboardText } from './lib/onboard-i18n.mjs';
import { accountId, matchAccounts, ANSWERS_SCHEMA } from './lib/onboard-core.mjs';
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
  if ((o.lang && !LANGS.includes(o.lang)) || (!o.id && !o.harness) || (o.id && o.harness)) return null;
  return o;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, input, terminal } = {}) {
  const o = parse(argv);
  const json = (o && o.json) || argv.includes('--json');
  const lang = (o && o.lang) || envLang(env);
  const emit = (ok, data, errors, needsApproval = null) => log(JSON.stringify({ ok, command: 'account add', schemaVersion: 1, data, warnings: [], errors, needsApproval }, null, 2));
  const fail = (code, id, vars) => {
    const e = { id, ...onboardMessages(id, vars) };
    if (json) emit(false, null, [e]); else err(`${id}: ${e[`message_${lang}`]}`);
    return code;
  };
  if (argv[0] === 'list') { err(L(lang, 'account list does not exist: see accounts with `aipex limits` or `aipex config show --effective`; add one with `aipex account add`.', 'account list nao existe: veja as contas com `aipex limits` ou `aipex config show --effective`; adicione com `aipex account add`.', 'account list no existe: mira las cuentas con `aipex limits` o `aipex config show --effective`; añade una con `aipex account add`.')); return 2; }
  if (!o) { if (json) return fail(2, 'ACCOUNT_USAGE'); err(onboardText('ACCOUNT_USAGE', lang)); return 2; }
  const cat = loadCatalog({ env });
  if (!cat.ok) return fail(3, cat.errors[0].id);
  const known = Object.keys(cat.catalog.harnesses || {});
  const files = readUserFiles(env);
  if (files.policy.bad || files.accounts.bad) return fail(3, 'CONFIG_INVALID');
  const entries = Array.isArray(files.accounts.obj.accounts) ? files.accounts.obj.accounts.filter((e) => e && typeof e.harness === 'string') : [];
  let target = null;
  if (o.id) {
    const hit = matchAccounts(entries, o.id);
    if (hit.length > 1) return fail(3, 'ACCOUNT_AMBIGUOUS');
    if (hit.length === 1) { const e = entries[hit[0]]; target = { id: o.id, harness: e.harness, identifier: e.identifier ?? null, label: typeof e.label === 'string' ? e.label : e.harness, cur: e }; }
  } else if (known.includes(o.harness)) {
    // The same login: the stored or derived id (matchAccounts), else an entry of this harness with this identifier.
    let hit = matchAccounts(entries, accountId(o.harness, o.identifier));
    if (!hit.length && o.identifier) hit = entries.map((x, i) => (x.harness === o.harness && x.identifier === o.identifier ? i : -1)).filter((i) => i >= 0);
    if (hit.length > 1) return fail(3, 'ACCOUNT_AMBIGUOUS');
    const e = hit.length ? entries[hit[0]] : null;
    target = { ...(e && e.id ? { id: e.id } : {}), harness: o.harness, identifier: o.identifier ?? null, label: o.label || (e && e.label) || o.harness, cur: e };
  }
  if (!target) return fail(2, 'ACCOUNT_UNKNOWN');
  const reader = makeReader(input);
  if (!reader) return fail(5, 'NO_TERMINAL');
  const q = makeAsk({ reader, log: o.json ? err : log, lang }); // with --json stdout carries the envelope only
  const offers = loadOffers(env);
  const parts = { billing: true, pool: true, ceiling: true, approver: true }; // questions 3 to 6
  const a = askAccount(q, { harness: target.harness, label: target.label, identifier: target.identifier, offers: offers[target.harness] || [], parts, cur: target.cur, approvers: files.accounts.obj.approvers || {} });
  if (!a) return fail(5, 'NO_ANSWER');
  if (target.id) a.id = target.id;
  if (o.label) a.label = o.label; else if (target.cur && typeof target.cur.label === 'string') a.label = target.cur.label;
  o.reader = q;
  return commit({
    o, env, lang, now: nowMs(undefined, env), log, err, terminal, files, last: lastJournaled(env), ctx: { harnesses: known, offers },
    offers, answers: { schema: ANSWERS_SCHEMA, accounts: [a] }, asked: 1, fail, emit, derivedOff: true,
  });
}
