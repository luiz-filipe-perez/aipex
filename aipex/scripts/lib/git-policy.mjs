// Spec 047 §branch: opt-in guard that refuses commit/push from a detached HEAD, a protected (default) branch or a worktree
// whose branch does not match the one registered for it. Pure decision + the small reads/writes around it. No network, no service lookup.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { wsPath } from './paths.mjs';
import { writeGuarded } from './safe-fs.mjs';
import { gitText } from './git-i18n.mjs';
import { lang } from './common-i18n.mjs';

export const BRANCH_ESCAPE = 'AIPEX_GIT_BRANCH_ANY';
const REG_FILE = 'aipex-branch.json';
const NAME_RE = /^[A-Za-z0-9._\/-]{1,120}$/;

export function gitRun(cwd, args) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r?\n$/, ''); } catch { return null; }
}

/** `{state:'absent'|'ok'|'bad', policy}`; the file is <ws>/.aipex/git-policy.json. */
export function loadGitPolicy(top) {
  const file = wsPath(top, 'gitPolicy');
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return { state: e && e.code === 'ENOENT' ? 'absent' : 'bad', file, policy: null }; } // only a missing file means "not opted in"; anything unreadable fails closed
  try {
    const p = JSON.parse(raw);
    const g = p && p.branchGuard;
    if (g === undefined) return { state: 'ok', file, policy: { enabled: false } };
    if (!g || typeof g !== 'object' || Array.isArray(g) || (g.enabled !== undefined && typeof g.enabled !== 'boolean')) return { state: 'bad', file, policy: null };
    if (g.protected !== undefined && !(Array.isArray(g.protected) && g.protected.every((b) => typeof b === 'string' && NAME_RE.test(b)))) return { state: 'bad', file, policy: null };
    if (g.defaultBranch !== undefined && !(typeof g.defaultBranch === 'string' && NAME_RE.test(g.defaultBranch))) return { state: 'bad', file, policy: null };
    return { state: 'ok', file, policy: { enabled: g.enabled === true, protected: g.protected, defaultBranch: g.defaultBranch } };
  } catch { return { state: 'bad', file, policy: null }; }
}

export function gitFacts(cwd) {
  const top = gitRun(cwd, ['rev-parse', '--show-toplevel']);
  if (top === null) return null;
  const gitDir = path.resolve(top, gitRun(cwd, ['rev-parse', '--git-dir']) || '.git');
  const branch = gitRun(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']) || null;
  const sha = gitRun(cwd, ['rev-parse', '--short', 'HEAD']) || '(no commits)';
  const originHead = gitRun(cwd, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']);
  const defaultBranch = originHead ? originHead.replace(/^origin\//, '') : null;
  const rebasing = fs.existsSync(path.join(gitDir, 'rebase-merge')) || fs.existsSync(path.join(gitDir, 'rebase-apply'));
  return { top, gitDir, branch, sha, defaultBranch, rebasing, registered: readRegistered(gitDir) };
}

export function readRegistered(gitDir) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(gitDir, REG_FILE), 'utf8'));
    if (r && typeof r.branch === 'string' && NAME_RE.test(r.branch)) return { branch: r.branch, task: typeof r.task === 'string' && NAME_RE.test(r.task) ? r.task : null };
  } catch { /* none */ }
  return null;
}

/** Records the branch (and optional task) this worktree is for, inside its own git dir. Returns false for an unusable name. */
export function registerBranch(gitDir, branch, task) {
  if (!NAME_RE.test(branch || '') || (task !== undefined && task !== null && !NAME_RE.test(task))) return false;
  writeGuarded(path.join(gitDir, REG_FILE), `${JSON.stringify({ schema: 'aipex/git-branch/1', branch, task: task || null }, null, 2)}\n`, [gitDir]);
  return true;
}

export const protectedBranches = (policy, facts) =>
  Array.isArray(policy.protected) ? policy.protected : [...new Set([policy.defaultBranch || facts.defaultBranch, 'main', 'master'].filter(Boolean))];

/**
 * Pure decision. `loaded` is loadGitPolicy's result; `pushRefs` the remote refs a push updates (`refsKnown`: they were read from the hook's stdin, so an empty list means nothing to push).
 * Returns {code, reasons:[id,...], facts, applies, released}. Opt-in: no policy or `enabled` false means code 0 and applies false.
 */
export function decide({ op, facts, loaded, env = process.env, pushRefs = [], refsKnown = false }) {
  if (loaded.state === 'absent' || (loaded.state === 'ok' && !loaded.policy.enabled)) return { code: 0, applies: false, reasons: [], facts };
  const reasons = [];
  let prot = [];
  if (loaded.state === 'bad') reasons.push({ id: 'POLICY_BAD' });
  else {
    prot = protectedBranches(loaded.policy, facts);
    const byRefs = op === 'push' && (refsKnown || pushRefs.length > 0); // on a push the pushed refs decide, not where HEAD happens to be (a detached HEAD, or no refs to push, judge nothing)
    if (!facts.branch) { if (!facts.rebasing && !byRefs) reasons.push({ id: 'REF_DETACHED' }); }
    else {
      if (prot.includes(facts.branch) && !byRefs) reasons.push({ id: 'REF_PROTECTED', branch: facts.branch });
      if (facts.registered && facts.registered.branch !== facts.branch) reasons.push({ id: 'REF_MISMATCH', reg: facts.registered.branch, task: facts.registered.task ? ` (${facts.registered.task})` : '', branch: facts.branch });
    }
    if (op === 'push') for (const ref of pushRefs) {
      const m = /^refs\/heads\/(.+)$/.exec(ref);
      if (m && prot.includes(m[1])) reasons.push({ id: 'REF_PUSH_PROTECTED', branch: m[1] });
    }
  }
  if (!reasons.length) return { code: 0, applies: true, reasons, facts, prot };
  const released = /^(1|true)$/i.test(env[BRANCH_ESCAPE] || '');
  return { code: released ? 0 : 1, applies: true, released, reasons, facts, prot, policyFile: loaded.file };
}

export function renderDecision(d, op, env = process.env) {
  const l = lang(env);
  const f = d.facts;
  const lines = [''];
  for (const r of d.reasons) lines.push(`  ${gitText(r.id, { ...r, op, policy: path.basename(d.policyFile || '') }, l)}`);
  lines.push('', gitText('FACTS', {
    branch: f.branch || gitText('DETACHED', {}, l), sha: f.sha, top: f.top,
    reg: f.registered ? `${f.registered.branch}${f.registered.task ? ` (${f.registered.task})` : ''}` : gitText('NO_REG', {}, l),
    prot: (d.prot || []).join(', ') || '-',
  }, l), '');
  lines.push(`  ${gitText(d.released ? 'RELEASED' : 'OVERRIDE', { env: BRANCH_ESCAPE, op: op === 'push' ? 'push' : 'commit' }, l)}`, '');
  return `${lines.join('\n')}\n`;
}
