// Windows: CLIs installed as `.cmd` shims are found and started (scripts/lib/win-cmd.mjs).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { commandFor, findWinCommand } from '../scripts/lib/win-cmd.mjs';
import { execToText } from '../scripts/lib/safe-fs.mjs';
import { WIN } from './_platform.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex shim '));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
fs.writeFileSync(path.join(dir, 'tool.cmd'), '@echo tool %1\r\n');
const env = { ...process.env, PATH: dir, Path: dir };

test('a .cmd shim goes through the shell, quoted; other platforms and unsafe arguments are left unchanged', () => {
  assert.equal(findWinCommand('tool', env), path.join(dir, 'tool.cmd'));
  assert.deepEqual(commandFor('tool', ['--version'], env, 'win32'), { file: `"${path.join(dir, 'tool.cmd')}" --version`, args: [], shell: true });
  assert.deepEqual(commandFor('tool', ['--version'], env, 'linux'), { file: 'tool', args: ['--version'], shell: false });
  assert.deepEqual(commandFor('tool', ['a & b'], env, 'win32'), { file: 'tool', args: ['a & b'], shell: false });
  assert.deepEqual(commandFor('missing', [], env, 'win32'), { file: 'missing', args: [], shell: false });
});

test('on Windows the shim really runs', { skip: !WIN && 'needs cmd.exe' }, () => {
  assert.equal(execToText('tool', ['--version'], { env, timeout: 10000 }).trim(), 'tool --version');
});
