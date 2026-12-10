#!/usr/bin/env node
// `aipex git hooks enable --local [--dry-run] | status [--json] | restore` and `aipex git branch register|status|check` (Spec 047).
// `git.mjs hook <name>` is what the AIPEx-owned .githooks files call: pair guard first (Spec 006), then the branch guard.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { enable, restore, status } from './lib/git-hooks.mjs';
import { gitFacts, gitRun, loadGitPolicy, decide, renderDecision, registerBranch, decidePush, renderPush, classifyRemote } from './lib/git-policy.mjs';
import { scanPush, loadTerms, saveTerms, recordBypass, MAX_COMMITS } from './lib/git-push.mjs';
import { upstreamRemote, trailerMode, trailerPairs, applyTrailers } from './lib/git-trailer.mjs';
import { gitText } from './lib/git-i18n.mjs';
import { lang, isLang } from './lib/common-i18n.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

function opt(argv, name) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; }

function branchCheck(ws, op, { env, log, err, stdinRefs = [], refsKnown = false }) {
  const l = lang(env);
  const facts = gitFacts(ws);
  if (!facts) { log(gitText('NOT_GIT', {}, l)); return 3; }
  const d = decide({ op, facts, loaded: loadGitPolicy(facts.top), env, pushRefs: stdinRefs, refsKnown });
  if (!d.applies) return 0;
  if (!d.reasons.length) return 0;
  err(renderDecision(d, op, env).replace(/\n$/, ''));
  return d.code;
}

const commonDirOf = (top) => path.resolve(top, gitRun(top, ['rev-parse', '--git-common-dir']) || '.git');

/** `AIPEX_PUSH_MAX_COMMITS` changes the 5000-commit cap of the content scan: raising it scans more, lowering it blocks sooner; neither releases a push (spec 047 R18). */
const capOf = (env) => { const n = Number(env.AIPEX_PUSH_MAX_COMMITS); return Number.isInteger(n) && n > 0 ? n : MAX_COMMITS; };

/** Spec 047 §5, third step of pre-push: scan what leaves. `refs` are the stdin tuples, `remote` is {name,url} from the hook arguments. */
function pushPolicyCheck(ws, refs, remote, env, err) {
  const facts = gitFacts(ws);
  if (!facts) return 0;
  const loaded = loadGitPolicy(facts.top);
  if (loaded.state !== 'ok') return 0;
  const push = loaded.policy.push;
  const trailers = loaded.policy.trailers;
  if (!push.enabled && !trailers.enabled) return 0;
  const l = lang(env);
  if (classifyRemote(push.remotes, remote.name, remote.url) === 'private') return 0; // declared private: nothing to protect
  const common = commonDirOf(facts.top);
  const terms = push.enabled ? loadTerms(common) : { state: 'absent', terms: [] };
  const max = capOf(env);
  const scan = scanPush({ cwd: facts.top, refs, remoteName: remote.name, allow: push.allow, terms: terms.terms, content: push.enabled, trailers: (push.enabled || trailers.enabled) && !trailers.allowPublic, max });
  if (scan.error) err(gitText(scan.findings.length || scan.trailerCommits.length ? 'PUSH_SCAN_PARTIAL' : 'PUSH_SCAN_FAILED', {}, l));
  const d = decidePush({ loaded, findings: scan.findings, termsBad: terms.state === 'bad', trailerCommits: scan.trailerCommits, over: scan.over, max, env });
  if (!d.reasons.length) return 0;
  if (d.released) { try { recordBypass(common, refs, d.findings, d.reasons.map((r) => r.id)); } catch { /* the record is best effort; the release stands */ } }
  err(renderPush(d, env).replace(/\n$/, ''));
  return d.code;
}

/** pre-commit: trailers are on but the commit-msg hook is not installed (a repository enabled before it existed). One line, never blocks. */
function trailerHookWarn(ws, env, err) {
  const facts = gitFacts(ws);
  if (!facts) return;
  const loaded = loadGitPolicy(facts.top);
  if (loaded.state !== 'ok' || !loaded.policy.trailers.enabled) return;
  const hook = gitRun(facts.top, ['rev-parse', '--git-path', 'hooks/commit-msg']);
  if (hook && fs.existsSync(path.resolve(facts.top, hook))) return;
  err(gitText('TRAILER_NO_HOOK', {}, lang(env)));
}

/** Spec 047 §5: the commit-msg step. Never blocks a commit. */
function trailerStep(ws, msgFile, env, err) {
  const facts = gitFacts(ws);
  if (!facts || !msgFile) return;
  const loaded = loadGitPolicy(facts.top);
  if (loaded.state !== 'ok' || !loaded.policy.trailers.enabled) return;
  const l = lang(env);
  const cfg = loaded.policy.trailers;
  const remote = upstreamRemote(facts.top, facts.branch);
  const cls = remote ? classifyRemote(loaded.policy.push.remotes, remote.name, remote.url) : 'unknown';
  if (trailerMode(cfg, cls) !== 'write') { err(gitText('TRAILER_SKIPPED', { remote: remote ? remote.name : '(none)', class: cls }, l)); return; }
  const { pairs, refused } = trailerPairs(cfg, env, facts.registered);
  for (const key of refused) err(gitText('TRAILER_BAD', { key }, l));
  applyTrailers(facts.top, path.resolve(ws, msgFile), pairs);
}

function hookRun(name, ws, env, err, rest = []) {
  let code = 0;
  let refs = [];
  let tuples = [];
  if (name === 'pre-push') {
    try {
      tuples = fs.readFileSync(0, 'utf8').split('\n').filter(Boolean).map((x) => x.split(' ')).filter((x) => x.length >= 4).map(([localRef, localSha, remoteRef, remoteSha]) => ({ localRef, localSha, remoteRef, remoteSha }));
      refs = tuples.map((t) => t.remoteRef);
    } catch { /* no stdin */ }
  }
  if (name === 'pre-commit') { // Spec 006: the pair guard keeps its own semantics and runs first
    const r = spawnSync(process.execPath, [path.join(here, 'pair-guard.mjs')], { stdio: 'inherit', env, cwd: ws });
    if (r.status !== 0 && r.status !== null) code = r.status;
  }
  if (code === 0 && (name === 'pre-commit' || name === 'pre-push')) {
    try { code = branchCheck(ws, name === 'pre-push' ? 'push' : 'commit', { env, log: err, err, stdinRefs: refs, refsKnown: name === 'pre-push' }); } catch { err(gitText('RUNNER_ERR', {}, lang(env))); code = 0; }
  }
  if (code === 0 && name === 'pre-commit') { try { trailerHookWarn(ws, env, err); } catch { /* a warning only */ } }
  if (code === 0 && name === 'pre-push') {
    try { code = pushPolicyCheck(ws, tuples, { name: rest[0], url: rest[1] }, env, err); } catch { err(gitText('RUNNER_ERR', {}, lang(env))); code = 0; }
  }
  if (name === 'commit-msg') { try { trailerStep(ws, rest[0], env, err); } catch { err(gitText('RUNNER_ERR', {}, lang(env))); } }
  return code;
}

function termsCmd(sub, term, ws, env, log, err) {
  const l = lang(env);
  const top = gitRun(ws, ['rev-parse', '--show-toplevel']);
  if (top === null) { err(gitText('NOT_GIT', {}, l)); return 3; }
  const common = commonDirOf(top);
  const cur = loadTerms(common);
  if (sub === 'status') {
    if (cur.state === 'bad') { err(gitText('TERMS_UNREADABLE', {}, l)); return 3; }
    log(gitText('TERMS_STATUS', { n: cur.terms.length }, l));
    return 0;
  }
  if (sub === 'clear') { saveTerms(common, []); log(gitText('TERMS_CLEARED', {}, l)); return 0; }
  if (sub === 'add') {
    if (cur.state === 'bad') { err(gitText('PUSH_TERMS_BAD', {}, l)); return 3; }
    if (typeof term !== 'string' || term.length < 2 || term.length > 100 || /[\u0000-\u001f\u007f]/.test(term)) { err(gitText('TERMS_BAD_ARG', {}, l)); return 2; }
    const terms = [...new Set([...cur.terms, term.normalize('NFC').toLowerCase()])];
    saveTerms(common, terms);
    log(gitText('TERMS_ADDED', { n: terms.length }, l));
    return 0;
  }
  err(gitText('USAGE', {}, l));
  return 2;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  argv = [...argv];
  const li = argv.indexOf('--lang');
  if (li >= 0 && isLang(argv[li + 1])) env = { ...env, AIPEX_LANG: argv[li + 1] };
  const wsArg = opt(argv, '--workspace');
  const ws = path.resolve(wsArg || process.cwd());
  const l = lang(env);
  const [a, b] = argv;
  if (a === 'hook' && b) return hookRun(b, ws, env, err, argv.slice(2));
  if (a === 'hooks' && b === 'enable') {
    if (!argv.includes('--local')) { err(gitText('NEEDS_LOCAL', {}, l)); return 2; }
    return enable(ws, { dry: argv.includes('--dry-run'), env, log });
  }
  if (a === 'hooks' && b === 'status') return status(ws, { env, log, json: argv.includes('--json') });
  if (a === 'hooks' && b === 'restore') return restore(ws, { env, log });
  if (a === 'push' && b === 'terms') return termsCmd(argv[2], argv[3], ws, env, log, err);
  if (a === 'branch' && b === 'check') { const op = opt(argv, '--op') === 'push' ? 'push' : 'commit'; return branchCheck(ws, op, { env, log, err }); }
  if (a === 'branch' && b === 'register') {
    const f = gitFacts(ws);
    if (!f) { err(gitText('NOT_GIT', {}, l)); return 3; }
    const branch = opt(argv, '--branch') || f.branch;
    if (!branch) { err(gitText('REG_NONE', {}, l)); return 2; }
    const task = opt(argv, '--task');
    if (!registerBranch(f.gitDir, branch, task)) { err(gitText('REG_BAD', {}, l)); return 2; }
    log(gitText('REG_DONE', { branch, task: task ? ` (${task})` : '' }, l));
    return 0;
  }
  if (a === 'branch' && b === 'status') {
    const f = gitFacts(ws);
    if (!f) { err(gitText('NOT_GIT', {}, l)); return 3; }
    const loaded = loadGitPolicy(f.top);
    const d = decide({ op: 'commit', facts: f, loaded, env });
    if (!d.applies) { log(gitText('BR_OFF', { policy: path.basename(loaded.file) }, l)); return 0; }
    log(d.reasons.length ? renderDecision(d, 'commit', env) : gitText('BR_OK', { branch: f.branch }, l));
    return 0;
  }
  err(gitText('USAGE', {}, l));
  return 2;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = cli(process.argv.slice(2));
