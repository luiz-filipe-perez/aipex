// Spec 047 §5: optional commit trailers (AIPEx-Task, -Harness, -Model, -Session). Off unless the policy turns them on; never written when the
// upstream remote is public or unknown (unless the policy says so explicitly); every value is validated and passed through `redact`.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { TRAILER_KEYS, classifyRemote, gitRun } from './git-policy.mjs';
import { redact } from './report-core.mjs';

export const TRAILER_ENV = { 'AIPEx-Task': 'AIPEX_TRAILER_TASK', 'AIPEx-Harness': 'AIPEX_TRAILER_HARNESS', 'AIPEx-Model': 'AIPEX_TRAILER_MODEL', 'AIPEx-Session': 'AIPEX_TRAILER_SESSION' };
const VALUE_RE = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,63}$/;

/** The remote a commit on `branch` is meant for: its upstream, else `remote.pushDefault`, else `origin`. {name,url} or null. No network. */
export function upstreamRemote(cwd, branch) {
  let name = branch ? gitRun(cwd, ['config', '--get', `branch.${branch}.remote`]) : null;
  if (!name || name === '.') name = gitRun(cwd, ['config', '--get', 'remote.pushDefault']);
  if (!name && (gitRun(cwd, ['remote']) || '').split('\n').includes('origin')) name = 'origin';
  if (!name) return null;
  return { name, url: gitRun(cwd, ['config', '--get', `remote.${name}.url`]) };
}

/** 'write' | 'off' | 'skip' (enabled but held back because the remote is public or unknown). */
export function trailerMode(cfg, remoteClass) {
  if (!cfg || !cfg.enabled) return 'off';
  if (remoteClass === 'private') return 'write';
  return cfg.allowPublic ? 'write' : 'skip';
}

/** [[key, value]] for the configured keys, and the keys whose value was refused. Session ids are only ever written hashed. */
export function trailerPairs(cfg, env, registered) {
  const pairs = [], refused = [];
  for (const key of TRAILER_KEYS) {
    if (!cfg.keys.includes(key)) continue;
    let v = env[TRAILER_ENV[key]];
    if ((v === undefined || v === '') && key === 'AIPEx-Task' && registered && registered.task) v = registered.task;
    if (v === undefined || v === '') continue;
    if (!VALUE_RE.test(v) || redact(v) !== v) { refused.push(key); continue; }
    pairs.push([key, key === 'AIPEx-Session' ? `s-${createHash('sha256').update(v).digest('hex').slice(0, 12)}` : v]);
  }
  return { pairs, refused };
}

/** Appends the trailers with `git interpret-trailers`, keeping a trailer the message already has. */
export function applyTrailers(cwd, msgFile, pairs) {
  if (!pairs.length) return;
  const args = ['interpret-trailers', '--in-place', '--if-exists', 'doNothing', '--if-missing', 'add'];
  for (const [k, v] of pairs) args.push('--trailer', `${k}: ${v}`);
  execFileSync('git', [...args, msgFile], { cwd, stdio: ['ignore', 'ignore', 'ignore'] });
}

export { classifyRemote };
