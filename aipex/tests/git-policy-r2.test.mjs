// Spec 047 §5, round 2 of the F7 QA: masked paths (D1), no deny-term fingerprint (D2), the commit cap blocks (D3), trailers never reach a public remote (D4),
// repositories enabled before F7 (D5), renames and merges (D6), NFC, partial scans, unreadable terms, the name of a bad policy section.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scanPush, maskPath, fingerprint } from '../scripts/lib/git-push.mjs';
import { GIT_IDS } from '../scripts/lib/git-i18n.mjs';
import { world, PUSH_ON, FAKE } from './_git-world.mjs';
import { skipWin } from './_platform.mjs';
const WHY_SH = 'the fake CLI is a POSIX sh script; Windows cannot run it, so this path is not exercised there';

const out = (r) => `${r.stdout}${r.stderr}`;
const push = (w, ...a) => w.run(['push', ...a]);
const LANGS = ['en', 'pt', 'es'];
const TENV = { AIPEX_TRAILER_TASK: 't-123', AIPEX_TRAILER_HARNESS: 'claude-code', AIPEX_TRAILER_MODEL: 'sonnet-5', AIPEX_TRAILER_SESSION: 'session-secret-id' };
const addRemote = (w, name) => {
  const bare = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aipex-gp-bare2-'));
  spawnSync('git', ['init', '-q', '--bare', bare], { env: w.env });
  w.git('remote', 'add', name, bare);
  return bare;
};

test('D1: a file name never carries the value: the matched part is replaced by its rule', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  assert.equal(w.aipex(['git', 'push', 'terms', 'add', FAKE.term]).status, 0);
  const gh = FAKE.gh();
  w.commit(`leak-${gh}.txt`, `token="${gh}"\n`);
  w.commit(`${FAKE.term}/notes.md`, `about ${FAKE.term}\n`);
  for (const lang of LANGS) {
    const rr = w.run(['push', 'origin', 'main'], { env: { AIPEX_LANG: lang } });
    assert.notEqual(rr.status, 0);
    const o = out(rr);
    assert.ok(!o.includes(gh) && !o.includes(gh.slice(4)) && !o.toLowerCase().includes(FAKE.term), `value in output (${lang})`);
    assert.ok(o.includes('leak-<github-token>.txt'), o);
    assert.ok(o.includes('<deny-term>/notes.md'), o);
  }
  assert.equal(maskPath(`a/${gh}/b`, []), 'a/<github-token>/b');
  assert.equal(maskPath('plain/file.js', [FAKE.term]), 'plain/file.js');
  // the bypass record keeps no file name either
  assert.equal(w.run(['push', 'origin', 'main'], { env: { AIPEX_GIT_PUSH_ANY: '1' } }).status, 0);
  const log = fs.readFileSync(path.join(w.commonDir, 'aipex-push-bypass.log'), 'utf8');
  assert.ok(!log.includes(gh) && !log.toLowerCase().includes(FAKE.term) && !/leak|notes/.test(log), log);
});

test('D2: a deny-term hit has no fingerprint, offers only a path glob, and a term hash in the allowlist is never honoured', () => {
  const t = FAKE.term;
  const w = world({ policy: PUSH_ON({ allow: { fingerprints: [fingerprint('deny-term', t), fingerprint('deny-term', t.toLowerCase())] } }) });
  assert.equal(w.enable().status, 0);
  w.aipex(['git', 'push', 'terms', 'add', t]);
  w.commit('docs/n.md', `see ${t}\n`);
  const r = push(w, 'origin', 'main');
  assert.notEqual(r.status, 0, 'the allowlisted hash must not release a deny term');
  const o = out(r);
  assert.match(o, /docs\/n\.md:1  rule=deny-term\s*$/m);
  assert.ok(!/fp=/.test(o.split('\n').filter((x) => /deny-term/.test(x) && /rule=/.test(x)).join('\n')), o);
  assert.match(o, /no fingerprint on purpose/);
  assert.ok(!o.includes(t));
  assert.ok(!fs.readFileSync(path.join(w.dir, '.aipex/git-policy.json'), 'utf8').includes('"deny-term"'));
  // a path glob still releases it
  w.writePolicy(PUSH_ON({ allow: { paths: ['docs/**'] } }));
  w.git('add', '-A'); w.git('commit', '-q', '-m', 'pol');
  assert.equal(push(w, 'origin', 'main').status, 0);
});

test('D3: more commits than the cap block with their own line (en/pt/es), the bypass releases once, exactly the cap passes', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  const cap = { AIPEX_PUSH_MAX_COMMITS: '3' };
  for (let i = 0; i < 4; i++) w.commit(`f${i}.txt`, `${i}\n`);
  w.commit('late.txt', `t="${FAKE.gh()}"\n`); // the secret sits in the newest commit, past the cap
  const lines = { en: /more than 3 commits are going out/, pt: /mais de 3 commits estão saindo/, es: /salen más de 3 commits/ };
  for (const lang of LANGS) {
    const r = w.run(['push', 'origin', 'main'], { env: { ...cap, AIPEX_LANG: lang } });
    assert.notEqual(r.status, 0, lang);
    assert.match(out(r), lines[lang]);
    assert.match(out(r), /AIPEX_GIT_PUSH_ANY=1/);
    assert.equal(w.remoteRefs(), '');
  }
  const rel = w.run(['push', 'origin', 'main'], { env: { ...cap, AIPEX_GIT_PUSH_ANY: '1' } });
  assert.equal(rel.status, 0, out(rel));
  // exactly at the cap is fine
  const w2 = world({ policy: PUSH_ON() });
  assert.equal(w2.enable().status, 0);
  for (let i = 0; i < 2; i++) w2.commit(`g${i}.txt`, `${i}\n`);
  assert.equal(w2.run(['push', 'origin', 'main'], { env: { AIPEX_PUSH_MAX_COMMITS: '3' } }).status, 0); // init + 2 = 3
});

test('D4: AIPEx trailers never reach a remote that is not declared private (end to end, the QA case)', () => {
  const policy = (extra = {}) => ({ pushPolicy: { enabled: true, remotes: { origin: 'private', public: 'public' } }, trailers: { enabled: true, ...extra } });
  const w = world({ policy: policy() });
  assert.equal(w.enable().status, 0);
  addRemote(w, 'public');
  const r = w.commit('x.txt', 'x\n', 'msg', { env: TENV });
  assert.equal(r.status, 0, r.stderr);
  assert.match(w.git('log', '-1', '--format=%B').stdout, /^AIPEx-Task: t-123$/m);
  assert.equal(push(w, 'origin', 'main').status, 0, 'a private remote receives them');
  for (const lang of LANGS) {
    const p = w.run(['push', 'public', 'main'], { env: { AIPEX_LANG: lang } });
    assert.notEqual(p.status, 0, lang);
    const o = out(p);
    assert.match(o, /AIPEx-\*/);
    assert.ok(!/t-123|claude-code|sonnet-5|session-secret-id|s-[0-9a-f]{12}/.test(o), `value printed (${lang}): ${o}`);
    assert.match(o, /rebase -i/);
  }
  assert.ok(!/refs\/heads\/main/.test(spawnSync('git', ['ls-remote', 'public'], { cwd: w.dir, encoding: 'utf8', env: w.env }).stdout));
  const rel = w.run(['push', 'public', 'main'], { env: { AIPEX_GIT_PUSH_ANY: '1' } });
  assert.equal(rel.status, 0, out(rel));
  // trailers alone (no pushPolicy) also guard; allowPublic is the explicit opt-out
  const only = world({ policy: { trailers: { enabled: true }, pushPolicy: { enabled: false, remotes: { origin: 'private', public: 'public' } } } });
  assert.equal(only.enable().status, 0);
  addRemote(only, 'public');
  only.commit('x.txt', 'x\n', 'msg', { env: TENV });
  assert.notEqual(push(only, 'public', 'main').status, 0);
  const allow = world({ policy: { trailers: { enabled: true, allowPublic: true }, pushPolicy: { enabled: true, remotes: { origin: 'private', public: 'public' } } } });
  assert.equal(allow.enable().status, 0);
  addRemote(allow, 'public');
  allow.commit('x.txt', 'x\n', 'msg', { env: TENV });
  assert.equal(push(allow, 'public', 'main').status, 0);
});

test('D5: a repository enabled before commit-msg existed is told so by status, and the pre-commit warns once per commit', () => {
  const w = world({ policy: { trailers: { enabled: true }, pushPolicy: { enabled: false, remotes: { origin: 'private' } } } });
  assert.equal(w.enable().status, 0);
  const recFile = path.join(w.commonDir, 'aipex-hooks.json');
  const rec = JSON.parse(fs.readFileSync(recFile, 'utf8'));
  const dir = path.join(w.commonDir, 'aipex-hooks');
  delete rec.files['commit-msg'];
  fs.writeFileSync(recFile, JSON.stringify(rec));
  fs.rmSync(path.join(dir, 'commit-msg'));
  const st = w.aipex(['git', 'hooks', 'status']);
  assert.match(out(st), /commit-msg: not in the install record/);
  assert.match(out(st), /hooks enable --local/);
  for (const lang of LANGS) assert.match(out(w.aipex(['git', 'hooks', 'status'], { env: { AIPEX_LANG: lang } })), /commit-msg/);
  const js = JSON.parse(w.aipex(['git', 'hooks', 'status', '--json']).stdout);
  assert.deepEqual(js.unrecorded, ['commit-msg']);
  const r = w.commit('x.txt', 'x\n', 'msg', { env: TENV });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /trailers are on but the commit-msg hook is not installed/);
  assert.equal(w.git('log', '-1', '--format=%B').stdout.trim(), 'msg');
  // enabling again fixes both
  assert.equal(w.enable().status, 0);
  assert.ok(!/not in the install record/.test(out(w.aipex(['git', 'hooks', 'status']))));
  const r2 = w.commit('y.txt', 'y\n', 'msg2', { env: TENV });
  assert.ok(!/commit-msg hook is not installed/.test(r2.stderr));
  assert.match(w.git('log', '-1', '--format=%B').stdout, /AIPEx-Task: t-123/);
});

test('D6: a pure rename of a public file and a merge of a public branch are not blamed; an evil merge still is', () => {
  const gh = FAKE.gh();
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  w.commit('old/secret.txt', `t="${gh}"\n`);
  assert.equal(push(w, 'origin', 'main', '--no-verify').status, 0); // already on the remote
  w.git('mv', 'old/secret.txt', 'new-name.txt');
  w.git('commit', '-q', '-m', 'rename');
  const rn = push(w, 'origin', 'main');
  assert.equal(rn.status, 0, out(rn));
  // merge of the public main into a feature branch
  w.git('checkout', '-q', '-b', 'feat');
  w.commit('feat.txt', 'feature\n');
  w.git('checkout', '-q', 'main');
  w.commit('more.txt', 'more\n');
  assert.equal(push(w, 'origin', 'main').status, 0);
  w.git('checkout', '-q', 'feat');
  assert.equal(w.git('merge', '-q', '--no-ff', '-m', 'merge main', 'main').status, 0);
  const mg = push(w, 'origin', 'feat');
  assert.equal(mg.status, 0, out(mg));
  // an evil merge adds a secret that no parent has
  w.git('checkout', '-q', 'main');
  w.commit('side.txt', 'side\n');
  w.git('checkout', '-q', 'feat');
  assert.equal(w.git('merge', '-q', '--no-commit', '--no-ff', 'main').status, 0);
  w.put('evil.txt', `x="${FAKE.aws()}"\n`);
  w.git('add', '-A');
  assert.equal(w.git('commit', '-q', '-m', 'evil merge').status, 0);
  const ev = push(w, 'origin', 'feat');
  assert.notEqual(ev.status, 0);
  assert.match(out(ev), /rule=aws-access-key|rule=aws/);
  assert.ok(!out(ev).includes(FAKE.aws()));
});

test('P2: terms and text are compared in NFC, so a decomposed accent still matches', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  const nfd = 'Projeto Fênix';
  assert.equal(w.aipex(['git', 'push', 'terms', 'add', nfd]).status, 0);
  w.commit('n.md', 'o projeto fênix e secreto\n');
  const r = push(w, 'origin', 'main');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /rule=deny-term/);
  w.git('reset', '-q', '--soft', 'HEAD~1'); // keeps the policy file staged
  w.git('rm', '-q', '-f', 'n.md');
  w.commit('m.md', 'o PROJETO F\u00caNIX\n');
  assert.notEqual(push(w, 'origin', 'main').status, 0);
});

test('P3: an error half-way keeps what was already proven and blocks; with nothing proven the documented skip stays', { skip: skipWin(WHY_SH) }, () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  w.commit('first.txt', `t="${FAKE.gh()}"\n`);
  assert.equal(w.commit('second.txt', 'plain\n').status, 0);
  const second = w.sha();
  // a `git` first on PATH that fails to read the second commit, as a vanished object would (the read of what the second commit adds)
  const shim = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aipex-gp-shim-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(shim, 'git'), `#!/bin/sh\ncase " $* " in *" ${second} "*) case " $* " in *" diff-tree "*) exit 128;; esac;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const refs = [{ localRef: 'refs/heads/main', localSha: second, remoteRef: 'refs/heads/main', remoteSha: '0'.repeat(40) }];
  const oldPath = process.env.PATH;
  process.env.PATH = `${shim}${path.delimiter}${oldPath}`;
  let s;
  try { s = scanPush({ cwd: w.dir, refs, remoteName: 'origin', allow: {}, terms: [] }); } finally { process.env.PATH = oldPath; }
  assert.equal(s.error, true);
  assert.equal(s.findings.length, 1, 'the secret proven before the error is kept');
  const rr = push(w, 'origin', 'main', '--dry-run'); // the real hook path: a partial scan with a proven finding blocks
  assert.notEqual(rr.status, 0);
  const w2 = world({ policy: PUSH_ON() });
  const none = scanPush({ cwd: w2.dir, refs: [{ localRef: 'refs/heads/main', localSha: 'f'.repeat(40), remoteRef: 'refs/heads/main', remoteSha: '0'.repeat(40) }], remoteName: 'origin' });
  assert.deepEqual([none.error, none.findings.length], [true, 0]);
});

test('P4: terms status says it could not read an unreadable list (en/pt/es), not "0"', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  fs.writeFileSync(path.join(w.commonDir, 'aipex-push-policy.json'), '{bad');
  const re = { en: /Could not read the deny-term list/, pt: /Não foi possível ler a lista/, es: /No se pudo leer la lista/ };
  for (const lang of LANGS) {
    const r = w.aipex(['git', 'push', 'terms', 'status'], { env: { AIPEX_LANG: lang } });
    assert.equal(r.status, 3);
    assert.match(out(r), re[lang]);
    assert.ok(!/: 0\b/.test(out(r)));
  }
});

test('P8: a wrong pushPolicy or trailers section is named, not blamed on the branch guard', () => {
  for (const [key, body] of [['pushPolicy', { pushPolicy: { enabled: 'yes' } }], ['trailers', { trailers: { keys: ['Nope'] } }]]) {
    const w = world({ policy: body });
    assert.equal(w.enable().status, 0);
    const r = w.commit('x.txt', 'x\n');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, new RegExp(`the \`${key}\` section of git-policy.json has a wrong format`));
    assert.ok(!/branch guard applies/.test(r.stderr));
  }
});

test('every new message id exists in en, pt and es', () => {
  for (const id of ['PUSH_FINDING_TERM', 'PUSH_ALLOW_TERM', 'PUSH_TOO_MANY', 'PUSH_TRAILERS', 'PUSH_TRAILER_COMMIT', 'PUSH_TRAILERS_HOW', 'PUSH_SCAN_PARTIAL', 'TERMS_UNREADABLE', 'POLICY_BAD_KEY', 'ST_HOOK_UNRECORDED', 'TRAILER_NO_HOOK']) assert.ok(GIT_IDS.includes(id), id);
});
