// Spec 036: checks for the first sync. T3: the three 029 §3.3 edits survive a merge; T4: UPSTREAM.md's commit is an ancestor (A5). Read only.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const defaultTree = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

// The fork guards of 029 §3.3: [file, pattern that must match, what is lost if it does not].
const EDITS = [
  ['.github/workflows/release.yml', /github\.repository == 'blpsoares\/aipe'/g, 2, 'both release jobs gated'],
  ['.github/dependabot.yml', /^\s*open-pull-requests-limit:\s*0\s*$/m, 1, 'no bot PRs'],
  ['bunfig.toml', /pathIgnorePatterns\s*=\s*\[[^\]]*"aipex\/\*\*"/, 1, 'bun test ignores aipex/**'],
];

export function checkEdits(tree = defaultTree) {
  return EDITS.flatMap(([file, re, n, what]) => ((read(path.join(tree, file)).match(re) || []).length >= n ? [] : [`${file}: guard missing (${what})`]));
}

// UPSTREAM.md: "Last synced AIPe commit | `sha` ..." -> an ancestor of HEAD, or a reason it is not.
export function checkAncestor(tree = defaultTree) {
  const sha = (read(path.join(tree, 'UPSTREAM.md')).match(/Last synced AIPe commit\s*\|\s*`([0-9a-f]{7,40})`/) || [])[1];
  if (!sha) return ['UPSTREAM.md: no "Last synced AIPe commit" sha'];
  try { execFileSync('git', ['-C', tree, 'merge-base', '--is-ancestor', sha, 'HEAD'], { stdio: 'ignore' }); return []; } catch { return [`UPSTREAM.md: ${sha} is not an ancestor of HEAD`]; }
}

export function cli(argv, { log = console.log, err = console.error } = {}) {
  const i = argv.indexOf('--tree');
  const tree = i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : defaultTree;
  const problems = [...checkEdits(tree), ...checkAncestor(tree)];
  for (const p of problems) err(p);
  if (!problems.length) log('sync ok');
  return problems.length ? 4 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = cli(process.argv.slice(2));
