// Spec 036: checks for the first sync. T3: the 029 §3.3 fork edits survive a merge (one rule per row of UPSTREAM.md's table);
// T4: UPSTREAM.md's commit is the tag's commit and an ancestor of HEAD (A5). Read only. Exit 0 ok, 4 problem, 3 tree unreadable, 2 usage.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readUpstream } from './contract-check.mjs';
// `.native` also expands Windows 8.3 names (RUNNER~1): git answers with the long form.
const realpath = fs.realpathSync.native;

const defaultTree = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const git = (tree, args) => execFileSync('git', ['-C', tree, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const code = (text) => text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l));
const GUARD = "github.repository == 'blpsoares/aipe'";

// An `if:` is guarded when it is the guard alone or starts with `guard &&`, and has no `||` outside parentheses.
function guarded(cond) {
  const c = cond.trim();
  if (c !== GUARD && !c.startsWith(`${GUARD} &&`)) return false;
  let depth = 0;
  for (let i = 0; i < c.length; i++) { if (c[i] === '(') depth++; else if (c[i] === ')') depth--; else if (!depth && c.startsWith('||', i)) return false; }
  return true;
}

// One rule per edited file: returns problem strings for that file's text.
const RULES = {
  '.github/workflows/release.yml': (text) => {
    const lines = code(text), start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
    if (start < 0) return ['no jobs: section'];
    const out = []; let job = null;
    const close = () => { if (job && !job.ok) out.push(`job ${job.name} has no guarded if: (${GUARD} && ...)`); };
    for (const l of lines.slice(start + 1)) {
      const j = l.match(/^ {2}([\w-]+):\s*$/);
      if (j) { close(); job = { name: j[1], ok: false }; continue; }
      const c = l.match(/^ {4}if:\s*(.+)$/);
      if (job && c && guarded(c[1])) job.ok = true;
    }
    close();
    return job ? out : ['no jobs found'];
  },
  '.github/dependabot.yml': (text) => {
    const t = code(text).join('\n').split(/^updates:\s*$/m)[1];
    if (t === undefined) return ['no updates: section'];
    const entries = t.split(/^\s*-\s+(?=package-ecosystem)/m).slice(1);
    if (!entries.length) return ['no update entries'];
    return entries.flatMap((e, i) => (/^\s*open-pull-requests-limit:\s*0\s*$/m.test(e) ? [] : [`update entry ${i + 1} lacks open-pull-requests-limit: 0`]));
  },
  '.claude-plugin/marketplace.json': (text) => { // 029 §3.3 item 3: the marketplace at the repository root, one plugin `aipex` from ./aipex
    let m; try { m = JSON.parse(text); } catch { return ['not valid JSON']; }
    const out = [];
    if (m.name !== 'aipex') out.push('name is not "aipex"');
    const p = Array.isArray(m.plugins) ? m.plugins : [];
    if (p.length !== 1 || p[0].name !== 'aipex' || p[0].source !== './aipex') out.push('plugins must be exactly aipex with source ./aipex');
    return out;
  },
  'bunfig.toml': (text) => {
    let sec = '';
    for (const l of code(text)) {
      const s = l.match(/^\s*\[([^\]]+)\]\s*$/);
      if (s) sec = s[1]; else if (sec === 'test' && /^\s*pathIgnorePatterns\s*=\s*\[[^\]]*"aipex\/\*\*"/.test(l)) return [];
    }
    return ['[test] pathIgnorePatterns lacks "aipex/**"'];
  },
};

export function checkEdits(tree = defaultTree) {
  const { edited } = readUpstream(tree), out = [];
  for (const f of edited) if (!RULES[f]) out.push(`UPSTREAM.md lists ${f}, which sync-check has no rule for`);
  for (const f of Object.keys(RULES)) if (!edited.includes(f)) out.push(`${f}: rule exists but UPSTREAM.md's table does not list it`);
  for (const f of edited.filter((x) => RULES[x])) {
    const text = read(path.join(tree, f));
    if (text === null) out.push(`${f}: missing`); else out.push(...RULES[f](text).map((p) => `${f}: ${p}`));
  }
  return out;
}

// UPSTREAM.md "Last synced AIPe commit": an ancestor of HEAD and, when the tag is in the clone, the tag's own commit.
// Reasons for not checking something go to `skipped`, never to a silent pass.
export function checkAncestor(tree = defaultTree, skipped = []) {
  const sha = (read(path.join(tree, 'UPSTREAM.md')) || '').match(/Last synced AIPe commit\s*\|\s*`([0-9a-f]{7,40})`/)?.[1];
  if (!sha) return ['UPSTREAM.md: no "Last synced AIPe commit" sha'];
  try {
    if (path.resolve(realpath(git(tree, ['rev-parse', '--show-toplevel']))) !== realpath(tree)) return [`${tree} is not the root of a git repository`];
  } catch { return [`${tree} is not a git repository`]; }
  const out = [];
  try { git(tree, ['merge-base', '--is-ancestor', sha, 'HEAD']); } catch {
    if (git(tree, ['rev-parse', '--is-shallow-repository']) === 'true') skipped.push('ancestor: shallow clone, history missing');
    else out.push(`UPSTREAM.md: ${sha} is not an ancestor of HEAD`);
  }
  const { tag } = readUpstream(tree);
  if (!tag) return [...out, 'UPSTREAM.md: no "Last synced AIPe tag"'];
  let tagSha = null;
  try { tagSha = git(tree, ['rev-parse', '--verify', '-q', `refs/tags/${tag}^{commit}`]); } catch { /* absent */ }
  if (!tagSha) skipped.push(`tag ${tag} not in this clone: commit not matched to it`);
  else if (!tagSha.startsWith(sha)) out.push(`UPSTREAM.md: commit ${sha} is not the commit of tag ${tag} (${tagSha.slice(0, 7)})`);
  return out;
}

const USAGE = 'usage: node scripts/sync-check.mjs [--tree <dir>]';
export function cli(argv, { log = console.log, err = console.error } = {}) {
  let tree = defaultTree;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--tree' && argv[i + 1] !== undefined) tree = path.resolve(argv[++i]);
    else { err(USAGE); return 2; }
  }
  if (!fs.existsSync(path.join(tree, 'UPSTREAM.md'))) { err(`${tree}: no UPSTREAM.md, not a fork tree`); return 3; }
  const skipped = [];
  const problems = [...checkEdits(tree), ...checkAncestor(tree, skipped)];
  for (const p of problems) err(p);
  for (const s of skipped) log(`skipped: ${s}`);
  if (!problems.length) log('sync ok');
  return problems.length ? 4 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = cli(process.argv.slice(2));
