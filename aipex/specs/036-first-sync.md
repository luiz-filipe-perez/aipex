# 036: the first sync of an AIPe tag

Status: runbook + check implemented and QA-036 resolved (§7 q1: runbook, no sync script). Run the check: `node aipex/scripts/sync-check.mjs [--tree <dir>]` from the repo root, or `node scripts/sync-check.mjs` from `aipex/` (both work; exit 0 ok, 4 problem, 3 tree has no UPSTREAM.md, 2 usage). The merge itself is still not done. Related: [029](029-fork-of-aipe.md) §5, §8 step 12, §10 A5, A11, [035](035-contract-check.md), [026](026-sync-upstream.md) (a different "upstream", the policy folder). No merge is done by this spec. Every command below is a plan for a later session with the owner's yes.

## 1. Problem

029 decides the policy (merge tags, never rebase, prove two gates) but nobody has done a sync yet. `UPSTREAM.md` says v1.19.0 at `ba0c7f4`, taken when the fork was created by history import, not by a merge from a tag. The first real sync will find what the policy missed: the remote setup, where the tag comes from, what "clean" means with the root tree plus `aipex/`. This spec turns 029 §5 into a runbook so the first sync is a checked procedure, and defines what the PR must show so a reviewer can accept it without redoing the work.

## 2. Preconditions

| # | Condition | How it is checked |
|---|---|---|
| P1 | The fork's `main` is clean and `aipex-ci` passes | `git status`, CI result |
| P2 | `upstream` remote exists, fetch only, push URL invalid (029 §5.1, A9) | `git remote -v`; `git push upstream` fails |
| P3 | A new AIPe tag `v*` is newer than the one in `UPSTREAM.md` | `git fetch upstream --tags`; compare |
| P4 | The contract check of [035](035-contract-check.md) is merged on `main` | file and test exist |
| P5 | The commit in `UPSTREAM.md` is an ancestor of `main` (A5) | `git merge-base --is-ancestor <sha> main` |
| P6 | The owner said yes to the sync (029 §8 step 12: yes only to merge, but the first run is also announced) | owner message |

Known gap found while writing: today the clone has no `upstream` remote (the existing remote named `aipex` points at a local path) and `UPSTREAM.md`'s commit `ba0c7f4` is "upstream `main`", not a tag. P2 and P5 may therefore fail on the first run; the runbook's step 1 repairs them first, as its own small PR, so the sync PR itself stays a pure merge.

## 3. Flow

1. **Prepare the remote** (own PR if anything changes). `git remote add upstream https://github.com/blpsoares/aipe.git`, `git remote set-url --push upstream no_push`, `git fetch upstream --tags`. Record the result in the PR text. Create the mirror branch `upstream-main` (fast-forward only, no AIPEx commit on it; 029 §5.1).
2. **Pick the target tag.** The newest `v*` tag on `upstream/main`, not on `dev` (029 §5.1, owner decision 6). The PR title names it.
3. **Branch.** `git switch -c sync/aipe-<tag> main`.
4. **Merge.** `git merge --no-ff <tag>`. Never rebase, never squash (029 §5.2): the merge commit is the record of what was absorbed. If Git reports conflicts, stop and use the table of 029 §5.4; resolve in favor of upstream for files in `UPSTREAM.md`'s edit table, then re-apply the one-line guard.
5. **Re-check the 029 §3.3 edits.** `release.yml` still guarded by `github.repository == 'blpsoares/aipe'`, `dependabot.yml` still `open-pull-requests-limit: 0`, `bunfig.toml` still ignores `aipex/**`. A merge that silently reverts a guard is the highest-risk outcome (029 R3), so this is a test, not a glance (see §5, T3): `node aipex/scripts/sync-check.mjs` after the merge.
6. **Rewrite `UPSTREAM.md`** in the same PR: tag, commit, date, compatibility line "AIPEx x.y.z tested against AIPe a.b.c", the edits table, carried patches.
7. **Gate 1, AIPe's own** (029 §5.6 item 1): `bun install`, `bun run typecheck`, `bun test`, `bun run build:host`, boot smoke. Runs from AIPe's `ci.yml` on the PR; the runbook also lists the local commands.
8. **Gate 2, AIPEx's own**: `cd aipex && npm test` on Node 18 and current (`UPSTREAM.md` already names the new tag, so its contract check, 035 R6, compares with it), plus `node scripts/contract-check.mjs --tag <new-tag>` from `aipex/`, and `tests/budget.test.mjs`.
9. **Fix in `aipex/` only.** If a gate fails because AIPe changed something AIPEx reads, the fix is a commit under `aipex/` (029 §5.4 row 4). A needed change in AIPe's own files is not made in the sync PR; it becomes a listed temporary patch plus an upstream PR (029 §7), and `UPSTREAM.md` records it.
10. **Open the PR** into the fork's `main` (owner's yes needed to push and open it; this spec does neither). The PR text uses the evidence list of section 4.
11. **Merge** only with the owner's yes (029 §8 step 12). Merge commit, not squash.
12. **After merge.** Fast-forward `upstream-main` to the tag; tag the fork only if a release is intended (029 §12 item 10: by hand, not part of the sync).

## 4. What the sync PR proves

The PR body has these, each with the command and its result pasted; a missing line blocks the merge.

| # | Evidence | Backs |
|---|---|---|
| E1 | `git merge-base --is-ancestor <upstream-sha-in-UPSTREAM.md> HEAD` exits 0 | A5 |
| E2 | `git diff <tag> HEAD --stat -- . ':!aipex' ':!NOTICE' ':!UPSTREAM.md' ':!.github'` is empty, and `git diff <tag> HEAD -- .github` shows only `aipex-*` workflows, `.github/README.md` and the 029 §3.3 guards | A2 |
| E3 | Gate 1 green (CI link) | A4 |
| E4 | Gate 2 green on Node 18 and current, with `contract ok` from `node scripts/contract-check.mjs --tag <new-tag>` | A3, A6 |
| E5 | Conflict list: "none", or the files and how each was resolved by the 029 §5.4 row | A11 |
| E6 | `git push upstream` was tried in a dry run and failed | A9 |
| E7 | `git diff --name-status <old-tag> <new-tag> -- skills/` pasted: new and removed AIPe skill folders as information (035 §6 item 3: the check itself keeps no such list) | R1 |
| E8 | `UPSTREAM.md` diff | 029 §5.5 |

## 5. Tests

The flow is mostly Git commands, so the tests run in a throwaway repository built by the test (no network, no real HOME, no push), as 029's dry run (§8 step 6) does.

| # | Test |
|---|---|
| T1 | A fake upstream repo with tag `v1` and a fork cloned from it plus an `aipex/` folder: merging tag `v2` that touches only root files is conflict-free and leaves `aipex/` byte-identical. |
| T2 | A `v2` that edits `release.yml` conflicts on the guard line only; the documented resolution (take upstream, re-apply guard) yields a file that passes T3. |
| T3 | A check (in `scripts/`, a separate check from 035 C7, which is a diff against the `UPSTREAM.md` list; both read that list) that the three 029 §3.3 edits are present in the merged tree; it fails if the guard is gone. |
| T4 | The `UPSTREAM.md` parser reads the tag, commit and table; a commit that is not an ancestor fails (A5). |
| T5 | A `v2` with a skill folder named like an AIPEx skill: merge is clean, gate 2 fails by 035 T2, which is the point (clean Git, broken contract). |
| T6 | Rebase and squash are not offered by any script of this spec (nothing to test but the absence; grep in the test over `sync-check.mjs`, the only helper; steps 3 to 5 are manual git per q1). |

Open question 1 is resolved (§7 q1): the flow stays a documented runbook and no helper script such as `scripts/sync-tag.mjs` exists; the only script is the check `aipex/scripts/sync-check.mjs`. T1, T2 and T4 are written against plain `git`.

## 6. What it does not cover

- Creating or pushing anything on GitHub: pushing the branch, opening the PR, merging it. Each needs the owner's yes (029 §8, step 12 and the standing rule in AGENTS.md).
- The scheduled watch job `aipex-upstream-watch.yml` (029 §5.3): a later spec or a small addition to 029, because it only opens an issue.
- Contributing back to AIPe (029 §7).
- Syncing `dev` or an untagged commit.
- Resolving a semantic break in AIPe (a renamed command AIPEx calls). The check names it; the repair is ordinary AIPEx work with its own spec change.
- The old repository rename (029 §8 step 10).

## 7. Open questions

1. **Runbook or script?** Decided: runbook (§3 of this file) plus one read-only check, `aipex/scripts/sync-check.mjs` (T3 guards present, T4/A5 commit is an ancestor; run from `aipex/`, exit 0 `sync ok`, 4 on a problem). Steps 3 to 5 stay manual git; tests are `tests/sync.test.mjs` (T1 to T6). A script for the steps only if the second sync repeats them.
2. **First target.** Is there a tag newer than v1.19.0 at the time of the first sync? If not, the first run is a rehearsal: the same flow merging the already-imported v1.19.0 should be a no-op, which also proves P5. Proposed: do the rehearsal first, in a throwaway clone, before the owner is asked for anything.
3. **`ba0c7f4` is a commit, not a tag.** Proposed: the first real sync moves `UPSTREAM.md` to a tag; the sentence "Last synced AIPe commit" stays for traceability.
4. **Remote name.** The clone's current remote `aipex` points at a local path. Proposed: leave it alone; `upstream` is added beside it, and the runbook names `origin` and `upstream` only.
5. **Who runs gate 1 locally** if bun is absent on the machine? Proposed: CI result is enough evidence (E3); the local commands are a convenience.
6. **Conflict in `aipex/`-adjacent root files** (`NOTICE`, `UPSTREAM.md`, `.github/README.md`) if AIPe adds the same name: rename the fork's file and record it (029 §5.4 row 3). Proposed: no rule beyond that until it happens.

## 8. Propose, local only

Follow-up to §7 q1 (idea 9 of `docs/IDEIAS-POS-V1.md`, local half only): automates steps 2–5 and 8 of §3 locally without touching the network (unless `--fetch` is explicitly passed) and without pushing or opening a PR.

- **Command:** `node aipex/scripts/fork-sync.mjs propose [--tree <dir>] [--tag <tag>] [--fetch] [--out <file>] [--json]` (or from `aipex/`: `node scripts/fork-sync.mjs propose ...`).
- **Why this name:** `scripts/fork-sync.mjs` is named for syncing the AIPEx fork repository against AIPe tags, distinct from `scripts/sync-upstream.mjs` (`aipex sync-upstream`), which syncs a user workspace's policy folder.

### 8.1 Local flow (steps 2–5 and 8 of §3)

1. **Preconditions:** `--tree` (default: repository root) must be a git repository root with `UPSTREAM.md`, a `main` branch, and a clean working tree (`git status --porcelain` empty). A dirty working tree or dirty `main` is refused (exit 4, `DIRTY_TREE`). If `--out <file>` is given, validate it **before** creating any branch: its parent directory must exist and be writable, the destination must not be a symlink or non-regular file, and it must not overwrite a git-tracked file in the tree.
2. **Optional fetch:** Only when `--fetch` is passed, run `git fetch upstream --tags` and `git fetch upstream main`. Without `--fetch`, never touch the network.
3. **Pick target tag (§3 step 2):** If `--tag <tag>` is passed, require a simple tag name (no `^`, `~`, `:`, `..`, whitespace, or leading `-`; resolved as `refs/tags/<tag>`; invalid syntax exits 2 `BAD_TAG`, missing tag exits 4 `TAG_NOT_FOUND`); otherwise pick the newest `v*` tag reachable from `upstream/main` (`git tag --merged upstream/main --list 'v*' --sort=-v:refname`). If no `v*` tag is newer than `UPSTREAM.md`'s `Last synced AIPe tag` or the chosen tag is already an ancestor of `main` (`git merge-base --is-ancestor <tag> main`), nothing is needed: exit 0 (`status: "up_to_date"`) without creating a branch or draft.
4. **Branch (§3 step 3):** Create `sync/aipe-<tag>` from `main` (`git switch -c sync/aipe-<tag> main`). If `sync/aipe-<tag>` already exists, refuse (exit 4, `BRANCH_EXISTS`).
5. **Merge (§3 step 4):** Run `git merge --no-ff --no-edit refs/tags/<tag>`. Never rebase, never squash. On merge conflict: capture conflicting files (`git diff --name-only --diff-filter=U`), run `git merge --abort` so no half-merge remains, switch back to the exact starting ref/commit (including detached `HEAD`) and delete `sync/aipe-<tag>`, report the conflicting files (`MERGE_CONFLICT`, exit 4), and write no draft.
6. **Checks (§3 steps 5 and 8):** Run `sync-check` (`checkEdits` + `checkAncestor`) and `contract-check` (`checkContract(tree, { tag })`). If either fails, report the failures and exit 4 (`CHECK_FAILED`); `sync/aipe-<tag>` is kept for inspection (not auto-deleted) and the error message states how to remove it (`git switch <start> && git branch -D sync/aipe-<tag>`).
7. **PR draft:** Write a text/Markdown draft file (default: `<git-dir>/sync-propose-<tag>.md` via `safe-fs.mjs` so the working tree stays clean, or `--out <file>`) containing §4 evidences **E1**, **E2**, **E4** (local checks only: `sync-check` and `contract-check`), **E5** (`none`), and **E7**, each with the exact command and its result.

### 8.2 Prohibitions

The command **never** runs `git push`, never opens a PR, never invokes `gh`, never modifies `main`, never creates a git tag, and never touches the network unless `--fetch` is explicitly passed.

### 8.3 Output and exit codes

- `--json` emits one Spec 012 envelope: `{ ok, command: "fork-sync propose", schemaVersion: 1, data, warnings, errors, needsApproval: null }`.
- Exit codes: `0` success or up-to-date, `2` usage error, `3` tree unreadable or missing `UPSTREAM.md`, `4` dirty tree, branch exists, merge conflict, or check failure.

### 8.4 Acceptance criteria

1. **A1 (Clean sync + draft):** Given a clean fork repo with `UPSTREAM.md` and a newer `v*` tag on `upstream/main` with no conflicts, `propose` creates `sync/aipe-<tag>` from `main`, merges `--no-ff`, passes `sync-check` and `contract-check`, and writes the PR draft containing E1, E2, E4 (local), E5, and E7 with commands and results (exit 0).
2. **A2 (Conflict safety):** When `git merge --no-ff <tag>` conflicts, `propose` aborts the merge (`git merge --abort`), leaves no half-merge or dirty state, reports the conflicting file(s) (`MERGE_CONFLICT`, exit 4), and writes no PR draft.
3. **A3 (Up-to-date):** When no `v*` tag on `upstream/main` is newer than `UPSTREAM.md` (or the tag is already an ancestor of `main`), `propose` exits 0 without creating a branch or draft.
4. **A4 (Dirty tree refused):** When the working tree has uncommitted changes, `propose` refuses before creating any branch or merging (exit 4, `DIRTY_TREE`).
5. **A5 (No forbidden operations):** `fork-sync.mjs` never executes `push`, `gh`, `rebase`, `squash`, `tag`, or `fetch` without `--fetch`, and never modifies `main`.
6. **A6 (Spec 012 envelope):** `--json` returns a valid Spec 012 envelope (`ok`, `command`, `schemaVersion: 1`, `data`, `warnings`, `errors`, `needsApproval: null`) for success, up-to-date, and error cases.
