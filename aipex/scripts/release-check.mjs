// Spec 022 §3.4: runs the release gates that can run offline and prints one report. Read only: it never tags,
// releases or publishes. Gates that need the owner (Windows run, independent QA, owner approval) stay `owner`.
// Exit 0: nothing failed (owner gates may remain). Exit 4: a gate failed. Exit 2: usage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { privacyFindings } from './lib/package-core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const json = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const sh = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' }); return { code: r.error ? 127 : r.status, out: `${r.stdout || ''}${r.stderr || ''}`.trim() }; };
const proc = (cmd, args, cwd) => { const r = sh(cmd, args, cwd); return r.code === 0 ? ['pass'] : ['fail', r.out.split('\n').slice(-3).join(' | ')]; };

/** Gate 5 (versions): the one version every file that carries one must agree on. */
export function versionIssues(root) {
  const repo = path.resolve(root, '..');
  const pkg = json(path.join(root, 'package.json'));
  const plugin = json(path.join(root, '.claude-plugin', 'plugin.json'));
  const market = json(path.join(repo, '.claude-plugin', 'marketplace.json')) || json(path.join(root, '.claude-plugin', 'marketplace.json'));
  const v = pkg && pkg.version, out = [];
  if (!v) return ['package.json has no version'];
  if (!plugin) out.push('plugin.json missing'); else if (plugin.version !== v) out.push(`plugin.json says ${plugin.version}, package.json says ${v}`);
  for (const p of (market && market.plugins) || []) if (p.version && p.version !== v) out.push(`marketplace.json plugin ${p.name} says ${p.version}, package.json says ${v}`);
  if (market && !(market.plugins || []).some((p) => p.icon)) out.push('marketplace.json has no icon (finishing work, 022 §7.2)');
  return out;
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

// Made-up names in docs and examples are not a leak; real user names, e-mails and paths still are.
const PH = '(?:\\.[\\w-]+|ana|bob|user|you|name|someone|me|[a-c]|u|x|example|test|corp[\\w-]*)';
const SAFE = [
  new RegExp(`\\\\{1,2}wsl[.$]\\\\{1,2}[\\w.-]+\\\\{1,2}home\\\\{1,2}${PH}(?![\\w.-])`, 'gi'),
  new RegExp(`/home/${PH}(?![\\w.-])`, 'gi'),
  new RegExp(`/Users/${PH}(?![\\w.-])`, 'gi'),
  new RegExp(`[A-Za-z]:\\\\{1,2}Users\\\\{1,2}${PH}(?![\\w.-])`, 'gi'),
  /\\{2,4}wsl[.$](?:localhost)?\\*(?![\w.-])/gi, // bare prefixes, no user in them
  /[A-Za-z]:\\{1,4}Users\\*(?![\w.-])/g,
  /\/root\/(?=[\w.-])/g, // root's home holds no personal name
  /\bgit@(?=[\w.-]+:)/g, // ssh remote user
  new RegExp(`\\\\home\\\\${PH}(?![\\w.-])`, 'gi'),
  new RegExp(`[\\w.+-]+@(?:[\\w-]+\\.)*(?:example\\.[a-z]+|corp[\\w-]*\\.[a-z.]+|[\\w-]+\\.(?:test|invalid|example|localhost))(?![\\w-])`, 'gi'),
  new RegExp(`${PH}@[\\w.-]+`, 'gi'),
];
export const placeholders = (t) => SAFE.reduce((x, re) => x.replace(re, '<safe>'), t);

/** Gate 5 (privacy): tracked text files under aipex/ scanned with the package privacy patterns. */
export function privacyIssues(root) {
  const ls = sh('git', ['ls-files', '-z', '--', '.'], root);
  if (ls.code !== 0) return null;
  const files = {};
  for (const f of ls.out.split('\0').filter(Boolean)) {
    if (/\.(png|jpe?g|gif|ico|woff2?)$/i.test(f)) continue;
    try { const b = fs.readFileSync(path.join(root, f)); if (b.length < 2e6 && !b.includes(0)) files[placeholders(f)] = placeholders(b.toString('utf8')); } catch { /* deleted */ }
  }
  return privacyFindings(files, { deny: [os.userInfo().username] }).map((x) => `${x.file}: ${x.detail}`);
}

export function gates(root, { suite = false } = {}) {
  const node = process.execPath;
  const list = [
    ['G1', 'automated suite (npm test)', () => suite ? proc('npm', ['test'], root) : ['skipped', 'not run here; pass --suite, and run it on Node 18 and current Node']],
    ['G2', 'e2e disposable run', () => proc(node, ['tests/e2e-disposable.mjs'], root)],
    ['G3', 'Windows (win32) execution', () => ['owner', 'one real win32 run, or README declares it deferred']],
    ['G4', 'claude plugin validate', () => sh('claude', ['--version']).code !== 0 ? ['skipped', 'claude CLI not installed'] : proc('claude', ['plugin', 'validate', '.'], root)],
    ['G5a', 'AIPe contract (035)', () => proc(node, ['scripts/contract-check.mjs'], root)],
    ['G5b', 'fork sync (UPSTREAM.md)', () => proc(node, ['scripts/sync-check.mjs'], root)],
    ['G5c', 'golden install output', () => proc(node, ['--test', 'tests/harness-contract.test.mjs'], root)],
    ['G5d', 'git diff --check', () => proc('git', ['diff', '--check', 'HEAD', '--', '.'], root)],
    ['G5e', 'privacy of tracked files', () => { const p = privacyIssues(root); return p === null ? ['skipped', 'not a git checkout'] : p.length ? ['fail', p.slice(0, 5).join('; ')] : ['pass']; }],
    ['G5f', 'versions agree (package, plugin, marketplace, README)', () => { const v = versionIssues(root); if (v.length) return ['fail', v.join('; ')]; const n = readmeVersionNotes(root); return n.length ? ['warn', `pending the owner (version/tag): ${n.join('; ')}`] : ['pass']; }],
    ['G6', 'independent QA + owner approval + tag name', () => ['owner', 'pending the owner; this script never tags or publishes']],
  ];
  return list.map(([id, name, run]) => { const [status, note = ''] = run(); return { id, name, status, note }; });
}

export function cli(argv, { log = console.log, err = console.error, root = ROOT } = {}) {
  const bad = argv.filter((a) => a !== '--suite' && a !== '--json');
  if (bad.length) { err('usage: node scripts/release-check.mjs [--suite] [--json]'); return 2; }
  const rows = gates(root, { suite: argv.includes('--suite') });
  const failed = rows.filter((r) => r.status === 'fail');
  if (argv.includes('--json')) log(JSON.stringify({ ok: !failed.length, command: 'release-check', schemaVersion: 1, data: { gates: rows }, warnings: [], errors: failed.map((r) => ({ id: r.id, message_en: r.note })), needsApproval: null }, null, 2));
  else {
    const tag = { pass: 'PASS   ', fail: 'FAIL   ', skipped: 'SKIPPED', owner: 'OWNER  ', warn: 'WARN   ' };
    for (const r of rows) log(`${tag[r.status]} ${r.id.padEnd(4)} ${r.name}${r.note ? ` (${r.note})` : ''}`);
    log(failed.length ? `not ready: ${failed.length} gate(s) failed` : 'ready: no gate failed; only owner gates and warnings remain (no tag, release or publish was made)');
  }
  return failed.length ? 4 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = cli(process.argv.slice(2));
