// Spec 034: aipex report draft|list|show|send. Nothing is sent; drafts stay in .aipex/reports/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cli } from '../scripts/report.mjs';

function setup() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-rep-'));
  fs.mkdirSync(path.join(ws, '.aipe'));
  const env = { ...process.env, AIPEX_WORKSPACE: ws, AIPEX_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-rep-h-')), HOME: ws };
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
