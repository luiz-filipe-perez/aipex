# Spec 047: Git integration (local hooks, branch/worktree guard)

Status: slice F6 implemented (§3 hooks, §4 branch); §5 push policy and trailers are **F7**, planned in [HARNESS-PARITY-PLAN](../plans/HARNESS-PARITY-PLAN.md). Default install behaviour is unchanged: nothing here runs unless a person types `aipex git hooks enable --local`.

## 1. Summary

`aipex git` lets one local command compose AIPEx checks (the pair guard of [006](006-pair-guard.md), the branch guard of §4, later the F7 checks) with whatever hook the repository already has, and undo it exactly. It never touches `~/.config/git`, a global or system `core.hooksPath`, or any path outside the repository and its git dir.

## 2. Commands

| Command | Effect |
|---|---|
| `aipex git hooks enable --local [--dry-run]` | Plan, then write `<repo>/.githooks/` and set the local `core.hooksPath`. `--local` is required; `--dry-run` prints the plan and writes nothing. |
| `aipex git hooks status [--json]` | Read-only: on/off, current and previous path, per-file state (`ok`, `EDITED`, `MISSING`), chain targets, drift, runner presence. |
| `aipex git hooks restore` | Puts the previous `core.hooksPath` back (or unsets it), removes the files AIPEx wrote that are unedited, removes `.githooks/` if AIPEx created it. |
| `aipex git branch register [--branch <b>] [--task <id>]` | Records, in this worktree's own git dir, the branch (and task) the worktree is for. |
| `aipex git branch status` / `check [--op commit\|push]` | Shows the guard decision with the exact facts / returns its exit code. |
| `git.mjs hook <name>` | What the owned hook files call (not a user command): pair guard first, then branch guard. |

Exit codes: 0 done or nothing to do, 2 usage, 3 refused (nothing written). Messages come in en, pt and es ([043](043-three-languages.md)) from `scripts/lib/git-i18n.mjs`.

## 3. Hooks (R1 to R12)

- **R1** AIPEx owns whole files under `.githooks/`, never edits a user file. Each carries the second line `# aipex:git-hook v1 <name>`. A file of that name without the marker, or any other hook-named file already in `.githooks/`, is refused (it would turn active).
- **R2** Written hooks: `pre-commit` and `pre-push` always (the checks), plus one pass-through file for every executable hook of the previous hooks folder, so nothing the repository had stops running when `core.hooksPath` moves. Writes go through `safe-fs` with the repository, the worktree git dir and the common git dir as the only roots.
- **R3** Only the local scope is set (`git config --local`). Order inside a checked hook: the AIPEx runner (pair guard, then branch guard), then the previous hook; a non-zero exit from any step stops the rest and fails the git operation. A previous hook that is missing or not executable is skipped, as git itself would. Pass-through hooks `exec` the previous one so stdin and exit code are untouched (`pre-push` buffers stdin once for both steps).
- **R4** The previous folder is the local `core.hooksPath` if set (it must stay inside the repository after realpath and use only `[A-Za-z0-9._/-]`; the husky v9 layout `.husky/_` is such a path) else `<git-common-dir>/hooks`. The "previous" value is the **effective** one of the repository's own scopes (the worktree value if set, else the local one) and the scope it came from (`previous.scope`), so a husky `core.hooksPath` in the shared config is chained even when `extensions.worktreeConfig` is on. The path before the change is recorded in `<git-dir>/aipex-hooks.json` (schema `aipex/git-hooks/1`) with the sha256 of every written file. The record is written **before** `core.hooksPath` moves, so an interrupted enable is recoverable by `restore`.
- **R5** Chain safety. A previous hook is chained only when it is a regular file (not a symlink, folder, FIFO), at most 1 MiB, whose realpath stays inside the repository (or common git dir), has a readable `#!` line and no NUL byte. Shell and non-shell interpreters (node, python) are both preserved: the file is executed, never sourced or rewritten. Anything else fails closed: `CHAIN_UNREADABLE` or `CHAIN_AMBIGUOUS`.
- **R6** Refusals (exit 3, nothing written, the manual one-line alternative printed in the active language): `NOT_GIT`; `GLOBAL_PATH` when `core.hooksPath` comes from the system, global or command scope and no local value overrides it; `EXTERNAL_PATH`; `CHAIN_*`; `FOREIGN_FILE`; `BAD_PATH`; `STATE_MISMATCH` (a record exists but the effective `core.hooksPath` is no longer ours); `SHARED_CONFIG`; `.githooks` existing as a file or a symlink (`FOREIGN_FILE`); a git config lock file present (`CONFIG_LOCKED`). Every check runs before the first write; a write that still fails is rolled back (`WRITE_FAILED`, exit 3), never a stack trace.
- **R7** Worktrees. Linked worktrees of one repository share `.git/config`, so a local `core.hooksPath` would change all of them. With more than one worktree and no `extensions.worktreeConfig`, enable is refused and says why. With `extensions.worktreeConfig=true` the value is set in the worktree scope (`--worktree`) as the relative `.githooks`, and the record lives in that worktree's git dir; other worktrees are untouched. With a single worktree the shared value is the **absolute** path of `<repo>/.githooks`, so a worktree added later still finds the hooks (a relative path would resolve to a folder that does not exist there and git would run no hooks, silently); the owned hooks chain the previous hook relative to the worktree they run in. `status` in such a worktree reports the setup as on (set up from another worktree), and warns loudly when the hooks folder does not exist.
- **R8** Enable is idempotent: a second run with the files up to date changes nothing; with a stale runner path it rewrites only the differing files and keeps the original recorded previous state. It records the runtime version as a guard pin ([025](025-runtime-gc.md)) so garbage collection keeps the runner. If the runner is missing at hook time the hook warns on stderr and skips the AIPEx checks (the same posture as the installer's pre-commit block); a crash inside the runner is also fail-open; the previous hook still runs.
- **R9** Restore never clobbers: files edited since AIPEx wrote them are kept and named; a `core.hooksPath` changed by someone else is left as is. The previous value goes back in the scope AIPEx wrote to; a value from the other scope is simply uncovered again, and the empty `config.worktree` that enable created is removed. After restore the repository is equal to its state before enable, with one honest exception: a hand-written `.git/config` line comes back as git formats it (same value, `\thooksPath = x`), because git rewrites the file.
- **R10** `--dry-run` writes nothing, including the guard pin and the record.
- **R11** The installer's own pre-commit block ([008](008-installer.md)) is unchanged and independent when `enable` is off, and `enable` treats the installer's block inside the previous hook as ordinary chained content. When the effective `core.hooksPath` is an AIPEx-owned multiplexer (its `pre-commit` carries the mark), the installer writes **no** block there and says so in one line, because the multiplexer already runs the pair guard first (helper `muxCoversInstaller` in `git-hooks.mjs`); uninstall still strips an existing block.
- **R12** Nothing in `aipex git` writes `~/.config/git`, `~/.gitconfig`, a global hook, or any path outside the repository, its git dirs and `~/.aipex/state/runtime-pins.json`.

## 4. Branch/worktree guard

Opt-in by the committed file `.aipex/git-policy.json` (`paths.mjs` row `gitPolicy`, [015](015-state-paths-migration.md) §3.1): `{"branchGuard": {"enabled": true, "protected": ["main"], "defaultBranch": "main"}}`. Without the file, or with `enabled` false, the guard does nothing. AIPEx never writes this file.

- **R13** At `pre-commit` (op `commit`) and `pre-push` (op `push`) the guard refuses: a detached HEAD (except while a rebase is in progress); a protected branch (`protected`, else the default branch from `defaultBranch`, else `origin/HEAD`, plus `main` and `master`); a HEAD whose branch differs from the one registered by `branch register` for this worktree. On push the pushed refs decide: any ref that updates a protected branch is refused, and where HEAD sits is not (pushing `feat` while on `main` passes); a push with no refs still checks HEAD. No network and no service lookup.
- **R14** A policy file that exists but cannot be read (any read error but a missing file, so also no permission or a folder in its place), or has a wrong shape, **blocks** (`POLICY_BAD`): AIPEx cannot tell whether the person opted in. Only `ENOENT` means off.
- **R15** The message names every reason and prints the exact facts (branch or detached, short HEAD, worktree path, registered branch and task, protected list) and the override. The explicit override is `AIPEX_GIT_BRANCH_ANY=1 git commit ...` (like `AIPEX_PAIR_ANY` in 006): it releases only this guard and prints that it did. The registered record is `<git-dir>/aipex-branch.json`, local to the worktree, never committed.
- **R16** Decisions are a pure function (`decide` in `scripts/lib/git-policy.mjs`) tested without git.

Known limits, recorded rather than fixed in F6: a commit made during a rebase on a protected branch passes (the rebase exemption of R13); a client that runs hooks without `node` on its PATH (a graphical git client) makes the hook exit 127, the same posture as the installer's hook; a missing runner fails open with a warning.

`.githooks/` shows as untracked (`?? .githooks/`) and a `git add -A` would commit the AIPEx hooks. AIPEx does not write `.git/info/exclude`; add the line `/.githooks/` there yourself if you do not want to commit them (or commit them on purpose, to share the chain with the team).

## 5. Push policy and trailers (F7)

Reserved: pre-push public-repository scan, metadata trailers. Not implemented here; F7 extends `git-policy.mjs`, `git-i18n.mjs` and adds the hook runner checks in the order pair guard, branch guard, push policy.

## 6. Acceptance

`aipex/tests/git-hooks.test.mjs`: enable/restore byte-equal, previous hooksPath restore, dry-run byte-equal, global/external/shared-worktree refusals, shell and non-shell chain, ambiguous and unreadable chain, pair guard before the chained hook, no write under `~/.config/git`, detached/default/wrong-worktree/push decisions, end-to-end commits and pushes, three languages. Round 2: husky-style effective previous hook with per-worktree config, a worktree added after enable, an unreadable policy file and a folder, `.githooks` as a symlink or a file and a config lock (exit 3, bytes equal, three languages), installer after enable, push judged by pushed refs.
