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

## Round 2 (QA findings, all fixed)

Each fix has a test that fails on the round 1 code (run against a clean checkout of `e7693fa`) and passes now.

1. Worktrees inside the folder (`repo/.worktrees/w1`): every repository with more than one worktree is planned and repaired, from the new place, with the list read from git; the step now runs BEFORE the link, because while the old path still resolves git thinks nothing is broken and keeps the old pointers. Each worktree is then checked without the link: `rev-parse --git-dir` and `--show-toplevel` work, no pointer goes through the old path, `worktree prune -n` lists nothing.
2. History of subfolders: `cwd` is looked for line by line in every `.jsonl` (up to 50 files, 64 MiB each); what has none is `undecided`, listed in the dry run and in the apply output, never touched.
3. `projects` reachable through a link is planned once (by real path); skipped items show in text and `--json`, in the dry run and after applying.
4. `.claude.json`: read again right before the swap, merge redone up to 3 times, then abort and undo (the other session's writes are kept).
5. Undo: an item that cannot be put back is a warning and the exit is 1 (`undo-incomplete`); the undo asks git for the worktrees again.
6. History items are written to the record as `pending` before the rename.
7. `git status` replaced by `rev-parse`; running from inside the folder gets its own message ("run it from outside").
8. New tests: repo with only inner worktrees; nested repo with external plus inner worktree; `linked` real case; `CROSS_FS` (injected device ids) and `DEST_PARENT_MISSING`; `projects` as a link; record before execution.

Mutations (each shown failing, then reverted): deleting the `linked` loop in `repairAll` fails "linked real case"; deleting the `c.save()` that records a step before it runs fails "record is written before each step".

Order change worth knowing: the steps are now `move, worktrees, link, history, claudejson` (R5 in the spec).


## Round 3 (QA reconfirmation)

1. Regression fixed: a worktree already broken before the adoption (folder deleted by hand) used to pass the dry run and end in FAILED_PARTIAL. Now `buildPlan` runs `git worktree prune -n -v` per repository and refuses with `WORKTREE_ALREADY_BROKEN` (en/pt/es, names the repository and the fix `git -C <repo> worktree prune`) in the dry run and in apply. The check after the repair only fails for entries that were not already known. New test: "a worktree already broken before the adoption is refused ...".
2. Documented (spec 045, R11 and Notes): the old path has no link while the repair runs, so close all sessions and programs using the folder first; `.claude.json` keeps a minimal race window with an assistant session open outside the folder, so close assistant sessions before applying.
