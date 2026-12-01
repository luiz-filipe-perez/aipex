// Spec 035: checks the facts AIPEx assumes about the AIPe tree. Read only; git is used for C7 alone.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const contract = JSON.parse(fs.readFileSync(path.join(here, 'data', 'contract.json'), 'utf8'));
const defaultTree = path.resolve(here, '..', '..');

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const dirs = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return null; } };
const exists = (p) => fs.existsSync(p);
function* walk(p) {
  let ents; try { ents = fs.readdirSync(p, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const f = path.join(p, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') yield* walk(f); } else yield f;
  }
}

// UPSTREAM.md: last synced tag, and the upstream files it lists as edited (backticked first column).
export function readUpstream(tree) {
  const t = read(path.join(tree, 'UPSTREAM.md')) || '';
  const tag = (t.match(/Last synced AIPe tag\s*\|\s*(\S+)/) || [])[1] || null;
  const sec = t.split(/^## Edits to upstream files.*$/m)[1] || '';
  const edited = [...sec.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map((m) => m[1]);
  return { tag, edited };
}

const git = (tree, args) => execFileSync('git', ['-C', tree, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

export function checkContract(tree = defaultTree, { tag = null } = {}) {
  const failures = [];
  const skipped = [];
  const fail = (id, expected, found, aipexSide) => failures.push({ id, fact: contract.facts.find((f) => f.id === id).fact, expected, found, aipexSide });

  const aipeSkills = dirs(path.join(tree, 'skills'));
  const plugin = read(path.join(tree, '.claude-plugin', 'plugin.json'));
  if (aipeSkills === null || plugin === null) {
    return { ok: false, unreadable: 'no skills/ or .claude-plugin/plugin.json under ' + tree, failures, skipped };
  }

  // C1
  const mine = dirs(path.join(tree, 'aipex', 'skills'));
  if (mine === null) fail('C1', 'aipex/skills/ readable', 'missing', 'nothing to compare against AIPe skills');
  for (const n of (mine || []).filter((m) => aipeSkills.includes(m))) {
    fail('C1', `no skill "${n}" in AIPe`, `AIPe skill folder "${n}" collides with aipex/skills/${n}`, `aipex/skills/${n}`);
  }
  // C2
  let name = null; try { name = JSON.parse(plugin).name; } catch { /* reported below */ }
  let mineName = null; try { mineName = JSON.parse(read(path.join(tree, 'aipex', '.claude-plugin', 'plugin.json'))).name; } catch { /* no AIPEx plugin to collide with */ }
  if (name !== contract.plugin || name === mineName) {
    fail('C2', `plugin name "${contract.plugin}"`, `AIPe plugin name is ${JSON.stringify(name)}`, 'marketplace entry and coexistence (029 §6)');
  }
  // C3
  if (!exists(path.join(tree, contract.binary))) fail('C3', contract.binary, 'missing', 'installer and docs name the aipe binary');
  // C4
  let reg = {}; try { reg = JSON.parse(read(path.join(tree, 'hooks', 'hooks.json')) || '{}').hooks || {}; } catch { /* empty */ }
  for (const [event, file] of Object.entries(contract.hooks)) {
    if (!exists(path.join(tree, 'hooks', file))) fail('C4', `hooks/${file}`, 'missing', 'AIPEx adds a hook next to it, never replaces it');
    if (!JSON.stringify(reg[event] || []).includes(`hooks/${file}`)) fail('C4', `hooks.json registers hooks/${file} under ${event}`, 'not registered', 'AIPEx adds a hook next to it, never replaces it');
  }
  // C5
  const text = [];
  for (const d of contract.aipeNameDirs) for (const f of walk(path.join(tree, d))) text.push(read(f) || '');
  const hay = text.join('\n');
  for (const n of contract.aipeNames) {
    if (!hay.includes(n)) fail('C5', `"${n}" mentioned under ${contract.aipeNameDirs.join(' or ')}`, 'no longer mentioned', `AIPEx reads .aipe/${n} (015 §3.3)`);
  }
  // C6
  for (const f of contract.licenceFiles) if (!exists(path.join(tree, f))) fail('C6', f, 'missing', 'licence and notice (029 A7)');
  // The AIPEx holder is read from aipex/package.json (author), never copied here.
  let author = null; try { author = JSON.parse(read(path.join(tree, 'aipex', 'package.json'))).author; } catch { /* reported below */ }
  if (!author) fail('C6', 'aipex/package.json author', 'missing', 'both copyright holders (029 A7)');
  else for (const f of contract.holderFiles) {
    const body = read(path.join(tree, f));
    if (body !== null) for (const h of [contract.upstreamHolder, author].filter((x) => !body.includes(x))) fail('C6', `${f} names ${h}`, 'not named', 'both copyright holders (029 A7)');
  }
  // C7
  if (!tag) skipped.push({ id: 'C7', reason: 'no tag given' });
  else {
    let files = null;
    try {
      git(tree, ['rev-parse', '--verify', `${tag}^{commit}`]);
      const ex = contract.c7Excludes.map((e) => `:!${e}`);
      files = git(tree, ['diff', '--name-only', tag, '--', '.', ...ex]).split('\n').filter(Boolean);
    } catch {
      const shallow = (() => { try { return git(tree, ['rev-parse', '--is-shallow-repository']).trim() === 'true'; } catch { return true; } })();
      if (shallow) skipped.push({ id: 'C7', reason: 'no history or tag in this clone' });
      else fail('C7', `tag ${tag} exists locally`, 'tag not found', 'UPSTREAM.md names the last synced tag');
    }
    if (files) {
      const { edited } = readUpstream(tree);
      for (const f of files.filter((x) => !edited.includes(x))) fail('C7', 'only edits listed in UPSTREAM.md', `${f} differs from ${tag} and is not listed`, 'AIPe tree must stay unchanged (029 A2)');
    }
  }
  return { ok: failures.length === 0, failures, skipped };
}

export function cli(argv, { log = console.log, err = console.error } = {}) {
  let tree = process.env.AIPE_TREE || defaultTree, tag = null, json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if ((a === '--tree' || a === '--tag') && argv[i + 1] !== undefined) { if (a === '--tree') tree = path.resolve(argv[++i]); else tag = argv[++i]; }
    else { err('usage: node scripts/contract-check.mjs [--tree <dir>] [--tag <tag>] [--json]'); return 2; }
  }
  const r = checkContract(tree, { tag });
  const code = r.unreadable ? 3 : r.ok ? 0 : 4;
  if (json) {
    const errors = r.unreadable ? [{ id: 'CONTRACT_TREE_UNREADABLE', message_en: r.unreadable }] : r.failures.map((f) => ({ id: `CONTRACT_${f.id}`, message_en: `${f.id}: ${f.found} (expected ${f.expected}; breaks ${f.aipexSide})` }));
    log(JSON.stringify({ ok: r.ok, command: 'contract-check', schemaVersion: 1, data: { failures: r.failures, skipped: r.skipped }, warnings: [], errors, needsApproval: null }, null, 2));
  } else if (r.unreadable) err(r.unreadable);
  else {
    for (const f of r.failures) err(`${f.id}: ${f.found} (expected ${f.expected}; breaks ${f.aipexSide})`);
    for (const s of r.skipped) log(`${s.id}: skipped (${s.reason})`);
    if (r.ok) log('contract ok');
  }
  return code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = cli(process.argv.slice(2));
