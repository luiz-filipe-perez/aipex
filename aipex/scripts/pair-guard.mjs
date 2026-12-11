#!/usr/bin/env node
// Git pre-commit guard: blocks a commit that stages only part of a declared file group.
// Config: .aipex/config.json  {"pairs": [["CLAUDE.md","AGENTS.md"]]}. Escape: AIPEX_PAIR_ANY=1.
import { execFileSync } from 'node:child_process';
import { check, loadPairs } from './lib/pair-core.mjs';

const BIG = 256 * 1024 * 1024; // a huge commit can stage many paths; never fail on buffer size

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: BIG });
}
const names = (out) => out.split('\0').filter(Boolean);

let root = process.cwd();
let staged;
let existing = null;
let pairs;
try {
  root = git(['rev-parse', '--show-toplevel']).trim() || root;
  staged = names(git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRD']));
  pairs = loadPairs(root, (m) => process.stderr.write(`pair-guard: ${m}\n`));
  // Ask git only about the group members, never the whole repository (tens of thousands of files).
  const members = [...new Set(pairs.flat())];
  existing = new Set();
  if (members.length) {
    const lit = ['--literal-pathspecs'];
    for (const f of names(git([...lit, 'ls-files', '-z', '--', ...members]))) existing.add(f);
    try {
      for (const f of names(git([...lit, 'ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', ...members]))) existing.add(f);
    } catch {} // no commit yet: the index is all there is. -r: a folder named as a member is not a file of the group
  }
} catch (e) {
  process.stderr.write(`pair-guard: could not read the staged files (${e.message.split('\n')[0]})\n`);
  process.exit(0); // never block a commit because the guard itself could not run
}
const r = check(staged, pairs, process.env, existing);
if (r.stderr) process.stderr.write(r.stderr);
process.exitCode = r.code;
