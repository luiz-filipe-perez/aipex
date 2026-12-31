// Spec 029 §5.3: the watch workflow is read only, fork only, and never merges or pushes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.github', 'workflows', 'aipex-upstream-watch.yml');
const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const code = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

test('W1: runs only outside AIPe and on a schedule', () => {
  assert.match(code, /^ {4}if: github\.repository != 'blpsoares\/aipe'$/m);
  assert.match(code, /^\s*schedule:/m);
});

test('W2: permissions are contents read and issues write only', () => {
  assert.match(code, /^permissions:\n {2}contents: read\n {2}issues: write\n/m);
});

test('W3: no merge, push, branch, tag creation or checkout of a ref', () => {
  assert.doesNotMatch(code, /git (merge|push|rebase|reset|commit|branch|tag|checkout)\b/);
  assert.doesNotMatch(code, /gh (pr|release|api)\b/);
});

test('W4: a fork with issues disabled gets a job summary and exit 0, not a failure', () => {
  assert.match(code, /if ! gh issue create /);
  assert.match(code, /GITHUB_STEP_SUMMARY/);
});
