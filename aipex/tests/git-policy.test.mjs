// Spec 047 §5: pre-push scan of the outgoing commits (secrets, deny terms), remote classification, allowlist, local bypass record, three languages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { classifyRemote, decidePush, loadGitPolicy, renderPush } from '../scripts/lib/git-policy.mjs';
import { scanLine, addedLines, globToRe, fingerprint } from '../scripts/lib/git-push.mjs';
import { GIT_IDS } from '../scripts/lib/git-i18n.mjs';
import { world, PUSH_ON, FAKE } from './_git-world.mjs';

const out = (r) => `${r.stdout}${r.stderr}`;
const push = (w, ...a) => w.run(['push', ...a]);
const fpOf = (r) => /fp=([0-9a-f]{12})/.exec(out(r))[1];

test('remote classification: declared name or url, else unknown; no network', () => {
  const remotes = { origin: 'public', 'https://example.invalid/team/repo': 'private' };
  assert.equal(classifyRemote(remotes, 'origin', 'x'), 'public');
  assert.equal(classifyRemote(remotes, 'other', 'https://example.invalid/team/repo.git'), 'private');
  assert.equal(classifyRemote(remotes, 'other', 'https://example.invalid/team/repo/'), 'private');
  assert.equal(classifyRemote(remotes, 'other', 'https://example.invalid/team/zzz'), 'unknown');
  assert.equal(classifyRemote(undefined, 'origin', 'x'), 'unknown');
  assert.equal(classifyRemote({}, 'constructor', 'x'), 'unknown');
});

test('scan rules: secrets by id, placeholders ignored, deny term case-insensitive; the value is never part of a decision output', () => {
  const gh = FAKE.gh();
  const hits = scanLine(`token_x="${gh}" and ${FAKE.term.toUpperCase()}`, [FAKE.term]);
  assert.deepEqual(hits.map((h) => h.rule).sort(), ['deny-term', 'github-token', 'secret-assign'].sort());
  assert.deepEqual(scanLine('password=<your-password-here>'), []);
  assert.deepEqual(scanLine('api_key=${API_KEY_VALUE}'), []);
  assert.deepEqual(scanLine('contact someone@example.invalid'), []);
  const d = decidePush({ loaded: { state: 'ok', file: '/x/git-policy.json', policy: { push: { enabled: true, remotes: {}, allow: {} }, trailers: { enabled: false } } }, findings: [{ commit: 'abc12345', file: 'f.js', line: 3, rule: 'github-token', fp: fingerprint('github-token', gh) }], env: {} });
  assert.equal(d.code, 1);
  for (const l of ['en', 'pt', 'es']) { const text = renderPush(d, { AIPEX_LANG: l }); assert.ok(!text.includes(gh)); assert.match(text, /abc12345 f\.js:3/); }
});

test('addedLines reads only added lines with their new line numbers', () => {
  const diff = ['diff --git a/f b/f', 'index 1..2 100644', '--- a/f', '+++ b/f', '@@ -1,0 +2,2 @@', '+one', '+++ two', '@@ -9 +11 @@', '-gone', '+three', 'diff --git a/g b/g', '--- a/g', '+++ /dev/null', '@@ -1 +0,0 @@', '-x', ''].join('\n');
  assert.deepEqual([...addedLines(diff)], [{ file: 'f', line: 2, text: 'one' }, { file: 'f', line: 3, text: '++ two' }, { file: 'f', line: 11, text: 'three' }]);
  assert.ok(globToRe('docs/**/*.md').test('docs/a/b/c.md') && !globToRe('docs/*.md').test('docs/a/c.md') && globToRe('*.md').test('r.md'));
});

test('default off: no policy, or pushPolicy not enabled, pushes a secret as before (the F6 behaviour)', () => {
  for (const policy of [undefined, { pushPolicy: { enabled: false, remotes: { origin: 'public' } } }]) {
    const w = world({ policy });
    assert.equal(w.enable().status, 0);
    w.commit('s.txt', `k=${FAKE.gh()}\n`);
    const r = push(w, 'origin', 'main');
    assert.equal(r.status, 0, out(r));
    assert.match(w.remoteRefs(), /refs\/heads\/main/);
  }
});

test('a secret in the outgoing range blocks the push, the output has commit/file/line/rule/fp and never the value; nothing is changed', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  const gh = FAKE.gh();
  w.commit('src/cfg.js', `const a = 1;\nconst t = "${gh}";\n`);
  const head = w.sha();
  const before = w.git('for-each-ref').stdout + fs.readdirSync(w.commonDir).sort().join();
  const r = push(w, 'origin', 'main');
  assert.notEqual(r.status, 0);
  const o = out(r);
  assert.ok(!o.includes(gh) && !o.includes(gh.slice(4)), 'value must not be printed');
  assert.ok(o.includes(`${head.slice(0, 8)} src/cfg.js:2  rule=github-token  fp=`), o);
  assert.match(o, /Nothing was pushed and nothing was changed/);
  assert.equal(w.remoteRefs(), '', 'remote untouched');
  assert.equal(w.git('for-each-ref').stdout + fs.readdirSync(w.commonDir).sort().join(), before, 'local refs and git dir untouched');
  assert.ok(!fs.existsSync(path.join(w.commonDir, 'aipex-push-bypass.log')));
});

test('deny terms live in the git dir, never in a versioned file; found without printing the term', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  let r = w.aipex(['git', 'push', 'terms', 'add', FAKE.term]);
  assert.equal(r.status, 0, out(r));
  assert.ok(!out(r).includes(FAKE.term));
  assert.ok(fs.readFileSync(path.join(w.commonDir, 'aipex-push-policy.json'), 'utf8').includes(FAKE.term));
  assert.equal(w.git('status', '--porcelain', '--ignored').stdout.includes('aipex-push-policy'), false);
  assert.equal(w.git('ls-files').stdout.includes('aipex-push-policy'), false);
  assert.match(w.aipex(['git', 'push', 'terms', 'status']).stdout, /: 1 /);
  w.commit('notes.md', `we work with ${FAKE.term.toUpperCase()} now\n`);
  r = push(w, 'origin', 'main');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /notes\.md:1 {2}rule=deny-term/);
  assert.ok(!out(r).toLowerCase().includes(FAKE.term));
  // a term list inside the tracked policy file is refused, and never read
  const t = world({ policy: PUSH_ON({ denyTerms: [FAKE.term] }) });
  assert.equal(t.enable().status, 0);
  t.commit('x.txt', 'clean\n');
  r = push(t, 'origin', 'main');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /lists denyTerms/);
  assert.ok(!out(r).includes(FAKE.term));
  // an unreadable list fails closed
  fs.writeFileSync(path.join(w.commonDir, 'aipex-push-policy.json'), '{not json');
  r = push(w, 'origin', 'main');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /deny-term list in the git dir cannot be read/);
  assert.equal(w.aipex(['git', 'push', 'terms', 'clear']).status, 0);
});

test('allowlist by path (glob) and by fingerprint', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  w.commit('fixtures/k.txt', `${FAKE.gh()}\n`);
  w.commit('app.js', `x = "${FAKE.aws()}"\n`);
  let r = push(w, 'origin', 'main');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /fixtures\/k\.txt:1/); assert.match(out(r), /app\.js:1/);
  const aws = /app\.js:1 {2}rule=aws-key {2}fp=([0-9a-f]{12})/.exec(out(r))[1];
  w.writePolicy(PUSH_ON({ allow: { paths: ['fixtures/**'] } }));
  r = push(w, 'origin', 'main');
  assert.notEqual(r.status, 0);
  assert.ok(!/fixtures\/k\.txt/.test(out(r)) && /app\.js:1/.test(out(r)));
  w.writePolicy(PUSH_ON({ allow: { paths: ['fixtures/**'], fingerprints: [aws] } }));
  r = push(w, 'origin', 'main');
  assert.equal(r.status, 0, out(r));
  assert.match(w.remoteRefs(), /refs\/heads\/main/);
  w.writePolicy(PUSH_ON({ allow: { fingerprints: ['XYZ'] } })); // wrong shape: the policy cannot be trusted, so it blocks
  assert.equal(loadGitPolicy(w.dir).state, 'bad');
});

test('outgoing range: new ref, existing ref, force-push, several refs', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  assert.equal(push(w, 'origin', 'main').status, 0);
  // existing ref: only the new commit is judged
  w.commit('ok.txt', 'fine\n');
  assert.equal(push(w, 'origin', 'main').status, 0);
  // new ref: the whole new history counts, including a secret in its middle commit
  w.git('checkout', '-q', '-b', 'feat');
  w.commit('mid.txt', `${FAKE.gh()}\n`, 'mid');
  w.commit('late.txt', 'fine\n', 'late');
  let r = push(w, 'origin', 'feat');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /mid\.txt:1/);
  // the secret commit leaves via the override, then a later clean push is not blamed for it
  r = w.run(['push', 'origin', 'feat'], { env: { AIPEX_GIT_PUSH_ANY: '1' } });
  assert.equal(r.status, 0, out(r));
  w.commit('more.txt', 'fine\n', 'more');
  assert.equal(push(w, 'origin', 'feat').status, 0);
  // force-push: rewritten history with a secret is judged against the old tip
  w.git('reset', '-q', '--hard', 'HEAD~2');
  w.commit('f.txt', `${FAKE.aws()}\n`, 'forced');
  r = push(w, '--force', 'origin', 'feat');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /f\.txt:1/); assert.ok(!/mid\.txt/.test(out(r)));
  // several refs in one push: one bad, one clean, the bad one is named and the whole push is refused
  w.git('checkout', '-q', 'main');
  w.git('checkout', '-q', '-b', 'clean'); w.commit('c.txt', 'fine\n', 'cl');
  r = push(w, 'origin', 'clean', 'feat', '--force');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /f\.txt:1/); assert.ok(!/c\.txt/.test(out(r)));
  assert.ok(!/refs\/heads\/clean/.test(w.remoteRefs()));
});

test('remote classes: private is not scanned, public and unknown are', () => {
  const w = world({ policy: PUSH_ON({ remotes: { origin: 'private' } }) });
  assert.equal(w.enable().status, 0);
  w.commit('s.txt', `${FAKE.gh()}\n`);
  assert.equal(push(w, 'origin', 'main').status, 0);
  const u = world({ policy: { pushPolicy: { enabled: true } } }); // origin not declared: unknown counts as public
  assert.equal(u.enable().status, 0);
  u.commit('s.txt', `${FAKE.gh()}\n`);
  assert.notEqual(push(u, 'origin', 'main').status, 0);
});

test('override releases one push and records, in the git dir, only when, which ref and which rule ids', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  const gh = FAKE.gh();
  w.commit('s.txt', `${gh}\n`);
  const r = w.run(['push', 'origin', 'main'], { env: { AIPEX_GIT_PUSH_ANY: '1' } });
  assert.equal(r.status, 0, out(r));
  assert.match(out(r), /AIPEX_GIT_PUSH_ANY is set/);
  const log = fs.readFileSync(path.join(w.commonDir, 'aipex-push-bypass.log'), 'utf8');
  const rec = JSON.parse(log.trim());
  assert.deepEqual(rec.refs, ['refs/heads/main']); assert.deepEqual(rec.rules, ['github-token']); assert.equal(rec.count, 1);
  assert.ok(!log.includes(gh) && !log.includes(w.bare) && !/"fp"|"file"/.test(log));
  assert.ok(Number.isFinite(Date.parse(rec.at)));
  assert.ok(!out(w.git('status', '--porcelain')).includes('bypass'));
});

test('three languages: the block text is localized and never carries the value', () => {
  for (const [lang, re] of [['pt', /BLOQUEADO \(push\).*Nada foi enviado/s], ['es', /BLOQUEADO \(push\).*No se envió nada/s], ['en', /BLOCKED \(push\).*Nothing was pushed/s]]) {
    const w = world({ policy: PUSH_ON(), lang });
    assert.equal(w.enable().status, 0);
    const gh = FAKE.gh();
    w.commit('s.txt', `${gh}\n`);
    const r = push(w, 'origin', 'main');
    assert.notEqual(r.status, 0);
    assert.match(out(r), re);
    assert.ok(!out(r).includes(gh));
  }
  for (const id of GIT_IDS.filter((i) => /^(PUSH_|TRAILER_|TERMS_)/.test(i))) assert.ok(id.length);
});

test('the findings list is capped and says how many more', () => {
  const w = world({ policy: PUSH_ON() });
  assert.equal(w.enable().status, 0);
  w.commit('many.txt', Array.from({ length: 30 }, (_, i) => `k${i}="${FAKE.gh().slice(0, 30)}${String.fromCharCode(97 + (i % 26))}${i}xyz"`).join('\n'));
  const r = push(w, 'origin', 'main');
  assert.notEqual(r.status, 0);
  assert.match(out(r), /\.\.\. and \d+ more/);
});
