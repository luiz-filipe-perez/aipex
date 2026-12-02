// Spec 034 §7: `aipex report send <id> --issue`. A stub `gh` first in PATH records its calls; nothing touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cli, issueBody, SECTIONS, ISSUE_REPO } from '../scripts/report.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
function setup({ gh = 'ok', terminal = true } = {}) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-iss-'));
  fs.mkdirSync(path.join(ws, '.aipe'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-gh-'));
  const log = path.join(bin, 'calls.log');
  if (gh !== 'missing') {
    fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nif [ "$1" = auth ]; then ${gh === 'noauth' ? 'exit 1' : 'exit 0'}; fi\nif [ "${gh}" = fail ]; then echo "boom ana@corp.com" >&2; exit 1; fi\necho https://github.com/${'luiz-filipe-perez/aipex-fork'}/issues/7\n`, { mode: 0o755 });
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-iss-h-'));
  const env = { PATH: `${bin}:/usr/bin:/bin:${path.dirname(process.execPath)}`, HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws };
  const out = []; const errs = []; const tty = [];
  const run = (argv, extra = {}) => cli(argv, { log: (s) => out.push(s), err: (s) => errs.push(s), env: { ...env, ...extra }, terminal: terminal ? () => (t) => tty.push(t) : () => null });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
  const draft = (extra = []) => { run(['draft', '--class', 'hard', '--confidence', 'certain', '--code', 'ROLE_MISMATCH', '--command', 'aipex role assert', '--summary', 'broke at /home/ana/x for ana@corp.com', ...extra, '--json']); return JSON.parse(out.pop()).id; };
  const token = () => tty.map((t) => /AIPEX_HUMAN_APPROVAL=(\S+)/.exec(t)?.[1]).find(Boolean);
  return { ws, env, out, errs, tty, run, calls, draft, token, bin };
}
const creates = (t) => t.calls().filter((c) => c.startsWith('issue create'));

test('first call shows the text on the terminal, issues a token, sends nothing', () => {
  const t = setup(); const id = t.draft();
  assert.equal(t.run(['send', id, '--issue']), 0);
  assert.equal(creates(t).length, 0);
  assert.ok(t.token());
  assert.match(t.tty.join(''), /## What happened/);
  assert.doesNotMatch(t.out.join('') + t.tty.join(''), /ana|corp|\/home/);
  assert.doesNotMatch(t.out.join('\n'), new RegExp(t.token())); // the token never reaches stdout
});
test('with the token it opens the issue once, to the fixed repo, body by file, token single use', () => {
  const t = setup(); const id = t.draft();
  t.run(['send', id, '--issue']); const tok = t.token();
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: tok }), 0);
  const c = creates(t);
  assert.equal(c.length, 1);
  assert.match(c[0], new RegExp(`--repo ${ISSUE_REPO} --label bug --title \\[hard\\] ROLE_MISMATCH --body-file `));
  assert.match(t.out.at(-1), /issues\/7/);
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: tok }), 5); // spent
  assert.equal(creates(t).length, 1);
});
test('no terminal: exit 5, no token stored, nothing sent', () => {
  const t = setup({ terminal: false }); const id = t.draft();
  assert.equal(t.run(['send', id, '--issue']), 5);
  assert.equal(creates(t).length, 0);
  assert.equal(fs.existsSync(path.join(t.env.AIPEX_HOME, 'state', 'approvals.json')), false);
});
test('a guessed token and a token for other text are refused', () => {
  const t = setup(); const id = t.draft();
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: 'guess' }), 5);
  t.run(['send', id, '--issue']); const tok = t.token();
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
  const r = JSON.parse(fs.readFileSync(f, 'utf8')); r.summary = 'changed after the yes'; fs.writeFileSync(f, JSON.stringify(r));
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: tok }), 5);
  assert.equal(creates(t).length, 0);
});
test('gh missing or not signed in: safe queue, prints text and the manual command, no token, exit 6', () => {
  for (const gh of ['missing', 'noauth']) {
    const t = setup({ gh }); const id = t.draft();
    assert.equal(t.run(['send', id, '--issue']), 6);
    assert.match(t.out.join('\n'), /Queued, not sent/);
    assert.match(t.out.join('\n'), new RegExp(`gh issue create --repo ${ISSUE_REPO} --label bug`));
    assert.equal(t.token(), undefined);
    assert.equal(creates(t).length, 0);
  }
});
test('reports.enabled=false refuses, exit 4', () => {
  const t = setup(); const id = t.draft();
  fs.mkdirSync(path.join(t.ws, '.aipex'), { recursive: true });
  fs.writeFileSync(path.join(t.ws, '.aipex', 'config.json'), JSON.stringify({ reports: { enabled: false } }));
  assert.equal(t.run(['send', id, '--issue']), 4);
  assert.equal(t.calls().length, 0);
});
test('a suspicious pattern that survives redaction refuses (exit 7), nothing sent', () => {
  for (const summary of ['key 0123456789abcdef0123456789abcdef0123', 'see https://u:secret@host.example/x', 'x'.repeat(40), 'tok_1234567890_abcdefghij_klmnopqrst']) {
    const t = setup(); const id = t.draft();
    const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), summary }));
    assert.equal(t.run(['send', id, '--issue']), 7, summary);
    assert.equal(t.token(), undefined);
    assert.equal(creates(t).length, 0);
  }
});
test('hand-edited draft is re-redacted before sending', () => {
  const t = setup(); const id = t.draft();
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), summary: 'mail bob@corp.com at /home/bob/p ghp_abcdefghijklmnopqrstuvwxyz0123' }));
  t.run(['send', id, '--issue']); t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: t.token() });
  const sent = fs.readFileSync(path.join(t.ws, '.aipex', 'reports', `${id}.issue.md`), 'utf8');
  assert.doesNotMatch(sent, /bob|ghp_|\/home/);
});
test('injection: mentions, HTML, issue refs and fences are neutralised; argv is not shell-expanded', () => {
  const t = setup(); const id = t.draft();
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), code: 'X$(touch pwned)`id`', summary: 'ping @someone <img src=x onerror=1> fixes #12', output: 'a\n```\n# injected heading @other\n```' }));
  t.run(['send', id, '--issue']); t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: t.token() });
  const sent = fs.readFileSync(path.join(t.ws, '.aipex', 'reports', `${id}.issue.md`), 'utf8');
  assert.doesNotMatch(sent.replace(/```[\s\S]*?```/g, ''), /@\w|<img|#12/); // inside our own fence text is literal (034 N5)
  assert.equal((sent.match(/```/g) || []).length % 2, 0);
  assert.equal(sent.split('\n').filter((l) => /^```/.test(l)).length, 2); // only our own fence
  assert.equal(fs.existsSync(path.join(t.bin, 'pwned')), false);
  assert.equal(fs.existsSync(path.join(process.cwd(), 'pwned')), false);
  assert.doesNotMatch(creates(t)[0], /\$\(|`/);
});
test('gh failure: exit 1, stderr redacted, token spent', () => {
  const t = setup({ gh: 'fail' }); const id = t.draft();
  t.run(['send', id, '--issue']); const tok = t.token();
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: tok }), 1);
  assert.doesNotMatch(t.errs.join('\n'), /ana@/);
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: tok }), 5);
});
test('enhancement uses the feature-request sections and label', () => {
  const t = setup(); const id = t.draft(['--kind', 'enhancement']);
  t.run(['send', id, '--issue']); t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: t.token() });
  assert.match(creates(t)[0], /--label enhancement/);
  assert.match(fs.readFileSync(path.join(t.ws, '.aipex', 'reports', `${id}.issue.md`), 'utf8'), /## Problem[\s\S]*## Proposed solution/);
});
test('plain send still sends nothing and never calls gh', () => {
  const t = setup(); const id = t.draft();
  assert.equal(t.run(['send', id]), 0);
  assert.equal(t.calls().length, 0);
});
test('section headings match .github/ISSUE_TEMPLATE', () => {
  for (const [kind, file] of [['bug', 'bug_report.md'], ['enhancement', 'feature_request.md']]) {
    const f = path.join(ROOT, '..', '.github', 'ISSUE_TEMPLATE', file);
    if (!fs.existsSync(f)) continue; // not shipped with the plugin copy
    const heads = [...fs.readFileSync(f, 'utf8').matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    assert.deepEqual(SECTIONS[kind], heads);
  }
  assert.equal(issueBody({ kind: 'bug', cls: 'hard', confidence: 'certain', code: '', command: '', summary: 's', output: '', env: {} }).bad, false);
});
test('queue (exit 6) also prints the prefilled link (spec 034 §7 item 3)', () => {
  const t = setup({ gh: 'missing' }); const id = t.draft();
  assert.equal(t.run(['send', id, '--issue']), 6);
  assert.match(t.out.join('\n'), /prefilled link[^\n]*\nhttps:\/\/github\.com\/luiz-filipe-perez\/aipex-fork\/issues\/new\?/);
});
test('refused token does not overwrite <id>.issue.md', () => {
  const t = setup(); const id = t.draft();
  t.run(['send', id, '--issue']); const tok = t.token();
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
  const r = JSON.parse(fs.readFileSync(f, 'utf8')); r.summary = 'changed after the yes'; fs.writeFileSync(f, JSON.stringify(r));
  const md = path.join(t.ws, '.aipex', 'reports', `${id}.issue.md`);
  assert.equal(fs.existsSync(md), false);
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: tok }), 5);
  assert.equal(fs.existsSync(md), false);
});
test('hand-edited .json without env or summary does not crash', () => {
  const t = setup(); const id = t.draft();
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
  const r = JSON.parse(fs.readFileSync(f, 'utf8')); delete r.env; delete r.summary; fs.writeFileSync(f, JSON.stringify(r));
  assert.doesNotThrow(() => { t.run(['send', id]); t.run(['send', id, '--issue']); });
});
test('fenced code keeps raw text and ~~~ cannot close a fence; prose breaks ~~~', () => {
  const b = issueBody({ kind: 'bug', cls: 'hard', confidence: 'certain', env: {}, summary: 'a\n~~~\nb', command: 'x', output: 'a & b <c>\n~~~\n```\nz' }).body;
  assert.match(b, /a & b <c>/);
  assert.doesNotMatch(b, /^~~~/m);
  assert.equal(b.split('\n').filter((l) => /^```/.test(l)).length, 2);
});
