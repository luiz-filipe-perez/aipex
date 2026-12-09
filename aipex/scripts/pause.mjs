// `aipex pause [--reason "<words>"]` and `aipex resume` (Spec 012 §2.3, owner decision 2026-11-25): the owner's one-line
// stop order, `policy.pause` in the user layer. Only the owner: an interactive yes, or a single-use approval token
// (the mechanism of `aipex init` and `aipex account add`); anything else is refused and nothing is written.
import crypto from 'node:crypto';
import { LANGS } from './lib/common-i18n.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { nowMs } from './lib/config-core.mjs';
import { issueApproval, consumeApproval, checkApproval } from './lib/approvals.mjs';
import { readUserFiles, applyChange } from './lib/config-write.mjs';
import { onboardMessages, onboardText } from './lib/onboard-i18n.mjs';
import { makeReader, makeAsk } from './lib/onboard-ask.mjs';

const VALUE = { '--reason': 'reason', '--lang': 'lang' };
const FLAG = { '--dry-run': 'dryRun', '--json': 'json' };

function parse(argv, op) {
  const o = { op };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (FLAG[a]) o[FLAG[a]] = true;
    else if (VALUE[a] && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') && !(a === '--reason' && op === 'resume')) o[VALUE[a]] = argv[++i]; // a value never swallows the next flag
    else return null;
  }
  if (o.lang && !LANGS.includes(o.lang)) return null;
  if (o.reason !== undefined && !o.reason.trim()) return null;
  return o;
}

/** The token binds the order and its reason, not the clock. */
const orderId = (op, reason) => `${op}-${crypto.createHash('sha256').update(JSON.stringify([op, reason || null])).digest('hex').slice(0, 16)}`;

export function cli(argv, { log = console.log, err = console.error, env = process.env, input, terminal } = {}) {
  const op = argv[0] === 'resume' ? 'resume' : 'pause';
  const o = parse(argv.slice(1), op);
  const lang = (o && o.lang) || envLang(env);
  const wantsJson = o ? !!o.json : argv.includes('--json');
  const emit = (ok, data, errors, needsApproval = null) => log(JSON.stringify({ ok, command: op, schemaVersion: 1, data, warnings: [], errors, needsApproval }, null, 2));
  const fail = (code, id, vars) => {
    const e = { id, ...onboardMessages(id, vars) };
    if (wantsJson) emit(false, null, [e]); else err(`${id}: ${e[`message_${lang}`]}`);
    return code;
  };
  if (!o) return fail(2, 'PAUSE_USAGE');
  const to = op === 'pause';
  const now = nowMs(undefined, env);
  const files = readUserFiles(env);
  if (files.policy.bad) return fail(3, 'POLICY_UNREADABLE'); // only the file this order writes is checked
  const from = files.policy.obj.pause === true;
  const data = { paused: from, changed: false, changeId: null };
  if (from === to) { // already so: nothing to ask, nothing to write
    const id = to ? 'PAUSE_ALREADY' : 'RESUME_ALREADY';
    if (o.json) emit(true, data, []); else log(onboardText(id, lang));
    return 0;
  }
  const reason = o.reason ? o.reason.trim() : null;
  const changeId = orderId(op, reason);
  const say = o.json ? err : log; // with --json stdout carries the envelope only
  if (o.dryRun) {
    const issued = issueApproval(changeId, { env, now, bind: `policy:${files.policy.hash}`, ...(terminal ? { terminal } : {}) });
    if (!issued.ok) return fail(5, issued.id === 'APPROVAL_STORE' ? 'APPROVAL_STORE' : 'OWNER_ORDER_REQUIRED');
    data.tokenIssued = true;
    if (o.json) emit(true, data, [], { id: changeId, summary: `policy.pause ${from} -> ${to}`, raisesSpend: !to, raisesPermissiveness: false });
    else { log(onboardText(to ? 'PAUSE_PLAN' : 'RESUME_PLAN', lang)); log(onboardText('TOKEN_SENT', lang)); }
    return 0;
  }
  const token = env.AIPEX_HUMAN_APPROVAL;
  if (token) {
    if (!checkApproval(changeId, token, { env, now, bind: `policy:${files.policy.hash}` })) return fail(5, 'OWNER_ORDER_INVALID');
  } else {
    const reader = makeReader(input);
    if (!reader) return fail(5, 'OWNER_ORDER_REQUIRED');
    const q = makeAsk({ reader, log: say, lang });
    const y = q.yesNo(onboardText(to ? 'Q_PAUSE' : 'Q_RESUME', lang));
    if (!y) return fail(5, y === null ? 'NO_ANSWER' : 'NOT_CONFIRMED');
  }
  const w = applyChange({
    env, workspace: null, files: { policy: { ...files.policy.obj, pause: to } }, before: { policy: files.policy.hash },
    changes: [{ file: 'policy', key: 'policy.pause', from, to, raises: !to }], via: 'pause', why: reason || 'owner order', now, tolerateExisting: true, // the owner's order holds even when an unrelated file is broken
  });
  if (!w.ok) return fail(w.id === 'CONFIG_CONCURRENT' || w.id === 'CONFIG_BUSY' ? 9 : 3, w.id);
  if (token) consumeApproval(changeId, token, { env, now, bind: `policy:${files.policy.hash}` }); // spent only once the write held
  data.paused = to; data.changed = true; data.changeId = w.id;
  if (o.json) emit(true, data, []); else log(onboardText(to ? 'PAUSE_DONE' : 'RESUME_DONE', lang, { id: w.id }));
  return 0;
}
