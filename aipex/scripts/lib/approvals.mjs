// Spec 012 §4.3: single-use human approval tokens. The token is written only to the interactive terminal,
// never to stdout, stderr or --json; `state/approvals.json` keeps its sha256 hash, change id, expiry and used flag.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { userDir, userPath } from './paths.mjs';
import { writeGuarded, openTerminal, acquireLock } from './safe-fs.mjs';
import { SchemaNewerError, assertNotNewer } from './state-schema.mjs';

const TTL_MS = 15 * 60 * 1000;
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
// Spec 012 §4.3: the real clock, unless the process runs under the test runner (NODE_TEST_CONTEXT in its env).
const ms = (now, env) => {
  const v = env.NODE_TEST_CONTEXT ? (now ?? env.AIPEX_NOW) : undefined;
  const t = v === undefined ? Date.now() : typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? t : Date.now();
};

function read(env) {
  try {
    const j = JSON.parse(fs.readFileSync(userPath(env, 'approvals'), 'utf8'));
    assertNotNewer(j, 'approvals.json');
    return Array.isArray(j.tokens) ? j.tokens.filter((t) => t && typeof t === 'object') : [];
  } catch (e) { if (e instanceof SchemaNewerError) throw e; return []; }
}

function save(env, tokens) {
  const body = JSON.stringify({ schema: 'aipex/approvals/1', version: 1, tokens }, null, 2) + '\n';
  writeGuarded(userPath(env, 'approvals'), body, [userDir(env)], { mode: 0o600 });
}

/**
 * Issues a token for `changeId` and writes it to the terminal only. Returns `{ ok, changeId, expiresAt }`
 * (never the token), or `{ ok: false, id: 'NO_TERMINAL' }` with nothing stored when there is no terminal, or `{ ok: false, id: 'APPROVAL_STORE' }` when the token store cannot be written (no token is shown).
 */
export function issueApproval(changeId, { env = process.env, now, terminal = openTerminal, bind = '' } = {}) {
  const write = terminal();
  if (!write) return { ok: false, id: 'NO_TERMINAL' };
  const at = ms(now, env);
  const token = crypto.randomBytes(18).toString('base64url');
  const expiresAt = new Date(at + TTL_MS).toISOString();
  let tokens;
  try { tokens = read(env).filter((t) => !t.used && Date.parse(t.expiresAt) > at); } catch (e) { if (e instanceof SchemaNewerError) return { ok: false, id: 'SCHEMA_NEWER', error: e }; throw e; } // a newer store: no token, nothing written
  tokens.push({ hash: hash(token), changeId, bind: hash(String(bind)), expiresAt, used: false });
  try { save(env, tokens); } catch { return { ok: false, id: 'APPROVAL_STORE' }; } // N11: unwritable store: no token shown, nothing kept
  write(`AIPEX_HUMAN_APPROVAL=${token}  (change ${changeId}; 15 minutes, single use)\n`);
  return { ok: true, changeId, expiresAt };
}

/** True when a valid, unexpired, unused token exists for `changeId`; spends nothing (check before a write, consume after). */
export function checkApproval(changeId, token, { env = process.env, now, bind = '' } = {}) {
  if (typeof token !== 'string' || !token) return false;
  const at = ms(now, env);
  const h = hash(token);
  let list;
  try { list = read(env); } catch (e) { if (e instanceof SchemaNewerError) return false; throw e; }
  const t = list.find((x) => x.hash === h && x.changeId === changeId && x.bind === hash(String(bind)));
  return !!t && !t.used && Date.parse(t.expiresAt) > at;
}

/**
 * True once for a valid, unexpired token issued for `changeId`; marks it used. Validate + mark is one step under a lock
 * (QA-REPORT-ISSUE B3): two processes with the same token never both get true. No lock within ~2 s => false (fail closed).
 */
export function consumeApproval(changeId, token, { env = process.env, now, bind = '' } = {}) {
  if (typeof token !== 'string' || !token) return false;
  const release = acquireLock(`${userPath(env, 'approvals')}.lock`, [userDir(env)]);
  if (!release) return false;
  try {
    const at = ms(now, env);
    let tokens;
    try { tokens = read(env); } catch (e) { if (e instanceof SchemaNewerError) return false; throw e; }
    const h = hash(token);
    const t = tokens.find((x) => x.hash === h && x.changeId === changeId && x.bind === hash(String(bind)));
    if (!t || t.used || !(Date.parse(t.expiresAt) > at)) return false;
    t.used = true;
    save(env, tokens);
    return true;
  } finally { release(); }
}
