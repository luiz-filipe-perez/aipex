// Spec 036: the first sync, rehearsed in throwaway git repos (no network, no push). T1 to T6.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkEdits, checkAncestor, cli } from '../scripts/sync-check.mjs';
import { checkContract } from '../scripts/contract-check.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const GUARD = "github.repository == 'blpsoares/aipe' && ";
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const g = (dir, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: ENV });
const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const put = (dir, rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-')); made.push(d); return d; };
const commit = (dir, msg) => { g(dir, 'add', '-A'); g(dir, 'commit', '-qm', msg); };

const upstreamMd = (tag, sha, files = Object.keys(RULE_FILES)) => `| Last synced AIPe tag | ${tag} |\n| Last synced AIPe commit | \`${sha}\` |\n\n## Edits to upstream files (029 §3.3)\n\n| File | Change | Why |\n|---|---|---|\n${files.map((f) => `| \`${f}\` | x | y |`).join('\n')}\n`;
const MARKET = '{"name":"aipex","plugins":[{"name":"aipex","source":"./aipex"}]}';
const RULE_FILES = { '.github/workflows/release.yml': 1, '.github/dependabot.yml': 1, '.claude-plugin/marketplace.json': 1, 'bunfig.toml': 1 };

// Upstream at v1, and a fork of it carrying the 029 §3.3 guards, an aipex/ folder and UPSTREAM.md.
function setup() {
  const up = tmp(), fork = tmp();
  g(up, 'init', '-q', '-b', 'main');
  put(up, 'README.md', 'a\n');
  put(up, '.claude-plugin/plugin.json', '{"name":"aipe"}');
  put(up, 'skills/other/SKILL.md', 'x');
  put(up, '.github/workflows/release.yml', 'jobs:\n  one:\n    if: true\n  two:\n    if: true\n');
  put(up, '.github/dependabot.yml', 'updates:\n  - package-ecosystem: a\n    open-pull-requests-limit: 5\n');
  put(up, 'bunfig.toml', '[test]\n');
  commit(up, 'v1'); g(up, 'tag', 'v1');
  const sha = g(up, 'rev-parse', '--short', 'HEAD').trim();
  fs.rmSync(fork, { recursive: true }); g(os.tmpdir(), 'clone', '-q', up, fork);
  g(fork, 'remote', 'rename', 'origin', 'upstream');
  put(fork, '.github/workflows/release.yml', `jobs:\n  one:\n    if: ${GUARD}true\n  two:\n    if: ${GUARD}true\n`);
  put(fork, '.github/dependabot.yml', 'updates:\n  - package-ecosystem: a\n    open-pull-requests-limit: 0\n');
  put(fork, 'bunfig.toml', '[test]\npathIgnorePatterns = ["aipex/**"]\n');
  put(fork, '.claude-plugin/marketplace.json', MARKET);
  put(fork, 'aipex/skills/mine/SKILL.md', 'mine');
  put(fork, 'UPSTREAM.md', upstreamMd('v1', sha));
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
  assert.match(checkEdits(fork)[0], /release\.yml: job one has no guarded if/);
  const f = path.join(fork, '.github/workflows/release.yml');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/if: (\w+)/g, `if: ${GUARD}$1`));
  assert.deepEqual(checkEdits(fork), []); // T3 on the resolved file
  commit(fork, 'sync v2');
});

test('T3 each missing guard is named, and the table drives the rules', () => {
  const t = tmp();
  put(t, 'UPSTREAM.md', upstreamMd('v1', 'abc1234'));
  assert.equal(checkEdits(t).length, 4);
  put(t, 'bunfig.toml', '[test]\npathIgnorePatterns = ["aipex/**"]\n');
  assert.equal(checkEdits(t).length, 3);
  put(t, '.claude-plugin/marketplace.json', MARKET);
  assert.equal(checkEdits(t).length, 2);
  put(t, 'UPSTREAM.md', upstreamMd('v1', 'abc1234', ['bunfig.toml', 'extra.txt']));
  const p = checkEdits(t).join('\n');
  assert.match(p, /extra\.txt, which sync-check has no rule/);
  assert.match(p, /release\.yml: rule exists but UPSTREAM\.md's table does not list it/);
});

test('T3 release.yml: every job needs a real guard in its if:, comments do not count', () => {
  const { fork } = setup();
  const rel = '.github/workflows/release.yml';
  const cases = {
    'new job with if: true': `jobs:\n  a:\n    if: ${GUARD}true\n  publish-npm:\n    if: true\n`,
    'guard only in comments': `jobs:\n  a:\n    # if: ${GUARD}true\n    if: true\n`,
    'guard with || true': `jobs:\n  a:\n    if: github.repository == 'blpsoares/aipe' || true\n`,
    'job with no if': `jobs:\n  a:\n    if: ${GUARD}true\n  b:\n    runs-on: x\n`,
  };
  for (const [name, body] of Object.entries(cases)) { put(fork, rel, body); assert.match(checkEdits(fork).join('\n'), /release\.yml: job \S+ has no guarded if/, name); }
  put(fork, rel, `jobs:\n  a:\n    if: ${GUARD} && (x || y)\n  b:\n    if: ${GUARD}\n`);
  assert.deepEqual(checkEdits(fork), []);
});

test('T3 bunfig.toml and dependabot.yml: commented, wrong section or a second entry fail', () => {
  const { fork } = setup();
  put(fork, 'bunfig.toml', '[test]\n# pathIgnorePatterns = ["aipex/**"]\n');
  assert.match(checkEdits(fork).join(), /bunfig/);
  put(fork, 'bunfig.toml', '[install]\npathIgnorePatterns = ["aipex/**"]\n[test]\n');
  assert.match(checkEdits(fork).join(), /bunfig/);
  put(fork, 'bunfig.toml', '[test]\npathIgnorePatterns = ["aipex/**"]\n');
  put(fork, '.github/dependabot.yml', 'updates:\n  - package-ecosystem: a\n    open-pull-requests-limit: 0\n  - package-ecosystem: b\n    open-pull-requests-limit: 10\n');
  assert.match(checkEdits(fork).join(), /update entry 2/);
  put(fork, '.github/dependabot.yml', 'updates:\n  - package-ecosystem: a\n    # open-pull-requests-limit: 0\n');
  assert.match(checkEdits(fork).join(), /update entry 1/);
});

test('T4 the UPSTREAM.md commit must be an ancestor of HEAD and the tag commit', () => {
  const { up, fork, sha } = setup();
  assert.deepEqual(checkAncestor(fork), []);
  // a commit that exists but is not an ancestor: upstream v2, fetched and not merged
  v2(up, (d) => put(d, 'README.md', 'b\n')); fetchTags(fork);
  const v2sha = g(fork, 'rev-parse', '--short', 'v2').trim();
  put(fork, 'UPSTREAM.md', upstreamMd('v2', v2sha));
  assert.match(checkAncestor(fork)[0], /not an ancestor/);
  // tag v2 with the old commit (tag bumped, commit forgotten)
  put(fork, 'UPSTREAM.md', upstreamMd('v2', sha));
  assert.match(checkAncestor(fork).join(), /not the commit of tag v2/);
  // tag v1 with a fork-only commit that is an ancestor
  put(fork, 'UPSTREAM.md', upstreamMd('v1', g(fork, 'rev-parse', '--short', 'HEAD').trim()));
  assert.match(checkAncestor(fork).join(), /not the commit of tag v1/);
  put(fork, 'UPSTREAM.md', '| Last synced AIPe tag | v1 |\n');
  assert.match(checkAncestor(fork)[0], /no "Last synced/);
});

test('T4 a tag missing from the clone is reported as skipped, not as a pass', () => {
  const { fork, sha } = setup();
  put(fork, 'UPSTREAM.md', upstreamMd('v9', sha));
  const skipped = [];
  assert.deepEqual(checkAncestor(fork, skipped), []);
  assert.match(skipped[0], /tag v9 not in this clone/);
});

test('T4 a --tree inside another repository is not that repository', () => {
  const { fork } = setup();
  const sub = path.join(fork, 'aipex'); // no .git of its own
  put(sub, 'UPSTREAM.md', fs.readFileSync(path.join(fork, 'UPSTREAM.md'), 'utf8'));
  assert.match(checkAncestor(sub)[0], /not the root of a git repository/);
});

test('real tree: the fork guards hold and UPSTREAM.md is consistent', () => {
  const root = path.resolve(here, '..', '..');
  assert.deepEqual(checkEdits(root), []);
  const skipped = [];
  assert.deepEqual(checkAncestor(root, skipped), []); // a shallow clone or a missing tag lands in skipped, never in a failure
});

test('cli: exit 0, 4, 3 and 2 (same parser rules as contract-check)', () => {
  const { fork } = setup();
  const run = (argv) => { const out = [], errs = []; const c = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x) }); return { c, out, errs }; };
  assert.deepEqual(run(['--tree', fork]).out.includes('sync ok'), true);
  assert.equal(run(['--tree', fork]).c, 0);
  put(fork, 'bunfig.toml', '[test]\n');
  assert.equal(run(['--tree', fork]).c, 4);
  assert.equal(run(['--tree', tmp()]).c, 3);
  for (const bad of [['--tree'], [`--tree=${fork}`], ['--tre', fork], ['--nope']]) { const r = run(bad); assert.equal(r.c, 2, bad.join(' ')); assert.match(r.errs[0], /^usage:/); }
});

test('T5 a v2 skill named like an AIPEx skill merges clean but breaks the contract (C1)', () => {
  const { up, fork } = setup();
  put(fork, '.claude-plugin/plugin.json', '{"name":"aipe"}');
  v2(up, (d) => put(d, 'skills/mine/SKILL.md', 'clash')); fetchTags(fork);
  g(fork, 'merge', '--no-ff', '-qm', 'sync v2', 'v2');
  assert.ok(checkContract(fork).failures.some((x) => x.id === 'C1'));
});

test('T6 no script of this spec offers rebase or squash (the check is the only helper; the runbook steps are manual git, q1)', () => {
  const src = fs.readFileSync(path.join(here, '..', 'scripts', 'sync-check.mjs'), 'utf8');
  assert.doesNotMatch(src, /rebase|squash/i);
});

test('T3 the root marketplace must be valid JSON named aipex with only the plugin aipex from ./aipex', () => {
  const { fork } = setup();
  const f = '.claude-plugin/marketplace.json';
  for (const body of ['{nope', '{"name":"x","plugins":[{"name":"aipex","source":"./aipex"}]}', '{"name":"aipex","plugins":[{"name":"aipex","source":"./"}]}',
    '{"name":"aipex","plugins":[{"name":"aipex","source":"./aipex"},{"name":"aipe","source":"./"}]}']) {
    put(fork, f, body);
    assert.match(checkEdits(fork).join('\n'), /marketplace\.json: /, body);
  }
  put(fork, f, MARKET);
  assert.deepEqual(checkEdits(fork), []);
});
