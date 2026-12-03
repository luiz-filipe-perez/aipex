// Spec 036 §8: local-only fork sync proposal (`fork-sync.mjs propose`).
// Executes steps 2-5 and 8 of §3 locally, aborts cleanly on conflict, runs sync-check and contract-check,
// and writes a PR draft with E1, E2, E4 (local), E5, E7. Never pushes, never opens PRs, never touches main.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkEdits, checkAncestor } from './sync-check.mjs';
import { checkContract, readUpstream } from './contract-check.mjs';
import { writeGuarded } from './lib/safe-fs.mjs';
import { inside } from './lib/paths.mjs';

const defaultTree = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const git = (tree, args) => execFileSync('git', ['-C', tree, ...args], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
}).trim();

function isSimpleTagName(tree, tag) {
  if (typeof tag !== 'string' || !tag.length || tag.startsWith('-')) return false;
  if (/[\s^~:?*\[\\\x00-\x1f\x7f]/.test(tag) || tag.includes('..') || tag.includes('@{') || tag.includes('//')) return false;
  if (tag.startsWith('/') || tag.endsWith('/') || tag.startsWith('.') || tag.endsWith('.')) return false;
  try {
    git(tree, ['check-ref-format', `refs/tags/${tag}`]);
    git(tree, ['check-ref-format', '--branch', `sync/aipe-${tag}`]);
    return true;
  } catch {
    return false;
  }
}

function validateOutPath(tree, out, fail) {
  if (out === null || out === undefined) return null;
  if (typeof out !== 'string' || !out.trim()) return fail(2, 'INVALID_OUT', 'invalid --out path');
  const draftPath = path.resolve(out);
  const parentDir = path.dirname(draftPath);
  let parentStat;
  try { parentStat = fs.statSync(parentDir); } catch {
    return fail(4, 'OUT_UNWRITABLE', `--out parent directory does not exist: ${parentDir}`);
  }
  if (!parentStat.isDirectory()) {
    return fail(4, 'OUT_UNWRITABLE', `--out parent is not a directory: ${parentDir}`);
  }
  try { fs.accessSync(parentDir, fs.constants.W_OK); } catch {
    return fail(4, 'OUT_UNWRITABLE', `--out parent directory is not writable: ${parentDir}`);
  }
  let destStat = null;
  try { destStat = fs.lstatSync(draftPath); } catch (e) {
    if (e.code !== 'ENOENT') return fail(4, 'OUT_UNWRITABLE', `cannot inspect --out path: ${e.message}`);
  }
  if (destStat) {
    if (destStat.isSymbolicLink()) return fail(4, 'OUT_SYMLINK', `--out destination must not be a symlink: ${draftPath}`);
    if (!destStat.isFile()) return fail(4, 'OUT_NOT_FILE', `--out destination is not a regular file: ${draftPath}`);
  }
  const realTree = fs.realpathSync(tree);
  const realDraft = path.join(fs.realpathSync(parentDir), path.basename(draftPath));
  if (inside(realDraft, realTree)) {
    const rel = path.relative(realTree, realDraft);
    if (rel && !rel.startsWith('..') && git(tree, ['ls-files', '--', rel]) !== '') {
      return fail(4, 'OUT_TRACKED', `--out refuses to overwrite git-tracked file: ${rel}`);
    }
  }
  return null;
}

const USAGE = 'usage: node scripts/fork-sync.mjs propose [--tree <dir>] [--tag <tag>] [--fetch] [--out <file>] [--json]';

function formatDraft({ tag, oldTag, oldSha, branch, e2Root, e2Github, e7Skills, syncSkipped }) {
  const lines = [
    `# Sync AIPe ${tag}`,
    '',
    `Branch: \`${branch}\` (merged \`${tag}\` with \`--no-ff\`, local checks passed).`,
    '',
    '## Evidence (Spec 036 §4, local)',
    '',
    `- **E1:** \`git merge-base --is-ancestor ${oldSha || '<sha>'} HEAD\` -> exit 0`,
    `- **E2 (root):** \`git diff ${tag} HEAD --stat -- . ':!aipex' ':!NOTICE' ':!UPSTREAM.md' ':!.github'\` -> ${e2Root ? `\n\`\`\`\n${e2Root}\n\`\`\`` : '(empty)'}`,
    `- **E2 (.github):** \`git diff ${tag} HEAD -- .github --stat\` -> ${e2Github ? `\n\`\`\`\n${e2Github}\n\`\`\`` : '(empty)'}`,
    `- **E4 (local):**`,
    `  - \`node aipex/scripts/sync-check.mjs\` -> \`sync ok\`${syncSkipped.length ? ` (skipped: ${syncSkipped.join('; ')})` : ''} (exit 0)`,
    `  - \`node aipex/scripts/contract-check.mjs --tag ${tag}\` -> \`contract ok\` (exit 0)`,
    `- **E5 (conflicts):** none`,
    `- **E7 (skills diff):** \`git diff --name-status ${oldTag || '<old-tag>'} ${tag} -- skills/\` -> ${e7Skills ? `\n\`\`\`\n${e7Skills}\n\`\`\`` : '(none)'}`,
    '',
  ];
  return lines.join('\n');
}

export function proposeSync(tree = defaultTree, { tag = null, fetch = false, out = null } = {}) {
  const fail = (code, errorId, message, extra = {}) => ({ ok: false, code, errorId, message, ...extra });

  if (!fs.existsSync(path.join(tree, 'UPSTREAM.md'))) {
    return fail(3, 'NO_UPSTREAM_MD', `${tree}: no UPSTREAM.md, not a fork tree`);
  }
  try {
    if (path.resolve(fs.realpathSync(git(tree, ['rev-parse', '--show-toplevel']))) !== fs.realpathSync(tree)) {
      return fail(3, 'NOT_GIT_ROOT', `${tree} is not the root of a git repository`);
    }
  } catch {
    return fail(3, 'NOT_GIT_ROOT', `${tree} is not a git repository`);
  }

  try {
    git(tree, ['rev-parse', '--verify', '-q', 'refs/heads/main']);
  } catch {
    return fail(4, 'NO_MAIN_BRANCH', 'branch main does not exist');
  }

  if (git(tree, ['status', '--porcelain']) !== '') {
    return fail(4, 'DIRTY_TREE', 'working tree is dirty; commit or stash changes before proposing sync');
  }

  if (tag !== null && tag !== undefined && !isSimpleTagName(tree, tag)) {
    return fail(2, 'BAD_TAG', `invalid tag name: ${tag}`);
  }

  const outError = validateOutPath(tree, out, fail);
  if (outError) return outError;

  let startBranch = null;
  try {
    startBranch = git(tree, ['symbolic-ref', '--short', '-q', 'HEAD']);
  } catch { /* detached HEAD */ }
  const startSha = git(tree, ['rev-parse', 'HEAD']);
  const restoreStart = () => {
    if (startBranch) git(tree, ['switch', '-q', startBranch]);
    else git(tree, ['switch', '--detach', '-q', startSha]);
  };

  if (fetch) {
    try {
      git(tree, ['fetch', '-q', 'upstream', '--tags']);
      git(tree, ['fetch', '-q', 'upstream', 'main']);
    } catch (e) {
      return fail(4, 'FETCH_FAILED', `git fetch upstream failed: ${e.message}`);
    }
  }

  const { tag: oldTag } = readUpstream(tree);
  const oldSha = (read(path.join(tree, 'UPSTREAM.md')) || '').match(/Last synced AIPe commit\s*\|\s*`([0-9a-f]{7,40})`/)?.[1] || null;

  let targetTag = tag;
  if (targetTag) {
    try {
      git(tree, ['rev-parse', '--verify', '-q', `refs/tags/${targetTag}^{commit}`]);
    } catch {
      return fail(4, 'TAG_NOT_FOUND', `tag ${targetTag} not found locally`);
    }
  } else {
    try {
      git(tree, ['rev-parse', '--verify', '-q', 'refs/remotes/upstream/main']);
    } catch {
      return fail(4, 'NO_UPSTREAM_MAIN', 'upstream/main not found; pass --tag or --fetch');
    }
    const tags = git(tree, ['tag', '--merged', 'upstream/main', '--list', 'v*', '--sort=-v:refname'])
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    targetTag = tags[0] || null;
    if (targetTag && !isSimpleTagName(tree, targetTag)) {
      return fail(2, 'BAD_TAG', `invalid tag name: ${targetTag}`);
    }
  }

  const isAncestorOfMain = (t) => {
    try { git(tree, ['merge-base', '--is-ancestor', `refs/tags/${t}^{commit}`, 'refs/heads/main']); return true; } catch { return false; }
  };

  if (!targetTag || targetTag === oldTag || isAncestorOfMain(targetTag)) {
    return {
      ok: true,
      code: 0,
      status: 'up_to_date',
      tag: targetTag || oldTag,
      branch: null,
      draftPath: null,
      message: 'already up to date; nothing to sync',
    };
  }

  const branch = `sync/aipe-${targetTag}`;
  let branchExists = false;
  try {
    git(tree, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
    branchExists = true;
  } catch { /* expected absent */ }
  if (branchExists) {
    return fail(4, 'BRANCH_EXISTS', `branch ${branch} already exists`, { tag: targetTag, branch });
  }

  try {
    git(tree, ['switch', '-q', '-c', branch, 'main']);
  } catch (e) {
    return fail(4, 'BRANCH_CREATE_FAILED', `could not create branch ${branch}: ${e.message}`, { tag: targetTag, branch });
  }

  try {
    git(tree, ['merge', '--no-ff', '--no-edit', `refs/tags/${targetTag}`]);
  } catch {
    let conflicts = [];
    try {
      conflicts = git(tree, ['diff', '--name-only', '--diff-filter=U']).split('\n').map((s) => s.trim()).filter(Boolean);
    } catch { /* ignore */ }
    try { git(tree, ['merge', '--abort']); } catch { /* ignore */ }
    try { restoreStart(); } catch { /* ignore */ }
    try { git(tree, ['branch', '-D', branch]); } catch { /* ignore */ }
    return fail(
      4,
      'MERGE_CONFLICT',
      `merge conflict on ${targetTag}: ${conflicts.join(', ') || 'unknown files'} (aborted cleanly)`,
      { tag: targetTag, conflicts },
    );
  }

  const syncSkipped = [];
  const syncProblems = [...checkEdits(tree), ...checkAncestor(tree, syncSkipped)];
  const contractRes = checkContract(tree, { tag: targetTag });
  if (syncProblems.length || !contractRes.ok || contractRes.unreadable) {
    const back = startBranch || `--detach ${startSha}`;
    return fail(
      4,
      'CHECK_FAILED',
      `post-merge checks failed; branch ${branch} kept for inspection (remove with: git switch ${back} && git branch -D ${branch})`,
      {
        tag: targetTag,
        branch,
        syncProblems,
        contract: contractRes,
      },
    );
  }

  const tagRef = `refs/tags/${targetTag}`;
  const e2Root = git(tree, ['diff', tagRef, 'HEAD', '--stat', '--', '.', ':!aipex', ':!NOTICE', ':!UPSTREAM.md', ':!.github']);
  const e2Github = git(tree, ['diff', tagRef, 'HEAD', '--stat', '--', '.github']);
  const hasOldTag = oldTag && isSimpleTagName(tree, oldTag) && (() => {
    try { git(tree, ['rev-parse', '--verify', '-q', `refs/tags/${oldTag}^{commit}`]); return true; } catch { return false; }
  })();
  const e7Skills = hasOldTag ? git(tree, ['diff', '--name-status', `refs/tags/${oldTag}`, tagRef, '--', 'skills/']) : '';

  const draft = formatDraft({
    tag: targetTag,
    oldTag,
    oldSha,
    branch,
    e2Root,
    e2Github,
    e7Skills,
    syncSkipped,
  });

  const gitDir = path.resolve(tree, git(tree, ['rev-parse', '--git-dir']));
  const draftPath = out ? path.resolve(out) : path.join(gitDir, `sync-propose-${targetTag}.md`);
  writeGuarded(draftPath, draft, [tree, path.dirname(draftPath)]);

  return {
    ok: true,
    code: 0,
    status: 'proposed',
    tag: targetTag,
    branch,
    draftPath,
    conflicts: [],
    syncSkipped,
    contractSkipped: contractRes.skipped,
    message: `proposed ${targetTag} on ${branch}; draft at ${draftPath}`,
  };
}

export function cli(argv, { log = console.log, err = console.error } = {}) {
  if (!argv.length || argv[0] !== 'propose') {
    err(USAGE);
    return 2;
  }
  let tree = defaultTree;
  let tag = null;
  let fetch = false;
  let out = null;
  let json = false;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--fetch') fetch = true;
    else if (a === '--tree' && argv[i + 1] !== undefined) tree = path.resolve(argv[++i]);
    else if (a === '--tag' && argv[i + 1] !== undefined) tag = argv[++i];
    else if (a === '--out' && argv[i + 1] !== undefined) out = argv[++i];
    else { err(USAGE); return 2; }
  }

  const res = proposeSync(tree, { tag, fetch, out });
  if (json) {
    const errors = res.ok ? [] : [{ id: res.errorId, message_en: res.message }];
    log(JSON.stringify({
      ok: res.ok,
      command: 'fork-sync propose',
      schemaVersion: 1,
      data: res,
      warnings: [],
      errors,
      needsApproval: null,
    }, null, 2));
  } else if (res.ok) {
    log(res.message);
  } else {
    err(res.message);
  }
  return res.code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = cli(process.argv.slice(2));
}
