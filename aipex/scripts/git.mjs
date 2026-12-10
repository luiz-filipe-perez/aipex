#!/usr/bin/env node
// `aipex git hooks enable --local [--dry-run] | status [--json] | restore` and `aipex git branch register|status|check` (Spec 047).
// `git.mjs hook <name>` is what the AIPEx-owned .githooks files call: pair guard first (Spec 006), then the branch guard.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { enable, restore, status } from './lib/git-hooks.mjs';
import { gitFacts, loadGitPolicy, decide, renderDecision, registerBranch } from './lib/git-policy.mjs';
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

function hookRun(name, ws, env, err) {
  let code = 0;
  let refs = [];
  if (name === 'pre-push') {
    try { refs = fs.readFileSync(0, 'utf8').split('\n').filter(Boolean).map((x) => x.split(' ')[2]).filter(Boolean); } catch { /* no stdin */ }
  }
  if (name === 'pre-commit') { // Spec 006: the pair guard keeps its own semantics and runs first
    const r = spawnSync(process.execPath, [path.join(here, 'pair-guard.mjs')], { stdio: 'inherit', env, cwd: ws });
    if (r.status !== 0 && r.status !== null) code = r.status;
  }
  if (code === 0 && (name === 'pre-commit' || name === 'pre-push')) {
    try { code = branchCheck(ws, name === 'pre-push' ? 'push' : 'commit', { env, log: err, err, stdinRefs: refs, refsKnown: name === 'pre-push' }); } catch { err(gitText('RUNNER_ERR', {}, lang(env))); code = 0; }
  }
  return code;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  argv = [...argv];
  const li = argv.indexOf('--lang');
  if (li >= 0 && isLang(argv[li + 1])) env = { ...env, AIPEX_LANG: argv[li + 1] };
  const wsArg = opt(argv, '--workspace');
  const ws = path.resolve(wsArg || process.cwd());
  const l = lang(env);
  const [a, b] = argv;
  if (a === 'hook' && b) return hookRun(b, ws, env, err);
  if (a === 'hooks' && b === 'enable') {
    if (!argv.includes('--local')) { err(gitText('NEEDS_LOCAL', {}, l)); return 2; }
    return enable(ws, { dry: argv.includes('--dry-run'), env, log });
  }
  if (a === 'hooks' && b === 'status') return status(ws, { env, log, json: argv.includes('--json') });
  if (a === 'hooks' && b === 'restore') return restore(ws, { env, log });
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
