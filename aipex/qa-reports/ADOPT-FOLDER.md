# QA report: `aipex adopt` (spec 045)

Verdict: delivered for review. Author: Claude Sonnet 5.5 (worker). Branch `w/adopt-folder`, no push.

## What was built
- `aipex adopt <folder> [--to] [--dry-run] [--json]` and `aipex adopt --undo <record> [--dry-run]`: `scripts/adopt.mjs`, `scripts/lib/adopt-core.mjs`, `scripts/lib/adopt-i18n.mjs` (en/pt/es), `symlinkGuarded`/`removeLinkGuarded` in `safe-fs.mjs`, path row `adopt` (spec 015), spec 045, installer hint (one line), docs (README en/pt, three guides), CHANGELOG Unreleased with Breaking / Migration.
- Steps recorded one by one in `~/.aipex/adopt/<date-time>.json` (`aipex/adopt/1`): move, link, worktrees, history, claudejson. A failure undoes the steps done, in reverse order.

## Tests (`tests/adopt.test.mjs`, throwaway HOME and folders only)
- Dry run: exact names of worktree, history folders (a sibling `aipe-work-2` is excluded), settings keys, rc mention, no process; hash of the whole HOME identical before/after; no `~/.aipex` created.
- Apply: link points to the new folder, `.aipe/` hash identical, worktree `git status` works and points to the new repo, history renamed, settings keys copied (old kept). Undo: hash of the whole tree equal to the original (ignoring the record folder and `.git/index`), settings file byte-identical, second undo refused.
- Refusals (exit 12): live `sleep` inside (named by pid, killed by pid), destination exists, source is a link, destination inside source; usage errors (exit 2). Mid-way failure (hook at `claudejson` and at `link`): tree restored, record `failed`.
- History name already existing is skipped, not merged. Undo leaves a settings file changed after the adoption. Installer hint once, Spanish, none on dry run or `aipex-*`. Three-language parity includes the adopt table.

## Suite
- Node 24.16.0: 1314 tests, 1314 pass, 0 fail, 0 skipped.
- Node 18.20.8: 1314 tests, 1314 pass, 0 fail, 0 skipped.
- The golden install list (`tests/fixtures/harness-golden.json`) gained the 3 new script files (the only change).

## Mutations (each shown failing, then reverted)
1. Dry run writes (`mkdir ~/.aipex` in `buildPlan`): fails the dry-run test (and two that check nothing was written).
2. Undo broken (move-back removed): fails the apply+undo, mid-way-failure and changed-settings tests.
3. Live-process refusal disabled: fails the live-process test.

## Decisions and what is left
- Exit codes: 12 refused, 1 failed and undone, 2 usage. Dry run of something that would be refused exits 12.
- History encoding: every non-alphanumeric, non-`-` character becomes `-` (covers `/` and `.`). Subfolder history is accepted only when the `cwd` in its first `.jsonl` is inside the folder.
- Settings files undone only when their hash is still the one written; otherwise left and reported (R7).
- Not done: the real machine (64 GB folder, 15 worktrees) was not touched; processes are not checked off Linux; a running assistant keeps its cached path (close sessions first); `.claude.json` is rewritten with `JSON.stringify` (key order kept, formatting normalised to 2 spaces if the original was multi-line).
