import test from 'node:test';
import assert from 'node:assert/strict';
import { limitsMessage, LIMITS_CODES } from '../scripts/lib/limits-i18n.mjs';

test('limits-i18n: no message leaves a literal {placeholder} (en and pt)', () => {
  assert.ok(LIMITS_CODES.length > 20);
  for (const code of LIMITS_CODES) {
    const m = limitsMessage(code, {});
    for (const l of ['message_en', 'message_pt']) assert.doesNotMatch(m[l], /\{\w+\}/, `${code} ${l}: ${m[l]}`);
  }
  assert.match(limitsMessage('USE_IT', { label: 'L', harness: 'h', tokens: 5, window: '5h', date: 'D' }).message_pt, /L \(h\): 5 tokens antes do reset de 5h \(D\)/);
});
