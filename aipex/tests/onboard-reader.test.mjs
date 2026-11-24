// B3: the real terminal reader decodes whole UTF-8 lines. Tested on a real file descriptor, not the injected list.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lineReader } from '../scripts/lib/onboard-ask.mjs';

test('B3: lineReader returns accented lines whole, handles CRLF, a last line with no newline, and end of input', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-rd-')), 'in.txt');
  fs.writeFileSync(f, 'João\n50/mês\r\n\nsem fim');
  const fd = fs.openSync(f, 'r');
  const r = lineReader(fd);
  assert.deepEqual([r.next(), r.next(), r.next(), r.next(), r.next()], ['João', '50/mês', '', 'sem fim', null]);
  fs.closeSync(fd);
});
