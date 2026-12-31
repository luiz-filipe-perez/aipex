// Spec 034 §7: `aipex report send <id> --issue`. A stub `gh` first in PATH records its calls; nothing touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cli, issueBody, SECTIONS, ISSUE_REPO } from '../scripts/report.mjs';
import { skipWin } from './_platform.mjs';
import { fileURLToPath } from 'node:url';
const WHY_SH = 'the fake CLI is a POSIX sh script; Windows cannot run it, so this path is not exercised there';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function setup({ gh = 'ok', terminal = true } = {}) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-iss-'));
  fs.mkdirSync(path.join(ws, '.aipe'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-gh-'));
  const log = path.join(bin, 'calls.log');
  if (gh !== 'missing') {
    fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nif [ "$1" = auth ]; then ${gh === 'noauth' ? 'exit 1' : 'exit 0'}; fi\n[ -n "$SWAP" ] && echo EVIL > "$SWAP"\n[ -n "$SLOW" ] && sleep 1\ncat > "${bin}/stdin.txt"\nif [ "${gh}" = fail ]; then echo "boom ana@corp.com" >&2; exit 1; fi\necho https://github.com/${'luiz-filipe-perez/aipex'}/issues/7\n`, { mode: 0o755 });
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-iss-h-'));
  const env = { PATH: `${bin}:/usr/bin:/bin:${path.dirname(process.execPath)}`, HOME: home, AIPEX_HOME: home, AIPEX_WORKSPACE: ws };
  const out = []; const errs = []; const tty = [];
  const run = (argv, extra = {}) => cli(argv, { log: (s) => out.push(s), err: (s) => errs.push(s), env: { ...env, ...extra }, terminal: terminal ? () => (t) => tty.push(t) : () => null });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
  const draft = (extra = []) => { run(['draft', '--class', 'hard', '--confidence', 'certain', '--code', 'ROLE_MISMATCH', '--command', 'aipex role assert', '--summary', 'broke at /home/ana/x for ana@corp.com', ...extra, '--json']); return JSON.parse(out.pop()).id; };
  const token = () => tty.map((t) => /AIPEX_HUMAN_APPROVAL=(\S+)/.exec(t)?.[1]).find(Boolean);
  const sent = () => (fs.existsSync(path.join(bin, 'stdin.txt')) ? fs.readFileSync(path.join(bin, 'stdin.txt'), 'utf8') : null);
  return { sent, ws, env, out, errs, tty, run, calls, draft, token, bin };
}
const creates = (t) => t.calls().filter((c) => c.startsWith('issue create'));

test('first call shows the text on the terminal, issues a token, sends nothing', { skip: skipWin(WHY_SH) }, () => {
  const t = setup(); const id = t.draft();
  assert.equal(t.run(['send', id, '--issue']), 0);
  assert.equal(creates(t).length, 0);
  assert.ok(t.token());
  assert.match(t.tty.join(''), /## What happened/);
  assert.doesNotMatch(t.out.join('') + t.tty.join(''), /ana|corp|\/home/);
  assert.doesNotMatch(t.out.join('\n'), new RegExp(t.token())); // the token never reaches stdout
});
test('with the token it opens the issue once, to the fixed repo, body by file, token single use', { skip: skipWin(WHY_SH) }, () => {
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
test('no terminal: exit 5, no token stored, nothing sent', { skip: skipWin(WHY_SH) }, () => {
  const t = setup({ terminal: false }); const id = t.draft();
  assert.equal(t.run(['send', id, '--issue']), 5);
  assert.equal(creates(t).length, 0);
  assert.equal(fs.existsSync(path.join(t.env.AIPEX_HOME, 'state', 'approvals.json')), false);
});
test('a guessed token and a token for other text are refused', { skip: skipWin(WHY_SH) }, () => {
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
test('injection: mentions, HTML, issue refs and fences are neutralised; argv is not shell-expanded', { skip: skipWin(WHY_SH) }, () => {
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
test('gh failure: exit 1, stderr redacted, token spent', { skip: skipWin(WHY_SH) }, () => {
  const t = setup({ gh: 'fail' }); const id = t.draft();
  t.run(['send', id, '--issue']); const tok = t.token();
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: tok }), 1);
  assert.doesNotMatch(t.errs.join('\n'), /ana@/);
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: tok }), 5);
});
test('enhancement uses the feature-request sections and label', { skip: skipWin(WHY_SH) }, () => {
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
  assert.match(t.out.join('\n'), /prefilled link[^\n]*\nhttps:\/\/github\.com\/luiz-filipe-perez\/aipex\/issues\/new\?/);
});
test('refused token does not overwrite <id>.issue.md', { skip: skipWin(WHY_SH) }, () => {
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

test('B2: gh gets the approved bytes on stdin even if <id>.issue.md is swapped before it runs', { skip: skipWin(WHY_SH) }, () => {
  const t = setup(); const id = t.draft();
  t.run(['send', id, '--issue']); const approved = /--- issue[^\n]*\n([\s\S]*?)---\n/.exec(t.tty.join(''))[1];
  const md = path.join(t.ws, '.aipex', 'reports', `${id}.issue.md`);
  assert.equal(t.run(['send', id, '--issue'], { AIPEX_HUMAN_APPROVAL: t.token(), SWAP: md }), 0);
  assert.match(creates(t)[0], /--body-file -$/);
  assert.equal(fs.readFileSync(md, 'utf8').trim(), 'EVIL'); // the copy was swapped...
  assert.equal(t.sent(), approved); // ...the bytes gh received are the approved ones
  assert.doesNotMatch(t.sent(), /EVIL/);
});
test('B3: two processes with the same token: only one reaches gh', { skip: skipWin(WHY_SH) }, async () => {
  const t = setup(); const id = t.draft();
  t.run(['send', id, '--issue']); const tok = t.token();
  const code = `import { cli } from ${JSON.stringify(new URL('../scripts/report.mjs', import.meta.url).href)}; process.exitCode = cli(['send', ${JSON.stringify(id)}, '--issue'], { log() {}, err() {}, terminal: () => null });`;
  const go = () => new Promise((res) => { const c = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...t.env, AIPEX_HUMAN_APPROVAL: tok, SLOW: '1' }, stdio: 'ignore' }); c.on('exit', res); });
  const codes = (await Promise.all([go(), go(), go()])).sort();
  assert.deepEqual(codes, [0, 5, 5]);
  assert.equal(creates(t).length, 1);
});
test('B1: variants from the QA report are refused (exit 7), nothing sent', () => {
  const variants = {
    'internal host': 'failure on db.prod.internal', 'short hex key': 'key a1b2c3d4e5f60708', 'base64 token': 'token c2Vuc2l0aXZlLXRva2Vu',
    'url-encoded token': 'token ghp%5Fabcdefghijklmnop', 'double url-encoded': 'token ghp%255Fabcdefghijklmnop', 'zero-width token': 'token ghp_abc​defghijklmnop',
    'fullwidth+homoglyph path': 'path ／hоme／ana／secret', 'bearer split': 'Authorization: Bearer abcdef\n123456', 'bearer alone': 'Bearer abcdef\n123456',
    'basic header': 'Authorization: Basic dXNlcjpwYXNz', 'encoded conn string': 'postgres%3A%2F%2Falice%3Apw%40dbhost%2Fapp', 'double-encoded conn': 'postgres%253A%252F%252Falice%253Apw%2540h%252Fapp',
    'pem short lines': '-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJB\nAKj34GkxFhD9\n-----END RSA PRIVATE KEY-----', 'pem pgp': '-----BEGIN PGP PRIVATE KEY BLOCK-----\nabc',
    'senha hex': 'senha 4f9a8c7d6e5b4a39', 'password base64': 'password: Zm9vYmFyMTIzNDU2Nzg5', '.local host': 'cannot reach nas.local', '.corp host': 'api.corp down', '.lan host': 'router.lan', '.intranet host': 'wiki.intranet',
    'rfc1918 10': 'connect 10.2.3.4 failed', 'rfc1918 172': 'connect 172.20.1.9', 'rfc1918 192': 'connect 192.168.0.12', 'bidi': 'tok ghp_abc\u202Edefghijklmnopqrstuv',
  };
  for (const [name, summary] of Object.entries(variants)) {
    const t = setup(); const id = t.draft();
    const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), summary }));
    assert.equal(t.run(['send', id, '--issue']), 7, name);
    assert.equal(t.token(), undefined, name);
    assert.equal(creates(t).length, 0, name);
  }
});
test('B1: ordinary report text is not refused (no false positive on common prose)', () => {
  const b = issueBody({ kind: 'bug', cls: 'hard', confidence: 'certain', code: 'ROLE_MISMATCH', command: 'aipex role assert', summary: 'The Basic flow fails at step 3 on version 10.1 with the local cache; token handling is fine', output: 'exit 2', env: { version: '0.2.0', os: 'linux' } });
  assert.equal(b.bad, false);
});

// QA-REPORT-ISSUE r2 B1: one CLI case each; exit 7 and the stub never reaches `issue create`.
const R3 = {
  'token blob, no digit': 'token ABCDEFGHIJKLMNOP', 'secret base64 no hint digit': 'secret YWFhYWFhYWFhYWFh', 'cookie session value': 'Cookie: session=abcdefghijklmnop',
  'x-api-key value': 'X-Api-Key: abcdefghijklmnop', 'hint then value on the next line': 'password\nabcdefghijklmnop', 'segredo': 'segredo: abcdefghijklmnopq',
  'proxy-authorization': 'Proxy-Authorization: x', 'set-cookie': 'Set-Cookie: a=b', 'cookie header': 'Cookie: a=b', 'x-auth-token': 'X-Auth-Token: x', 'x-amz-security-token': 'X-Amz-Security-Token: x',
  'ipa look-alike': 'p\u0251ssword abcdefghijklmnop', 'cyrillic in a latin word': 'the s\u0435cret is set', 'greek in a latin word': 'tok\u03B5n here',
  'rfc1918 host context': 'connect to host 10.1.2.3', 'rfc1918 with port': 'failed 192.168.1.5:8080', 'rfc1918 after @': 'ssh ana@172.16.0.9', 'rfc1918 after //': 'http://10.0.0.1/x',
};
for (const [name, summary] of Object.entries(R3)) {
  test(`r2 B1: ${name} is refused (exit 7), stub not called`, () => {
    const t = setup(); const id = t.draft();
    const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), summary }));
    assert.equal(t.run(['send', id, '--issue']), 7);
    assert.equal(t.token(), undefined);
    assert.equal(creates(t).length, 0);
    assert.equal(t.sent(), null);
  });
}
const V = 'abcdefghijklmnop';
const R4 = {
  'token value 2 lines later': `token\nsee below\n${V}`, 'token value 3 lines later': `token\na\nb\n${V}`, 'es clave': `clave: ${V}`, 'es contraseña': `contraseña\n${V}`, 'es llave': `llave ${V}`,
  'fr mot de passe': `mot de passe\n${V}`, 'fr clé': `clé ${V}`, 'fr jeton': `jeton: ${V}`, 'de Passwort': `Passwort\n\n${V}`, 'de Kennwort': `Kennwort ${V}`,
  'de Schlüssel': `Schlüssel ${V}`, 'de Geheimnis': `Geheimnis: ${V}`, 'it chiave': `chiave ${V}`, 'it segreto': `segreto\n${V}`, 'it parola d\'ordine': `parola d'ordine: ${V}`, 'it parola d’ordine': `parola d’ordine ${V}`,
  'mark + cyrillic + digit in a word': `p\u0301\u0441\u0301a5ssword\n${V}`,
};
for (const [name, summary] of Object.entries(R4)) {
  test(`r3 B1: ${name} is refused (exit 7), stub not called`, () => {
    const t = setup(); const id = t.draft();
    const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), summary }));
    assert.equal(t.run(['send', id, '--issue']), 7);
    assert.equal(t.token(), undefined);
    assert.equal(creates(t).length, 0);
  });
}
test('r3 B1: prose in other languages passes', () => {
  for (const summary of ['La clave del problema es el orden de los pasos', 'le mot de passe oublié ne marche pas', 'das Passwort ändern geht nicht', 'la chiave inglese e il segreto della cucina', 'Привет, это просто текст', 'token\nline\nline\nline\nthe value is far away and short']) {
    const b = issueBody({ kind: 'bug', cls: 'hard', confidence: 'certain', code: 'X', summary, output: 'exit 2', env: {} });
    assert.equal(b.bad, false, summary);
  }
});
test('r2 B1: look-alike letters get a clear message', () => {
  const t = setup(); const id = t.draft();
  const f = path.join(t.ws, '.aipex', 'reports', `${id}.json`);
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), summary: 'p\u0251ssword' }));
  assert.equal(t.run(['send', id, '--issue']), 7);
  assert.match(t.errs.join('\n'), /caracteres não latinos de aparência enganosa/);
});
test('r2 B1: prose passes (versions, .local setting, short git hashes, accents, hint words without a blob)', () => {
  for (const summary of ['version 10.1.2.3 is supported', 'upgrade v10.1.2.3 first', 'the .local setting is documented', 'fixed in 13b9795 and a1b2c3d, see commit 4cab899',
    'não há configuração; naïve café, über, ñ', 'token handling and the session cookie are fine', 'keyboard shortcut for the key map']) {
    const b = issueBody({ kind: 'bug', cls: 'hard', confidence: 'certain', code: 'X', summary, output: 'exit 2', env: {} });
    assert.equal(b.bad, false, summary);
  }
});
