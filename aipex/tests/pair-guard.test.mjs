import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, findViolation, DEFAULT_PAIRS } from '../scripts/lib/pair-core.mjs';
import { WS_ROWS, stateDir } from '../scripts/lib/paths.mjs';
import { skipWin } from './_platform.mjs';
const WHY_NAME = 'Windows does not allow these characters in a file name';

const CFG = path.relative('w', path.join(stateDir('w'), WS_ROWS.config)).split(path.sep).join('/');

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, '..', 'scripts', 'pair-guard.mjs');

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pair-test-'));
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  return { dir, git };
}
function guard(dir, env = {}) {
  const r = spawnSync(process.execPath, [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, AIPEX_LANG: 'en', AIPEX_PAIR_ANY: '', ...env },
  });
  return { code: r.status, err: r.stderr };
}
const put = (dir, rel, s = 'x\n') => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), s);
};
// Both files of the default pair exist in HEAD, as in a real workspace.
function seedPair(dir, git) {
  put(dir, 'CLAUDE.md');
  put(dir, 'AGENTS.md');
  git('add', '.');
  git('commit', '-q', '-m', 'init', '--no-verify');
}
const cleanup = (dir) => fs.rmSync(dir, { recursive: true, force: true });

test('pure logic: half-staged pair is a violation, full or empty is not', () => {
  assert.equal(findViolation(['a.txt'], DEFAULT_PAIRS), null);
  assert.equal(findViolation(['CLAUDE.md', 'AGENTS.md'], DEFAULT_PAIRS), null);
  const v = findViolation(['CLAUDE.md'], DEFAULT_PAIRS);
  assert.deepEqual(v.present, ['CLAUDE.md']);
  assert.deepEqual(v.missing, ['AGENTS.md']);
});

test('pure logic: nested files with the same name do not count', () => {
  assert.equal(findViolation(['sub/CLAUDE.md', 'AGENTS.md.bak'], DEFAULT_PAIRS), null);
  assert.equal(findViolation(['sub\\CLAUDE.md'], DEFAULT_PAIRS), null);
});

test('pure logic: messages in en and pt, escape releases', () => {
  const en = check(['AGENTS.md'], DEFAULT_PAIRS, { AIPEX_LANG: 'en' });
  assert.equal(en.code, 1);
  assert.match(en.stderr, /COMMIT BLOCKED/);
  const pt = check(['AGENTS.md'], DEFAULT_PAIRS, { AIPEX_LANG: 'pt' });
  assert.match(pt.stderr, /COMMIT BLOQUEADO/);
  const lang = check(['AGENTS.md'], DEFAULT_PAIRS, { LANG: 'pt_BR.UTF-8' });
  assert.match(lang.stderr, /COMMIT BLOQUEADO/);
  const free = check(['AGENTS.md'], DEFAULT_PAIRS, { AIPEX_PAIR_ANY: '1' });
  assert.equal(free.code, 0);
  assert.match(free.stderr, /AIPEX_PAIR_ANY/);
});

test('git: staging only one of the pair blocks (exit 1), both pass', () => {
  const { dir, git } = repo();
  try {
    seedPair(dir, git);
    put(dir, 'CLAUDE.md', 'changed\n');
    git('add', 'CLAUDE.md');
    const blocked = guard(dir);
    assert.equal(blocked.code, 1);
    assert.match(blocked.err, /AGENTS\.md/);
    put(dir, 'AGENTS.md', 'changed\n');
    git('add', 'AGENTS.md');
    assert.equal(guard(dir).code, 0);
  } finally {
    cleanup(dir);
  }
});

test('git: unrelated staged files pass; nested same-name file passes', () => {
  const { dir, git } = repo();
  try {
    put(dir, 'src/a.txt');
    put(dir, 'docs/CLAUDE.md');
    git('add', '.');
    assert.equal(guard(dir).code, 0);
  } finally {
    cleanup(dir);
  }
});

test('git: removing only one of the pair is also blocked', () => {
  const { dir, git } = repo();
  try {
    put(dir, 'CLAUDE.md');
    put(dir, 'AGENTS.md');
    git('add', '.');
    git('commit', '-q', '-m', 'init', '--no-verify');
    git('rm', '-q', 'AGENTS.md');
    assert.equal(guard(dir).code, 1);
  } finally {
    cleanup(dir);
  }
});

test('git: escape variable releases the commit and says so', () => {
  const { dir, git } = repo();
  try {
    seedPair(dir, git);
    put(dir, 'AGENTS.md', 'changed\n');
    git('add', 'AGENTS.md');
    assert.equal(guard(dir).code, 1);
    const r = guard(dir, { AIPEX_PAIR_ANY: '1' });
    assert.equal(r.code, 0);
    assert.match(r.err, /commit allowed anyway/);
    assert.equal(guard(dir, { AIPEX_PAIR_ANY: '0' }).code, 1, 'only 1/true release');
    assert.equal(guard(dir, { AIPEX_PAIR_ANY: 'true' }).code, 0);
  } finally {
    cleanup(dir);
  }
});

test('git: custom pairs come from .aipex/config.json', () => {
  const { dir, git } = repo();
  try {
    seedPair(dir, git);
    put(dir, 'tests.md');
    put(dir, CFG, JSON.stringify({ pairs: [['spec.md', 'tests.md']] }));
    git('add', '.');
    git('commit', '-q', '-m', 'more', '--no-verify');
    put(dir, 'CLAUDE.md', 'changed\n');
    git('add', 'CLAUDE.md');
    assert.equal(guard(dir).code, 0, 'default pair no longer applies');
    put(dir, 'spec.md');
    git('add', 'spec.md');
    const r = guard(dir);
    assert.equal(r.code, 1);
    assert.match(r.err, /tests\.md/);
  } finally {
    cleanup(dir);
  }
});

test('git: broken config falls back to the default pair with a warning', () => {
  const { dir, git } = repo();
  try {
    seedPair(dir, git);
    put(dir, CFG, '{ not json');
    put(dir, 'CLAUDE.md', 'changed\n');
    git('add', 'CLAUDE.md');
    const r = guard(dir);
    assert.equal(r.code, 1);
    assert.match(r.err, /unreadable/);
  } finally {
    cleanup(dir);
  }
});

test('B2: a repository with only AGENTS.md commits without an escape', () => {
  const { dir, git } = repo();
  try {
    put(dir, 'AGENTS.md');
    git('add', 'AGENTS.md');
    assert.equal(guard(dir).code, 0);
    git('commit', '-q', '-m', 'init', '--no-verify');
    put(dir, 'AGENTS.md', 'changed\n');
    git('add', 'AGENTS.md');
    assert.equal(guard(dir).code, 0);
    put(dir, 'CLAUDE.md');
    git('add', 'CLAUDE.md', 'AGENTS.md');
    assert.equal(guard(dir).code, 0);
  } finally {
    cleanup(dir);
  }
});

test('outside a git repository the guard stays quiet and does not block', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pair-nogit-'));
  try {
    const r = guard(dir, { GIT_CEILING_DIRECTORIES: path.dirname(dir) });
    assert.equal(r.code, 0);
  } finally {
    cleanup(dir);
  }
});

// Fills the index with many tracked empty files (long names, over 1 MB of names) without writing them to disk.
function bulkTrack(dir, n = 20000) {
  const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: dir, input: '', encoding: 'utf8' }).stdout.trim();
  const pad = 'x'.repeat(60);
  let lines = '';
  for (let i = 0; i < n; i++) lines += `100644 ${blob}\t0\tbulk/dir${i % 50}/${pad}-file-${i}.txt\n`;
  const r = spawnSync('git', ['update-index', '--add', '--index-info'], { cwd: dir, input: lines, encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr);
}

test('git: a repository with tens of thousands of tracked files still guards the pair', () => {
  const { dir, git } = repo();
  try {
    put(dir, 'CLAUDE.md');
    put(dir, 'AGENTS.md');
    git('add', '.');
    bulkTrack(dir);
    git('commit', '-q', '-m', 'init', '--no-verify');
    put(dir, 'CLAUDE.md', 'changed\n');
    git('add', 'CLAUDE.md');
    const t0 = Date.now();
    const blocked = guard(dir);
    const ms = Date.now() - t0;
    assert.equal(blocked.code, 1);
    assert.doesNotMatch(blocked.err, /ENOBUFS|could not read/);
    assert.match(blocked.err, /AGENTS\.md/);
    assert.ok(ms < 5000, `guard took ${ms} ms`);
    put(dir, 'AGENTS.md', 'changed\n');
    git('add', 'AGENTS.md');
    const ok = guard(dir);
    assert.equal(ok.code, 0);
    assert.equal(ok.err, '');
  } finally {
    cleanup(dir);
  }
});

test('git: members with spaces and glob characters are matched literally', { skip: skipWin(WHY_NAME) }, () => {
  const { dir, git } = repo();
  try {
    put(dir, '.aipex/config.json', JSON.stringify({ pairs: [['my notes.md', 'x*.md']] }));
    put(dir, 'my notes.md');
    put(dir, 'x*.md');
    put(dir, 'xother.md');
    git('add', '-f', '.');
    git('commit', '-q', '-m', 'init', '--no-verify');
    put(dir, 'my notes.md', 'changed\n');
    git('add', 'my notes.md');
    const blocked = guard(dir);
    assert.equal(blocked.code, 1);
    assert.match(blocked.err, /x\*\.md/);
    put(dir, 'x*.md', 'changed\n');
    git('add', 'x*.md');
    assert.equal(guard(dir).code, 0);
  } finally {
    cleanup(dir);
  }
});

test('git: a glob member does not make a group out of unrelated files', () => {
  const { dir, git } = repo();
  try {
    put(dir, '.aipex/config.json', JSON.stringify({ pairs: [['a.md', 'x*.md']] }));
    put(dir, 'a.md');
    put(dir, 'xother.md'); // matches the glob but is not the literal member
    git('add', '-f', '.');
    git('commit', '-q', '-m', 'init', '--no-verify');
    put(dir, 'a.md', 'changed\n');
    git('add', 'a.md');
    assert.equal(guard(dir).code, 0); // x*.md does not exist literally: one member, no group
  } finally {
    cleanup(dir);
  }
});

test('git: a member that is a folder is not a file of the group (ls-tree lists files only, as in 0.4.2)', () => {
  const { dir, git } = repo();
  try {
    put(dir, '.aipex/config.json', JSON.stringify({ pairs: [['docs', 'X.md']] }));
    put(dir, 'docs/a.md');
    put(dir, 'X.md');
    git('add', '-f', '.');
    git('commit', '-q', '-m', 'init', '--no-verify');
    put(dir, 'X.md', 'changed\n');
    git('add', 'X.md');
    assert.equal(guard(dir).code, 0); // only X.md is a file: one member, no group
  } finally {
    cleanup(dir);
  }
});

test('git: pathspec magic in a member name is taken literally', { skip: skipWin(WHY_NAME) }, () => {
  const { dir, git } = repo();
  try {
    put(dir, '.aipex/config.json', JSON.stringify({ pairs: [[':(top)x.md', 'Y.md']] }));
    put(dir, ':(top)x.md'); // a file literally named so; there is no plain x.md
    put(dir, 'Y.md');
    git('add', '-f', '.');
    git('commit', '-q', '-m', 'init', '--no-verify');
    put(dir, 'Y.md', 'changed\n');
    git('add', 'Y.md');
    const blocked = guard(dir); // read as magic, the member would be x.md, which does not exist, and the half pair would pass
    assert.equal(blocked.code, 1);
    assert.match(blocked.err, /:\(top\)x\.md/);
  } finally {
    cleanup(dir);
  }
});
