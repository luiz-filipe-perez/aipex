// Spec 047 §5, round 3 of the F7 QA: a ref that already exists on the remote is judged minus what the remote has by ANY ref (R18), trailers are searched
// with pushPolicy or trailers on, in the trailer block only and without case, the cap does not apply to a trailer-only scan, C-quoted paths, bypass reasons.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { unquotePath, addedLines } from '../scripts/lib/git-push.mjs';
import { world, PUSH_ON, FAKE } from './_git-world.mjs';
import { skipWin } from './_platform.mjs';
const WHY_NAME = 'Windows does not allow these characters in a file name';

const out = (r) => `${r.stdout}${r.stderr}`;
const push = (w, ...a) => w.run(['push', ...a]);
const TENV = { AIPEX_TRAILER_TASK: 't-123', AIPEX_TRAILER_HARNESS: 'claude-code', AIPEX_TRAILER_MODEL: 'sonnet-5', AIPEX_TRAILER_SESSION: 'session-secret-id' };
const addRemote = (w, name) => {
  const bare = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aipex-gp-bare3-'));
  spawnSync('git', ['init', '-q', '--bare', bare], { env: w.env });
  w.git('remote', 'add', name, bare);
  return bare;
};
const msgCommit = (w, rel, text, message) => { w.put(rel, text); w.git('add', '-A'); return w.run(['commit', '-q', '-m', message]); };

test('D6-r3: a ref that exists on the remote is not blamed for commits the remote already has through another ref', () => {
  const gh = FAKE.gh();
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  w.git('checkout', '-q', '-b', 'feat');
  w.commit('feat.txt', 'feature\n');
  assert.equal(push(w, 'origin', 'feat').status, 0); // feat exists on the remote
  w.git('checkout', '-q', 'main');
  w.commit('pub.txt', `t="${gh}"\n`);
  assert.equal(push(w, 'origin', 'main', '--no-verify').status, 0); // the secret is now public through main
  w.git('checkout', '-q', 'feat');
  // (a) merge of the public main into feat
  assert.equal(w.git('merge', '-q', '--no-ff', '-m', 'merge main', 'main').status, 0);
  const a = push(w, 'origin', 'feat');
  assert.equal(a.status, 0, out(a));
  // (c) a new secret only on feat still blocks, and only that commit is blamed
  w.commit('only-feat.txt', `x="${FAKE.aws()}"\n`);
  const c = push(w, 'origin', 'feat');
  assert.notEqual(c.status, 0);
  assert.match(out(c), /only-feat\.txt:1/);
  assert.ok(!/pub\.txt/.test(out(c)), 'the public commit is not blamed');
  assert.ok(!out(c).includes(FAKE.aws()) && !out(c).includes(gh));
});

test('D6-r3 (b): a plain fast-forward of an existing remote branch up to the public main passes', () => {
  const gh = FAKE.gh();
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  w.git('checkout', '-q', '-b', 'feat');
  assert.equal(push(w, 'origin', 'feat').status, 0);
  w.git('checkout', '-q', 'main');
  w.commit('pub.txt', `t="${gh}"\n`);
  assert.equal(push(w, 'origin', 'main', '--no-verify').status, 0);
  w.git('checkout', '-q', 'feat');
  assert.equal(w.git('merge', '-q', '--ff-only', 'main').status, 0);
  const r = push(w, 'origin', 'feat');
  assert.equal(r.status, 0, out(r));
});

test('D4-r3: with pushPolicy on and trailers turned off afterwards, trailers already committed do not reach a public remote', () => {
  const policy = (t) => ({ pushPolicy: { enabled: true, remotes: { origin: 'private', public: 'public' } }, trailers: { enabled: t } });
  const w = world({ policy: policy(true) });
  assert.equal(w.enable().status, 0);
  addRemote(w, 'public');
  assert.equal(w.commit('x.txt', 'x\n', 'msg', { env: TENV }).status, 0);
  assert.match(w.git('log', '-1', '--format=%B').stdout, /AIPEx-Task: t-123/);
  w.writePolicy(policy(false));
  w.git('add', '-A'); w.git('commit', '-q', '-m', 'trailers off');
  const r = push(w, 'public', 'main');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /AIPEx-\*/);
  assert.ok(!/t-123|session-secret-id/.test(out(r)));
});

test('P-a: a path with a quote or a backslash is unquoted, so allow.paths matches it', { skip: skipWin(WHY_NAME) }, () => {
  assert.equal(unquotePath('"b/x\\"y.md"'), 'b/x"y.md');
  assert.equal(unquotePath('"b/x\\\\y.md"'), 'b/x\\y.md');
  assert.equal(unquotePath('"b/t\\303\\251.md"'), 'b/té.md');
  assert.equal(unquotePath('b/plain.md'), 'b/plain.md');
  const d = 'diff --git "a/x\\"y.md" "b/x\\"y.md"\n--- /dev/null\n+++ "b/x\\"y.md"\n@@ -0,0 +1 @@\n+hi\n';
  assert.deepEqual([...addedLines(d)], [{ file: 'x"y.md', line: 1, text: 'hi' }]);
  const gh = FAKE.gh();
  const w = world({ policy: PUSH_ON({ allow: { paths: ['q"d/**'] } }) });
  assert.equal(w.enable().status, 0);
  w.commit('q"d/k.txt', `t="${gh}"\n`);
  const r = push(w, 'origin', 'main');
  assert.equal(r.status, 0, out(r));
  const w2 = world({ policy: PUSH_ON() });
  assert.equal(w2.enable().status, 0);
  w2.commit('q"d/k.txt', `t="${gh}"\n`);
  const r2 = push(w2, 'origin', 'main');
  assert.notEqual(r2.status, 0);
  assert.match(out(r2), /q"d\/k\.txt:1/);
});

test('P-b: the bypass record names the block reasons (ids only)', () => {
  const w = world({ policy: { pushPolicy: { enabled: true, remotes: { origin: 'public' } }, trailers: { enabled: true } } });
  assert.equal(w.enable().status, 0);
  for (let i = 0; i < 4; i++) w.commit(`f${i}.txt`, `${i}\n`);
  assert.equal(w.run(['push', 'origin', 'main'], { env: { AIPEX_GIT_PUSH_ANY: '1', AIPEX_PUSH_MAX_COMMITS: '3' } }).status, 0);
  const w2 = world({ policy: { pushPolicy: { enabled: false, remotes: { origin: 'public' } }, trailers: { enabled: true } } });
  assert.equal(w2.enable().status, 0);
  msgCommit(w2, 'x.txt', 'x\n', 'subject\n\nAIPEx-Task: t-9');
  assert.equal(w2.run(['push', 'origin', 'main'], { env: { AIPEX_GIT_PUSH_ANY: '1' } }).status, 0);
  const l1 = JSON.parse(fs.readFileSync(path.join(w.commonDir, 'aipex-push-bypass.log'), 'utf8').trim().split('\n').pop());
  const l2 = JSON.parse(fs.readFileSync(path.join(w2.commonDir, 'aipex-push-bypass.log'), 'utf8').trim().split('\n').pop());
  assert.deepEqual(l1.reasons, ['PUSH_TOO_MANY']);
  assert.deepEqual(l2.reasons, ['PUSH_TRAILERS']);
  assert.ok(!/t-9/.test(JSON.stringify(l2)));
});

test('P-d: only the trailer block is read, and the key is not case-sensitive', () => {
  const w = world({ policy: { pushPolicy: { enabled: false, remotes: { origin: 'public' } }, trailers: { enabled: true } } });
  assert.equal(w.enable().status, 0);
  msgCommit(w, 'x.txt', 'x\n', 'subject\n\nAIPEx-Task: is the key of the thing\n\nmore prose after it.');
  const ok = push(w, 'origin', 'main');
  assert.equal(ok.status, 0, out(ok)); // prose in the middle of the body is not a trailer
  msgCommit(w, 'y.txt', 'y\n', 'subject\n\nbody.\n\naipex-task: t-5');
  const bad = push(w, 'origin', 'main');
  assert.notEqual(bad.status, 0);
  assert.match(out(bad), /AIPEx-\*/);
  assert.ok(!/t-5/.test(out(bad)));
});

test('P-e: with only the trailer search on, the commit cap does not apply', () => {
  const w = world({ policy: { pushPolicy: { enabled: false, remotes: { origin: 'public' } }, trailers: { enabled: true } } });
  assert.equal(w.enable().status, 0);
  for (let i = 0; i < 5; i++) w.commit(`f${i}.txt`, `${i}\n`);
  const r = w.run(['push', 'origin', 'main'], { env: { AIPEX_PUSH_MAX_COMMITS: '3' } });
  assert.equal(r.status, 0, out(r));
  assert.ok(!/more than 3 commits/.test(out(r)));
  msgCommit(w, 'z.txt', 'z\n', 'subject\n\nAIPEx-Model: m-1');
  assert.notEqual(w.run(['push', 'origin', 'main'], { env: { AIPEX_PUSH_MAX_COMMITS: '3' } }).status, 0);
});
