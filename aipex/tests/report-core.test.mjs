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
