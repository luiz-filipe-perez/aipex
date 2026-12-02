// Spec 036: the first sync, rehearsed in throwaway git repos (no network, no push). T1 to T6.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkEdits, checkAncestor } from '../scripts/sync-check.mjs';
import { checkContract } from '../scripts/contract-check.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const GUARD = "github.repository == 'blpsoares/aipe' && ";
const g = (dir, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const put = (dir, rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sync-'));
const commit = (dir, msg) => { g(dir, 'add', '-A'); g(dir, 'commit', '-qm', msg); };

// Upstream at v1, and a fork of it carrying the 029 §3.3 guards, an aipex/ folder and UPSTREAM.md.
function setup() {
  const up = tmp(), fork = tmp();
  g(up, 'init', '-q', '-b', 'main');
  put(up, 'README.md', 'a\n');
  put(up, '.claude-plugin/plugin.json', '{"name":"aipe"}');
  put(up, 'skills/other/SKILL.md', 'x');
  put(up, '.github/workflows/release.yml', 'jobs:\n  one:\n    if: true\n  two:\n    if: true\n');
  put(up, '.github/dependabot.yml', 'updates:\n    open-pull-requests-limit: 5\n');
  put(up, 'bunfig.toml', '[test]\n');
  commit(up, 'v1'); g(up, 'tag', 'v1');
  const sha = g(up, 'rev-parse', '--short', 'HEAD').trim();
  fs.rmSync(fork, { recursive: true }); g(os.tmpdir(), 'clone', '-q', up, fork);
  g(fork, 'remote', 'rename', 'origin', 'upstream');
  put(fork, '.github/workflows/release.yml', `jobs:\n  one:\n    if: ${GUARD}true\n  two:\n    if: ${GUARD}true\n`);
  put(fork, '.github/dependabot.yml', 'updates:\n    open-pull-requests-limit: 0\n');
  put(fork, 'bunfig.toml', '[test]\npathIgnorePatterns = ["aipex/**"]\n');
  put(fork, 'aipex/skills/mine/SKILL.md', 'mine');
  put(fork, 'UPSTREAM.md', `| Last synced AIPe commit | \`${sha}\` |\n`);
  commit(fork, 'fork edits');
  return { up, fork, sha };
}
const v2 = (up, edit) => { edit(up); commit(up, 'v2'); g(up, 'tag', 'v2'); };
const fetchTags = (fork) => g(fork, 'fetch', '-q', 'upstream', '--tags');

test('T1 a v2 touching only root files merges clean and leaves aipex/ identical', () => {
  const { up, fork } = setup();
  assert.deepEqual(checkEdits(fork), []);
  const before = g(fork, 'rev-parse', 'HEAD:aipex');
  v2(up, (d) => put(d, 'README.md', 'b\n')); fetchTags(fork);
  g(fork, 'merge', '--no-ff', '-qm', 'sync v2', 'v2');
  assert.equal(g(fork, 'rev-parse', 'HEAD:aipex'), before);
  assert.deepEqual(checkEdits(fork), []);
});

test('T2 a v2 editing the guarded line conflicts there only; take upstream and re-apply the guard', () => {
  const { up, fork } = setup();
  v2(up, (d) => put(d, '.github/workflows/release.yml', 'jobs:\n  one:\n    if: false\n  two:\n    if: true\n')); fetchTags(fork);
  assert.throws(() => g(fork, 'merge', '--no-ff', '-qm', 'sync v2', 'v2'));
  assert.deepEqual(g(fork, 'diff', '--name-only', '--diff-filter=U').trim().split('\n'), ['.github/workflows/release.yml']);
  g(fork, 'checkout', '--theirs', '.github/workflows/release.yml');
  assert.match(checkEdits(fork)[0], /release\.yml: guard missing/);
  const f = path.join(fork, '.github/workflows/release.yml');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/if: (\w+)/g, `if: ${GUARD}$1`));
  assert.deepEqual(checkEdits(fork), []); // T3 on the resolved file
  commit(fork, 'sync v2');
});

test('T3 each missing guard is named', () => {
  const t = tmp();
  assert.equal(checkEdits(t).length, 3);
  put(t, 'bunfig.toml', '[test]\npathIgnorePatterns = ["aipex/**"]\n');
  assert.equal(checkEdits(t).length, 2);
});

test('T4 the UPSTREAM.md commit must be an ancestor of HEAD', () => {
  const { fork, sha } = setup();
  assert.deepEqual(checkAncestor(fork), []);
  put(fork, 'UPSTREAM.md', '| Last synced AIPe commit | `deadbeef` |\n');
  assert.match(checkAncestor(fork)[0], /not an ancestor/);
  put(fork, 'UPSTREAM.md', `| Last synced AIPe tag | v1 |\n`);
  assert.match(checkAncestor(fork)[0], /no "Last synced/);
  assert.ok(sha);
});

test('T5 a v2 skill named like an AIPEx skill merges clean but breaks the contract (C1)', () => {
  const { up, fork } = setup();
  put(fork, '.claude-plugin/plugin.json', '{"name":"aipe"}');
  v2(up, (d) => put(d, 'skills/mine/SKILL.md', 'clash')); fetchTags(fork);
  g(fork, 'merge', '--no-ff', '-qm', 'sync v2', 'v2');
  assert.ok(checkContract(fork).failures.some((x) => x.id === 'C1'));
});

test('T6 nothing in the sync helper offers rebase or squash', () => {
  const src = fs.readFileSync(path.join(here, '..', 'scripts', 'sync-check.mjs'), 'utf8');
  assert.doesNotMatch(src, /rebase|squash/i);
});
