// Spec 022 §3.4: runs the release gates that can run offline and prints one report. Read only: it never tags,
// releases or publishes. Gates that need the owner (Windows run, independent QA, owner approval) stay `owner`.
// Exit 0: nothing failed (owner gates may remain). Exit 4: a gate failed. Exit 2: usage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { privacyFindings } from './lib/package-core.mjs';
import { ADAPTERS } from './lib/harness-adapters.mjs';
import { capabilityIssues, issueText, loadParity } from './lib/parity-gate.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const json = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const sh = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' }); return { code: r.error ? 127 : r.status, missing: !!r.error && r.error.code === 'ENOENT', out: `${r.stdout || ''}${r.stderr || ''}`.trim() }; };
const market = (root) => json(path.join(path.resolve(root, '..'), '.claude-plugin', 'marketplace.json')) || json(path.join(root, '.claude-plugin', 'marketplace.json'));

/** Gate 5 (versions): the one version every file that carries one must agree on. */
export function versionIssues(root) {
  const pkg = json(path.join(root, 'package.json'));
  const plugin = json(path.join(root, '.claude-plugin', 'plugin.json'));
  const mk = market(root);
  const v = pkg && pkg.version, out = [];
  if (!v) return ['package.json has no version'];
  if (!plugin) out.push('plugin.json missing'); else if (plugin.version !== v) out.push(`plugin.json says ${plugin.version}, package.json says ${v}`);
  for (const p of (mk && mk.plugins) || []) if (p.version && p.version !== v) out.push(`marketplace.json plugin ${p.name} says ${p.version}, package.json says ${v}`);
  return out;
}

/** Gate 5 (changelog, 044 R5): the CHANGELOG section of the version being released must have a non-empty "Breaking / Migration" subsection ("None." when nothing breaks). */
export function changelogIssues(root) {
  const v = (json(path.join(root, 'package.json')) || {}).version;
  let t = '';
  try { t = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'); } catch { return ['CHANGELOG.md is missing']; }
  if (!v) return ['package.json has no version'];
  const lines = t.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## [${v}]`));
  if (start < 0) return [`CHANGELOG.md has no "## [${v}]" section`];
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  const sec = lines.slice(start + 1, end);
  const h = sec.findIndex((l) => /^###\s+Breaking\s*\/\s*Migration\s*$/i.test(l.trim()));
  if (h < 0) return [`CHANGELOG.md section ${v} has no "### Breaking / Migration" subsection (write "None." if nothing breaks)`];
  const next = sec.findIndex((l, i) => i > h && /^###? /.test(l));
  const body = sec.slice(h + 1, next < 0 ? sec.length : next).join('').trim();
  return body ? [] : [`CHANGELOG.md section ${v}: "Breaking / Migration" is empty (write "None.")`];
}

/** A missing marketplace icon is finishing work, never a blocker (owner decision 2026-11-24, 022 §7.2): a warning. */
export function iconNotes(root) {
  const mk = market(root);
  return mk && !(mk.plugins || []).some((p) => p.icon) ? ['marketplace.json has no icon (finishing work, 022 §7.2)'] : [];
}

/** README versions that differ from package.json: the owner's call (version and tag), so a warning, not a failure. */
export function readmeVersionNotes(root) {
  const v = (json(path.join(root, 'package.json')) || {}).version, out = [];
  for (const f of ['README.md', 'README.pt-BR.md']) {
    let t = ''; try { t = fs.readFileSync(path.join(root, f), 'utf8'); } catch { /* no README */ }
    for (const m of t.matchAll(/\bv(\d+\.\d+\.\d+)\b/g)) if (v && m[1] !== v) { out.push(`${f} names v${m[1]} but package.json says ${v}`); break; }
  }
  return out;
}

// Made-up names in docs and examples are not a leak; real user names, e-mails and paths still are. Every rule is an exact,
// anchored, closed list: no wildcards, so a real name that merely ends or starts like a placeholder is still found.
const USER = '(?:ana|Ana|bob|user|USER|someone|u|x|\\.aipe)', LOCAL = '(?:ana|bob|user|someone|you|me|a|t|test|boss|person|secret)';
const DOMAIN = '(?:example\\.(?:com|org|net)|(?:[\\w-]+\\.)?(?:example|test|invalid|localhost)|corp\\.co|corp\\.com|b\\.co)';
const END = '(?![\\w.-])';
const SAFE = [
  new RegExp(`\\\\{2,4}wsl[.$](?:localhost)?\\\\{1,2}[\\w.-]+\\\\{1,2}home\\\\{1,2}${USER}${END}`, 'g'), // also JSON-escaped
  new RegExp(`/home/${USER}${END}`, 'g'),
  new RegExp(`/Users/${USER}${END}`, 'g'),
  new RegExp(`[A-Za-z]:\\\\{1,4}Users\\\\{1,4}${USER}${END}`, 'g'),
  /\\{2,4}wsl[.$](?:localhost)?\\{0,2}(?![\\\w.-])/g, // bare prefix, nothing after it
  /[A-Za-z]:\\{1,4}Users\\{0,4}(?![\\\w.-])/g,
  /\/root\/(?=[\w.-])/g, // root's home holds no personal name
  /\bgit@(?=[\w.-]+:)/g, // ssh remote user
  new RegExp(`(?<![\\w.+%-])${LOCAL}@${DOMAIN}(?![\\w-]|\\.\\w)`, 'g'),
];
// Percent-escapes are decoded first (as privacyFindings does), so an escaped @ (%40) cannot hide a real address.
const decode = (t) => t.replace(/(?:%[0-9A-Fa-f]{2})+/g, (r) => { try { return decodeURIComponent(r); } catch { return r; } });
export const placeholders = (t) => SAFE.reduce((x, re) => x.replace(re, '<safe>'), decode(t));

/** Gate 5 (privacy), current tree only: not git history, credentials or company/client names (those stay with the owner/QA). Tracked text files under aipex/ scanned with the package privacy patterns. */
export function privacyIssues(root) {
  const ls = sh('git', ['ls-files', '-z', '--', '.'], root);
  if (ls.code !== 0) return null;
  const files = {};
  for (const f of ls.out.split('\0').filter(Boolean)) {
    if (/\.(png|jpe?g|gif|ico|woff2?)$/i.test(f)) continue;
    try { const b = fs.readFileSync(path.join(root, f)); if (b.length < 2e6 && !b.includes(0)) files[placeholders(f)] = placeholders(b.toString('utf8')); } catch { /* deleted */ }
  }
  // A generic account name (CI runner, root) is a common word, not a private term: it would flag ordinary files.
  const me = os.userInfo().username, deny = /^(runner|root|ubuntu|user|node|ci|github|admin|build|builder)$/i.test(me) || me.length < 4 ? [] : [me];
  return privacyFindings(files, { deny }).map((x) => `${x.file}: ${x.detail}`);
}

/** Gate 5 (parity, 022 §3.5): every native capability the adapters declare as supported needs a recorded proof on the CLI version seen. */
export function parityIssues(adapters = ADAPTERS, parity = loadParity(), lang = envLang()) {
  return capabilityIssues(adapters, parity).map((i) => issueText(i, lang));
}

export function gates(root, { suite = false, run = sh, adapters = ADAPTERS, parity } = {}) {
  const node = process.execPath;
  const proc = (cmd, args, cwd) => { const r = run(cmd, args, cwd); return r.code === 0 ? ['pass'] : ['fail', r.out.split('\n').slice(-3).join(' | ')]; };
  const list = [
    ['G1', 'automated suite (npm test)', () => suite ? proc('npm', ['test'], root) : ['skipped', 'not run here; pass --suite, and run it on Node 18 and current Node']],
    ['G2', 'e2e disposable run', () => proc(node, ['tests/e2e-disposable.mjs'], root)],
    ['G3', 'Windows (win32) execution', () => ['owner', 'one real win32 run, or README declares it deferred']],
    ['G4', 'claude plugin validate', () => { const v = run('claude', ['--version']); return v.missing || (v.code === 127 && /no such file|not found/i.test(v.out)) ? ['skipped', 'tool missing: claude (not found on PATH, or a wrapper that cannot run it)'] : v.code !== 0 ? ['fail', `claude --version failed (exit ${v.code}): ${v.out.split('\n').slice(-2).join(' | ')}`] : proc('claude', ['plugin', 'validate', '.'], root); }],
    ['G5a', 'AIPe contract (035)', () => proc(node, ['scripts/contract-check.mjs'], root)],
    ['G5b', 'fork sync (UPSTREAM.md)', () => proc(node, ['scripts/sync-check.mjs'], root)],
    ['G5c', 'golden install output', () => proc(node, ['--test', 'tests/harness-contract.test.mjs'], root)],
    ['G5d', 'git diff --check', () => proc('git', ['diff', '--check', 'HEAD', '--', '.'], root)],
    ['G5e', 'privacy of tracked files', () => { const p = privacyIssues(root); return p === null ? ['skipped', 'not a git checkout'] : p.length ? ['fail', p.slice(0, 5).join('; ')] : ['pass', 'current tree only; git history, credentials and company names are not scanned']; }],
    ['G5f', 'versions agree (package, plugin, marketplace, README)', () => { const v = versionIssues(root); if (v.length) return ['fail', v.join('; ')]; const n = [...readmeVersionNotes(root), ...iconNotes(root)]; return n.length ? ['warn', `pending the owner (version/tag/finishing): ${n.join('; ')}`] : ['pass']; }],
    ['G5g', 'CHANGELOG has Breaking / Migration for this version', () => { const c = changelogIssues(root); return c.length ? ['fail', c.join('; ')] : ['pass']; }],
    ['G5h', 'native capabilities have a recorded proof (parity, 046)', () => { const p = parityIssues(adapters, parity || loadParity()); return p.length ? ['fail', p.slice(0, 4).join(' | ')] : ['pass']; }],
    ['G6', 'independent QA + owner approval + tag name', () => ['owner', 'pending the owner; this script never tags or publishes']],
  ];
  return list.map(([id, name, run]) => { const [status, note = ''] = run(); return { id, name, status, note }; });
}

export function cli(argv, { log = console.log, err = console.error, root = ROOT, run = sh, adapters = ADAPTERS, parity } = {}) {
  const bad = argv.filter((a) => a !== '--suite' && a !== '--json');
  if (bad.length) { err('usage: node scripts/release-check.mjs [--suite] [--json]'); return 2; }
  const rows = gates(root, { suite: argv.includes('--suite'), run, adapters, parity });
  const failed = rows.filter((r) => r.status === 'fail');
  if (argv.includes('--json')) log(JSON.stringify({ ok: !failed.length, command: 'release-check', schemaVersion: 1, data: { gates: rows }, warnings: [], errors: failed.map((r) => ({ id: r.id, message_en: r.note })), needsApproval: null }, null, 2));
  else {
    const tag = { pass: 'PASS   ', fail: 'FAIL   ', skipped: 'SKIPPED', owner: 'OWNER  ', warn: 'WARN   ' };
    for (const r of rows) log(`${tag[r.status]} ${r.id.padEnd(4)} ${r.name}${r.note ? ` (${r.note})` : ''}`);
    const open = rows.filter((r) => ['skipped', 'owner', 'warn'].includes(r.status)).map((r) => `${r.id} (${r.status})`).join(', ');
    log(failed.length ? `not ready: ${failed.length} gate(s) failed` : `ready: no gate failed; not verified here: ${open || 'none'} (no tag, release or publish was made)`);
  }
  return failed.length ? 4 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = cli(process.argv.slice(2));
