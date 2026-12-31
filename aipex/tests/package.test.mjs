// Spec 032: `aipex package gemini|cursor|copilot|all`. Invented fixtures; temp dirs only; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseFrontMatter, filterFrontMatter, quoteFrontMatterValues, geminiManifest, pluginManifest, versionProblems, unsafePath, privacyFindings,
  compatNote, checkPackageFiles, GEMINI_FIELDS, PLUGIN_FIELDS,
} from '../scripts/lib/package-core.mjs';
import { cli, checkGemini, checkPackage } from '../scripts/package.mjs';
import { packageMessage, PACKAGE_CODES } from '../scripts/lib/package-i18n.mjs';
import { skipWin } from './_platform.mjs';
const WHY_SH = 'the fake CLI is a POSIX sh script; Windows cannot run it, so this path is not exercised there';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (p = 'aipex-pkg-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const w = (root, rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

const crcOf = (b) => { let c = 0xffffffff; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data = Buffer.alloc(0), { crc } = {}) => { const h = Buffer.alloc(4); h.writeUInt32BE(data.length); const t = Buffer.concat([Buffer.from(type, 'latin1'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc ?? crcOf(t)); return Buffer.concat([h, t, c]); };
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const pngWith = (...extra) => Buffer.concat([SIG, chunk('IHDR', Buffer.alloc(13)), ...extra, chunk('IDAT'), chunk('IEND')]);
const PNG = pngWith();

/** A small invented source tree in the current (pre-fork) layout. */
function fixture({ version = '1.2.3', pkgVersion = version } = {}) {
  const d = tmp('aipex-src-');
  w(d, '.claude-plugin/plugin.json', JSON.stringify({ name: 'demo-addon', version, description: 'Demo add-on.', author: { name: 'Ada Example' }, license: 'MIT', repository: 'https://example.invalid/ada/demo' }));
  w(d, 'package.json', JSON.stringify({ name: 'demo-addon', version: pkgVersion }));
  w(d, 'skills/alpha/SKILL.md', '---\nname: alpha\ndescription: Alpha skill.\neffort: low\n---\nBody A.\n');
  w(d, 'agents/scout.md', '---\nname: scout\ndescription: Looks around.\ntools: Read, Grep\nmodel: haiku\neffort: low\n---\nScout body.\n');
  w(d, 'templates/AGENTS.fragment.md', '## Demo\n\nRuntime at {{RUNTIME}}.\n- rule one\n');
  w(d, 'method/README.md', '# Methods\n');
  w(d, 'schemas/x.json', '{}\n');
  w(d, 'scripts/role.mjs', 'export const x = 1;\n');
  w(d, 'bin/demo-role', '#!/usr/bin/env node\n');
  return d;
}
const run = (argv, env = {}) => {
  const out = []; const err = [];
  const code = cli(argv, { log: (s) => out.push(s), err: (s) => err.push(s), env: { AIPEX_LANG: 'en', ...env } });
  return { code, out: out.join('\n'), err: err.join('\n') };
};
const tree = (dir) => {
  const o = {};
  const walk = (d) => { for (const n of fs.readdirSync(d).sort()) { const f = path.join(d, n); fs.statSync(f).isDirectory() ? walk(f) : (o[path.relative(dir, f).split(path.sep).join('/')] = fs.readFileSync(f, 'utf8')); } };
  walk(dir); return o;
};

test('core: front matter filtering keeps only allowed fields, body untouched', () => {
  const t = '---\nname: a\ndescription: d\neffort: low\nmodel: haiku\n---\nbody\n';
  assert.deepEqual(parseFrontMatter(t).keys, ['name', 'description', 'effort', 'model']);
  assert.equal(filterFrontMatter(t, ['name', 'description']), '---\nname: a\ndescription: d\n---\nbody\n');
  assert.equal(filterFrontMatter('no front matter\n', ['name']), 'no front matter\n');
});

test('core: values YAML cannot parse unquoted are re-emitted as JSON strings', () => {
  const t = '---\nname: a\ndescription: Read-only. No model: the dispatch picks it # now\n---\nbody: x\n';
  assert.equal(quoteFrontMatterValues(t), '---\nname: "a"\ndescription: "Read-only. No model: the dispatch picks it # now"\n---\nbody: x\n');
  assert.equal(quoteFrontMatterValues('---\nname: a\ndescription: plain words\n---\n'), '---\nname: "a"\ndescription: "plain words"\n---\n');
});

test('core: manifest takes name and version from the source, states nothing else', () => {
  const m = geminiManifest({ name: 'x', version: '1.0.0', description: 'D' }, 'AIPe compat: none (pre-fork)');
  assert.deepEqual(Object.keys(m).sort(), ['contextFileName', 'description', 'name', 'version']);
  assert.equal(m.version, '1.0.0'); assert.equal(m.contextFileName, 'GEMINI.md');
  assert.match(m.description, /AIPe compat: none \(pre-fork\)/);
});

test('core: version problems name the field (P2)', () => {
  assert.deepEqual(versionProblems({ plugin: '1.0.0', pkg: '1.0.0', manifest: '1.0.0' }), []);
  assert.deepEqual(versionProblems({ plugin: '1.0.0', pkg: '1.0.1', manifest: '1.0.0' }).map((p) => p.field), ['package.json version']);
  assert.deepEqual(versionProblems({ plugin: '1.0.0', pkg: '1.0.0', manifest: '2.0.0' }).map((p) => p.field), ['manifest version']);
  assert.ok(versionProblems({ plugin: undefined, pkg: '1.0.0' }).length > 0);
});

test('core: unsafe paths (P4)', () => {
  for (const p of ['../x', 'a/../../x', '/etc/passwd', 'C:\\x', '']) assert.equal(unsafePath(p), true, p);
  for (const p of ['GEMINI.md', 'agents/a.md', 'a/b/c.json']) assert.equal(unsafePath(p), false, p);
});

test('core: compat note is two-phase (3.6)', () => {
  assert.equal(compatNote(null, { postFork: false }).note, 'AIPe compat: none (pre-fork)');
  assert.equal(compatNote(null, { postFork: true }).error, true);
  assert.equal(compatNote('x\nAIPEx 0.1.0 tested against AIPe 2.4.1\n', { postFork: true }).note, 'AIPe compat: 2.4.1');
  assert.equal(compatNote('nothing here', { postFork: true }).error, true);
});

test('core: privacy search flags paths, emails, deny terms; allows only the two named fields (P6)', () => {
  const meta = { author: 'Ada Example', repository: 'https://example.invalid/ada/demo' };
  const clean = { 'a.md': 'plain text', 'm.json': JSON.stringify({ author: { name: 'Ada Example' }, repository: meta.repository }) };
  assert.deepEqual(privacyFindings(clean, meta), []);
  const bad = privacyFindings({ 'a.md': 'see /home/someone/x', 'b.md': 'mail me a@b.example', 'c.md': 'C:\\Users\\x', 'd.md': 'Ada Example wrote this', 'e.md': 'ACME-Corp', 'f.md': 'https://example.invalid/ada/demo' }, { ...meta, deny: ['acme-corp'] });
  assert.deepEqual(bad.map((b) => b.file).sort(), ['a.md', 'b.md', 'c.md', 'd.md', 'e.md', 'f.md']);
});

test('i18n: every code has en and pt with no literal placeholder', () => {
  assert.ok(PACKAGE_CODES.length >= 8);
  for (const c of PACKAGE_CODES) {
    const m = packageMessage(c, {});
    for (const l of ['message_en', 'message_pt']) { assert.ok(m[l], `${c} ${l}`); assert.doesNotMatch(m[l], /\{\w+\}/, `${c} ${l}`); }
  }
});

test('build: writes dist/gemini from the sources, filters front matter, renders the block (P1)', () => {
  const src = fixture(); const out = tmp();
  const r = run(['package', 'gemini', '--source', src, '--out', out]);
  assert.equal(r.code, 0, r.err + r.out);
  const g = path.join(out, 'gemini');
  const man = JSON.parse(fs.readFileSync(path.join(g, 'gemini-extension.json'), 'utf8'));
  assert.equal(man.name, 'demo-addon'); assert.equal(man.version, '1.2.3'); assert.equal(man.contextFileName, 'GEMINI.md');
  const ctx = fs.readFileSync(path.join(g, 'GEMINI.md'), 'utf8');
  assert.match(ctx, /## Demo/); assert.doesNotMatch(ctx, /\{\{RUNTIME\}\}/);
  assert.equal(fs.readFileSync(path.join(g, 'agents/scout.md'), 'utf8'), '---\nname: "scout"\ndescription: "Looks around."\n---\nScout body.\n');
  assert.equal(fs.readFileSync(path.join(g, 'skills/alpha/SKILL.md'), 'utf8'), '---\nname: "alpha"\ndescription: "Alpha skill."\n---\nBody A.\n');
  for (const f of ['scripts/role.mjs', 'bin/demo-role', 'method/README.md', 'schemas/x.json']) assert.ok(fs.existsSync(path.join(g, f)), f);
  assert.ok(!fs.existsSync(path.join(g, '.claude-plugin')));
  assert.deepEqual(checkGemini(g, { name: 'demo-addon', version: '1.2.3' }), []);
});

test('build: second run is byte-identical and `all` builds all channels with an adapter (P1)', () => {
  const src = fixture(); const a = tmp(); const b = tmp();
  assert.equal(run(['package', 'all', '--source', src, '--out', a]).code, 0);
  assert.equal(run(['package', 'all', '--source', src, '--out', b]).code, 0);
  assert.deepEqual(tree(a), tree(b));
  assert.deepEqual(fs.readdirSync(a).sort(), ['copilot', 'cursor', 'gemini']);
  const mt = fs.statSync(path.join(a, 'gemini/GEMINI.md')).mtimeMs;
  assert.equal(mt, fs.statSync(path.join(b, 'gemini/GEMINI.md')).mtimeMs);
});

test('build: rebuilding replaces the previous package (no stale files)', () => {
  const src = fixture(); const out = tmp();
  w(src, 'agents/keep.md', '---\nname: keep\ndescription: Stays.\n---\nk\n');
  run(['package', 'gemini', '--source', src, '--out', out]);
  fs.rmSync(path.join(src, 'agents/scout.md'));
  run(['package', 'gemini', '--source', src, '--out', out]);
  assert.ok(!fs.existsSync(path.join(out, 'gemini/agents/scout.md')));
});

test('cursor: builds .cursor-plugin/plugin.json, rules/aipex.mdc, icon, filtered agents and skills', () => {
  const src = fixture();
  fs.mkdirSync(path.join(src, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(src, 'assets/icon.png'), PNG);
  const out = tmp();
  const r = run(['package', 'cursor', '--source', src, '--out', out]);
  assert.equal(r.code, 0, r.err + r.out);
  const c = path.join(out, 'cursor');
  const man = JSON.parse(fs.readFileSync(path.join(c, '.cursor-plugin/plugin.json'), 'utf8'));
  assert.equal(man.name, 'demo-addon'); assert.equal(man.version, '1.2.3');
  assert.equal(man.author, 'Ada Example'); assert.equal(man.license, 'MIT');
  assert.equal(man.repository, 'https://example.invalid/ada/demo');
  assert.equal(man.logo, 'assets/icon.png');
  assert.ok(fs.existsSync(path.join(c, 'assets/icon.png')));
  const rule = fs.readFileSync(path.join(c, 'rules/aipex.mdc'), 'utf8');
  assert.match(rule, /alwaysApply: false/); assert.match(rule, /## Demo/); assert.doesNotMatch(rule, /\{\{RUNTIME\}\}/);
  assert.equal(fs.readFileSync(path.join(c, 'agents/scout.md'), 'utf8'), '---\nname: "scout"\ndescription: "Looks around."\n---\nScout body.\n');
  assert.equal(fs.readFileSync(path.join(c, 'skills/alpha/SKILL.md'), 'utf8'), '---\nname: "alpha"\ndescription: "Alpha skill."\n---\nBody A.\n');
  assert.deepEqual(checkPackage('cursor', c, { name: 'demo-addon', version: '1.2.3' }), []);
  // mutating logo to missing file or path escape fails checkPackage
  const bad = tmp(); fs.cpSync(c, bad, { recursive: true });
  fs.rmSync(path.join(bad, 'assets/icon.png'));
  assert.ok(checkPackage('cursor', bad, { name: 'demo-addon', version: '1.2.3' }).some((p) => p.code === 'PKG_MISSING_FILE'));
});

test('copilot: builds plugin.json, copilot-instructions.md, .agent.md roles without Claude model/effort', () => {
  const src = fixture(); const out = tmp();
  const r = run(['package', 'copilot', '--source', src, '--out', out]);
  assert.equal(r.code, 0, r.err + r.out);
  const cp = path.join(out, 'copilot');
  const man = JSON.parse(fs.readFileSync(path.join(cp, 'plugin.json'), 'utf8'));
  assert.equal(man.name, 'demo-addon'); assert.equal(man.version, '1.2.3');
  assert.equal(man.logo, undefined);
  const inst = fs.readFileSync(path.join(cp, 'copilot-instructions.md'), 'utf8');
  assert.match(inst, /## Demo/); assert.doesNotMatch(inst, /\{\{RUNTIME\}\}/);
  assert.ok(!fs.existsSync(path.join(cp, 'agents/scout.md')));
  assert.equal(fs.readFileSync(path.join(cp, 'agents/scout.agent.md'), 'utf8'), '---\nname: "scout"\ndescription: "Looks around."\n---\nScout body.\n');
  assert.deepEqual(checkPackage('copilot', cp, { name: 'demo-addon', version: '1.2.3' }), []);
  assert.equal(checkPackageFiles('unknown', { files: {} }, { name: 'demo-addon', version: '1.2.3' })[0].code, 'PKG_ADAPTER_MISSING');
});

test('usage: unknown channel or none exits 2', () => {
  assert.equal(run(['package']).code, 2);
  assert.equal(run(['package', 'nope']).code, 2);
  assert.equal(run(['package', 'gemini', '--bogus']).code, 2);
});

test('version gate: plugin.json vs package.json mismatch exits 3 and names the field (P2)', () => {
  const src = fixture({ version: '1.2.3', pkgVersion: '1.2.4' }); const out = tmp();
  const r = run(['package', 'gemini', '--source', src, '--out', out]);
  assert.equal(r.code, 3); assert.match(r.err, /package\.json version/);
  assert.deepEqual(fs.readdirSync(out), []);
});

test('upstream gate: pre-fork note, post-fork requires UPSTREAM.md (3.6)', () => {
  const src = fixture(); const out = tmp();
  assert.equal(run(['package', 'gemini', '--source', src, '--out', out]).code, 0);
  assert.match(JSON.parse(fs.readFileSync(path.join(out, 'gemini/gemini-extension.json'), 'utf8')).description, /AIPe compat: none \(pre-fork\)/);
  assert.equal(run(['package', 'gemini', '--source', src, '--out', out, '--post-fork']).code, 3);
  const up = path.join(tmp(), 'UPSTREAM.md'); fs.writeFileSync(up, 'AIPEx 1.2.3 tested against AIPe 9.8.7\n');
  const r = run(['package', 'gemini', '--source', src, '--out', out, '--post-fork', '--upstream', up]);
  assert.equal(r.code, 0, r.err);
  assert.match(JSON.parse(fs.readFileSync(path.join(out, 'gemini/gemini-extension.json'), 'utf8')).description, /AIPe compat: 9\.8\.7/);
});

test('source root is configurable by flag and by AIPEX_PACKAGE_SOURCE; fork layout aipex/ works', () => {
  const root = tmp('aipex-pkg-'); const src = fixture();
  fs.cpSync(src, path.join(root, 'aipex'), { recursive: true });
  const o1 = tmp(); const o2 = tmp();
  assert.equal(run(['package', 'gemini', '--source', path.join(root, 'aipex'), '--out', o1]).code, 0);
  assert.equal(run(['package', 'gemini', '--out', o2], { AIPEX_PACKAGE_SOURCE: path.join(root, 'aipex') }).code, 0);
  assert.deepEqual(tree(o1), tree(o2));
  assert.equal(run(['package', 'gemini', '--source', path.join(root, 'missing'), '--out', tmp()]).code, 3);
});

test('--check builds into a temp dir, leaves nothing, reports problems (P3, P4)', () => {
  const src = fixture(); const out = tmp();
  const r = run(['package', 'gemini', '--check', '--source', src, '--out', out]);
  assert.equal(r.code, 0, r.err); assert.deepEqual(fs.readdirSync(out), []);
  // a skill named like an AIPe skill collides (K7, P3)
  const r2 = run(['package', 'gemini', '--check', '--source', src, '--out', out, '--aipe-skills', 'alpha,beta']);
  assert.equal(r2.code, 3); assert.match(r2.err, /alpha/);
});

test('checkGemini mutations on a built package (P3, P4, K7, size)', () => {
  const src = fixture(); const out = tmp(); run(['package', 'gemini', '--source', src, '--out', out]);
  const g = path.join(out, 'gemini'); const meta = { name: 'demo-addon', version: '1.2.3' };
  const mutate = (fn) => { const c = tmp(); fs.cpSync(g, c, { recursive: true }); fn(c); return checkGemini(c, meta).map((p) => p.code); };
  assert.deepEqual(mutate(() => {}), []);
  assert.ok(mutate((c) => fs.rmSync(path.join(c, 'GEMINI.md'))).includes('PKG_MISSING_FILE')); // manifest names a missing file
  assert.ok(mutate((c) => w(c, 'agents/scout.md', '---\nname: scout\ndescription: d\neffort: low\n---\nb\n')).includes('PKG_FRONTMATTER'));
  assert.ok(mutate((c) => w(c, 'skills/alpha/SKILL.md', '---\nname: alpha\n---\nb\n')).includes('PKG_FRONTMATTER')); // description missing
  assert.ok(mutate((c) => w(c, 'agents/scout.md', '---\nname: scout\ndescription: No model: x\n---\nb\n')).includes('PKG_FRONTMATTER')); // YAML-unsafe
  const m = (c, o) => w(c, 'gemini-extension.json', JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(g, 'gemini-extension.json'), 'utf8')), ...o }));
  assert.ok(mutate((c) => m(c, { contextFileName: '../GEMINI.md' })).includes('PKG_PATH_ESCAPE'));
  assert.ok(mutate((c) => m(c, { version: '9.9.9' })).includes('PKG_VERSION'));
  assert.ok(mutate((c) => m(c, { author: { name: 'x' } })).includes('PKG_MANIFEST'));
  assert.ok(mutate((c) => w(c, 'gemini-extension.json', '{nope')).includes('PKG_MANIFEST'));
  assert.ok(mutate((c) => fs.writeFileSync(path.join(c, 'blob.bin'), Buffer.alloc(2.1 * 1024 * 1024))).includes('PKG_SIZE'));
  assert.ok(mutate((c) => fs.writeFileSync(path.join(c, 'x.png'), Buffer.from([0x89, 0x50, 0, 1, 2]))).includes('PKG_BINARY'));
  assert.ok(mutate((c) => fs.symlinkSync('/etc/hosts', path.join(c, 'link'))).includes('PKG_PATH_ESCAPE'));
  assert.ok(mutate((c) => fs.writeFileSync(path.join(c, 'GEMINI.md'), 'x\n'.repeat(80))).includes('PKG_CONTEXT_BUDGET'));
});

test('privacy: a planted home path in a source file fails the build (P6)', () => {
  const src = fixture(); w(src, 'method/README.md', '# M\nsee /home/someone/private\n');
  const out = tmp();
  const r = run(['package', 'gemini', '--source', src, '--out', out]);
  assert.equal(r.code, 3); assert.match(r.err, /method\/README\.md/);
});

test('privacy: author and repository values anywhere in the package fail (principle 6)', () => {
  const src = fixture(); w(src, 'method/README.md', '# M\nWritten by Ada Example\n');
  assert.equal(run(['package', 'gemini', '--source', src, '--out', tmp()]).code, 3);
});

test('hygiene: a build leaves the source untouched and .gitignore matches dist/ (P7)', () => {
  const src = fixture(); const before = tree(src); const out = tmp();
  run(['package', 'all', '--source', src, '--out', out]);
  assert.deepEqual(tree(src), before);
  const gi = fs.readFileSync(path.join(REPO, '.gitignore'), 'utf8').split('\n');
  assert.ok(gi.includes('dist/'));
});

test('real repo: package all --check passes, build is deterministic, source checkout unchanged', () => {
  const o1 = tmp(); const o2 = tmp();
  const r = run(['package', 'all', '--source', REPO, '--out', o1, '--json']);
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(JSON.parse(r.out).data.channels.sort(), ['copilot', 'cursor', 'gemini']);
  assert.equal(run(['package', 'all', '--source', REPO, '--out', o2]).code, 0);
  assert.deepEqual(tree(o1), tree(o2));
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  const gman = JSON.parse(fs.readFileSync(path.join(o1, 'gemini/gemini-extension.json'), 'utf8'));
  const cman = JSON.parse(fs.readFileSync(path.join(o1, 'cursor/.cursor-plugin/plugin.json'), 'utf8'));
  const pman = JSON.parse(fs.readFileSync(path.join(o1, 'copilot/plugin.json'), 'utf8'));
  assert.equal(gman.version, pkg.version);
  assert.equal(cman.version, pkg.version);
  assert.equal(pman.version, pkg.version);
  assert.ok(Object.keys(gman).every((k) => GEMINI_FIELDS.includes(k)));
  assert.ok(Object.keys(cman).every((k) => PLUGIN_FIELDS.includes(k)));
  assert.ok(Object.keys(pman).every((k) => PLUGIN_FIELDS.includes(k)));
  assert.equal(run(['package', 'all', '--check', '--source', REPO, '--json']).code, 0);
});

test('K4: GEMINI.md carries the same managed block text the installer renders', async () => {
  const { renderFragment } = await import('../install.mjs');
  const o = tmp(); run(['package', 'gemini', '--source', REPO, '--out', o]);
  const ctx = fs.readFileSync(path.join(o, 'gemini/GEMINI.md'), 'utf8');
  const frag = fs.readFileSync(path.join(REPO, 'templates/AGENTS.fragment.md'), 'utf8').split('{{RUNTIME}}');
  for (const part of frag) assert.ok(ctx.includes(part.trim()), 'fragment part missing');
  assert.ok(renderFragment().length > 0);
});

test('smoke: --smoke is offline, in a temp HOME, and records passed or skipped with a reason (P9, K5)', () => {
  const out = tmp(); const home = tmp('aipex-smokehome-');
  const r = run(['package', 'gemini', '--source', REPO, '--out', out, '--smoke', '--json'], { PATH: process.env.PATH, HOME: home });
  assert.equal(r.code, 0, r.err + r.out);
  const j = JSON.parse(r.out);
  const s = j.data.smoke.gemini;
  assert.ok(['passed', 'skipped'].includes(s.status), JSON.stringify(s));
  if (s.status === 'skipped') assert.ok(s.reason);
});

test('smoke: gemini runs behind a closed proxy with usage statistics off (no telemetry)', { skip: skipWin(WHY_SH) }, () => {
  const bin = tmp('aipex-fakegem-'); const seen = path.join(tmp('aipex-seen-'), 'seen.txt');
  fs.writeFileSync(path.join(bin, 'gemini'), `#!${process.execPath}\nconst fs=require('fs');fs.appendFileSync(${JSON.stringify(seen)},JSON.stringify([process.env.HTTPS_PROXY,process.env.HTTP_PROXY,JSON.parse(fs.readFileSync(process.env.HOME+'/.gemini/settings.json'))])+'\\n');process.exit(1);\n`, { mode: 0o755 });
  const r = run(['package', 'gemini', '--source', REPO, '--out', tmp(), '--smoke', '--json'], { PATH: bin });
  assert.equal(r.code, 0, r.err + r.out);
  const lines = fs.readFileSync(seen, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines[0], ['http://127.0.0.1:9', 'http://127.0.0.1:9', { privacy: { usageStatisticsEnabled: false } }]);
});

test('smoke: with no gemini CLI on PATH it is skipped, not passed', () => {
  const out = tmp();
  const r = run(['package', 'gemini', '--source', REPO, '--out', out, '--smoke', '--json'], { PATH: tmp('aipex-nopath-') });
  assert.equal(r.code, 0);
  const s = JSON.parse(r.out).data.smoke.gemini;
  assert.equal(s.status, 'skipped'); assert.match(s.reason, /not found|CLI/i);
});

test('dispatcher: `node install.mjs package --check` reaches the command', () => {
  const r = spawnSync(process.execPath, [path.join(REPO, 'install.mjs'), 'package', 'gemini', '--check', '--json'], { encoding: 'utf8', env: { ...process.env, AIPEX_LANG: 'en' } });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(JSON.parse(r.stdout).command, 'package');
});

test('fix: a source symlink is reported as PKG_SYMLINK_DROPPED and --out replacement is announced', () => {
  const src = fixture(); const out = tmp('aipex-out-');
  fs.symlinkSync(path.join(src, 'method/README.md'), path.join(src, 'method/link.md'));
  const r1 = run(['gemini', '--source', src, '--out', out, '--json']);
  assert.equal(r1.code, 0, r1.err);
  const j = JSON.parse(r1.out);
  assert.ok(j.warnings.some((x) => x.id === 'PKG_SYMLINK_DROPPED' && /link\.md/.test(x.message_en)));
  assert.ok(!fs.existsSync(path.join(out, 'gemini/method/link.md')));
  const r2 = run(['gemini', '--source', src, '--out', out]);
  assert.match(r2.out, /previous .* deleted and replaced/);
});

test('icon: a symlinked icon (or assets folder) is dropped with a warning, never read (QA-032 B1)', () => {
  const outside = tmp(); w(outside, 'icon.png', 'aws_secret_access_key=FAKEFAKE /home/someone/.ssh/id_rsa ana@corp.example');
  for (const link of ['assets/icon.png', 'assets']) {
    const src = fixture(); const out = tmp();
    if (link === 'assets') fs.symlinkSync(outside, path.join(src, 'assets'));
    else { fs.mkdirSync(path.join(src, 'assets')); fs.symlinkSync(path.join(outside, 'icon.png'), path.join(src, link)); }
    for (const ch of ['cursor', 'copilot']) {
      const r = run([ch, '--source', src, '--out', out, '--json']);
      if (link === 'assets') { assert.equal(r.code, 3, r.out); continue; } // QA-032-r3 N5: a symlinked folder is an error
      assert.equal(r.code, 0, r.out);
      assert.ok(JSON.parse(r.out).warnings.some((x) => x.id === 'PKG_SYMLINK_DROPPED' && x.message_en.includes('assets/icon.png')), r.out);
      assert.ok(!fs.existsSync(path.join(out, ch, 'assets/icon.png')));
    }
    if (link !== 'assets') assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'cursor/.cursor-plugin/plugin.json'), 'utf8')).logo, undefined);
  }
});

test('icon: must carry the PNG signature and passes the privacy search (QA-032 B1)', () => {
  const build = (bytes) => { const src = fixture(); w(src, 'assets/icon.png', bytes); const out = tmp(); return { ...run(['cursor', '--source', src, '--out', out, '--json']), out_: out }; };
  const ids = (r) => JSON.parse(r.out).errors.map((e) => e.id);
  const notPng = build('just text');
  assert.equal(notPng.code, 3); assert.ok(ids(notPng).includes('PKG_ICON'), notPng.out);
  for (const leak of ['/home/someone/.ssh/id_rsa', 'ana@corp.example', 'Ada Example']) {
    for (const type of ['tEXt', 'zTXt', 'iTXt', 'eXIf']) {
      const r = build(pngWith(chunk(type, Buffer.from(`Comment\0${leak}`))));
      assert.equal(r.code, 3, `${type} ${leak}`); assert.ok(ids(r).includes('PKG_ICON'), r.out);
      assert.deepEqual(fs.readdirSync(r.out_), []);
    }
  }
  assert.equal(build(Buffer.concat([PNG, Buffer.from('trailing')])).code, 3);
  assert.equal(build(pngWith(chunk('pHYs', Buffer.alloc(9)), chunk('sRGB', Buffer.alloc(1)))).code, 0);
  assert.equal(build(PNG).code, 0);
});

test('source symlinks: an agent file, a source folder and the template are never followed (QA-032 N5)', () => {
  const outside = tmp(); w(outside, 'zz.md', '---\nname: zz\ndescription: Outside.\n---\nx\n');
  const src = fixture(); const out = tmp();
  fs.symlinkSync(path.join(outside, 'zz.md'), path.join(src, 'agents/zz.md'));
  const r = run(['all', '--source', src, '--out', out, '--json']);
  assert.equal(r.code, 0, r.out);
  assert.match(JSON.parse(r.out).warnings.map((x) => x.message_en).join('\n'), /agents\/zz\.md/);
  assert.ok(!Object.keys(tree(out)).some((f) => /zz/.test(f)));
  // QA-032-r3 N5: a whole source folder that is a symlink is an error, like skills; agents or skills missing is one too
  for (const d of ['method', 'schemas', 'scripts', 'bin', 'assets', 'agents', 'skills']) {
    const s2 = fixture(); fs.mkdirSync(path.join(s2, 'assets'), { recursive: true });
    fs.rmSync(path.join(s2, d), { recursive: true }); fs.symlinkSync(outside, path.join(s2, d));
    const x = run(['cursor', '--source', s2, '--out', tmp(), '--json']);
    assert.equal(x.code, 3, d); assert.ok(JSON.parse(x.out).errors.some((e) => e.id === 'PKG_SOURCE_FILE' && e.message_en.includes(d)), d);
  }
  for (const d of ['agents', 'skills']) {
    const s2 = fixture(); fs.rmSync(path.join(s2, d), { recursive: true });
    const x = run(['gemini', '--source', s2, '--out', tmp(), '--json']);
    assert.equal(x.code, 3, d); assert.ok(JSON.parse(x.out).errors.some((e) => e.id === 'PKG_SOURCE_FILE'), d);
  }
  { const s2 = fixture(); fs.rmSync(path.join(s2, 'agents/scout.md')); assert.equal(run(['gemini', '--source', s2, '--out', tmp(), '--json']).code, 3); }
  const frag = path.join(src, 'templates/AGENTS.fragment.md');
  fs.rmSync(frag); fs.symlinkSync(path.join(outside, 'zz.md'), frag);
  const t = run(['gemini', '--source', src, '--out', tmp()]);
  assert.equal(t.code, 3); assert.match(t.out + t.err, /symlink/);
});

test('whole agents or skills folder as a symlink is an error, not an empty package (QA-032 r2 N2)', () => {
  const outside = tmp(); w(outside, 'x.md', 'x');
  for (const d of ['agents', 'skills']) {
    const src = fixture(); fs.rmSync(path.join(src, d), { recursive: true }); fs.symlinkSync(outside, path.join(src, d));
    const r = run(['gemini', '--source', src, '--out', tmp()]);
    assert.equal(r.code, 3, r.out); assert.match(r.out + r.err, /symlink/);
  }
});

test('plugin.json, package.json and UPSTREAM.md are never followed through a symlink (QA-032 r2 N5)', () => {
  const outside = tmp();
  for (const rel of ['.claude-plugin/plugin.json', 'package.json', 'UPSTREAM.md']) {
    const src = fixture(); w(src, 'UPSTREAM.md', 'tested against AIPe 1.0.0\n');
    const target = path.join(outside, path.basename(rel)); fs.copyFileSync(path.join(src, rel), target);
    fs.rmSync(path.join(src, rel)); fs.symlinkSync(target, path.join(src, rel));
    assert.equal(run(['gemini', '--source', src, '--out', tmp()]).code, 3, rel);
  }
});

test('privacy search sees backslash home paths, /root and file names (QA-032 r2 N4)', () => {
  const hits = (files) => privacyFindings(files).length;
  assert.ok(hits({ 'a.md': '\\\\wsl.localhost\\Ubuntu-24.04\\home\\someone\\x' }));
  assert.ok(hits({ 'a.md': 'see \\home\\someone\\x' }));
  assert.ok(hits({ 'a.md': 'cat /root/.ssh/id_rsa' }));
  assert.ok(hits({ ['method/ana@corp.example' + '.md']: 'clean' }));
  assert.equal(hits({ 'a.md': 'the chroot/rootfs idea, /usr/bin' }), 0);
});

test('name and description are always quoted strings in the front matter (QA-032 r2 N1)', () => {
  for (const d of ['`aipex route` picks', '[draft] reviewer', '@leader x', '- reviewer', '%TAG x', '*star', '!important', '"quoted" then text', 'yes']) {
    const out = quoteFrontMatterValues(`---\nname: a\ndescription: ${d}\n---\nB\n`);
    assert.equal(JSON.parse(/description: (.*)\n/.exec(out)[1]), d);
  }
  assert.equal(quoteFrontMatterValues('---\nname: "a"\ndescription: "b: c"\n---\n'), '---\nname: "a"\ndescription: "b: c"\n---\n');
});

// Strict subset of YAML (no dependency): `key: value` lines, value double-quoted (JSON), single-quoted or a safe plain scalar.
function parseYamlStrict(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, 'front matter missing');
  const o = {};
  for (const line of m[1].split('\n')) {
    const k = /^([A-Za-z][\w-]*): +(\S.*?) *$/.exec(line);
    assert.ok(k, `not a "key: value" line: ${line}`);
    const [, key, v] = k;
    assert.ok(!(key in o), `duplicate key ${key}`);
    if (v.startsWith('"')) o[key] = JSON.parse(v);
    else if (v.startsWith("'")) { assert.match(v, /^'(?:[^']|'')*'$/, line); o[key] = v.slice(1, -1).replaceAll("''", "'"); }
    else { assert.doesNotMatch(v, /^[-?:,[\]{}#&*!|>%@`]|: | #|:$|\t/, `unsafe plain scalar: ${line}`); o[key] = v; }
  }
  return o;
}

test('yaml: the checker rejects what a YAML parser rejects', () => {
  for (const v of ['No model: x', 'a #b', 'ends:', '"open', '*alias']) assert.throws(() => parseYamlStrict(`---\ndescription: ${v}\n---\n`), v);
});

test('real repo: every agent, skill and rule front matter parses as YAML in every channel (QA-032 B2)', () => {
  const out = tmp(); const r = run(['all', '--source', REPO, '--out', out]);
  assert.equal(r.code, 0, r.err);
  const agents = fs.readdirSync(path.join(REPO, 'agents')).filter((n) => n.endsWith('.md'));
  assert.ok(agents.includes('cortex.md'));
  for (const ch of ['gemini', 'cursor', 'copilot']) {
    for (const n of agents) {
      const want = parseFrontMatter(fs.readFileSync(path.join(REPO, 'agents', n), 'utf8')).fields;
      const got = parseYamlStrict(fs.readFileSync(path.join(out, ch, 'agents', ch === 'copilot' ? n.replace(/\.md$/, '.agent.md') : n), 'utf8'));
      assert.deepEqual(got, { name: want.name, description: want.description }, `${ch} ${n}`);
    }
    for (const [f, text] of Object.entries(tree(path.join(out, ch)))) if (/^skills\/[^/]+\/SKILL\.md$/.test(f)) parseYamlStrict(text);
  }
  const rule = fs.readFileSync(path.join(out, 'cursor/rules/aipex.mdc'), 'utf8');
  assert.equal(parseYamlStrict(rule).alwaysApply, 'false');
});

test('checkPackage: an unquoted YAML-unsafe description fails in every channel (QA-032 B2)', () => {
  const meta = { name: 'demo-addon', version: '1.2.3' };
  for (const [ch, f] of [['gemini', 'agents/a.md'], ['cursor', 'agents/a.md'], ['copilot', 'agents/a.agent.md']]) {
    const probs = checkPackageFiles(ch, { files: { [f]: '---\nname: a\ndescription: No model: x\n---\n' } }, meta);
    assert.ok(probs.some((p) => p.code === 'PKG_FRONTMATTER' && /YAML/.test(p.detail)), ch);
  }
});

test('context: no unverified install path is stated for cursor or copilot (QA-032 N2)', () => {
  const out = tmp(); run(['all', '--source', REPO, '--out', out]);
  for (const f of ['cursor/rules/aipex.mdc', 'copilot/copilot-instructions.md']) {
    const text = fs.readFileSync(path.join(out, f), 'utf8');
    assert.doesNotMatch(text, /~\/\.(cursor|copilot)\/plugins/); assert.match(text, /<aipex-dir>.*not verified/);
  }
});

test('adapter gate: a channel without an adapter record exits 3 naming spec 031 (principle 8)', () => {
  const src = fixture(); const out = tmp(); const err = [];
  for (const ch of ['cursor', 'copilot']) {
    const code = cli([ch, '--source', src, '--out', out], { log: () => {}, err: (s) => err.push(s), env: { AIPEX_LANG: 'en' }, adapters: { gemini: {} } });
    assert.equal(code, 3);
  }
  assert.match(err.join('\n'), /031/);
  assert.deepEqual(fs.readdirSync(out), []);
});

test('QA-032 r3 N1: a multi-line name or description is one JSON string, never broken YAML', () => {
  for (const d of ['>-\n  Reads code\n  and never edits.', '|\n  Reads code\n  and never edits.', 'Reads code\n  and never edits.']) {
    const q = quoteFrontMatterValues(`---\nname: a\ndescription: ${d}\n---\nb\n`);
    assert.match(q, /\ndescription: "Reads code and never edits\."\n---/, d);
  }
  // the checker refuses a continuation after a quoted description, so `--check` never says ok on it
  const bad = checkPackageFiles('cursor', { files: { '.cursor-plugin/plugin.json': '{"name":"n","version":"1.0.0"}', 'agents/a.md': '---\nname: "a"\ndescription: "Reads code"\n  and never edits.\n---\nb\n' }, links: [], bytes: {} }, { name: 'n', version: '1.0.0' });
  assert.ok(bad.some((p) => p.code === 'PKG_FRONTMATTER' && /another line/.test(p.detail)), JSON.stringify(bad));
});

test('QA-032 r3 N2 N3: the icon message says why; chunk shape, order, sizes and CRC are checked', () => {
  const r = checkPackageFiles('cursor', { files: { '.cursor-plugin/plugin.json': '{"name":"n","version":"1.0.0"}', 'assets/icon.png': pngWith(chunk('tEXt', Buffer.from('x'))).toString('latin1') }, links: [], bytes: {} }, { name: 'n', version: '1.0.0' });
  const p = r.find((x) => x.code === 'PKG_ICON'); assert.ok(p);
  assert.match(packageMessage('PKG_ICON', p).message_en, /tEXt/); assert.match(packageMessage('PKG_ICON', p).message_pt, /tEXt/);
  const bad = (...b) => { const src = fixture(); w(src, 'assets/icon.png', Buffer.concat(b)); const o = run(['cursor', '--source', src, '--out', tmp(), '--json']); return o.code === 3 && o.out.includes('PKG_ICON'); };
  assert.ok(bad(SIG, chunk('IHDR', Buffer.alloc(13)), chunk('bKGD', Buffer.alloc(60)), chunk('IDAT'), chunk('IEND')), 'bKGD of 60 bytes');
  assert.ok(bad(SIG, chunk('IHDR', Buffer.alloc(13)), chunk('IDAT'), chunk('IEND'), chunk('IDAT'), chunk('IEND')), 'IEND in the middle');
  assert.ok(bad(SIG, chunk('IDAT'), chunk('IHDR', Buffer.alloc(13)), chunk('IEND')), 'IHDR not first');
  assert.ok(bad(SIG, chunk('IHDR', Buffer.alloc(13), { crc: 1 }), chunk('IDAT'), chunk('IEND')), 'bad CRC');
  assert.ok(bad(SIG, chunk('IHDR', Buffer.alloc(13)), chunk('IDAT')), 'no IEND');
});

test('QA-032 r3 N4: escaped Windows paths, percent-encoded e-mail, double spaces and file names are found', () => {
  const hits = (files) => privacyFindings(files).length;
  assert.ok(hits({ 'a.js': 'x = "C:\\\\Users\\\\ana\\\\x"' }) > 0);
  assert.ok(hits({ 'a.md': 'mail ana%40corp.example' }) > 0);
  assert.ok(privacyFindings({ 'a.md': 'by Luiz   Filipe  Perez' }, { author: 'Luiz Filipe Perez' }).length > 0);
  assert.ok(privacyFindings({ 'method/carlos-notes.md': 'clean' }, { deny: ['carlos'] }).length > 0);
  assert.ok(privacyFindings({ 'method/Luiz Filipe Perez.md': 'clean' }, { author: 'Luiz Filipe Perez' }).length > 0);
  assert.equal(hits({ 'a.md': 'nothing 100% private' }), 0);
});

// QA r5 residuals (N1, N2, N3)
test('N1: a block scalar with a blank line, >2- and a quoted value broken over two lines come out as one JSON line, and --check agrees', () => {
  const yamlOf = (fmLines) => `---\n${fmLines}\n---\nb\n`;
  const cases = [
    ['name: a\ndescription: |\n  Reads code.\n\n  Never edits.', 'Reads code. Never edits.'],
    ['name: a\ndescription: >2-\n  Reads code.\n  More.', 'Reads code. More.'],
    ['name: a\ndescription: "Reads\n  code."', 'Reads code.'],
  ];
  for (const [fm, want] of cases) {
    const out = quoteFrontMatterValues(yamlOf(fm)).split('\n');
    assert.equal(out[2], `description: ${JSON.stringify(want)}`, fm);
    assert.equal(out.length, 6, fm); // ---, name, description, ---, b, ''
  }
  const bad = checkPackageFiles('gemini', { files: { 'gemini-extension.json': '{}', 'agents/x.md': yamlOf('name: a\ndescription: |\n  Reads.\n\n  Never edits.') } }, { name: 'p', version: '1' });
  assert.ok(bad.some((p) => p.code === 'PKG_FRONTMATTER' && /another line/.test(p.detail)));
});

test('N2: a stray % does not switch off percent-decoding, so ana%40corp.example is still caught', () => {
  const hits = privacyFindings({ 'method/README.md': 'Discount 50% for all. Contact ana%40corp.example' });
  assert.ok(hits.some((h) => h.detail === 'email'));
  assert.equal(privacyFindings({ 'a.md': 'Discount 50% for all.' }).length, 0);
});

test('N3: every agent symlinked, or an empty skills folder, is PKG_SOURCE_FILE (exit 3)', () => {
  const outside = tmp(); w(outside, 'zz.md', '---\nname: zz\ndescription: Outside.\n---\nx\n');
  const s1 = fixture(); fs.rmSync(path.join(s1, 'agents/scout.md')); fs.symlinkSync(path.join(outside, 'zz.md'), path.join(s1, 'agents/scout.md'));
  const r1 = run(['gemini', '--source', s1, '--out', tmp(), '--json']);
  assert.equal(r1.code, 3, r1.out); assert.ok(JSON.parse(r1.out).errors.some((e) => e.id === 'PKG_SOURCE_FILE' && e.message_en.includes('agents')));
  const s2 = fixture(); fs.rmSync(path.join(s2, 'skills'), { recursive: true }); fs.mkdirSync(path.join(s2, 'skills'));
  const r2 = run(['gemini', '--source', s2, '--out', tmp(), '--json']);
  assert.equal(r2.code, 3, r2.out); assert.ok(JSON.parse(r2.out).errors.some((e) => e.id === 'PKG_SOURCE_FILE' && e.message_en.includes('skills')));
});

test('a block scalar that merely contains quotes keeps them (QA r5 N1)', () => {
  const out = quoteFrontMatterValues('---\nname: a\ndescription: |\n  "Quoted" start and end "here"\n---\nB\n');
  assert.match(out, /description: "\\"Quoted\\" start and end \\"here\\""/);
});

// ---- F8 (046 / 032 §3.9): Codex channel behind a feature flag; install, reinstall and uninstall of the three harnesses ----
import crypto from 'node:crypto';

test('F8 codex: off by default (exit 2, named flag in en/pt/es), `all` leaves it out', () => {
  const src = fixture(); const out = tmp();
  for (const [lang, re] of [['en', /feature that is off by default/], ['pt', /desligado por padr/], ['es', /apagada por defecto|apagada/]]) {
    const r = run(['package', 'codex', '--source', src, '--out', out, '--lang', lang]);
    assert.equal(r.code, 2, lang); assert.match(r.err, re, lang); assert.match(r.err, /--feature-codex/);
  }
  assert.ok(!fs.existsSync(path.join(out, 'codex')), 'nothing was written');
  const a = tmp(); assert.equal(run(['package', 'all', '--source', src, '--out', a]).code, 0);
  assert.deepEqual(fs.readdirSync(a).sort(), ['copilot', 'cursor', 'gemini']);
});

test('F8 codex: with the flag (option or env) it builds, passes the check, is reproducible and carries no private path', () => {
  const src = fixture(); const o1 = tmp(); const o2 = tmp();
  const r = run(['package', 'codex', '--feature-codex', '--source', src, '--out', o1]);
  assert.equal(r.code, 0, r.err);
  assert.equal(run(['package', 'codex', '--source', src, '--out', o2], { AIPEX_FEATURE_CODEX_PACKAGE: '1' }).code, 0);
  assert.deepEqual(tree(path.join(o1, 'codex')), tree(path.join(o2, 'codex')));
  const t = tree(path.join(o1, 'codex'));
  assert.deepEqual(Object.keys(t).filter((f) => f.endsWith('plugin.json') || f === 'AGENTS.md'), ['.codex-plugin/plugin.json', 'AGENTS.md']);
  assert.equal(JSON.parse(t['.codex-plugin/plugin.json']).name, 'demo-addon');
  assert.ok(!('agents/scout.md' in t && /(model|effort|tools):/.test(t['agents/scout.md'])), 'Claude-only front matter is gone');
  assert.doesNotMatch(JSON.stringify(t), /\/home\/|\/Users\//);
  assert.equal(checkPackage('codex', path.join(o1, 'codex'), { name: 'demo-addon', version: '1.2.3' }).length, 0);
  const c = run(['package', 'codex', '--feature-codex', '--check', '--source', src, '--out', tmp()]);
  assert.equal(c.code, 0, c.err); assert.match(c.out, /Checked codex/);
  const all = tmp(); assert.equal(run(['package', 'all', '--feature-codex', '--source', src, '--out', all]).code, 0);
  assert.deepEqual(fs.readdirSync(all).sort(), ['codex', 'copilot', 'cursor', 'gemini']);
});

test('F8 codex: the check refuses a broken package (manifest field not recorded, front matter)', () => {
  const src = fixture(); const out = tmp(); run(['package', 'codex', '--feature-codex', '--source', src, '--out', out]);
  const d = path.join(out, 'codex'); const meta = { name: 'demo-addon', version: '1.2.3' };
  const man = path.join(d, '.codex-plugin/plugin.json');
  const good = fs.readFileSync(man, 'utf8');
  fs.writeFileSync(man, JSON.stringify({ ...JSON.parse(good), hooks: 'x' }));
  assert.ok(checkPackage('codex', d, meta).some((p) => p.code === 'PKG_MANIFEST'));
  fs.writeFileSync(man, good);
  fs.writeFileSync(path.join(d, 'agents/scout.md'), '---\nname: "scout"\ndescription: "d"\nmodel: x\n---\n');
  assert.ok(checkPackage('codex', d, meta).some((p) => p.code === 'PKG_FRONTMATTER'));
});

test('F8 codex smoke is skipped with a reason, never passed (the offline install CLI is not verified)', () => {
  const r = run(['package', 'codex', '--feature-codex', '--source', fixture(), '--out', tmp(), '--smoke', '--json']);
  assert.equal(r.code, 0, r.err);
  const s = JSON.parse(r.out).data.smoke.codex;
  assert.equal(s.status, 'skipped'); assert.ok(s.reason);
});

test('F8 gemini: --check and --smoke together (the package is checked, the smoke is passed or skipped with a reason)', () => {
  const r = run(['package', 'gemini', '--check', '--smoke', '--source', REPO, '--json'], { HOME: tmp('aipex-smokehome-'), PATH: process.env.PATH });
  assert.equal(r.code, 0, r.err + r.out);
  const j = JSON.parse(r.out); assert.deepEqual(j.data.channels, ['gemini']);
  assert.ok(['passed', 'skipped'].includes(j.data.smoke.gemini.status));
});

// Install, reinstall and uninstall of each harness through the real `install.mjs`, in a throwaway HOME and workspace.
const sh1 = (b) => crypto.createHash('sha256').update(b).digest('hex');
function snapFiles(d) {
  const o = {};
  const walk = (dir) => {
    for (const n of fs.readdirSync(dir).sort()) {
      const f = path.join(dir, n); const rel = path.relative(d, f);
      if (rel === '.git' || rel === '.aipex') continue; // runtime state and the journal are not the harness files
      const st = fs.lstatSync(f);
      if (st.isDirectory()) { o[`${rel}/`] = 'dir'; walk(f); } else o[rel] = st.isSymbolicLink() ? `-> ${fs.readlinkSync(f)}` : sh1(fs.readFileSync(f));
    }
  };
  walk(d); return o;
}
test('F8: install, reinstall (same bytes) and uninstall (original bytes back) for claude, codex and gemini', () => {
  const home = fs.realpathSync(tmp('aipex-f8-home-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, AIPEX_HOME: path.join(home, '.aipex'), AIPEX_LANG: 'en', GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '');
  const inst = (d, h, extra = []) => spawnSync(process.execPath, [path.join(REPO, 'install.mjs'), '--workspace', d, '--harness', h, ...extra], { encoding: 'utf8', env, cwd: d });
  for (const h of ['claude', 'codex', 'gemini']) {
    const d = fs.realpathSync(tmp(`aipex-f8-${h}-`));
    fs.mkdirSync(path.join(d, '.aipe')); spawnSync('git', ['init', '-q'], { cwd: d, env });
    fs.writeFileSync(path.join(d, 'keep.txt'), 'mine\n');
    const before = snapFiles(d);
    let r = inst(d, h); assert.equal(r.status, 0, `${h}: ${r.stderr}${r.stdout}`);
    const once = snapFiles(d);
    if (h !== 'claude') assert.notDeepEqual(once, before, `${h}: install wrote its native files`); // claude installs as a plugin: its install step only prints commands
    else { // snapFiles leaves .aipex/ out, so this says: the claude install writes nothing outside it
      assert.ok(fs.existsSync(path.join(d, '.aipex')), 'claude: the workspace state exists');
      assert.deepEqual(once, before, 'claude: no file outside .aipex/ is written');
    }
    r = inst(d, h); assert.equal(r.status, 0, `${h}: ${r.stderr}${r.stdout}`);
    assert.deepEqual(snapFiles(d), once, `${h}: reinstall keeps every byte`);
    r = inst(d, h, ['--uninstall']); assert.equal(r.status, 0, `${h}: ${r.stderr}${r.stdout}`);
    assert.deepEqual(snapFiles(d), before, `${h}: uninstall gives the original bytes back`);
  }
});
