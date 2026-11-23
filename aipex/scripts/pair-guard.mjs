#!/usr/bin/env node
// Git pre-commit guard: blocks a commit that stages only part of a declared file group.
// Config: .aipex/config.json  {"pairs": [["CLAUDE.md","AGENTS.md"]]}. Escape: AIPEX_PAIR_ANY=1.
import { execFileSync } from 'node:child_process';
import { check, loadPairs } from './lib/pair-core.mjs';

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

let root = process.cwd();
let staged;
let existing = null;
try {
  root = git(['rev-parse', '--show-toplevel']).trim() || root;
  staged = git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRD']).split('\0').filter(Boolean);
  existing = new Set(git(['ls-files', '-z']).split('\0').filter(Boolean));
  try {
    for (const f of git(['ls-tree', '-r', '--name-only', '-z', 'HEAD']).split('\0').filter(Boolean)) existing.add(f);
  } catch {} // no commit yet: the index is all there is
} catch (e) {
  process.stderr.write(`pair-guard: could not read the staged files (${e.message.split('\n')[0]})\n`);
  process.exit(0); // never block a commit because the guard itself could not run
}
const r = check(staged, loadPairs(root, (m) => process.stderr.write(`pair-guard: ${m}\n`)), process.env, existing);
if (r.stderr) process.stderr.write(r.stderr);
process.exitCode = r.code;
