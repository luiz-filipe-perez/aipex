// Spec 032: `aipex package gemini|cursor|copilot|all [--check] [--smoke]`. Generates dist/<channel>/ from the AIPEx sources,
// validates it offline and optionally runs install smoke in a temporary HOME.
// Reads only the source root, writes only the out folder, makes no network call.
import fs from 'node:fs';
import { LANGS } from './lib/common-i18n.mjs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lang as envLang } from './lib/common-i18n.mjs';
import { writeGuarded, removeTreeGuarded, makeDirGuarded, removeEmptyDir } from './lib/safe-fs.mjs';
import { ADAPTERS } from './lib/harness-adapters.mjs';
import { packageMessage } from './lib/package-i18n.mjs';
import {
  filterFrontMatter, quoteFrontMatterValues, geminiManifest, pluginManifest, versionProblems, compatNote, privacyFindings,
  checkPackageFiles, CHANNEL_RULES,
} from './lib/package-core.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHANNELS = Object.keys(CHANNEL_RULES);
/** F8: the Codex channel is a feature flag, off by default: `--feature-codex` or AIPEX_FEATURE_CODEX_PACKAGE=1. `all` leaves it out while off. */
const GATED = ['codex'];
const featureOn = (o, env) => !!o.featureCodex || env.AIPEX_FEATURE_CODEX_PACKAGE === '1';
const ICON = 'assets/icon.png';
const VALUE = { '--source': 'source', '--out': 'out', '--upstream': 'upstream', '--aipe-skills': 'aipeSkills', '--deny': 'deny', '--lang': 'lang' };
const FLAG = { '--feature-codex': 'featureCodex', '--check': 'check', '--post-fork': 'postFork', '--smoke': 'smoke', '--json': 'json' };
const FIXED_MTIME = new Date('2000-01-01T00:00:00Z');
const COPY_DIRS = ['skills', 'method', 'schemas', 'scripts', 'bin']; // agents are filtered, templates become GEMINI.md, hooks and assets are not shipped in v1
const csv = (s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

function parse(argv) {
  const o = { channel: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (FLAG[a]) o[FLAG[a]] = true;
    else if (VALUE[a] && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) o[VALUE[a]] = argv[++i];
    else if (!a.startsWith('--') && o.channel === null) o.channel = a;
    else return null;
  }
  if (o.lang && !LANGS.includes(o.lang)) return null;
  if (o.channel !== 'all' && !CHANNELS.includes(o.channel)) return null;
  return o;
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

/** Every regular file under `dir`, sorted, as relative posix paths. Symlinks are listed apart. */
function walk(dir, rel = '', out = { files: [], links: [] }) {
  for (const n of fs.readdirSync(path.join(dir, rel)).sort()) {
    const r = rel ? `${rel}/${n}` : n;
    const st = fs.lstatSync(path.join(dir, r));
    if (st.isSymbolicLink()) out.links.push(r);
    else if (st.isDirectory()) walk(dir, r, out);
    else out.files.push(r);
  }
  return out;
}

/** True when `rel` or any folder on the way to it (below `root`) is a symlink. */
function viaLink(root, rel) {
  let p = root;
  return rel.split('/').some((s) => { p = path.join(p, s); try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } });
}

// Only the Gemini install folder was seen live. Cursor and Copilot are **verify** (032 §6 step 1): a placeholder, not a guess.
const UNVERIFIED_DIR = '<aipex-dir>';
function renderContext(ch, frag, name) {
  if (ch === 'gemini') return frag.replaceAll('{{RUNTIME}}', `~/.gemini/extensions/${name}`);
  const note = `\`${UNVERIFIED_DIR}\` is the folder where this package is installed; its location in ${ch} is not verified yet.\n`;
  return `${note}\n${frag.replaceAll('{{RUNTIME}}', UNVERIFIED_DIR)}`;
}

/** Spec 032 3.7 over a built package folder. Returns `[{code, ...}]`. */
export function checkPackage(channel, dir, meta, opts = {}) {
  const { files: names, links } = walk(dir);
  const files = {}; const bytes = {};
  for (const f of names) { const b = fs.readFileSync(path.join(dir, f)); bytes[f] = b.length; files[f] = b.toString(f === ICON ? 'latin1' : 'utf8'); }
  return checkPackageFiles(channel, { files, links, bytes }, meta, opts);
}
export const checkGemini = (dir, meta, opts = {}) => checkPackage('gemini', dir, meta, opts);

function buildPackage(ch, src, meta, compat, dropped = []) {
  const rule = CHANNEL_RULES[ch];
  const files = new Map();
  const fragRel = 'templates/AGENTS.fragment.md';
  const frag = viaLink(src, fragRel) ? null : readText(path.join(src, fragRel));
  if (frag === null) throw Object.assign(new Error(viaLink(src, fragRel) ? 'it is a symlink' : 'cannot be read'), { file: fragRel });
  const rendered = renderContext(ch, frag, meta.name);
  const ctxBody = ch === 'cursor'
    ? `---\ndescription: AIPEx roles, leadership, dispatch and proportional-check rules.\nalwaysApply: false\n---\n${rendered}`
    : rendered;
  files.set(rule.contextPath, Buffer.from(ctxBody));

  let logo;
  if (ch !== 'gemini') {
    if (viaLink(src, ICON)) dropped.push(ICON);
    else if (fs.existsSync(path.join(src, ICON))) {
      logo = ICON;
      files.set(logo, fs.readFileSync(path.join(src, ICON)));
    }
  }
  const manifest = ch === 'gemini' ? geminiManifest(meta, compat) : pluginManifest(meta, compat, { logo });
  files.set(rule.manifestPath, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));

  const fmt = (text) => quoteFrontMatterValues(filterFrontMatter(text, rule.fm));
  const agentsDir = path.join(src, 'agents');
  // QA-032-r3 N5: a symlinked source folder or a missing/empty agents or skills folder is an error, not a quiet gap
  if (viaLink(src, 'agents')) throw Object.assign(new Error('it is a symlink'), { file: 'agents' });
  if (viaLink(src, 'assets')) throw Object.assign(new Error('it is a symlink'), { file: 'assets' });
  if (!fs.existsSync(path.join(src, 'skills'))) throw Object.assign(new Error('it is missing'), { file: 'skills' });
  if (!fs.existsSync(agentsDir) || !fs.readdirSync(agentsDir).some((n) => n.endsWith('.md'))) throw Object.assign(new Error('it is missing or has no .md file'), { file: 'agents' });
  {
    for (const n of fs.readdirSync(agentsDir).sort()) {
      if (!n.endsWith('.md')) continue;
      if (viaLink(src, `agents/${n}`)) { dropped.push(`agents/${n}`); continue; }
      const outName = ch === 'copilot' ? n.replace(/\.md$/, '.agent.md') : n;
      files.set(`agents/${outName}`, Buffer.from(fmt(fs.readFileSync(path.join(agentsDir, n), 'utf8'))));
    }
  }
  for (const d of COPY_DIRS) {
    if (viaLink(src, d)) throw Object.assign(new Error('it is a symlink'), { file: d });
    if (!fs.existsSync(path.join(src, d))) continue;
    const w = walk(src, d);
    dropped.push(...w.links);
    for (const f of w.files) {
      const b = fs.readFileSync(path.join(src, f));
      files.set(f, /^skills\/[^/]+\/SKILL\.md$/.test(f) ? Buffer.from(fmt(b.toString('utf8'))) : b);
    }
  }
  // QA r5 N3: after the symlink filter, at least one agent and one skill must really be in the package
  for (const [d, re] of [['agents', /^agents\/[^/]+\.md$/], ['skills', /^skills\/[^/]+\/SKILL\.md$/]]) {
    if (![...files.keys()].some((f) => re.test(f))) throw Object.assign(new Error(`no ${d} left to package (all missing, empty or symlinked)`), { file: d });
  }
  return files;
}

/** Writes `files` under `dir` (inside `roots` only, via safe-fs), fixed mode and mtime so two builds are byte-identical. */
function writeTree(dir, files, srcRoot, roots) {
  for (const [rel, buf] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const f = path.join(dir, rel);
    const exec = rel.startsWith('bin/') || (fs.existsSync(path.join(srcRoot, rel)) && (fs.statSync(path.join(srcRoot, rel)).mode & 0o111));
    writeGuarded(f, buf, roots, { mode: exec ? 0o755 : 0o644 });
    fs.utimesSync(f, FIXED_MTIME, FIXED_MTIME);
  }
}

/** A scratch folder `<tmp>/<prefix>*` holding one child `name`; `drop` removes both through safe-fs. */
function scratch(prefix, name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dir = path.join(root, name);
  return { root, dir, roots: [root], drop: () => { try { removeTreeGuarded(dir, [root]); } catch { /* absent */ } removeEmptyDir(root, [os.tmpdir()]); } };
}

function which(bin, env) {
  for (const d of String(env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const f = path.join(d, bin);
    try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch { /* next */ }
  }
  return null;
}

function smokePackage(ch, pkgDir, meta, env) {
  if (ch === 'gemini') return smokeGemini(pkgDir, meta, env);
  const bin = ADAPTERS[ch]?.detect?.bin || ch;
  if (!which(bin, env)) return { status: 'skipped', reason: `${bin} CLI not found on PATH` };
  return { status: 'skipped', reason: `${ch} offline plugin install CLI is not verified yet (Spec 032 §3.3/§3.4)` };
}
/** Install smoke (3.7 item 8): offline, local path, temporary HOME, never the owner's account. skipped is never passed. */
function smokeGemini(pkgDir, meta, env) {
  const gem = which('gemini', env);
  if (!gem) return { status: 'skipped', reason: 'gemini CLI not found on PATH' };
  const sc = scratch('aipex-smoke-', 'home'); const home = sc.dir; makeDirGuarded(home, sc.roots);
  // No network: the closed proxy is what stops it. Usage statistics are also off in the throwaway HOME, but Gemini 0.65.0
  // `extensions install` does not read that setting and still tries its usage telemetry, which dies on the proxy.
  // No relaunch: the timeout must reach the process that does the work, not a parent of it.
  makeDirGuarded(path.join(home, '.gemini'), sc.roots);
  writeGuarded(path.join(home, '.gemini', 'settings.json'), '{"privacy":{"usageStatisticsEnabled":false}}\n', sc.roots, { mode: 0o600 });
  const closed = 'http://127.0.0.1:9';
  const cenv = { PATH: env.PATH, HOME: home, USERPROFILE: home, HTTPS_PROXY: closed, HTTP_PROXY: closed, GEMINI_CLI_NO_RELAUNCH: 'true', CI: '1', NO_COLOR: '1' };
  const sh = (args, input) => spawnSync(gem, args, { cwd: home, env: cenv, input: input ?? '', encoding: 'utf8', timeout: 90000 });
  try {
    const v = sh(['extensions', 'validate', pkgDir]);
    if (v.error || v.status !== 0) return { status: 'skipped', reason: `gemini validate unavailable: ${(v.error && v.error.message) || (v.stderr || v.stdout).trim().split('\n').pop()}` };
    const i = sh(['extensions', 'install', pkgDir, '--consent'], 'y\n');
    if (i.error || i.status !== 0 || !/installed successfully/i.test(i.stdout + i.stderr)) {
      const why = (i.stdout + i.stderr).trim().split('\n').pop();
      return { status: /login|auth|network|ENOTFOUND|sign in/i.test(why) ? 'skipped' : 'failed', reason: `install did not complete: ${why}` };
    }
    if (/Error loading/i.test(i.stdout + i.stderr)) return { status: 'failed', reason: `the CLI could not load a part: ${(i.stdout + i.stderr).split('\n').find((x) => /Error loading/i.test(x)).slice(0, 160)}` };
    const l = sh(['extensions', 'list']);
    if (!(l.stdout + l.stderr).includes(meta.name)) return { status: 'failed', reason: 'installed extension is not listed' };
    const inst = path.join(home, '.gemini', 'extensions', meta.name);
    const a = walk(pkgDir).files; const b = fs.existsSync(inst) ? walk(inst).files.filter((f) => !f.startsWith('.gemini-extension-install')) : [];
    const missing = a.filter((f) => !b.includes(f));
    if (missing.length) return { status: 'failed', reason: `installed copy lacks ${missing[0]}` };
    return { status: 'passed', reason: null };
  } finally { sc.drop(); }
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, adapters = ADAPTERS } = {}) {
  const o = parse(argv.slice(argv[0] === 'package' ? 1 : 0));
  const lang = (o && o.lang) || envLang(env);
  const wantsJson = o ? !!o.json : argv.includes('--json');
  const errors = []; const warnings = [];
  const E = (code, vars = {}) => errors.push({ id: code, ...packageMessage(code, vars) });
  const done = (code, data = null) => {
    if (wantsJson) log(JSON.stringify({ ok: code === 0 && errors.length === 0, command: 'package', schemaVersion: 1, data, warnings, errors, needsApproval: null }, null, 2));
    else {
      for (const w of warnings) err(`${w.id}: ${w[`message_${lang}`]}`);
      for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
      if (code === 0 && data) for (const s of data.summary || []) log(s);
    }
    return code;
  };
  if (!o) { E('PKG_USAGE'); return done(2); }

  const gateOn = featureOn(o, env);
  const off = GATED.find((c) => o.channel === c && !gateOn);
  if (off) { E('PKG_FEATURE_OFF', { channel: off }); return done(2); }

  const src = path.resolve(o.source || env.AIPEX_PACKAGE_SOURCE || REPO);
  const own = (rel) => (viaLink(src, rel) ? null : path.join(src, rel)); // a symlinked manifest is never followed
  const plugin = own('.claude-plugin/plugin.json') && readJson(own('.claude-plugin/plugin.json'));
  const pkgJson = own('package.json') && readJson(own('package.json'));
  if (!plugin || !pkgJson) { E('PKG_SOURCE_MISSING', { file: src }); return done(3); }

  // adapter gate (principle 8): a channel is built only when its adapter record exists
  const wanted = o.channel === 'all' ? CHANNELS.filter((c) => adapters[c] && (gateOn || !GATED.includes(c))) : [o.channel];
  for (const c of wanted) if (!adapters[c]) E('PKG_ADAPTER_MISSING', { channel: c });
  if (errors.length) return done(3);

  const meta = {
    name: plugin.name, version: plugin.version, description: plugin.description || '',
    author: typeof plugin.author === 'string' ? plugin.author : plugin.author && plugin.author.name,
    license: plugin.license, repository: plugin.repository,
  };
  for (const v of versionProblems({ plugin: plugin.version, pkg: pkgJson.version })) E('PKG_VERSION', v);
  const parentUp = path.join(path.dirname(src), 'UPSTREAM.md');
  const postFork = !!o.postFork || (path.basename(src) === 'aipex' && fs.existsSync(path.join(path.dirname(src), '.claude-plugin', 'marketplace.json')));
  if (!o.upstream && viaLink(src, 'UPSTREAM.md')) { E('PKG_SOURCE_FILE', { file: 'UPSTREAM.md', detail: 'it is a symlink' }); return done(3); }
  const upFile = o.upstream || [path.join(src, 'UPSTREAM.md'), parentUp].find((f) => fs.existsSync(f));
  const compat = compatNote(upFile ? readText(upFile) : null, { postFork });
  if (compat.error) E('PKG_UPSTREAM', { detail: compat.detail });
  if (errors.length) return done(3);

  const outRoot = path.resolve(o.out || path.join(path.basename(src) === 'aipex' ? path.dirname(src) : src, 'dist'));
  const summary = []; const smoke = {}; const built = [];
  for (const ch of wanted) {
    let files;
    const dropped = [];
    try { files = buildPackage(ch, src, meta, compat.note, dropped); } catch (e) { E('PKG_SOURCE_FILE', { file: e.file || '', detail: e.message }); return done(3); }
    for (const l of dropped) warnings.push({ id: 'PKG_SYMLINK_DROPPED', ...packageMessage('PKG_SYMLINK_DROPPED', { file: l }) });
    const sc = scratch('aipex-stage-', 'pkg'); const stage = sc.dir;
    try {
      writeTree(stage, files, src, sc.roots);
      const probs = checkPackage(ch, stage, meta, { aipeSkills: csv(o.aipeSkills) });
      // the icon is searched too, byte for byte; checkPackage already refuses every PNG chunk that could hold text.
      const texts = {}; for (const [k, b] of files) texts[k] = b.toString(k === ICON ? 'latin1' : 'utf8');
      for (const h of privacyFindings(texts, { author: meta.author, repository: meta.repository, deny: [...csv(o.deny), ...csv(env.AIPEX_PACKAGE_DENY)] })) probs.push({ code: 'PKG_PRIVACY', ...h });
      for (const p of probs) { const { code, ...vars } = p; E(code, vars); }
      if (errors.length) return done(3);
      if (o.smoke) smoke[ch] = smokePackage(ch, stage, meta, env);
      if (o.check) summary.push(packageMessage('PKG_CHECKED', { detail: ch })[`message_${lang}`]);
      else {
        const dest = path.join(outRoot, ch);
        const replaced = fs.existsSync(dest);
        if (replaced) removeTreeGuarded(dest, [outRoot]);
        writeTree(dest, files, src, [outRoot]);
        summary.push(packageMessage(replaced ? 'PKG_BUILT_REPLACED' : 'PKG_BUILT', { detail: dest })[`message_${lang}`]);
      }
      built.push(ch);
    } finally { sc.drop(); }
  }
  for (const [ch, s] of Object.entries(smoke)) summary.push(`smoke ${ch}: ${s.status}${s.reason ? ` (${s.reason})` : ''}`);
  const failed = Object.values(smoke).some((s) => s.status === 'failed');
  return done(failed ? 3 : 0, { channels: built, version: meta.version, compat: compat.note, smoke, summary });
}
