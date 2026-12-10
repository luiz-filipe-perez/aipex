# PARITY-F6: git hook multiplexer and branch/worktree guard

Verdict: pass. Spec: [047](../specs/047-git-integration.md). Branch `w/parity-f6` from main `c4fa21b`, no push.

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
- `tests/git-hooks.test.mjs`: 14 tests (enable/restore byte-equal, previous path restore, dry-run byte-equal, global/external/shared-worktree refusal, shell and node chain, ambiguous/symlink/dir/binary refusal, pair guard before chained hook, no write under `~/.config/git`, decisions + real commits and pushes, en/pt/es).
- Mutation: replacing the global-hooksPath refusal with `if (false) throw` made 2 tests fail (refusal test and the three-language refusal test); reverted, 14/14 green.
- Full `npm test` via `agentop run --rm` (nice, taskset 0-2): Node 24 1413 tests, 1413 pass, 0 fail, 0 skipped; Node 18.20.8 1413 pass, 0 fail, 0 skipped.

## Left for F7
Pre-push public-repo scan and trailers; `doctor --integration` hook-path report.
