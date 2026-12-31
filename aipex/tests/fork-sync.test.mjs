// Spec 036 §8: local-only fork sync proposal (`scripts/fork-sync.mjs propose`). A1 to A6.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { proposeSync, listCandidates, checkPatchPrivacy, cli } from '../scripts/fork-sync.mjs';
import { WIN } from './_platform.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const GUARD = "github.repository == 'blpsoares/aipe' && ";
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const g = (dir, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', dir, ...a], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  env: ENV,
});

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-sync-')); made.push(d); return d; };
const put = (dir, rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const commit = (dir, msg) => { g(dir, 'add', '-A'); g(dir, 'commit', '-qm', msg); };

const RULE_FILES = ['.github/workflows/release.yml', '.github/dependabot.yml', '.claude-plugin/marketplace.json', 'bunfig.toml'];
const upstreamMd = (tag, sha) => [
  `| Last synced AIPe tag | ${tag} |`,
  `| Last synced AIPe commit | \`${sha}\` |`,
  '',
  '## Edits to upstream files (029 §3.3)',
  '',
  '| File | Change | Why |',
  '|---|---|---|',
  ...RULE_FILES.map((f) => `| \`${f}\` | x | y |`),
  '',
].join('\n');

function setup() {
  const up = tmp();
  const fork = tmp();
  g(up, 'init', '-q', '-b', 'main');
  g(up, 'config', 'core.autocrlf', 'false'); // Git for Windows defaults to CRLF checkouts; the real tree pins LF in .gitattributes
  put(up, 'README.md', 'a\n');
  put(up, 'LICENSE', 'MIT');
  put(up, '.claude-plugin/plugin.json', '{"name":"aipe"}');
  put(up, 'bin/aipe', '#!/bin/sh\n');
  put(up, 'hooks/session-start', '');
  put(up, 'hooks/session-end', '');
  put(up, 'hooks/hooks.json', JSON.stringify({ hooks: { SessionStart: ['hooks/session-start'], SessionEnd: ['hooks/session-end'] } }));
  put(up, 'skills/make-workspace/SKILL.md', 'brain.yaml personas.yaml personas/ model-policy.yaml execution-policy.yaml');
  put(up, 'skills/other/SKILL.md', 'x');
  put(up, '.github/workflows/release.yml', 'jobs:\n  one:\n    if: true\n');
  put(up, '.github/dependabot.yml', 'updates:\n  - package-ecosystem: a\n    open-pull-requests-limit: 5\n');
  put(up, 'bunfig.toml', '[test]\n');
  commit(up, 'v1.0.0');
  g(up, 'tag', 'v1.0.0');
  const sha = g(up, 'rev-parse', '--short', 'HEAD').trim();

  fs.rmSync(fork, { recursive: true });
  g(os.tmpdir(), 'clone', '-q', '-c', 'core.autocrlf=false', up, fork);
  g(fork, 'remote', 'rename', 'origin', 'upstream');
  g(fork, 'config', 'user.name', 't');
  g(fork, 'config', 'user.email', 't@t');
  g(fork, 'config', 'commit.gpgsign', 'false');

  put(fork, '.github/workflows/release.yml', `jobs:\n  one:\n    if: ${GUARD}true\n`);
  put(fork, '.github/dependabot.yml', 'updates:\n  - package-ecosystem: a\n    open-pull-requests-limit: 0\n');
  put(fork, 'bunfig.toml', '[test]\npathIgnorePatterns = ["aipex/**"]\n');
  put(fork, '.claude-plugin/marketplace.json', '{"name":"aipex","plugins":[{"name":"aipex","source":"./aipex"}]}');
  put(fork, 'NOTICE', 'blpsoares and Luiz Filipe Perez');
  put(fork, 'aipex/LICENSE', 'MIT blpsoares and Luiz Filipe Perez');
  put(fork, 'aipex/package.json', JSON.stringify({ name: 'aipex', author: 'Luiz Filipe Perez' }));
  put(fork, 'aipex/.claude-plugin/plugin.json', '{"name":"aipex"}');
  put(fork, 'aipex/skills/mine/SKILL.md', 'mine');
  put(fork, 'UPSTREAM.md', upstreamMd('v1.0.0', sha));
  commit(fork, 'fork edits');
  return { up, fork, sha };
}

const releaseTag = (up, tag, edit) => { edit(up); commit(up, tag); g(up, 'tag', tag); };
const fetchLocal = (fork) => { g(fork, 'fetch', '-q', 'upstream', '--tags'); g(fork, 'fetch', '-q', 'upstream', 'main'); };

test('A1: clean new tag creates sync/aipe-<tag> from main, merges --no-ff, passes checks, writes PR draft with E1/E2/E4/E5/E7', () => {
  const { up, fork } = setup();
  const mainBefore = g(fork, 'rev-parse', 'main').trim();
  releaseTag(up, 'v2.0.0', (d) => {
    put(d, 'README.md', 'b\n');
    put(d, 'skills/added-skill/SKILL.md', 'new');
  });
  fetchLocal(fork);

  const res = proposeSync(fork);
  assert.equal(res.ok, true);
  assert.equal(res.code, 0);
  assert.equal(res.status, 'proposed');
  assert.equal(res.tag, 'v2.0.0');
  assert.equal(res.branch, 'sync/aipe-v2.0.0');
  assert.equal(g(fork, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'sync/aipe-v2.0.0');
  assert.equal(g(fork, 'rev-parse', 'main').trim(), mainBefore, 'main must stay untouched');

  const parents = g(fork, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ');
  assert.equal(parents.length, 3, 'merge must be --no-ff (two parents)');

  const draft = fs.readFileSync(res.draftPath, 'utf8');
  assert.match(draft, /\*\*E1:\*\*.*git merge-base --is-ancestor/);
  assert.match(draft, /\*\*E2 \(root\):\*\*/);
  assert.match(draft, /\*\*E2 \(\.github\):\*\*/);
  assert.match(draft, /\*\*E4 \(local\):\*\*/);
  assert.match(draft, /sync-check\.mjs.*sync ok/);
  assert.match(draft, /contract-check\.mjs --tag v2\.0\.0.*contract ok/);
  assert.match(draft, /\*\*E5 \(conflicts\):\*\* none/);
  assert.match(draft, /\*\*E7 \(skills diff\):\*\*.*added-skill/s);
  assert.equal(g(fork, 'status', '--porcelain'), '', 'default draft path in .git must leave working tree clean');
});

test('A2: merge conflict aborts cleanly (git merge --abort), restores main, deletes branch, reports conflicts', () => {
  const { up, fork } = setup();
  const mainBefore = g(fork, 'rev-parse', 'main').trim();
  releaseTag(up, 'v2.0.0', (d) => put(d, '.github/workflows/release.yml', 'jobs:\n  one:\n    if: false\n'));
  fetchLocal(fork);

  const res = proposeSync(fork);
  assert.equal(res.ok, false);
  assert.equal(res.code, 4);
  assert.equal(res.errorId, 'MERGE_CONFLICT');
  assert.deepEqual(res.conflicts, ['.github/workflows/release.yml']);
  assert.equal(g(fork, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main');
  assert.equal(g(fork, 'rev-parse', 'main').trim(), mainBefore);
  assert.equal(g(fork, 'status', '--porcelain'), '');
  assert.throws(() => g(fork, 'rev-parse', '--verify', '-q', 'MERGE_HEAD'));
  assert.throws(() => g(fork, 'rev-parse', '--verify', '-q', 'refs/heads/sync/aipe-v2.0.0'));
});

test('A3: no new tag returns up_to_date with exit 0 and creates no branch or draft', () => {
  const { fork } = setup();
  const res = proposeSync(fork);
  assert.equal(res.ok, true);
  assert.equal(res.code, 0);
  assert.equal(res.status, 'up_to_date');
  assert.equal(res.branch, null);
  assert.equal(res.draftPath, null);
  assert.equal(g(fork, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main');
});

test('A4: dirty working tree is refused before creating a branch or merging', () => {
  const { up, fork } = setup();
  releaseTag(up, 'v2.0.0', (d) => put(d, 'README.md', 'b\n'));
  fetchLocal(fork);
  put(fork, 'README.md', 'dirty\n');

  const res = proposeSync(fork);
  assert.equal(res.ok, false);
  assert.equal(res.code, 4);
  assert.equal(res.errorId, 'DIRTY_TREE');
  assert.throws(() => g(fork, 'rev-parse', '--verify', '-q', 'refs/heads/sync/aipe-v2.0.0'));
});

test('post-merge check failure: colliding skill fails contract-check C1 with exit 4 and keeps sync branch for inspection (N5)', () => {
  const { up, fork } = setup();
  releaseTag(up, 'v2.0.0', (d) => put(d, 'skills/mine/SKILL.md', 'collision'));
  fetchLocal(fork);

  const res = proposeSync(fork);
  assert.equal(res.ok, false);
  assert.equal(res.code, 4);
  assert.equal(res.errorId, 'CHECK_FAILED');
  assert.ok(res.contract.failures.some((f) => f.id === 'C1'));
  assert.equal(g(fork, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'sync/aipe-v2.0.0');
  assert.ok(g(fork, 'rev-parse', '--verify', '-q', 'refs/heads/sync/aipe-v2.0.0').trim());
  assert.match(res.message, /git branch -D sync\/aipe-v2\.0\.0/);
});

test('N1/N2: invalid --tag values are rejected cleanly with BAD_TAG (exit 2) and unknown valid tag returns TAG_NOT_FOUND (exit 4)', () => {
  const { fork } = setup();
  for (const bad of ['v1.0.0^{}', 'v2.0.0^{}', 'v2.0.0~1', 'a:b', 'v1..v2', 'a b', '-x', '--output=/tmp/evil', '']) {
    const res = proposeSync(fork, { tag: bad });
    assert.equal(res.ok, false, `expected failure for ${JSON.stringify(bad)}`);
    assert.equal(res.code, 2, `expected exit 2 for ${JSON.stringify(bad)}`);
    assert.equal(res.errorId, 'BAD_TAG');
    assert.equal(cli(['propose', '--tree', fork, '--tag', bad], { log: () => {}, err: () => {} }), 2);
  }
  const missing = proposeSync(fork, { tag: 'v9.9.9' });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 4);
  assert.equal(missing.errorId, 'TAG_NOT_FOUND');
});

test('N3/N4: --out is validated before creating branch (missing parent, unwritable dir, symlink, tracked file)', () => {
  const { up, fork } = setup();
  releaseTag(up, 'v2.0.0', (d) => put(d, 'README.md', 'b\n'));
  fetchLocal(fork);
  const noBranch = () => assert.throws(() => g(fork, 'rev-parse', '--verify', '-q', 'refs/heads/sync/aipe-v2.0.0'));

  // Missing parent directory
  const missingParent = proposeSync(fork, { out: path.join(tmp(), 'missing', 'draft.md') });
  assert.equal(missingParent.ok, false);
  assert.equal(missingParent.code, 4);
  noBranch();

  // Destination is an existing directory
  const dirOut = proposeSync(fork, { out: tmp() });
  assert.equal(dirOut.ok, false);
  assert.equal(dirOut.code, 4);
  noBranch();

  // Destination is a symlink
  const linkDir = tmp();
  const target = path.join(linkDir, 'real.md');
  const linkPath = path.join(linkDir, 'link.md');
  fs.writeFileSync(target, 'keep');
  fs.symlinkSync(target, linkPath);
  const symOut = proposeSync(fork, { out: linkPath });
  assert.equal(symOut.ok, false);
  assert.equal(symOut.code, 4);
  assert.equal(symOut.errorId, 'OUT_SYMLINK');
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
  noBranch();

  // Destination is a git-tracked file inside tree
  const trackedOut = proposeSync(fork, { out: path.join(fork, 'README.md') });
  assert.equal(trackedOut.ok, false);
  assert.equal(trackedOut.code, 4);
  assert.equal(trackedOut.errorId, 'OUT_TRACKED');
  assert.equal(fs.readFileSync(path.join(fork, 'README.md'), 'utf8'), 'a\n');
  noBranch();

  // Unwritable parent directory (when not running as root)
  if (!WIN && process.getuid && process.getuid() !== 0) { // Windows ignores the folder mode
    const roDir = tmp();
    fs.chmodSync(roDir, 0o555);
    after(() => { try { fs.chmodSync(roDir, 0o755); } catch {} });
    const roOut = proposeSync(fork, { out: path.join(roDir, 'draft.md') });
    assert.equal(roOut.ok, false);
    assert.equal(roOut.code, 4);
    noBranch();
  }
});

test('N6: merge conflict from detached HEAD returns to exact starting commit, not main', () => {
  const { up, fork } = setup();
  g(fork, 'checkout', '-q', '--detach', 'HEAD');
  put(fork, 'extra.txt', 'detached commit\n');
  commit(fork, 'detached');
  const startSha = g(fork, 'rev-parse', 'HEAD').trim();

  releaseTag(up, 'v2.0.0', (d) => put(d, '.github/workflows/release.yml', 'jobs:\n  one:\n    if: false\n'));
  fetchLocal(fork);

  const res = proposeSync(fork);
  assert.equal(res.ok, false);
  assert.equal(res.code, 4);
  assert.equal(res.errorId, 'MERGE_CONFLICT');
  assert.equal(g(fork, 'rev-parse', 'HEAD').trim(), startSha);
  assert.throws(() => g(fork, 'symbolic-ref', '-q', 'HEAD'), 'HEAD should remain detached');
  assert.throws(() => g(fork, 'rev-parse', '--verify', '-q', 'refs/heads/sync/aipe-v2.0.0'));
});

test('A5: fork-sync.mjs never uses push, gh, rebase, squash, or git tag', () => {
  const src = fs.readFileSync(path.join(here, '..', 'scripts', 'fork-sync.mjs'), 'utf8');
  assert.doesNotMatch(src, /\brebase\b|\bsquash\b|\bgh\b|\bgit\s+push\b|\bgit\s+tag\b/i);
});

test('A6: CLI --json emits Spec 012 envelope and handles exit codes 0, 2, 3, 4', () => {
  const { up, fork } = setup();
  const run = (argv) => {
    const out = [];
    const errs = [];
    const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x) });
    return { code, out, errs };
  };

  assert.equal(run([]).code, 2);
  assert.equal(run(['propose', '--nope']).code, 2);
  assert.equal(run(['propose', '--tree', tmp()]).code, 3);

  const upToDate = run(['propose', '--tree', fork, '--json']);
  assert.equal(upToDate.code, 0);
  const env0 = JSON.parse(upToDate.out.join('\n'));
  assert.equal(env0.ok, true);
  assert.equal(env0.command, 'fork-sync propose');
  assert.equal(env0.schemaVersion, 1);
  assert.equal(env0.needsApproval, null);
  assert.equal(env0.data.status, 'up_to_date');

  releaseTag(up, 'v2.0.0', (d) => put(d, 'README.md', 'b\n'));
  fetchLocal(fork);
  const customOut = path.join(tmp(), 'pr-draft.md');
  const okRun = run(['propose', '--tree', fork, '--out', customOut, '--json']);
  assert.equal(okRun.code, 0);
  const env1 = JSON.parse(okRun.out.join('\n'));
  assert.equal(env1.ok, true);
  assert.equal(env1.data.draftPath, customOut);
  assert.equal(fs.existsSync(customOut), true);
});

test('029 §7.5 C1-C4: candidates lists only non-aipex commits with Upstream: candidate and exports clean patches + draft', () => {
  const { fork } = setup();
  put(fork, 'aipex/only-aipex.txt', 'internal\n');
  commit(fork, 'chore(aipex): internal change\n\nUpstream: candidate');

  put(fork, 'src/no-trailer.ts', 'export const a = 1;\n');
  commit(fork, 'fix: without trailer');

  put(fork, 'src/fork-only.ts', 'export const b = 2;\n');
  commit(fork, 'fix: fork only\n\nUpstream: fork-only');

  put(fork, 'src/clean-contrib.ts', 'export const c = 3;\n');
  commit(fork, 'fix(cli): clean upstream helper\n\nUpstream: candidate');

  const exportDir = path.join(tmp(), 'out-patches');
  const res = listCandidates(fork, { exportDir });
  assert.equal(res.ok, true);
  assert.equal(res.code, 0);
  assert.equal(res.candidates.length, 1);
  assert.equal(res.candidates[0].subject, 'fix(cli): clean upstream helper');
  assert.equal(res.exported.length, 1);
  assert.equal(res.rejected.length, 0);
  assert.equal(fs.existsSync(res.exported[0].patchPath), true);
  assert.match(fs.readFileSync(res.exported[0].patchPath, 'utf8'), /clean-contrib\.ts/);
  assert.ok(res.draftPath);
  assert.equal(fs.existsSync(res.draftPath), true);
  assert.match(fs.readFileSync(res.draftPath, 'utf8'), /clean upstream helper/);
});

test('029 §7.5 C2: privacy check rejects candidate with email, personal path, token, internal host, or .aipex/ path without writing', () => {
  const { fork } = setup();
  const sampleEmail = ['alice', 'company.com'].join('@');
  const sampleHomePath = ['', 'home', 'alice', 'secret', 'file'].join('/');
  const sampleStatePath = ['~', '.aipex', 'state.json'].join('/');

  put(fork, 'src/leak-email.ts', `const contact = "${sampleEmail}";\n`);
  commit(fork, 'fix: leak email\n\nUpstream: candidate');

  put(fork, 'src/leak-path.ts', `const p = "${sampleHomePath}";\n`);
  commit(fork, 'fix: leak path\n\nUpstream: candidate');

  put(fork, 'src/leak-host.ts', 'const h = "https://api.corp.internal/v1";\n');
  commit(fork, 'fix: leak internal host\n\nUpstream: candidate');

  put(fork, 'src/leak-aipex.ts', `const s = "${sampleStatePath}";\n`);
  commit(fork, 'fix: leak aipex state\n\nUpstream: candidate');

  const exportDir = path.join(tmp(), 'privacy-out');
  const res = listCandidates(fork, { exportDir });
  assert.equal(res.ok, true);
  assert.equal(res.code, 0);
  assert.equal(res.candidates.length, 4);
  assert.equal(res.exported.length, 0);
  assert.equal(res.rejected.length, 4);
  assert.ok(res.rejected[0].reasons.includes('email'));
  assert.ok(res.rejected[1].reasons.includes('personal_path'));
  assert.ok(res.rejected[2].reasons.includes('internal_host'));
  assert.ok(res.rejected[3].reasons.includes('aipex_state_path'));
  assert.equal(res.draftPath, null);
  assert.equal(fs.existsSync(exportDir), false, 'no patch or draft directory should be created when all are rejected');
});

test('029 §7.5 C5: no candidates exits 0 with empty list and writes nothing', () => {
  const { fork } = setup();
  const exportDir = path.join(tmp(), 'empty-out');
  const res = listCandidates(fork, { exportDir });
  assert.equal(res.ok, true);
  assert.equal(res.code, 0);
  assert.deepEqual(res.candidates, []);
  assert.deepEqual(res.exported, []);
  assert.deepEqual(res.rejected, []);
  assert.equal(res.draftPath, null);
  assert.equal(fs.existsSync(exportDir), false);
});

test('029 §7.5 C6-C7: --export to symlink/file/invalid path refused before writing; --json emits 012 envelope', () => {
  const { fork } = setup();
  const run = (argv) => {
    const out = [];
    const errs = [];
    const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x) });
    return { code, out, errs };
  };

  const targetDir = tmp();
  const linkPath = path.join(tmp(), 'sym-dir');
  fs.symlinkSync(targetDir, linkPath);
  const symRes = run(['candidates', '--tree', fork, '--export', linkPath, '--json']);
  assert.equal(symRes.code, 4);
  const symEnv = JSON.parse(symRes.out.join('\n'));
  assert.equal(symEnv.ok, false);
  assert.equal(symEnv.command, 'fork-sync candidates');
  assert.equal(symEnv.schemaVersion, 1);
  assert.equal(symEnv.errors[0].id, 'EXPORT_SYMLINK');
  assert.deepEqual(fs.readdirSync(targetDir), []);

  const regFile = path.join(tmp(), 'not-a-dir');
  fs.writeFileSync(regFile, 'x');
  const fileRes = run(['candidates', '--tree', fork, '--export', regFile]);
  assert.equal(fileRes.code, 4);

  const missingParent = path.join(tmp(), 'missing-parent', 'out');
  const missingRes = run(['candidates', '--tree', fork, '--export', missingParent]);
  assert.equal(missingRes.code, 4);

  const emptyArg = run(['candidates', '--tree', fork, '--export', '']);
  assert.equal(emptyArg.code, 2);

  const okEmpty = run(['candidates', '--tree', fork, '--json']);
  assert.equal(okEmpty.code, 0);
  const env = JSON.parse(okEmpty.out.join('\n'));
  assert.equal(env.ok, true);
  assert.equal(env.command, 'fork-sync candidates');
  assert.equal(env.schemaVersion, 1);
  assert.equal(env.needsApproval, null);
  assert.deepEqual(env.data.candidates, []);
});

test('QA-CONTRIB B1: privacy check blocks private key, yaml password and url credentials', () => {
  for (const body of [
    '\n\n+-----BEGIN RSA PRIVATE KEY-----\n',
    '\n\n+password: hunter2xyz\n',
    '\n\n+DB_URL=postgres://u:p4ss@h/db\n',
  ]) {
    const r = checkPatchPrivacy(`From: a${body}`);
    assert.equal(r.ok, false, body);
    assert.ok(r.reasons.includes('token_or_secret'), body);
  }
  assert.equal(checkPatchPrivacy('From: a\n\n+const x = 1;\n').ok, true);
});

test('QA-CONTRIB N3: --export refuses symlink in ancestor directory before writing', () => {
  const { fork } = setup();
  put(fork, 'shared.txt', 'ok\n');
  commit(fork, 'fix: clean change\n\nUpstream: candidate');

  const outside = tmp();
  const realBase = tmp();
  const subLink = path.join(realBase, 'sub');
  fs.symlinkSync(outside, subLink);

  const nonExistentLeaf = path.join(subLink, 'deeper');
  const r1 = listCandidates(fork, { exportDir: nonExistentLeaf });
  assert.equal(r1.ok, false);
  assert.equal(r1.code, 4);
  assert.equal(r1.errorId, 'EXPORT_SYMLINK');
  assert.deepEqual(fs.readdirSync(outside), []);

  fs.mkdirSync(path.join(outside, 'existing'));
  const existingLeaf = path.join(subLink, 'existing');
  const r2 = listCandidates(fork, { exportDir: existingLeaf });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 4);
  assert.equal(r2.errorId, 'EXPORT_SYMLINK');
  assert.deepEqual(fs.readdirSync(path.join(outside, 'existing')), []);
});

test('QA-CONTRIB N4: --export inside repository root is refused before writing', () => {
  const { fork } = setup();
  put(fork, 'shared.txt', 'ok\n');
  commit(fork, 'fix: clean change\n\nUpstream: candidate');

  const inSub = path.join(fork, 'exported-patches');
  const r1 = listCandidates(fork, { exportDir: inSub });
  assert.equal(r1.ok, false);
  assert.equal(r1.code, 4);
  assert.equal(r1.errorId, 'EXPORT_INSIDE_REPO');
  assert.equal(fs.existsSync(inSub), false);

  const r2 = listCandidates(fork, { exportDir: fork });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 4);
  assert.equal(r2.errorId, 'EXPORT_INSIDE_REPO');
});

test('QA-CONTRIB N5: Upstream trailer key and value are matched case-insensitively', () => {
  const { fork } = setup();
  put(fork, 'a.txt', 'a\n');
  commit(fork, 'fix: upper value\n\nupstream: CANDIDATE');
  put(fork, 'b.txt', 'b\n');
  commit(fork, 'fix: overridden\n\nUpstream: candidate\nUPSTREAM: Fork-Only');

  const res = listCandidates(fork);
  assert.equal(res.ok, true);
  assert.equal(res.candidates.length, 1);
  assert.equal(res.candidates[0].subject, 'fix: upper value');
});

test('QA-CONTRIB false positive: YAML/TS type annotations pass while real secrets stay blocked', () => {
  for (const okBody of [
    '\n\n+token: string\n',
    '\n\n+interface A { token: string; password?: string; }\n',
    '\n\n+api_key: number;\n',
    '\n\n+secret: TokenPayload;\n',
  ]) {
    const r = checkPatchPrivacy(`From: a${okBody}`);
    assert.equal(r.ok, true, `expected ok for: ${okBody}`);
  }
  for (const badBody of [
    '\n\n+password: hunter2xyz\n',
    '\n\n+api_key: abc12345\n',
    '\n\n+token: xyz98765\n',
    '\n\n+secret: "s3cretvalue"\n',
    '\n\n+secret: my_super_secret\n',
  ]) {
    const r = checkPatchPrivacy(`From: a${badBody}`);
    assert.equal(r.ok, false, `expected block for: ${badBody}`);
    assert.ok(r.reasons.includes('token_or_secret'), badBody);
  }
});

test('QA-NOTAS r1: letters-only secrets and prefixed keys are blocked, type words pass', () => {
  for (const line of ['password: correcthorse', 'secret: mysecretvalue', 'api_key: abcdefgh', 'token: abcdefghijkl', 'client_secret: abcdefgh', 'db_password: swordfish', 'password = "swordfish"', 'SECRET_KEY = "django-insecure-abc123xyz"', 'secret_key: "abcdefghijkl"', 'secretKey: abcdefgh', 'const secretKey = "abcdefgh"', 'passphrase: correcthorse', 'password := "swordfish"']) {
    assert.equal(checkPatchPrivacy(`x\n\n+${line}\n`).ok, false, line);
  }
  for (const line of ['token: string', 'password: boolean', 'const token = parseToken(x)', "password = ''"]) {
    assert.equal(checkPatchPrivacy(`x\n\n+${line}\n`).ok, true, line);
  }
});

test('QA-NOTAS r1 D1: dangling symlink as --export destination exits 4 without a stack trace', () => {
  const { fork: repo } = setup(); const out = tmp();
  fs.symlinkSync(path.join(out, 'nowhere'), path.join(out, 'dangling'));
  assert.equal(cli(['candidates', '--tree', repo, '--export', path.join(out, 'dangling', 'x')], { log: () => {}, err: () => {} }), 4);
});

test('QA-NOTAS r3: new secret keys, unquoted INI/env assignments, Bearer header, and common code allowlist', () => {
  const blocked = [
    'bearer: abcdefgh1234',
    'authorization: "custom-secret-val"',
    'credentials: "my_secret_creds"',
    'signing_key: abcdefghijkl',
    'master_key = "abcdefghijkl"',
    'auth_token: abcdefghijkl',
    'auth: abcdefghijkl',
    'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    'password = hunter2',
    'signing_key = abcdefgh1234',
    'api_key = abcdefghijklmnop',
    'master_key = abcdefghijklmnop',
    'Authorization: Bearer mysecrettoken123',
  ];
  for (const line of blocked) {
    const r = checkPatchPrivacy(`From: a\n\n+${line}\n`);
    assert.equal(r.ok, false, `expected block for: ${line}`);
    assert.ok(r.reasons.includes('token_or_secret'), line);
  }

  const allowed = [
    'token: string',
    'secretKey?: string',
    'const token = parseToken(x)',
    "password = ''",
    'credentials: Credentials',
    'author: johndoe123',
    'Authorization: Bearer <token>',
  ];
  for (const line of allowed) {
    const r = checkPatchPrivacy(`From: a\n\n+${line}\n`);
    assert.equal(r.ok, true, `expected allow for: ${line}`);
  }
});
