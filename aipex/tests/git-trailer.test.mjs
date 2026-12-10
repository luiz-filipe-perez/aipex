// Spec 047 §5: optional commit trailers. Off by default; held back for a public or unknown remote; validated and redacted; three languages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trailerPairs, trailerMode } from '../scripts/lib/git-trailer.mjs';
import { loadGitPolicy, TRAILER_KEYS } from '../scripts/lib/git-policy.mjs';
import { world, FAKE } from './_git-world.mjs';

const body = (w) => w.git('log', '-1', '--format=%B').stdout;
const TR = (extra = {}) => ({ trailers: { enabled: true, ...extra }, pushPolicy: { enabled: false, remotes: { origin: 'private' } } });
const ENV = { AIPEX_TRAILER_TASK: 't-123', AIPEX_TRAILER_HARNESS: 'claude-code', AIPEX_TRAILER_MODEL: 'sonnet-5', AIPEX_TRAILER_SESSION: 'session-secret-id' };

test('pure: mode by remote class, fixed key list, session hashed, bad and secret-like values refused', () => {
  assert.deepEqual(TRAILER_KEYS, ['AIPEx-Task', 'AIPEx-Harness', 'AIPEx-Model', 'AIPEx-Session']);
  const on = { enabled: true, keys: TRAILER_KEYS, allowPublic: false };
  assert.equal(trailerMode({ enabled: false }, 'private'), 'off');
  assert.equal(trailerMode(on, 'private'), 'write');
  assert.equal(trailerMode(on, 'public'), 'skip');
  assert.equal(trailerMode(on, 'unknown'), 'skip');
  assert.equal(trailerMode({ ...on, allowPublic: true }, 'public'), 'write');
  const gh = FAKE.gh();
  const { pairs, refused } = trailerPairs(on, { ...ENV, AIPEX_TRAILER_MODEL: gh, AIPEX_TRAILER_HARNESS: 'has space' }, null);
  assert.deepEqual(refused.sort(), ['AIPEx-Harness', 'AIPEx-Model']);
  assert.equal(pairs.length, 2);
  const s = pairs.find(([k]) => k === 'AIPEx-Session')[1];
  assert.match(s, /^s-[0-9a-f]{12}$/); assert.ok(!s.includes('secret'));
  assert.deepEqual(trailerPairs({ ...on, keys: ['AIPEx-Task'] }, ENV, null).pairs, [['AIPEx-Task', 't-123']]);
  assert.deepEqual(trailerPairs(on, {}, { task: 'reg-1' }).pairs, [['AIPEx-Task', 'reg-1']]);
  const bad = world({ policy: { trailers: { enabled: true, keys: ['X-Other'] } } });
  assert.equal(loadGitPolicy(bad.dir).state, 'bad');
});

test('off by default: no policy, or trailers not enabled, writes nothing', () => {
  for (const policy of [undefined, { trailers: { enabled: false } }]) {
    const w = world({ policy });
    assert.equal(w.enable().status, 0);
    const r = w.commit('x.txt', 'x\n', 'plain', { env: ENV });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(body(w).trim(), 'plain');
    assert.equal(r.stderr, '');
  }
});

test('private remote: trailers written, session hashed; an existing trailer is kept, not doubled', () => {
  const w = world({ policy: TR() });
  assert.equal(w.enable().status, 0);
  const r = w.commit('x.txt', 'x\n', 'msg', { env: ENV });
  assert.equal(r.status, 0, r.stderr);
  const b = body(w);
  assert.match(b, /^AIPEx-Task: t-123$/m); assert.match(b, /^AIPEx-Harness: claude-code$/m); assert.match(b, /^AIPEx-Model: sonnet-5$/m);
  assert.match(b, /^AIPEx-Session: s-[0-9a-f]{12}$/m);
  assert.ok(!b.includes('session-secret-id'));
  w.put('y.txt', 'y\n'); w.git('add', '-A');
  assert.equal(w.run(['commit', '-q', '--amend', '--no-edit'], { env: ENV }).status, 0);
  assert.equal((body(w).match(/AIPEx-Task/g) || []).length, 1);
});

test('public or unknown remote: not written, and one line says why', () => {
  for (const remotes of [{ origin: 'public' }, {}]) {
    const w = world({ policy: { trailers: { enabled: true }, pushPolicy: { enabled: false, remotes } } });
    assert.equal(w.enable().status, 0);
    const r = w.commit('x.txt', 'x\n', 'msg', { env: ENV });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(body(w).trim(), 'msg');
    assert.match(r.stderr, /trailers are on but not written, because the remote origin is (public|unknown)/);
  }
  const none = world({ remote: false, policy: { trailers: { enabled: true } } }); // no remote at all: unknown
  assert.equal(none.enable().status, 0);
  none.commit('x.txt', 'x\n', 'msg', { env: ENV });
  assert.equal(body(none).trim(), 'msg');
});

test('explicit allowPublic writes to a public remote, still redacted: a secret-like value is dropped and named by key only', () => {
  const w = world({ policy: { trailers: { enabled: true, allowPublic: true }, pushPolicy: { enabled: false, remotes: { origin: 'public' } } } });
  assert.equal(w.enable().status, 0);
  const gh = FAKE.gh();
  const r = w.commit('x.txt', 'x\n', 'msg', { env: { ...ENV, AIPEX_TRAILER_MODEL: gh } });
  assert.equal(r.status, 0, r.stderr);
  const b = body(w);
  assert.match(b, /AIPEx-Task: t-123/); assert.ok(!b.includes('AIPEx-Model') && !b.includes(gh));
  assert.match(r.stderr, /value for AIPEx-Model was not written/); assert.ok(!r.stderr.includes(gh));
});

test('three languages for the skip and refusal lines', () => {
  for (const [lang, re] of [['pt', /trailers estão ligados mas não foram gravados/], ['es', /trailers están activados pero no se escribieron/]]) {
    const w = world({ policy: { trailers: { enabled: true }, pushPolicy: { enabled: false, remotes: { origin: 'public' } } }, lang });
    assert.equal(w.enable().status, 0);
    assert.match(w.commit('x.txt', 'x\n', 'msg', { env: ENV }).stderr, re);
  }
  const w = world({ policy: TR(), lang: 'pt' });
  assert.equal(w.enable().status, 0);
  assert.match(w.commit('x.txt', 'x\n', 'msg', { env: { ...ENV, AIPEX_TRAILER_MODEL: 'a b' } }).stderr, /valor de AIPEx-Model não foi gravado/);
});
