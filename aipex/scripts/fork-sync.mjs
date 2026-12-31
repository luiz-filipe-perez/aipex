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
import { redact } from './lib/report-core.mjs';
// `.native` also expands Windows 8.3 names (RUNNER~1): git answers with the long form.
const realpath = fs.realpathSync.native;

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
  const realTree = realpath(tree);
  const realDraft = path.join(realpath(parentDir), path.basename(draftPath));
  if (inside(realDraft, realTree)) {
    const rel = path.relative(realTree, realDraft);
    if (rel && !rel.startsWith('..') && git(tree, ['ls-files', '--', rel]) !== '') {
      return fail(4, 'OUT_TRACKED', `--out refuses to overwrite git-tracked file: ${rel}`);
    }
  }
  return null;
}

const USAGE = [
  'usage:',
  '  node scripts/fork-sync.mjs propose [--tree <dir>] [--tag <tag>] [--fetch] [--out <file>] [--json]',
  '  node scripts/fork-sync.mjs candidates [--tree <dir>] [--base <rev>] [--export <dir>] [--json]',
].join('\n');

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

function checkRepoRoot(tree, fail) {
  if (!fs.existsSync(path.join(tree, 'UPSTREAM.md'))) {
    return fail(3, 'NO_UPSTREAM_MD', `${tree}: no UPSTREAM.md, not a fork tree`);
  }
  try {
    if (path.resolve(realpath(git(tree, ['rev-parse', '--show-toplevel']))) !== realpath(tree)) {
      return fail(3, 'NOT_GIT_ROOT', `${tree} is not the root of a git repository`);
    }
  } catch {
    return fail(3, 'NOT_GIT_ROOT', `${tree} is not a git repository`);
  }
  return null;
}

function validateExportDir(exportDir, tree, fail) {
  if (exportDir === null || exportDir === undefined) return null;
  if (typeof exportDir !== 'string' || !exportDir.trim()) {
    return fail(2, 'INVALID_EXPORT_DIR', 'invalid --export directory');
  }
  const resolved = path.resolve(exportDir);
  let cur = resolved;
  const missingParts = [];
  let curStat = null;
  for (;;) {
    try {
      curStat = fs.lstatSync(cur);
      break;
    } catch (e) {
      if (e.code !== 'ENOENT') return fail(4, 'EXPORT_UNWRITABLE', `cannot inspect --export directory: ${e.message}`);
    }
    const up = path.dirname(cur);
    if (up === cur) break;
    missingParts.push(path.basename(cur));
    cur = up;
  }
  if (!curStat) return fail(4, 'EXPORT_UNWRITABLE', `--export parent directory does not exist: ${path.dirname(resolved)}`);

  let realAncestor;
  try { realAncestor = realpath(cur); } catch {
    return fail(4, 'EXPORT_SYMLINK', `--export destination is a dangling symlink or unreadable: ${resolved}`);
  }
  if (curStat.isSymbolicLink() || realAncestor !== cur) {
    return fail(4, 'EXPORT_SYMLINK', `--export destination must not be or traverse a symlink: ${resolved}`);
  }
  if (missingParts.length === 0) {
    if (!curStat.isDirectory()) return fail(4, 'EXPORT_NOT_DIR', `--export destination is not a directory: ${resolved}`);
    try { fs.accessSync(resolved, fs.constants.W_OK); } catch {
      return fail(4, 'EXPORT_UNWRITABLE', `--export directory is not writable: ${resolved}`);
    }
  } else {
    if (missingParts.length > 1) {
      return fail(4, 'EXPORT_UNWRITABLE', `--export parent directory does not exist: ${path.dirname(resolved)}`);
    }
    if (!curStat.isDirectory()) {
      return fail(4, 'EXPORT_NOT_DIR', `--export parent is not a directory: ${cur}`);
    }
    try { fs.accessSync(cur, fs.constants.W_OK); } catch {
      return fail(4, 'EXPORT_UNWRITABLE', `--export parent directory is not writable: ${cur}`);
    }
  }
  const realExport = missingParts.length ? path.join(realAncestor, ...missingParts.reverse()) : realAncestor;
  if (inside(realExport, realpath(tree))) {
    return fail(4, 'EXPORT_INSIDE_REPO', `--export destination must be outside the repository: ${resolved}`);
  }
  return null;
}

const INTERNAL_HOST_RE = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|local|corp|lan|intranet|ts\.net)\b/i;
const PRIVATE_IP_RE = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/;
const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const SECRET_KEY = '(?:[\\w-]*(?:password|passwd|pwd|passphrase|secret(?:[_-]?key)?|api[_-]?key|access[_-]?key|token|private[_-]?key|bearer|authorization|credentials?|signing[_-]?key|master[_-]?key)|auth)';
// `key: value` / `key := value` (any 4+ char value), `key = "value"` / `key = 'value'`, or unquoted `key = value` (digit or 16+ chars).
const YAML_SECRET_RE = new RegExp(`\\b${SECRET_KEY}\\s*(?:(?::=?\\s*['"]?|=\\s*['"])([^\\s'"#;,]{4,})|(=)\\s*([^\\s'"#;,]{4,}))`, 'gi');
const TRIVIAL_VALUES = new Set(['string', 'number', 'boolean', 'bool', 'null', 'none', 'true', 'false', 'undefined', 'any', 'unknown', 'never', 'void', 'object', 'required', 'optional', 'redacted', 'secret', 'token', 'password', 'example', 'changeme', 'bearer']);
const URL_CRED_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i;
const AIPEX_STATE_RE = new RegExp('(?:~\\/|\\$HOME\\/|\\/)?\\.' + 'aipex/');

function hasYamlSecret(text) {
  YAML_SECRET_RE.lastIndex = 0;
  for (let m; (m = YAML_SECRET_RE.exec(text)) !== null;) {
    const unquotedEq = Boolean(m[2]);
    const val = m[1] ?? m[3];
    if (TRIVIAL_VALUES.has(val.toLowerCase()) || /^[<${(]/.test(val) || /^[A-Z][a-z]+(?:[A-Z][a-z]+)*;?$/.test(val)) continue;
    if (unquotedEq && !/\d/.test(val) && val.length < 16) continue;
    return true;
  }
  return false;
}

/** Spec 029 §7.4 + §7.5: check patch text for personal paths, emails, tokens, internal hosts, and .aipex/ paths. */
export function checkPatchPrivacy(patchText) {
  // Strip only the single mbox author header `From: Name <email>` before the blank line so the commit's own author email does not false-positive.
  const headerEnd = patchText.indexOf('\n\n');
  const head = headerEnd === -1 ? patchText : patchText.slice(0, headerEnd);
  const body = headerEnd === -1 ? '' : patchText.slice(headerEnd);
  const filteredHead = head.replace(/^From:\s.*$/m, '');
  const textToCheck = `${filteredHead}${body}`;

  const reasons = [];
  const redacted = redact(textToCheck);
  if (redacted !== textToCheck) {
    if ((redacted.includes('<token>') && !textToCheck.includes('<token>')) ||
        (redacted.includes('<secret>') && !textToCheck.includes('<secret>'))) {
      reasons.push('token_or_secret');
    }
    if (redacted.includes('<email>') && !textToCheck.includes('<email>')) {
      reasons.push('email');
    }
    if (redacted.includes('<path>') && !textToCheck.includes('<path>')) {
      reasons.push('personal_path');
    }
  }
  if (!reasons.includes('token_or_secret') &&
      (PRIVATE_KEY_RE.test(textToCheck) || hasYamlSecret(textToCheck) || URL_CRED_RE.test(textToCheck))) {
    reasons.push('token_or_secret');
  }
  if (INTERNAL_HOST_RE.test(textToCheck) || PRIVATE_IP_RE.test(textToCheck)) {
    reasons.push('internal_host');
  }
  if (AIPEX_STATE_RE.test(textToCheck)) {
    reasons.push('aipex_state_path');
  }
  return { ok: reasons.length === 0, reasons };
}

function parseUpstreamTrailer(commitBody) {
  const paragraphs = String(commitBody || '').trim().split(/\r?\n\r?\n/);
  const lastPara = paragraphs[paragraphs.length - 1] || '';
  let value = null;
  for (const line of lastPara.split(/\r?\n/)) {
    const m = line.match(/^Upstream:\s*(.+?)\s*$/i);
    if (m) value = m[1].toLowerCase();
  }
  return value || 'fork-only';
}

function slugifySubject(subject) {
  const slug = String(subject || 'patch')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return slug || 'patch';
}

function formatAuthorMessageDraft({ baseTag, baseSha, exported, rejected }) {
  const lines = [
    '# Draft message to the AIPe author (local only — not sent)',
    '',
    `Base: \`${baseTag || baseSha}\` (\`${baseSha}\`).`,
    '',
    'Hi Bryan,',
    '',
    'I would like to propose the following small, generic patch(es) from our fork for AIPe (`dev` branch).',
    'Before opening a PR, I wanted to check if these make sense for AIPe:',
    '',
    ...exported.map((p, i) => `${i + 1}. **${p.subject}** (\`${path.basename(p.patchPath)}\`)`),
    '',
  ];
  if (rejected.length) {
    lines.push('<!-- Note: the following candidate(s) were held back by local privacy checks and NOT exported: -->');
    for (const r of rejected) {
      lines.push(`<!-- - ${r.shortSha} ${redact(r.subject)} (${r.reasons.join(', ')}) -->`);
    }
    lines.push('');
  }
  lines.push('Best,', '[your name]', '');
  return lines.join('\n');
}

export function listCandidates(tree = defaultTree, { base = null, exportDir = null } = {}) {
  const fail = (code, errorId, message, extra = {}) => ({ ok: false, code, errorId, message, ...extra });

  const rootErr = checkRepoRoot(tree, fail);
  if (rootErr) return rootErr;

  const exportErr = validateExportDir(exportDir, tree, fail);
  if (exportErr) return exportErr;

  if (base !== null && base !== undefined && (typeof base !== 'string' || !base.trim() || base.startsWith('-'))) {
    return fail(2, 'BAD_BASE_COMMIT', `invalid --base revision: ${base}`);
  }

  const { tag: baseTag } = readUpstream(tree);
  const upstreamSha = (read(path.join(tree, 'UPSTREAM.md')) || '').match(/Last synced AIPe commit\s*\|\s*`([0-9a-f]{7,40})`/)?.[1] || null;
  const baseRev = base || upstreamSha;
  if (!baseRev) {
    return fail(3, 'NO_BASE_COMMIT', 'base commit not found in UPSTREAM.md; pass --base <rev>');
  }

  let baseSha;
  try {
    baseSha = git(tree, ['rev-parse', '--verify', '-q', `${baseRev}^{commit}`]);
  } catch {
    return fail(4, 'BAD_BASE_COMMIT', `base commit not found: ${baseRev}`);
  }

  const shas = git(tree, ['rev-list', '--reverse', '--no-merges', `${baseSha}..HEAD`])
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  const candidates = [];
  for (const sha of shas) {
    const files = git(tree, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', sha])
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const touchesOutsideAipex = files.some((f) => !f.startsWith('aipex/'));
    if (!touchesOutsideAipex) continue;

    const rawMsg = git(tree, ['show', '-s', '--format=%s%x1e%b', sha]);
    const sep = rawMsg.indexOf('\x1e');
    const subject = (sep === -1 ? rawMsg : rawMsg.slice(0, sep)).trim();
    const body = sep === -1 ? '' : rawMsg.slice(sep + 1);
    if (parseUpstreamTrailer(body) !== 'candidate') continue;

    candidates.push({
      sha,
      shortSha: sha.slice(0, 7),
      subject,
      files: files.filter((f) => !f.startsWith('aipex/')),
    });
  }

  if (!exportDir || candidates.length === 0) {
    return {
      ok: true,
      code: 0,
      baseSha,
      baseTag: base ? null : baseTag,
      candidates,
      exported: [],
      rejected: [],
      draftPath: null,
      message: candidates.length === 0
        ? 'no upstream candidate commits found'
        : `found ${candidates.length} upstream candidate commit(s)`,
    };
  }

  const resolvedExport = path.resolve(exportDir);
  const exported = [];
  const rejected = [];
  let seq = 1;
  for (const c of candidates) {
    const patchText = git(tree, ['format-patch', '-1', '--stdout', c.sha]) + '\n';
    const privacy = checkPatchPrivacy(patchText);
    if (!privacy.ok) {
      rejected.push({ sha: c.sha, shortSha: c.shortSha, subject: c.subject, reasons: privacy.reasons });
      continue;
    }
    const num = String(seq++).padStart(4, '0');
    const patchPath = path.join(resolvedExport, `${num}-${slugifySubject(c.subject)}.patch`);
    writeGuarded(patchPath, patchText, [resolvedExport]);
    exported.push({ sha: c.sha, shortSha: c.shortSha, subject: c.subject, patchPath });
  }

  let draftPath = null;
  if (exported.length > 0) {
    const draftText = formatAuthorMessageDraft({ baseTag: base ? null : baseTag, baseSha, exported, rejected });
    const draftPrivacy = checkPatchPrivacy(draftText);
    if (draftPrivacy.ok) {
      draftPath = path.join(resolvedExport, 'MESSAGE-DRAFT.md');
      writeGuarded(draftPath, draftText, [resolvedExport]);
    }
  }

  return {
    ok: true,
    code: 0,
    baseSha,
    baseTag: base ? null : baseTag,
    candidates,
    exported,
    rejected,
    draftPath,
    message: `exported ${exported.length} patch(es), rejected ${rejected.length} for privacy`,
  };
}

export function proposeSync(tree = defaultTree, { tag = null, fetch = false, out = null } = {}) {
  const fail = (code, errorId, message, extra = {}) => ({ ok: false, code, errorId, message, ...extra });

  const rootErr = checkRepoRoot(tree, fail);
  if (rootErr) return rootErr;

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
  const sub = argv[0];
  if (sub !== 'propose' && sub !== 'candidates') {
    err(USAGE);
    return 2;
  }
  let tree = defaultTree;
  let tag = null;
  let fetch = false;
  let out = null;
  let base = null;
  let exportDir = null;
  let json = false;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--tree' && argv[i + 1] !== undefined) tree = path.resolve(argv[++i]);
    else if (sub === 'propose' && a === '--fetch') fetch = true;
    else if (sub === 'propose' && a === '--tag' && argv[i + 1] !== undefined) tag = argv[++i];
    else if (sub === 'propose' && a === '--out' && argv[i + 1] !== undefined) out = argv[++i];
    else if (sub === 'candidates' && a === '--base' && argv[i + 1] !== undefined) base = argv[++i];
    else if (sub === 'candidates' && a === '--export' && argv[i + 1] !== undefined) exportDir = argv[++i];
    else { err(USAGE); return 2; }
  }

  const res = sub === 'propose'
    ? proposeSync(tree, { tag, fetch, out })
    : listCandidates(tree, { base, exportDir });
  if (json) {
    const errors = res.ok ? [] : [{ id: res.errorId, message_en: res.message }];
    log(JSON.stringify({
      ok: res.ok,
      command: `fork-sync ${sub}`,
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
