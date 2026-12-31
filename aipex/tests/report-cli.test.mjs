// Spec 034: aipex report draft|list|show|send. Nothing is sent; drafts stay in .aipex/reports/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cli } from '../scripts/report.mjs';
import { userPath } from '../scripts/lib/paths.mjs';
import { skipWin } from './_platform.mjs';
const WHY_MODE = 'Windows ignores POSIX permission bits, so the failure cannot be provoked there';

function setup() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-rep-'));
  fs.mkdirSync(path.join(ws, '.aipe'));
  const env = { ...process.env, AIPEX_WORKSPACE: ws, AIPEX_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-rep-h-')), HOME: ws };
  delete env.AGENTOP_MANAGED_ID; // do not inherit the managed-session marker from the environment
  const out = []; const errs = [];
  const run = (...a) => { const code = cli(a, { log: (s) => out.push(s), err: (s) => errs.push(s), env }); return code; };
  return { ws, env, out, errs, run };
}
const D = ['draft', '--class', 'hard', '--confidence', 'certain', '--code', 'ROLE_MISMATCH', '--command', 'aipex role assert', '--summary', 'broke at /home/ana/x for ana@corp.com', '--json'];

test('draft writes redacted .md and .json, and a repeat is a duplicate', () => {
  const t = setup();
  assert.equal(t.run(...D), 0);
  const r = JSON.parse(t.out[0]);
  const dir = path.join(t.ws, '.aipex', 'reports');
  assert.deepEqual(fs.readdirSync(dir).sort(), [`${r.id}.json`, `${r.id}.md`]);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, `${r.id}.md`), 'utf8'), /ana|corp/);
  assert.equal(t.run(...D), 0);
  assert.equal(JSON.parse(t.out[1]).duplicate, true);
});
test('list and show read the drafts; unknown id exits 3', () => {
  const t = setup(); t.run(...D);
  const id = JSON.parse(t.out[0]).id;
  assert.equal(t.run('list', '--json'), 0);
  assert.equal(JSON.parse(t.out[1]).length, 1);
  assert.equal(t.run('show', id), 0);
  assert.match(t.out[2], /ROLE_MISMATCH/);
  assert.equal(t.run('show', 'deadbeef0000'), 3);
});
test('send prints text and the gh command, writes nothing else, re-redacts a hand-edited draft', () => {
  const t = setup(); t.run(...D);
  const id = JSON.parse(t.out[0]).id;
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
  const r = JSON.parse(fs.readFileSync(f, 'utf8')); r.summary = 'mail bob@corp.com'; fs.writeFileSync(f, JSON.stringify(r));
  assert.equal(t.run('send', id), 0);
  assert.match(t.out[1], /gh issue create --label bug/);
  assert.match(t.out[1], /Not sent/);
  assert.doesNotMatch(t.out[1], /bob@/);
  assert.equal(fs.readdirSync(path.join(t.ws, '.aipex', 'reports')).length, 2);
});
test('send overwrites a hand-edited .md so the --body-file text is the redacted text shown (B1)', () => {
  const t = setup(); t.run(...D);
  const id = JSON.parse(t.out[0]).id;
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.md`);
  fs.appendFileSync(f, 'leak ana@corp.com /home/ana/secret\n');
  assert.equal(t.run('send', id), 0);
  const body = fs.readFileSync(f, 'utf8');
  assert.doesNotMatch(body, /ana@|\/home\/ana/);
  assert.equal(body.trimEnd(), t.out[1].split('\n\n# Not sent')[0]);
});
test('bad class, no workspace and reports.enabled=false are refused', () => {
  const t = setup();
  assert.equal(t.run('draft', '--class', 'x', '--confidence', 'certain'), 2);
  assert.equal(t.run('bogus'), 2);
  fs.mkdirSync(path.join(t.ws, '.aipex'), { recursive: true });
  fs.writeFileSync(path.join(t.ws, '.aipex', 'config.json'), JSON.stringify({ reports: { enabled: false } }));
  assert.equal(t.run(...D), 4);
  assert.equal(fs.existsSync(path.join(t.ws, '.aipex', 'reports')), false);
});
test('send also prints a prefilled issue link, redacted, with no network (034 §6)', () => {
  const t = setup(); t.run(...D);
  const id = JSON.parse(t.out[0]).id;
  assert.equal(t.run('send', id), 0);
  const link = t.out[1].split('\n').find((l) => l.startsWith('https://github.com/'));
  assert.match(link, /\/issues\/new\?labels=bug&title=.+&body=.+/);
  assert.doesNotMatch(decodeURIComponent(link), /ana|corp|\/home/);
});
test('Agentistics notice is informative, id-only, and only inside a managed session', () => {
  const t = setup(); t.run(...D);
  assert.equal(JSON.parse(t.out[0]).notice, null);
  const t2 = setup(); t2.env.AGENTOP_MANAGED_ID = 'abc';
  t2.run(...D);
  const n = JSON.parse(t2.out[0]).notice;
  assert.match(n, /nothing was sent/);
  assert.doesNotMatch(n, /ana|corp/);
  t2.run('draft', '--class', 'friction', '--confidence', 'certain', '--code', 'X', '--json');
  assert.equal(JSON.parse(t2.out[1]).notice, null); // friction stays a draft: no notice
});
test('R7: an enhancement uses its own id and the enhancement label; bad kind is refused', () => {
  const t = setup();
  t.run(...D, '--kind', 'enhancement'); t.run(...D);
  assert.notEqual(JSON.parse(t.out[0]).id, JSON.parse(t.out[1]).id);
  assert.equal(t.run('send', JSON.parse(t.out[0]).id), 0);
  assert.match(t.out[2], /gh issue create --label enhancement/);
  assert.match(t.out[2], /issues\/new\?labels=enhancement/);
  assert.equal(t.run('draft', '--class', 'hard', '--confidence', 'certain', '--kind', 'x'), 2);
});

const linkOf = (t) => t.out.at(-1).split('\n').find((l) => l.startsWith('https://github.com/'));
function editedSend(t, patch) {
  t.run(...D);
  const id = JSON.parse(t.out[0]).id;
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...patch }));
  return id;
}
test('B1: link never breaks send: lone surrogate, emoji at the cut, and the gh command stays', () => {
  for (const summary of ['\ud800 lone', '😀'.repeat(2100), 'x'.repeat(3990) + '😀'.repeat(50), 'x'.repeat(3999) + '😀']) {
    const t = setup(); const id = editedSend(t, { summary, code: '\udc00X' });
    assert.equal(t.run('send', id), 0);
    assert.match(t.out.at(-1), /gh issue create/);
    assert.doesNotThrow(() => decodeURIComponent(linkOf(t)));
  }
});
test('N2: whole URL is capped, CJK body and long title included', () => {
  const t = setup(); const id = editedSend(t, { summary: '漢'.repeat(5000), code: 'C'.repeat(10000) });
  assert.equal(t.run('send', id), 0);
  assert.ok(linkOf(t).length <= 7000);
});
test('N3: hostile cls/kind/id in an edited JSON never reach the notice', () => {
  const t = setup(); t.env.AGENTOP_MANAGED_ID = 'abc';
  const id = editedSend(t, { cls: 'hard /home/ana/x ana@corp.com', kind: 'ghp_ABCDEFGHIJKLMNOPQRSTUV', id: 'ghp_ABCDEFGHIJKLMNOPQRSTUV' });
  assert.equal(t.run('send', id), 0);
  const line = t.out.at(-1).split('\n').find((l) => l.startsWith('# Agentistics notice'));
  assert.match(line, new RegExp(`a bug report ${id} \\(\\?\\)`));
  assert.doesNotMatch(line, /ana|ghp_|corp/);
});
test('a symlinked <id>.json (outside the reports folder) is refused: not read, not listed, not sent', () => {
  const t = setup(); t.run(...D);
  const id = JSON.parse(t.out[0]).id;
  const dir = path.join(t.ws, '.aipex', 'reports');
  const outside = path.join(t.ws, 'outside.json');
  fs.copyFileSync(path.join(dir, `${id}.json`), outside);
  fs.rmSync(path.join(dir, `${id}.json`)); fs.symlinkSync(outside, path.join(dir, `${id}.json`));
  t.out.length = 0; t.errs.length = 0;
  assert.equal(t.run('show', id), 3);
  assert.equal(t.run('send', id, '--issue'), 3);
  assert.equal(t.run('list', '--json'), 0);
  assert.equal(t.out.length, 1); assert.equal(t.out[0], '[]');
});

test('a FIFO named <id>.json is refused without blocking (QA-NOTA4 r1 B1)', { skip: process.platform === 'win32', timeout: 5000 }, () => {
  const t = setup(); t.run(...D);
  const id = JSON.parse(t.out[0]).id;
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
  fs.rmSync(f); execFileSync('mkfifo', [f]);
  t.out.length = 0; t.errs.length = 0;
  assert.equal(t.run('show', id), 3);
  assert.equal(t.run('send', id, '--issue'), 3);
  assert.equal(t.run('list', '--json'), 0);
  assert.equal(t.out[0], '[]');
});

test('send --issue: a token store that cannot be written is APPROVAL_STORE (exit 5), not "no terminal"; nothing sent', { skip: skipWin(WHY_MODE) }, () => {
  const t = setup(); t.run(...D);
  const id = JSON.parse(t.out[0]).id;
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-rep-bin-'));
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); // gh "signed in"; it is never asked to create anything
  const env = { ...t.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  fs.mkdirSync(userPath(t.env, 'approvals'), { recursive: true }); // a directory where the token store file should be
  const errs = []; let shown = '';
  const code = cli(['send', id, '--issue'], { log: () => {}, err: (s) => errs.push(s), env, terminal: () => (s) => { shown += s; } });
  assert.equal(code, 5);
  assert.match(errs.join('\n'), /^APPROVAL_STORE: /);
  assert.doesNotMatch(errs.join('\n'), /there is none here/);
  assert.doesNotMatch(shown, /AIPEX_HUMAN_APPROVAL=/, 'no token was shown');
});
