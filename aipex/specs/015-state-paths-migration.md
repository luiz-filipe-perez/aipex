# Spec 015: State paths and layout migration

Status: implemented; audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: the single source of truth for every path AIPEx reads or writes, who owns each file, and the idempotent migration from earlier paths. No code in this spec. Resolves review finding C1 (two names for product state).
Related: [006](006-pair-guard.md), [008](008-installer.md), [009](009-workspace-and-i18n.md), [012](012-config-management.md), [013](013-project-adjustments.md), [014](014-token-budget.md). Reserved owners: 010 (router), 016 (effective config), 017 (limits), 018 (leadership handoff), 019 (Agentistics adapter).

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Migration](#4-migration)
5. [Installer, uninstall and phase-1 workspaces](#5-installer-uninstall-and-phase-1-workspaces)
6. [Limits](#6-limits)
7. [Acceptance criteria](#7-acceptance-criteria)
8. [Test plan](#8-test-plan)
9. [Open questions](#9-open-questions)
10. [Changes required elsewhere](#10-changes-required-elsewhere)

## 1. Problem

Three documents name the product's state differently. What the grep over this repository shows today (2026-11-24):

| Where | Path used | Verdict |
|---|---|---|
| Shipped code: `aipex/scripts/lib/common-workspace.mjs:35,38-40`, `aipex/scripts/lib/pair-core.mjs:11`, `aipex/install.mjs:81,149,151,188`, `aipex/scripts/role.mjs:71` | `<ws>/.aipex/`, `~/.aipex/` | Already correct. Phase 1 never wrote `.aipe/mod/` or `~/.aipe/`. |
| `README.md:49-64`, specs 004, 006, 008, 009, 012, 013 | `.aipex/`, `~/.aipex/` | Correct. (The review quoted `Spec 012 §1` as mixing `~/.aipe/`; the current text uses `~/.aipex/` everywhere, throughout Spec 012.) |
| Router design note (outside this repo) | `.aipe/mod/router/{catalog,policy,ledger}.json(l)` | Old. Writes into AIPe's folder. |
| Router design note (outside this repo), `sync-upstream` | `.aipe/model-policy.yaml`, `.aipe/execution-policy.yaml` (written by `aipex sync-upstream`) | Old. Writes AIPe-owned files. |
| Adapter design note (outside this repo) | `.aipe/mod/roles/`, `.aipe/mod/config.json`, `.aipe/mod/nay/` | Old. |
| Marker checks: `common-workspace.mjs:25`, `aipex/install.mjs:179,188`, `resolve-core.mjs:1,131-168`, `role.mjs:26,50`, specs 004:48, 005:17,42, 007:29, 009:23, 014:31-36,74 | `.aipe/` (marker, `brain.yaml`, `personas*`) | Correct and intentional: read-only. |
| `~/.aipe/workspaces.json` (exists on the author's machine; no AIPEx file mentions it) | `~/.aipe/` | Belongs to AIPe. AIPEx never reads or writes it. |
| `~/.aipex/roles/qa-session-42.json` (author's machine) | user-level `roles/` | Stray test leftover; roles are workspace-only (`004:18`). |

So the real risk is not phase-1 code. It is the designs for 010 and 019, which would create a second tree, and the missing rules for ownership, migration and uninstall. Without them a user can end up with `.aipe/mod/`, `.aipex/` or both, and scripts that read different ones.

## 2. Principles

1. `.aipe/` is AIPe's. AIPEx only reads it (marker, `brain.yaml`, `personas.yaml`, `personas/`). AIPEx never creates, edits or deletes anything under `.aipe/` or `~/.aipe/`. One narrow exception exists in 4.6 and needs a human flag.
2. All AIPEx state in a project is under `<workspace>/.aipex/`; all user state under `~/.aipex/` (Windows: `%USERPROFILE%\.aipex\`; `AIPEX_HOME` replaces it, `009:27-29`).
3. A workspace is still "a folder that contains `.aipe/`" (`009:23`). That is the marker; nothing else is.
4. One path module. Every path in section 3 is built by one helper (`aipex/scripts/lib/paths.mjs`, grown from `common-workspace.mjs:35-40`). No other file concatenates `.aipex` or `.aipe`.
5. One owner per file. Other specs cite this table; they do not repeat the tree.
6. Layers keep their meaning from 012: shared by git (workspace) never holds accounts, commands or secrets (`Spec 012 §1.1`).
7. Migration is additive, idempotent, reversible and leaves AIPe's folder untouched.

## 3. Contract

### 3.1 Project tree: `<workspace>/.aipex/`

"Git" says what the installed `.aipex/.gitignore` does (3.4).

| Path | Owner (spec / script) | Git | Purpose |
|---|---|---|---|
| `layout.json` | 015 / migrate | committed | `{"schema":"aipex/layout/1","layout":1,"migratedAt":"...","from":[...]}`. Present means layout 1. Written last by a migration. |
| `config.json` | 009, 006, 008 / `common-workspace.mjs`, `pair-core.mjs`, `aipex/install.mjs` | committed | Workspace-level tool settings. Today: `pairs`; later the tightening value of `agentistics.mode` (019). Same file name as the user file, a different key allowlist (see 3.5). |
| `workspace.json` | 012 / `aipex config` | committed | Workspace id, preset reference, schema version (`Spec 012 §7.1`). |
| `policy.json` | 012 / `aipex config --layer workspace` | committed | Tighten-only team policy (`Spec 012 §1.2`). Contains no accounts. |
| `presets/*.json` | 012 | committed | Team presets. |
| `journal.jsonl` | 012 / `aipex config` | committed | Workspace-layer changes, append-only, no personal facts (`Spec 012 §3`). |
| `adjustments.md` | 013 | committed | Shared project adjustments (`Spec 013 §3.1`). |
| `adjustments.local.md` | 013 | ignored | One person's adjustments (`Spec 013 §3.1`). |
| `manifest.json` | 008 / installer | committed | Files the installer touched, with hashes (`Spec 012 §7.1`; schema `aipex/manifest/1`; content per 021 §3.3). |
| `personas.cortex.yaml` | 023, 005 / `resolve-core.mjs` | committed | Overlay registry of Cortex personas (023 §3.9); AIPEx never writes `.aipe/personas.yaml`. |
| `personas/<repo>/<slug>/` | 023, 005 / `resolve-core.mjs` | committed | Reference copies of Cortex persona `SKILL.md` (the general Cortex uses `_general` as `<repo>`), byte-equal to the installed file (005 §2). |
| `roles/<id>.json` | 004, 018 / `role.mjs` | ignored | Live role records (`role.mjs:71,93`). Session-bound, not for sharing. |
| `handoffs/<product>-<front>.md` | 018 | committed | Leadership handoff documents (018 §3.1); one per front, `<product>-management.md` for arrangement B. Must survive a clone, so it is committed. Content owned by 018. Decided by consolidator; owner may override. |
| `router/ledger.jsonl` | 010 | ignored | Append-only dispatch ledger. Cites accounts by id only. |
| `router/ledger.lock` | 023 / `aipex cortex` | ignored | Short-lived lock held while `aipex cortex` re-checks caps and appends (023 §3.11); taken and broken with the protocol of §4.3.1 (stale only when its holder is dead). |
| `router/learned.json` | 030 / `aipex learn` | ignored | Learned floors, schema `aipex/learned-floors/1`; ids, enums and counts only (030 §3.4). Owner: the shell. |
| `cortex/<id>/` | 023 / `aipex cortex` | ignored | Per-consult state: `brief.md`, `report.md`, `drafts/`, `pending.json`, `baseline.json` (023 §3.5, §3.6, §3.11). |
| `upstream/` | 010 / `aipex sync-upstream` | ignored | Proposed text for AIPe-owned policy files (3.6). |
| `nay/` | 019 | ignored | `roster.json` (`aipex/nay-roster/1`) and `README.md` of 019 §3.5, written only while the Agentistics adapter is active (owner decision 2026-11-24). |
| `reports/` | 034 / `aipex report` | ignored | Local problem-report drafts `<id>.md` and `<id>.json` (034 R2); redacted, never sent by AIPEx. |
| `git-policy.json` | 047 / `aipex git` | committed | Opt-in git policy, schema-free object with a `branchGuard` key (`enabled`, `protected`, `defaultBranch`); read only, never written by AIPEx (047 §3). |
| `.gitignore` | 015 / installer | committed | The ignore list for the rows marked "ignored" (3.4). |
| `.migrate/<id>/` | 015 / migrate | ignored | Per-run backup and report (section 4). |

Also in `handoffs/` (owner 018, §3.9; `aipex/scripts/handoff.mjs:57-59`): the packet `<id>.json`, its optional rendering `<id>.md` and a transient `<id>.lock`. Transient locks of a migration run (`.aipex/.migrate.lock`, `~/.aipex/state/.migrate.lock`, protocol 4.3.1; `aipex/scripts/lib/paths.mjs:16,27`) are not table rows; `.migrate.lock` and `handoffs/*.lock` are ignored by two extra `.aipex/.gitignore` lines (COHERENCE.md P3). These are prose, not rows, because the path test (P1) pins the tables to one row per helper entry.

Spec 014 persists nothing: the budget is measured, not stored. Spec 016 persists nothing: the effective configuration is computed from the layers on every call and passed to the router as an object (decision D2); there is no cache file.

### 3.2 User tree: `~/.aipex/`

| Path | Owner | Purpose |
|---|---|---|
| `layout.json` | 015 | Same shape as 3.1, for the user tree. |
| `config.json` | 012, 009 | User settings: language, editor, `liveSessionsCommand`, `sessionIdEnv` (`README.md:64-68`), `limits.cli.<harness>.command` and `limits.manualCaps` (017 §3.7), `agentistics.mode`, `hints.*` (019 §3.1). The only file that may carry commands. |
| `accounts.json` | 012 | Account profiles. Never in a workspace. |
| `policy.json` | 012 | User policy. |
| `catalog.json`, `plans.json` | 012 (shipped default, local edits) | Model and plan facts, price with validity date (D4). |
| `presets/*.json` | 012 | User presets and import target. |
| `runtime/<version>/` | 008 / installer | Copied `aipex/scripts/`, `aipex/method/`, `package.json` (`aipex/install.mjs:80-92`), plus the runtime `manifest.json` of 021 §3.3. Hooks and the AGENTS block point here. |
| `state/journal.jsonl` | 012 | User and session layer journal (`Spec 012 §3`). |
| `state/snapshots/<id>/` | 012 | Pre-write snapshots (`Spec 012 §3`). |
| `state/overrides.json` | 012 | Temporary overrides per workspace id (`Spec 012 §5`). |
| `state/reviews/` | 012 | Catalog refresh reviews `<review-id>.json`, `aipex/catalog-review/1` (`Spec 012 §6.3`). Not journaled; a review is a proposal, `catalog apply` is the journaled write. |
| `state/limits.json` | 017 | Raw usage observations, `aipex/limits-observations/1` (017 §3.9). Path fixed here; shape owned by 017. Not journaled. |
| `state/hints.json` | 019 | Cadence of the optional Agentistics hint, `aipex/hints/1` (019 §3.6). |
| `state/approvals.json` | 012 | Issued human-approval tokens, hashed, with change or decision id, expiry and used flag, `aipex/approvals/1` (`Spec 012 §4.3`). |
| `state/runtime-pins.json` | 025 | Runtime version pins and global-hook guard list, `aipex/runtime-pins/1` (`Spec 025 §3.2`). |
| `state/runtime-current.json` | 044 | Which runtime folder is current and which came before it, `aipex/runtime-current/1`; written by the installer, read by `--rollback` (`Spec 044 R11`). |
| `state/installed.json` | 038 | Harnesses the installer was run for, in the order first chosen, `aipex/installed/1`; written by the installer, read by `init` for the default leader (`Spec 038 R10`). |
| `state/value.jsonl` | 028 | Voluntary local net-value ledger, `aipex/value-entry/1` (`Spec 028 §3.2`). |
| `state/value.lock` | 028 | Short-lived lock held during `aipex value` writes and deletes (`Spec 028 §3.2`). |
| `state/terminals.json` | 048 | Per-session stamp of the last terminal reattach attempt (no loop within 10 minutes). |
| `state/terminals.lock` | 048 | Short-lived lock held while `aipex agentistics terminals --fix` repairs. |
| `state/migrations/<id>/` | 015 | Backup and report of user-tree migrations. |
| `backups/<date-time>-from-<version>/` | 044 | State copied by the installer before it installs over an existing install, with `manifest.json` (`aipex/backup/1`); the three newest are kept (`Spec 044 R10`). |
| `adopt/<date-time>.json` | 045 | Record of one `aipex adopt` run (`aipex/adopt/1`: steps done, so `aipex adopt --undo` can reverse them), plus `<date-time>.<n>.claude.json.bak`, the copy of each assistant settings file taken before its project keys were copied. |
| `src/<tag>/` | 044 | A release fetched by `install --ref <tag>`; its installer is what runs (`Spec 044 R13`). |

Nothing else may be created. A top-level `roles/` is not part of the layout; if found, `doctor` reports `STRAY_USER_ROLES` and no script reads it.

### 3.3 What stays in `.aipe/` (read-only)

| Path | Reader |
|---|---|
| `.aipe/` as marker | `common-workspace.mjs:25`, `aipex/install.mjs:179,188`, `009:23` |
| `.aipe/brain.yaml`, `.aipe/personas.yaml`, `.aipe/personas/<repo>/<slug>` | `resolve-core.mjs`, spec 005 |
| `.aipe/model-policy.yaml`, `.aipe/execution-policy.yaml` | Read only, by the router, if AIPe ships them. Never written by AIPEx (3.6). |

### 3.4 Ignore list

The installer writes `.aipex/.gitignore` (a nested file, so the repository's root `.gitignore` is never edited) with exactly the rows marked "ignored" in 3.1: `adjustments.local.md`, `roles/`, `router/`, `cortex/`, `upstream/`, `nay/`, `reports/`, `.migrate/`, plus `.migrate.lock` and `handoffs/*.lock`. It uses a managed block, so user lines survive re-runs. Decided by author; owner may override.

### 3.5 One file name, two layers

`config.json` exists at both layers with different allowed keys, enforced by 012's layer rules (`LAYER_FORBIDDEN`, `EXEC_FORBIDDEN`):

| Key | User | Workspace |
|---|---|---|
| `pairs` | no | yes |
| `liveSessionsCommand`, `sessionIdEnv` (anything that runs a command) | yes | never |
| language, editor, `limits.cli.*`, `limits.manualCaps`, `hints.*` | yes | no |
| `agentistics.mode` (`auto`/`off`/`on`, 019) | yes | `off` only (tightening) |

### 3.6 `sync-upstream` never writes `.aipe/`

`aipex sync-upstream` writes `.aipex/upstream/model-policy.proposed.yaml` and `execution-policy.proposed.yaml` plus a unified diff against the files in `.aipe/`. A human (or AIPe) applies them. This keeps D1 true for the router without losing the feature. The contract of the command (inputs, file shapes, diff, exits) is [Spec 026](026-sync-upstream.md). Decided by author; owner may override.

### 3.7 Path module

`aipex/scripts/lib/paths.mjs` exports, at minimum: `aipeDir(ws)` (read-only use), `stateDir(ws)`, `userDir(env)`, and one function per row of 3.1 and 3.2. It also exports `assertWritable(p)`, which throws when the resolved path is inside any `.aipe/` or `~/.aipe/`, and every write helper calls it (`atomicWriteJson`, `common-workspace.mjs:52`, included). Environment: `AIPEX_HOME` and `AIPEX_WORKSPACE` as today (`README.md:81,83`). No new variable.

## 4. Migration

A migration is a pure step `layout N -> N+1`, run by `aipex migrate`, which this spec owns. It is not `aipex config migrate` (012 §7.3, schema version of config files); it follows the same rules: exit 8, snapshot first, one journal entry per file, `actor.kind=migration`. This spec defines step `0 -> 1`.

### 4.1 Layouts

| Layout | Meaning | How detected |
|---|---|---|
| 0 | Phase 1, or earlier drafts. | No `layout.json`. |
| 1 | This spec. | `layout.json` with `layout: 1`. |
| greater than the code knows | Written by a newer AIPEx. | `SCHEMA_NEWER` (`012`): read only, no writes. |

### 4.2 Legacy map (source to target)

Sources are looked for in `<ws>/.aipe/mod/` and `~/.aipe/mod/`, plus the two policy files at `<ws>/.aipe/` root. All are **copied**, never moved (principle 1).

| Source | Target | Rule |
|---|---|---|
| `<ws>/.aipe/mod/config.json` | `<ws>/.aipex/config.json` | Key-merge. Keys not allowed at workspace layer (3.5) go to `~/.aipex/config.json` and are listed in the report. |
| `<ws>/.aipe/mod/roles/*.json` | `<ws>/.aipex/roles/` | Copy; JSON must parse. |
| `<ws>/.aipe/mod/router/policy.json` | `<ws>/.aipex/policy.json` | Validated tighten-only. Any account, command or secret key aborts that file and moves nothing. |
| `<ws>/.aipe/mod/router/catalog.json` | `~/.aipex/catalog.json` | User layer, per 012. |
| `<ws>/.aipe/mod/router/limits.json` | `~/.aipex/state/limits.json` | Marked stale; 017 refreshes. |
| `<ws>/.aipe/mod/router/ledger.jsonl` | `<ws>/.aipex/router/ledger.jsonl` | Append, deduplicated by line hash. |
| `<ws>/.aipe/mod/nay/*` | `<ws>/.aipex/nay/` | Copy. |
| `~/.aipe/mod/<f>` (same names as the user tree) | `~/.aipex/<f>` | Same rules. |
| `<ws>/.aipe/model-policy.yaml`, `execution-policy.yaml` | none | AIPe-owned; not migrated (3.3). |
| Anything else under `.aipe/mod/` | none | Reported `UNMAPPED`, left alone. |

Phase-1 workspaces have nothing to copy: their `.aipex/config.json` and `.aipex/roles/` are already at the target. For them the step only adds `layout.json`, `.gitignore` and the schema stamp (4.3 steps 5-6).

No released version ever wrote `.aipe/mod/` or `~/.aipe/mod/`, so the map exists for workspaces created while following the old designs. Most users hit the phase-1 case.

#### 4.2.1 Links in the legacy tree are never followed

The legacy tree is walked with `lstat` at every depth, the legacy folder itself included (`aipex/scripts/migrate.mjs:81-103`). A symbolic link (a junction on Windows) at any depth, to a folder or to a file, is never followed and its target is never read or copied: it becomes a `rejected` row with code `SYMLINK` (`aipex/scripts/migrate.mjs:119-129`), so the summary prints `SYMLINK <rel>: not copied.`, the run ends with exit 3 and `--remove-legacy` keeps the folder (4.6). Any other entry that is neither a folder nor a regular file (a FIFO, a socket) is rejected as `NOT_A_FILE` and never opened. Each regular file is read through `readLegacy` (`aipex/scripts/migrate.mjs:105-116`): opened with `O_NOFOLLOW` where the platform has it, and kept only when the open file is the same `dev`/`ino` the walk saw; otherwise it is rejected as `NOT_A_FILE`. `--remove-legacy` walks and reads the same way and refuses on any link it finds (`aipex/scripts/migrate.mjs:442-450`).

Policy: report and skip the link, migrate the regular files. Not following is what makes it safe; refusing the whole migration would add nothing a skipped link does not already give, because the link's target is never opened, the exit is 3 (the same as a conflict, so the user is told), and the legacy folder cannot be removed until the user deletes the link and reruns. Out of scope: a local process swapping folders for links while the migration runs (it already has the user's write access); the `dev`/`ino` check still refuses a file reached through such a swap. Known limit: a hard link inside the legacy tree to a file outside it is a regular file to `lstat` (same inode, no link to see), so it is copied like any other file; only symbolic links and junctions are refused. Making a hard link needs write access to the legacy tree and the same file system, which is the user's own access again. QA gate 6 blocker 1 (2026-11-25); tests in `aipex/tests/migrate-layout.test.mjs` ("QA gate 6").

### 4.3 Algorithm (idempotent)

1. Take the lock `.aipex/.migrate.lock` (or `~/.aipex/state/.migrate.lock`) with the protocol of 4.3.1 (`aipex/scripts/migrate.mjs:280-285`, two attempts, no wait); a live lock exits 9, a lock left by a crashed run is broken so the rerun finishes the job.
2. Plan: compute every action from the current disk. An action is skipped when the target already holds identical bytes (hash compare). Empty plan means "nothing to do", exit 0, no files written, no journal line.
3. Back up every file that will be changed in place to `.aipex/.migrate/<id>/before/` (user tree: `~/.aipex/state/migrations/<id>/before/`). Backup of `.aipe/` is not needed: it is never modified.
4. For each action, append its journal entry (`actor.kind=migration`, hashes in `why`) immediately before its write. Journal failure aborts before the write (`Spec 012 §3`: journal first, then file).
5. Apply each action with the atomic write of `common-workspace.mjs:52`. Target exists with different bytes and was not created by this migration: **do not overwrite**; keep the target, record `MIGRATE_CONFLICT` with both hashes, continue. Exit 3 at the end if any conflict.
6. Write `layout.json` **last**. A crash before this step leaves layout 0, and a rerun finishes the job; a crash after it leaves layout 1 and a rerun is a no-op.
7. Write `.migrate/<id>/report.json` (actions, skips, conflicts, `UNMAPPED`) and print the plain-language summary in `en` or `pt`.

`--dry-run` stops after step 2 and prints the plan. The command runs in the workspace first, then the user tree; either can be run alone (`--layer`).

#### 4.3.1 Lock protocol (every AIPEx lock file)

One helper, `acquireLock` in `aipex/scripts/lib/safe-fs.mjs:153-172`, takes every short-lived lock: this migrate lock, the handoff claim lock (018 §3.9) and the Cortex ledger lock (023 §3.11). Node 18, no dependency, no OS lock call, the same on Linux and win32.

- **Take:** exclusive create (`wx`) of the lock file with `{ pid, host, start, boot, at, nonce }` (`safe-fs.mjs:154-160`). The nonce makes every lock instance's bytes unique. `start` and `boot` identify the holder process itself, not just its pid (`processStart`, `safe-fs.mjs:80-88`): on Linux, field 22 of `/proc/<pid>/stat` (start time in clock ticks since boot) and `/proc/sys/kernel/random/boot_id`. Where they cannot be read cheaply and without a dependency (macOS, win32, no `/proc`) both are left out.
- **Stale** (`lockIsStale`, `safe-fs.mjs:98-109`): only when its holder cannot be running. For a pid (JSON, or the older `"<pid> <iso>"` line) on this host:
  1. dead pid: stale at once;
  2. live pid, `start` recorded and the running process's start readable: stale at once when the start or the boot id differs (the pid was reused by a later process), **never** stale when they match, however old the file;
  3. live pid whose start cannot be compared (an older lock without `start`, a lock written where it is not readable, or read where it is not readable): stale only after `LIVE_LOCK_MAX_AGE_MS`, 10 minutes (`safe-fs.mjs:64-72`). This is the last resort, not the rule.

  Content that cannot be read yet (a lock being written) or a holder on another host falls back to age: stale after `staleMs` (`LOCK_STALE_MS`, 30 s).
- **Why the start time, and why a ceiling only as last resort:** the owner's rule of 2026-11-25 is that AIPEx never stops by itself (it decelerates, it does not stop without the owner's order). A crashed holder whose pid was reused by a live process used to block the command forever: exit 9 on every run until someone deleted the file by hand. Comparing the recorded start with the running process tells a reused pid from the real holder exactly, so a live, legitimate holder (a long migration or handoff) is never run over, whatever its age. The age ceiling applies only where that comparison is impossible; these locks guard critical sections of milliseconds, so a lock still held after ten minutes is in practice a crashed or reused-pid holder, and breaking it keeps the command from stopping for good.
- **Break, tied to the instance observed** (`removeObservedLock`, `safe-fs.mjs:125-143`): the contender reads the lock through one descriptor (`dev`, `ino`, bytes; `safe-fs.mjs:54-63`), then takes a guard file named after that instance (`<lock>.break-<sha of dev:ino:bytes>`, exclusive create; `safe-fs.mjs:115-116`). The guard records the breaker's `{ pid, host, start, boot }` and is judged stale by the same rule. Under the guard it reads the lock again and unlinks it only when it is still the same instance; then it drops the guard and retries the exclusive create. It never removes a pathname on the strength of an earlier read.
- **Release** goes through the same function with the holder's own instance, so a holder whose lock was broken (another host, after `staleMs`) never removes the next holder's lock.
- **Why it is race-free:** every removal of a lock instance, a break or a release, happens only under that instance's guard, and a lock pathname is only ever re-bound by an exclusive create once it is gone (nothing renames over it). While a contender holds the guard and sees the same instance, nobody else can unlink it (they would need the same guard) and nobody can create a new one at that path (it still exists), so the unlink removes exactly the instance that was judged stale. Two contenders over one stale lock: one gets the guard and breaks it; the other either fails the guard (waits) or finds a different instance under it (removes nothing) and then meets the winner's live lock. A guard is broken only when its own holder is dead (a crash in the microseconds between taking and dropping it), the same way, at most two levels deep.
- **Message:** a lock still held after every try exits 9 and its message names the lock file, in `en` and `pt`: `CLAIM_LOCKED` (`aipex/scripts/handoff.mjs:101-109`), `CORTEX_LOCKED` (`aipex/scripts/cortex.mjs:194-199`, the path also in the error's `file` field) and the migrate `locked` line (`aipex/scripts/migrate.mjs:280-285`).
- **Limits (known, accepted):**
  - Where the start is not readable (macOS, win32), a reused pid is told apart only by the 10-minute ceiling, and a live holder that keeps a lock past ten minutes there would be broken. No AIPEx lock is held that long; reading a start there would need a child process (`ps`, PowerShell) on every contended check.
  - On another host only the 30 s age rule applies (no pid can be checked across hosts).
  - Processes that share the folder and the hostname but run in separate pid namespaces (a container, `bwrap --unshare-pid`) see each other's pid as dead or as another process, so one breaks the other's live lock at once (before this protocol it took 30 s). Give such processes distinct hostnames or separate state folders.
  - A release fails silently when the guard of its own instance already exists (`removeObservedLock` returns `false` and `release()` ignores it): the lock stays and the next contender exits 9 until it is judged stale. This happens only when another contender is breaking that same live lock, that is, it judged it stale under one of the two limits above.
  - Leftover guards of instances that are gone are harmless (no instance can match them).

Tests: `aipex/tests/lock.test.mjs` interleaves contenders deterministically through the helper's `onStale` hook (between judging stale and breaking) and `underGuard` hook (between the check and the unlink): exactly one wins; a fresh lock is never removed; a live pid with the recorded start is never broken however old, one with a different start or boot id is broken at once, and one without a comparable start only after the ceiling (the start reading is injected, so these run the same on every OS; one more test checks the real `/proc` value on Linux); a release never removes a later lock; a dead breaker's guard is broken. A stress test runs 10 real processes x 60 turns over one lock, 2% of turns exiting with the lock held: never two inside, no lost update, no guard left (under a second). QA gate 6 blocker 2 and notes (2026-11-25).

### 4.4 Rollback

`aipex migrate --rollback <id>` (or `aipex undo` of the journaled entries):

- Files changed in place are restored from `before/`.
- Files created by the migration are removed only when their hash still equals the one the migration wrote. A file the user edited since is kept and reported.
- `layout.json` is removed last, returning the tree to layout 0.
- The rollback itself is journaled and is idempotent. A second rollback does nothing.
- Because `.aipe/` was never touched, rollback has nothing to restore there.

### 4.5 "No old path left" check

Two checks, one static and one runtime.

**Static** (`aipex/tests/paths.test.mjs`, runs in `node --test`). It scans `aipex/scripts/`, `aipex/bin/`, `aipex/hooks/`, `aipex/skills/`, `aipex/agents/`, `aipex/method/`, `aipex/templates/`, `aipex/install.mjs`, `README.md`, `AGENTS.md`, `llms.txt` and `specs/` and fails on:

| Pattern | Except |
|---|---|
| `\.aipe/mod` | this spec (015, including its legacy map in 4.2), the migration module, its tests and fixtures |
| `~/\.aipe(?!x)`, `\$HOME/\.aipe(?!x)`, `%USERPROFILE%\\\.aipe(?!x)` | the same |
| `\.aipe/(model\|execution)-policy` as a write target | read mentions in 3.3 |
| any `.aipex` path literal outside `paths.mjs`, in code only (`aipex/scripts/`, `aipex/bin/`, `aipex/hooks/`, `aipex/install.mjs`) | tests may use the helper's constants; documents may name paths |
| any write call whose target resolves under `.aipe/` | none (checked through `assertWritable`) |

The allowed `.aipe/` uses are an explicit list: marker, `brain.yaml`, `personas.yaml`, `personas/`, the two policy files for reading.

**Runtime**: `aipex doctor` reports `LEGACY_PATH_PRESENT` (info) when `.aipe/mod/` or `~/.aipe/mod/` still exists after a successful migration, with the exact removal command for the user to run, and `STRAY_USER_ROLES` for `~/.aipex/roles/`.

### 4.6 Removing legacy folders (the one exception)

`aipex migrate --remove-legacy` deletes `.aipe/mod/` and `~/.aipe/mod/` only when: the migration report shows zero conflicts and zero `UNMAPPED`, every file in them has a matching target hash, no link is found in them (4.2.1), and the user confirmed in the same command (approval rule of 012). It touches those two exact folders and nothing else in `.aipe/`. Without the flag AIPEx leaves them. Decided by author; owner may override.

## 5. Installer, uninstall and phase-1 workspaces

| Event | Behavior |
|---|---|
| `install` / re-run, workspace has `.aipe/` | After `applyConfig` (`aipex/install.mjs:185-195`): run the 0->1 step for the workspace and the user tree (it is a no-op when already at 1), write `.aipex/.gitignore` block, create `config.json` only when absent (unchanged), and create `workspace.json` with a new random workspace id when absent (`Spec 012 §7.1`). Never creates `.aipex/` in a folder without `.aipe/` (`008`, `install.test.mjs:92-97`). |
| `install`, no `.aipe/` | Unchanged: plugin and AGENTS/GEMINI blocks only. User tree is still created for `runtime/`; it gets `layout.json` too. |
| Read-only commands and hooks (`context`, `roster`, `pair-guard`, `doctor`) on layout 0 | Work exactly as phase 1. They never migrate and never fail on layout 0. SessionStart outside a workspace stays at 0 characters (`014:36`). |
| Commands of new features that write (012 `config set`, 013 adjustments, router ledger, 018 handoff) on layout 0 | Exit 8 "run `aipex migrate`" (`Spec 012 §2.2`). |
| `--uninstall` | Removes managed blocks and the git-hook block (as today, `aipex/install.mjs:104-112,160-170`) and, new, `~/.aipex/runtime/<this version>/`. Leaves `.aipex/` and the rest of `~/.aipex/` (user data, journals, accounts) untouched. |
| `--uninstall --purge` | Also removes files listed in `.aipex/manifest.json` whose hash still matches what the installer wrote, then `manifest.json` itself, last, and the directories left empty. Never removes `journal.jsonl`, `accounts.json` or anything the manifest does not list. `config.json` follows 021 §3.3 (review finding M4): plain `--uninstall` keeps it; `--purge` removes it only while its hash still matches what the installer wrote. Decided by consolidator; owner may override. |
| Phase-1 workspace upgrade | Detected by: `.aipex/` exists, `layout.json` absent. Step 0->1 stamps layout, adds `.gitignore`, copies nothing. Prove with a workspace created by the current installer (section 8). |
| Second run after upgrade | No-op; no file mtime changes, no journal lines. |

## 6. Limits

- No code, no command output format beyond what is stated; flags and exit codes follow 012.
- 015 does not define file schemas (012, 013, 017, 018 do), only where files live and who owns them.
- It does not define how the router consumes configuration (016) or the limits record (017).
- Windows: the same relative layout under `%USERPROFILE%\.aipex\`. Path comparison in `assertWritable` is case-insensitive there.
- Symlinks: a symlinked `.aipex/` or `.aipe/` is resolved with `realpath` before `assertWritable` and before the escape check used in 005.
- Network, push and PR are never part of migration.

## 7. Acceptance criteria

| # | Criterion |
|---|---|
| P1 | Every row of 3.1 and 3.2 has exactly one owner, and the other specs cite section 3 instead of listing paths. |
| P2 | `grep` for the patterns in 4.5 returns only the allowed locations. |
| P3 | Running migration on a fixture with `.aipe/mod/` copies per 4.2, leaves `.aipe/` byte-identical (tree hash equal before and after), and stamps layout 1. |
| P4 | A second run reports "nothing to do", changes no file and adds no journal line. |
| P5 | Rollback restores the layout-0 tree (hash equal to the original, `.aipex/` and `~/.aipex/`), and a second rollback does nothing. |
| P6 | A conflicting target is never overwritten; exit 3 and the report names both hashes. |
| P7 | A crash injected between step 4 and step 6 leaves layout 0; the rerun completes with the same final tree as an uninterrupted run. |
| P8 | A workspace made by the phase-1 installer upgrades with only `layout.json` and `.gitignore` added; `doctor`, `roster` and `pair-guard` give the same output before and after. |
| P9 | On layout 0, read-only commands and hooks work; write commands of new features exit 8. |
| P10 | `--uninstall` leaves user data; `--uninstall --purge` removes only manifest files with matching hashes. |
| P11 | `assertWritable` rejects any write under `.aipe/` or `~/.aipe/`, including through a symlink and in `AIPEX_HOME` set to such a path. |
| P12 | `sync-upstream` output lands in `.aipex/upstream/` and `.aipe/` stays unchanged. |

## 8. Test plan

Fixtures live in `aipex/tests/fixtures/paths/`, each with its own temp `AIPEX_HOME` (never the real `~/.aipex`, as `install.test.mjs:10` already requires).

| Fixture | Content |
|---|---|
| `phase1-ws` | Generated by running the current `aipex/install.mjs` against a temp workspace with `.aipe/`, plus one role record. |
| `legacy-design` | `.aipe/mod/{config.json,roles/,router/{policy,catalog,limits}.json,router/ledger.jsonl,nay/}` and `~/.aipe/mod/`. |
| `both` | Phase-1 files plus a different `.aipe/mod/config.json`. |
| `conflict` | Target exists with different bytes. |
| `foreign-aipe` | `.aipe/` with `brain.yaml`, `personas/`, a policy file and `~/.aipe/workspaces.json`: all must stay byte-identical. |

Tests (`node --test`, no new dependency): P1 and P2 as `aipex/tests/paths.test.mjs`; P3 to P7 and P12 as `aipex/tests/migrate-layout.test.mjs` (tree-hash helper, kill the child process between steps); P8 and P9 by invoking the real scripts before and after; P10 and P11 in `aipex/tests/install.test.mjs` and `aipex/tests/paths.test.mjs`. Windows path cases run on a fake `AIPEX_HOME` with backslashes in unit tests of the helper. Run on the current Node and on Node 18 (`package.json:9`).

## 9. Open questions

| # | Question | Answer (decided by author; owner may override) |
|---|---|---|
| 1 | Keep `.aipe/` as the workspace marker, or move to `.aipex/`? | Keep `.aipe/`. AIPEx is an add-on to AIPe; its state existing without AIPe would make "workspace" mean two things. |
| 2 | Should migration delete `.aipe/mod/`? | No by default; only with `--remove-legacy` and confirmation (4.6). |
| 3 | Ledger in git? | No. It is local and ignored; a team that wants a shared ledger exports it. |
| 4 | Nested `.aipex/.gitignore` or root `.gitignore`? | Nested (3.4); this answers `Spec 013 §7` differently from its proposal, see section 10. |
| 5 | Store layout version inside `config.json`? | No. Users edit that file; `layout.json` is tool-owned. |
| 6 | Should `~/.aipe/workspaces.json` be reused as a workspace registry? | No. It is AIPe's; AIPEx finds workspaces from the current folder only. |

## 10. Changes required elsewhere

Consolidated on 2026-11-24: document rows below are applied; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md), which also lists the conflicts decided by the consolidator.

Paths are relative to the repository root unless noted. The leader applies these in series.

| File and line | Change |
|---|---|
| `specs/README.md` (table) | Add row `015 | state paths and layout migration | draft`. |
| `README.md:62-63` | Append: "The full list of files and owners, and the migration from earlier layouts, is in `specs/015-state-paths-migration.md`." Add `aipex migrate` and `--purge` to the install notes when 008 is revised. |
| `Spec 012 §1` | Replace the file lists with a pointer to 015 section 3; add `layout.json`, `config.json` (workspace), `adjustments*.md`, `router/`, `upstream/`, `handoffs/`, `nay/` as existing. |
| `Spec 012 §7.3` | Add: "Step `0 -> 1` is the layout migration defined in Spec 015 section 4; it is journaled like any schema migration." |
| `Spec 012 §7.1` | Add `layout.json` (`aipex/layout/1`) to the schema table; keep `manifest.json` in the workspace. |
| `specs/013-project-adjustments.md:117` | Change the proposed answer: the installer adds the exact path to the nested `.aipex/.gitignore` (015 3.4), not to the repository `.gitignore`. |
| `specs/008-installer.md:34-41` | Add the layout step and `.gitignore` block after `applyConfig`; uninstall also removes `runtime/<version>`; add `--purge`; reference 015 section 5. |
| `specs/009-workspace-and-i18n.md:27-29` | State that `stateDir`/`userDir` move into `aipex/scripts/lib/paths.mjs` and that 015 owns the tree. |
| `specs/004-role-registry.md:18` | Add "`roles/` is git-ignored (015 3.1)". |
| `aipex/scripts/lib/common-workspace.mjs:35,38-40,52` | Move `stateDir`, `userDir` into `paths.mjs`; add `assertWritable` to `atomicWriteJson`. |
| `aipex/scripts/lib/pair-core.mjs:11`, `aipex/install.mjs:81,149,151,188`, `aipex/scripts/role.mjs:71` | Replace hand-built `.aipex` paths with the helper. |
| `aipex/tests/role.test.mjs:80,83,200`, `aipex/tests/install.test.mjs:73,86,92-97`, `aipex/tests/pair-guard.test.mjs:128,133,153` | Use the helper constants; add the `aipex/tests/paths.test.mjs` and `aipex/tests/migrate-layout.test.mjs` files from section 8. |
| `design note ROTEADOR-MODELOS.md (outside this repo):98,147,202,586,618` | `.aipe/mod/router/catalog.json` becomes `~/.aipex/catalog.json`; `policy.json` becomes `<ws>/.aipex/policy.json`; `ledger.jsonl` becomes `<ws>/.aipex/router/ledger.jsonl`; `limits.json` becomes `~/.aipex/state/limits.json` (017). |
| same file `:478,570,575` | `sync-upstream` writes `.aipex/upstream/*.proposed.yaml` and a diff, never `.aipe/*.yaml` (015 3.6). |
| `design note AGENTISTICS-ADAPTER.md (outside this repo):39,40,149,153,156` | `.aipe/mod/roles/` becomes `.aipex/roles/`; `.aipe/mod/config.json` becomes the user `~/.aipex/config.json` (`agentistics` key, workspace may only set `off`); `.aipe/mod/nay/` becomes `.aipex/nay/`. |
| `design note REVISAO-CONJUNTO.md (outside this repo):13` | Mark C1 resolved by Spec 015; note that the cited `Spec 012 §1` mixing is already fixed in the current text. |
| Specs 016, 017, 018, 019, 021 (to be written) | Cite 015 section 3 for paths; 017 owns the shape of `~/.aipex/state/limits.json`; 018 owns `handoffs/`; 019 owns `nay/`; 021 decides the `config.json` purge question. |

Left out: per-file JSON schemas and the byte-level format of `.migrate/<id>/report.json`, which belong to the code spec that implements the migration.
