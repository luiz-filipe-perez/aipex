# PARITY-F6: git hook multiplexer and branch/worktree guard

Verdict: round 2 fixes applied after the QA (see the last section); round 1 verdict was not approved. Spec: [047](../specs/047-git-integration.md). Branch `w/parity-f6` from main `c4fa21b`, no push.

## What shipped
- `aipex git hooks enable --local [--dry-run] | status [--json] | restore`: AIPEx-owned files in `.githooks/`, local (or per-worktree) `core.hooksPath` only, previous path recorded in the git dir (intent first), previous hooks chained by `exec`, exact restore.
- `aipex git branch register|status|check` and the hook runner `git.mjs hook <name>`: pair guard (006) first, then the opt-in branch guard (detached HEAD, protected/default branch, worktree not matching the registered branch, push to a protected branch; override `AIPEX_GIT_BRANCH_ANY=1`).
- New files: `scripts/git.mjs`, `scripts/lib/git-hooks.mjs`, `git-policy.mjs`, `git-i18n.mjs`; `paths.mjs` row `gitPolicy` + spec 015 row; one import, one dispatch line and three command descriptions in `install.mjs`. No other shared file touched (golden `harness-golden.json` lists runtime files: 4 lines added).

## Decisions (autonomous)
- Linked worktrees share `.git/config`: refuse unless `extensions.worktreeConfig=true`, then set via `--worktree` (spec R7).
- A non-readable/foreign policy file blocks (cannot tell if opted in); a crashed or missing runner fails open (same posture as the installer hook).
- A rebase in progress is not treated as a detached HEAD.
- Global hooksPath is refused only when no local value overrides it.
- The F2 golden runtime list changed (new scripts); F3/F4 will touch the same file: expect a trivial merge on that JSON.

## Evidence
- `tests/git-hooks.test.mjs`: 20 tests (enable/restore byte-equal, previous path restore, dry-run byte-equal, global/external/shared-worktree refusal, shell and node chain, ambiguous/symlink/dir/binary refusal, pair guard before chained hook, no write under `~/.config/git`, decisions + real commits and pushes, en/pt/es).
- Mutation: replacing the global-hooksPath refusal with `if (false) throw` made 2 tests fail (refusal test and the three-language refusal test); reverted, 14/14 green.
- Full `npm test` via `agentop run --rm` (nice, taskset 0-2): Node 24 1413 tests, 1413 pass, 0 fail, 0 skipped; Node 18.20.8 1413 pass, 0 fail, 0 skipped.

## Round 2 (fixes after the QA review)
- BLOCKER: the previous `core.hooksPath` is now the effective value of the local and worktree scopes, with the scope it came from (`previous.scope`); restore puts it back in the right scope. Test: husky-style `.husky` in the shared config with `extensions.worktreeConfig=true`.
- Worktree added after enable: the shared value is now the absolute `<repo>/.githooks`, so the new worktree runs the same hooks; its `status` says "set up from another worktree" and warns if the folder is missing. Decision recorded in spec 047 R7.
- An unreadable policy (no permission, or a folder) fails closed; only a missing file means off. `.githooks` as a file or symlink and a git config lock are refused before anything is written (exit 3, en/pt/es), and a write that still fails is rolled back.
- Installer after enable: no block is written into the AIPEx hook (one line says so); the pair guard still runs through the multiplexer; restore leaves nothing behind. The install.mjs change is one import and one call.
- Also: restore removes the empty `config.worktree` it created; R9 now says "equal value" for a hand-written config; the push guard looks at the pushed refs, not HEAD; the extra test-log file is gone (evidence lives here); the untracked `.githooks/` note and the limits (rebase, missing `node`) are in the spec.
- Mutation: reading the previous value from the worktree scope only (the old behaviour) made the husky test fail; reverted.
- QA probes a to h re-run on the fixed code: refusals now exit 3 with nothing written, the previous hook keeps running with per-worktree config, a new worktree runs the hooks, an unreadable policy blocks, no FAIL.
- Full `npm test` via `agentop run --rm` (nice, taskset 0-2): Node 24.16.0 1419 tests, 1419 pass, 0 fail, 0 cancelled, 0 skipped; Node 18.20.8 1419 pass, 0 fail, 0 skipped.

## Left for F7
Pre-push public-repo scan and trailers; `doctor --integration` hook-path report.
