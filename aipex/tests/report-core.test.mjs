// Spec 034: redaction, fingerprint, and which drafts may be offered for sending.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redact, fingerprint, makeReport } from '../scripts/lib/report-core.mjs';

test('redact removes home paths, wsl paths, e-mails and tokens', () => {
  const t = redact('open /home/ana/proj/x.js and C:\\Users\\Ana\\a.txt \\\\wsl.localhost\\Ubuntu\\home\\ana\\f; mail ana@corp.com; ghp_abcdefghij1234567890');
  assert.doesNotMatch(t, /ana|corp|ghp_/i);
  assert.match(t, /<path>.*<path>.*<path>.*<email>.*<token>/s);
});
test('redact leaves ordinary text and repo-relative paths alone', () => {
  assert.equal(redact('aipex/scripts/role.mjs exit 3'), 'aipex/scripts/role.mjs exit 3');
});
test('fingerprint is stable and differs by code', () => {
  const a = { cls: 'hard', code: 'ROLE_MISMATCH', command: 'aipex role assert' };
  assert.equal(fingerprint(a), fingerprint({ ...a }));
  assert.notEqual(fingerprint(a), fingerprint({ ...a, code: 'ROLE_UNVERIFIED' }));
});
test('hard and flow with certain or likely confidence may be offered; friction and suspected stay drafts', () => {
  assert.equal(makeReport({ cls: 'hard', confidence: 'certain' }).askToSend, true);
  assert.equal(makeReport({ cls: 'flow', confidence: 'likely' }).askToSend, true);
  assert.equal(makeReport({ cls: 'friction', confidence: 'certain' }).askToSend, false);
  assert.equal(makeReport({ cls: 'hard', confidence: 'suspected' }).askToSend, false);
});
test('the draft never carries unredacted private text', () => {
  const r = makeReport({ cls: 'hard', confidence: 'certain', output: 'fail at /home/ana/x token ghp_abcdefghij1234567890' });
  assert.doesNotMatch(JSON.stringify(r), /ana|ghp_/);
});
test('bad class or confidence throws', () => {
  assert.throws(() => makeReport({ cls: 'x', confidence: 'certain' }), RangeError);
  assert.throws(() => makeReport({ cls: 'hard', confidence: 'maybe' }), RangeError);
});
test('redact covers case, wsl$, ~, /root, quoted paths with spaces', () => {
  for (const x of ['c:\\users\\ana\\x', '\\\\wsl$\\Ubuntu\\home\\ana', '~/proj/x', '/root/.ssh/id', 'C:/Users/ana/x']) {
    assert.equal(redact(`see ${x} now`), 'see <path> now', x);
  }
  assert.equal(redact('"/home/ana/my dir/x" ok'), '"<path>" ok');
  assert.equal(redact('a ~ b and /usr/root/x'), 'a ~ b and /usr/root/x');
});
test('redact covers cloud keys, bearer/JWT and KEY=value', () => {
  const secrets = ['AKIAABCDEFGHIJKLMNOP', 'AIza' + 'a'.repeat(35), 'glpat-' + 'a'.repeat(20), 'npm_' + 'a'.repeat(30),
    'eyJhbGciOi.eyJzdWIiOiIx.abc123', 'Authorization: Bearer abc.def-123456', 'password=hunter2', 'OPENAI_API_KEY=abc123def456', 'x_token="a b c"'];
  for (const x of secrets) assert.doesNotMatch(redact(`log ${x} end`), /AKIA|AIza|glpat|npm_|eyJ|abc\.def|hunter2|abc123|a b c/, x);
  assert.equal(redact('retries=3 key-value pair'), 'retries=3 key-value pair');
});
test('the draft redacts code and env too', () => {
  const r = makeReport({ cls: 'hard', confidence: 'certain', code: 'X /home/ana/c', harness: '/home/ana/h', os: 'mail ana@corp.com', version: 'ghp_abcdefghij1234567890' });
  assert.doesNotMatch(JSON.stringify(r), /ana|ghp_/);
});
test('fingerprint tells apart different scripts called by absolute path (N8)', () => {
  const id = (command) => makeReport({ cls: 'hard', confidence: 'certain', command }).id;
  assert.equal(id('node /home/ana/x.mjs'), id('node /opt/y/x.mjs'));
  assert.notEqual(id('node /home/ana/x.mjs'), id('node /home/ana/y.mjs'));
});
test('redacts /mnt/<drive>/Users, file:/// homes and JSON "password": "..." (QA N8)', () => {
  const t = redact('a /mnt/c/Users/ana/x b file:///home/ana/x c {"password": "hunter2", "api_key":"k1"}');
  assert.doesNotMatch(t, /ana|hunter2|k1/);
  assert.match(t, /"password": "<secret>"/);
});
