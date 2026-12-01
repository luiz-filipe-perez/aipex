// Spec 035: contract check against the AIPe tree. Fixtures are fake trees in a temp folder; T1 runs on the real tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkContract, readUpstream, contract } from '../scripts/contract-check.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'scripts', 'contract-check.mjs');
const realTree = path.resolve(here, '..', '..');

function put(root, rel, body = 'x') { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); }
function fakeTree({ skills = ['make-workspace', 'tdd'] } = {}) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-'));
  for (const s of skills) put(t, `skills/${s}/SKILL.md`);
  put(t, 'aipex/skills/dispatch/SKILL.md');
  put(t, '.claude-plugin/plugin.json', JSON.stringify({ name: 'aipe' }));
  put(t, 'aipex/.claude-plugin/plugin.json', JSON.stringify({ name: 'aipex' }));
  put(t, 'bin/aipe'); put(t, 'hooks/session-start'); put(t, 'hooks/session-end');
  put(t, 'hooks/hooks.json', JSON.stringify({ hooks: {
    SessionStart: [{ hooks: [{ command: '"${CLAUDE_PLUGIN_ROOT}/hooks/session-start"' }] }],
    SessionEnd: [{ hooks: [{ command: '"${CLAUDE_PLUGIN_ROOT}/hooks/session-end"' }] }] } }));
  put(t, 'skills/make-workspace/SKILL.md', contract.aipeNames.join('\n'));
  for (const f of ['LICENSE', 'aipex/LICENSE', 'NOTICE']) put(t, f, `${contract.upstreamHolder}\nAuthor X`);
  put(t, 'aipex/package.json', JSON.stringify({ author: 'Author X' }));
  return t;
}
const ids = (r) => r.failures.map((f) => f.id);

// A skipped C7 is a diagnostic locally and a failure in CI, where aipex-ci.yml fetches the tag (QA-035 B1).
export function c7Verdict(r, ci) { return r.skipped.some((s) => s.id === 'C7') ? (ci ? 'fail' : 'diagnostic') : 'ran'; }

test('T1 the real tree passes C1 to C6 and C7 against the synced tag', (t) => {
  const { tag } = readUpstream(realTree);
  const r = checkContract(realTree, { tag });
  assert.deepEqual(r.failures, []);
  const v = c7Verdict(r, process.env.CI);
  assert.notEqual(v, 'fail', `C7 was skipped in CI (${JSON.stringify(r.skipped)}): the clone needs full history and tag ${tag}`);
  if (v === 'diagnostic') t.diagnostic(`C7 skipped, not verified: ${JSON.stringify(r.skipped)}`);
});

test('T1b c7Verdict: skipped C7 fails in CI, only warns locally', () => {
  const skipped = { skipped: [{ id: 'C7', reason: 'x' }] };
  assert.equal(c7Verdict(skipped, '1'), 'fail');
  assert.equal(c7Verdict(skipped, undefined), 'diagnostic');
  assert.equal(c7Verdict({ skipped: [] }, '1'), 'ran');
});

test('T1c C7: shallow clone is skipped, full clone without the tag fails (QA-035 N1)', () => {
  const src = fakeTree();
  put(src, 'UPSTREAM.md', '| Last synced AIPe tag | v9.9.9 |\n');
  const g = (d, ...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
  g(src, 'init', '-q'); g(src, 'add', '-A'); g(src, 'commit', '-qm', 'one'); put(src, 'y', 'y'); g(src, 'add', '-A'); g(src, 'commit', '-qm', 'two');
  const clone = (flag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-')); execFileSync('git', ['clone', '-q', flag, 'file://' + src, d], { stdio: 'ignore' }); return d; };
  const shallow = checkContract(clone('--depth=1'), { tag: 'v9.9.9' });
  assert.deepEqual(shallow.skipped.map((s) => s.id), ['C7']);
  assert.equal(c7Verdict(shallow, '1'), 'fail');
  assert.deepEqual(ids(checkContract(clone('--no-tags'), { tag: 'v9.9.9' })), ['C7']);
});

test('fake tree is clean', () => assert.equal(checkContract(fakeTree()).ok, true));

test('T2 A6: upstream skill renamed to an AIPEx name fails C1 naming it', () => {
  const t = fakeTree({ skills: ['make-workspace', 'dispatch'] });
  const r = checkContract(t);
  assert.deepEqual(ids(r), ['C1']);
  assert.match(r.failures[0].found, /"dispatch"/);
});

test('T3 plugin renamed to aipex fails C2', () => {
  const t = fakeTree(); put(t, '.claude-plugin/plugin.json', JSON.stringify({ name: 'aipex' }));
  assert.deepEqual(ids(checkContract(t)), ['C2']);
});

test('T3b plugin name equal to the AIPEx plugin name fails C2, read from the tree', () => {
  const t = fakeTree(); put(t, 'aipex/.claude-plugin/plugin.json', JSON.stringify({ name: 'aipe' }));
  assert.deepEqual(ids(checkContract(t)), ['C2']);
});

test('C1 without aipex/skills fails instead of passing silently (QA-035 N3)', () => {
  const t = fakeTree(); fs.rmSync(path.join(t, 'aipex/skills'), { recursive: true });
  assert.deepEqual(ids(checkContract(t)), ['C1']);
});

test('C6 NOTICE and aipex/LICENSE must name both holders (QA-035 B2)', () => {
  let t = fakeTree(); put(t, 'NOTICE', '');
  let r = checkContract(t);
  assert.deepEqual(ids(r), ['C6', 'C6']);
  assert.match(r.failures[0].expected, /NOTICE names blpsoares/);
  assert.match(r.failures[1].expected, /NOTICE names Author X/);
  t = fakeTree(); put(t, 'aipex/LICENSE', 'Author X');
  assert.deepEqual(ids(checkContract(t)), ['C6']);
});

test('T4 missing binary, renamed hook, hooks.json without SessionEnd', () => {
  let t = fakeTree(); fs.rmSync(path.join(t, 'bin/aipe'));
  assert.deepEqual(ids(checkContract(t)), ['C3']);
  t = fakeTree(); fs.renameSync(path.join(t, 'hooks/session-end'), path.join(t, 'hooks/session-stop'));
  assert.ok(ids(checkContract(t)).includes('C4'));
  t = fakeTree(); put(t, 'hooks/hooks.json', JSON.stringify({ hooks: { SessionStart: [{ command: 'hooks/session-start' }] } }));
  assert.deepEqual(ids(checkContract(t)), ['C4']);
});

test('T5 personas.yaml no longer mentioned fails C5 naming it', () => {
  const t = fakeTree(); put(t, 'skills/make-workspace/SKILL.md', contract.aipeNames.filter((n) => n !== 'personas.yaml').join('\n'));
  const r = checkContract(t);
  assert.deepEqual(ids(r), ['C5']);
  assert.match(r.failures[0].expected, /personas\.yaml/);
});

test('T6 every failure is reported', () => {
  const t = fakeTree({ skills: ['make-workspace', 'dispatch'] });
  fs.rmSync(path.join(t, 'bin/aipe')); fs.rmSync(path.join(t, 'NOTICE'));
  assert.deepEqual(ids(checkContract(t)), ['C1', 'C3', 'C6']);
});

test('T7 C7 with a throwaway git repo', () => {
  const t = fakeTree();
  put(t, 'UPSTREAM.md', '| Last synced AIPe tag | v9.9.9 |\n\n## Edits to upstream files (029 §3.3)\n\n| File | Change | Why |\n|---|---|---|\n| `bunfig.toml` | a | b |\n');
  put(t, 'bunfig.toml', 'a'); put(t, 'src/a.ts', 'a');
  const g = (...a) => execFileSync('git', ['-C', t, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
  g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'base'); g('tag', 'v9.9.9');
  const tag = readUpstream(t).tag;
  assert.equal(tag, 'v9.9.9');
  assert.deepEqual(checkContract(t, { tag }).skipped, []);
  put(t, 'bunfig.toml', 'b'); put(t, 'aipex/x.mjs', 'b');
  assert.equal(checkContract(t, { tag }).ok, true);
  put(t, 'src/a.ts', 'b');
  const r = checkContract(t, { tag });
  assert.deepEqual(ids(r), ['C7']);
  assert.match(r.failures[0].found, /src\/a\.ts/);
  assert.deepEqual(checkContract(t).skipped, [{ id: 'C7', reason: 'no tag given' }]);
});

function snapshot(root) { const o = {}; (function w(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); e.isDirectory() ? w(f) : (o[f] = fs.readFileSync(f, 'utf8')); } })(root); return o; }

test('T8 unreadable tree exits 3, --json is one envelope, nothing is written', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-'));
  const r = spawnSync('node', [script, '--tree', empty, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 3);
  assert.equal(JSON.parse(r.stdout).command, 'contract-check');
  const t = fakeTree(); const before = snapshot(t);
  const ok = spawnSync('node', [script, '--tree', t, '--json'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(ok.stdout).ok, true);
  assert.deepEqual(snapshot(t), before);
  assert.equal(spawnSync('node', [script, '--bogus'], { encoding: 'utf8' }).status, 2);
  fs.rmSync(path.join(t, 'bin/aipe'));
  assert.equal(spawnSync('node', [script, '--tree', t], { encoding: 'utf8' }).status, 4);
});

test('T9 contract.json and the spec table list the same ids', () => {
  const spec = fs.readFileSync(path.join(here, '..', 'specs', '035-contract-check.md'), 'utf8');
  const inSpec = [...spec.matchAll(/^\| (C\d+) \|/gm)].map((m) => m[1]);
  assert.deepEqual(contract.facts.map((f) => f.id), inSpec);
});
