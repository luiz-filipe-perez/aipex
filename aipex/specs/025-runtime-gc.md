# Spec 025: garbage collection of old runtime versions

Status: draft, awaiting owner approval. Scope: how superseded `~/.aipex/runtime/<version>/` folders are found and removed, what must never be removed, and how the person asks for it. No code in this spec.
Related: [008](008-installer.md) §2, §5 (runtime copy, the gap this closes), [012](012-config-management.md) §2.1, §2.2 (envelope, exit codes), [015](015-state-paths-migration.md) §3.2, §5 (user tree, uninstall), [021](021-phase1-compat-budget.md) §3.3 (manifests).

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [Open questions](#7-open-questions)
8. [Changes required elsewhere](#8-changes-required-elsewhere)

## 1. Problem

Each install copies `scripts/`, `method/` and `package.json` into `~/.aipex/runtime/<version>/` (008 §2). A version bump makes a new folder and never removes the old one (008 §5, 021 "left out"). The only removal today is `--uninstall`, and it takes only the version being uninstalled. The folders therefore grow without limit. They cannot simply be deleted by age, because hooks and the managed block in a workspace point at a specific `runtime/<version>/` path: removing the folder a workspace still names breaks that workspace's hooks, and the break is silent until a hook fires.

## 2. Principles

1. **Never break a live pointer.** A version is removed only when nothing is known to use it. When in doubt, keep.
2. **Dry run first, by default.** The command lists what it would remove and removes nothing until asked with `--yes`.
3. **Only what the installer wrote.** A folder is removed only when its runtime `manifest.json` (021 §3.3) is present and valid, and only the files that manifest lists go, as `--uninstall` already does. A folder without a manifest is reported and left.
4. **One removal primitive.** Every removal goes through `removeTreeGuarded` or the manifest-listed path of `removeRuntime`, with `~/.aipex/runtime/` as the only allowed root. No new deletion code.
5. **No scanning of the disk for workspaces.** The command knows only the pointers AIPEx itself recorded (3.2). It never walks the home folder, and it never reads the workspace list that AIPe keeps for itself (015 §3.1: that file belongs to AIPe).

## 3. Contract

### 3.1 Command

`aipex runtime gc [--keep N] [--yes] [--json]`

| Flag | Effect |
|---|---|
| `--keep N` | keep the N newest versions that are not pinned (default 2, minimum 1) |
| `--yes` | actually remove; without it the command is a dry run and says so on its first line |
| `--json` | the 012 §2.1 envelope, `command: "runtime gc"`, `data: {removed, kept, skipped}` each with the version and the reason |

The command runs from any folder; it needs no workspace. `aipex doctor` gains an info finding `RUNTIME_OLD` when more than `keep + pinned` versions exist, naming the command (it never removes anything).

### 3.2 What counts as in use

A version is **protected**, and never listed for removal, when any of these holds:

1. It is the version of the running install (`version()` of the `aipex` that executes the command).
2. It is the `version` recorded in the manifest of any workspace listed in the pin file (below), provided that workspace's manifest still exists and still names it.
3. It is among the `--keep N` newest unprotected versions, ordered by semantic version, not by date.
4. Its runtime manifest cannot be read or parsed (kept, reported as `RUNTIME_GC_NO_MANIFEST`).
5. The pin file or any workspace manifest named in it cannot be read for a reason other than "does not exist" (the command stops and removes nothing, exit 1).

**Pin file.** Workspaces are the only holders of pointers and AIPEx must not scan for them, so each non-dry-run install adds the workspace path under its version in `~/.aipex/state/runtime-pins.json` (schema `aipex/runtime-pins/1`: `{ "<version>": ["<absolute workspace path>", ...] }`). Install removes the workspace from any older version it lists. `--uninstall` removes the workspace from the file. `gc` drops a pin only when the workspace folder or its `.aipex/manifest.json` no longer exists (the folder is gone, or AIPEx was purged from it), and records the drop in the journal-style output; it never drops a pin because a folder is slow, offline or unreadable.

### 3.3 Order of work

1. Load the pin file; if absent, treat as empty.
2. List `runtime/*`; ignore anything not shaped like a version.
3. Compute protected and candidate sets (3.2).
4. Dry run: print candidates and the reason for each kept version. Stop.
5. With `--yes`: for each candidate, revalidate the manifest, then remove through the single primitive of principle 4; one failure is reported and the next candidate is still tried.

### 3.4 Exit codes

0 done or dry run; 2 usage; 8 layout migration required (015); 1 stop of 3.2 item 5. Removing nothing is exit 0.

## 4. Limits

- Only `~/.aipex/runtime/<version>/` folders are removed; never `state/`, `config.json`, `accounts.json`, journals, `layout.json` or any workspace file.
- A symlinked `runtime/` base, a symlinked version folder or a link above either is refused (the `removeTreeGuarded` rule).
- A pin whose workspace lives on a path that is currently missing (an unmounted drive) is indistinguishable from a deleted one: the folder is kept whenever the path's parent is itself missing.
- No network, no background job, no automatic run: the command runs only when someone invokes it.

## 5. Acceptance criteria

- G1. Without `--yes`, nothing is removed and the first output line says it is a dry run.
- G2. The running install's version is never a candidate, even with `--keep 1` and a newer folder present.
- G3. A version pinned by a workspace whose manifest still names it is kept; unpinning (the workspace manifest now names a newer version) makes it a candidate.
- G4. A version whose manifest is missing or malformed is kept and reported `RUNTIME_GC_NO_MANIFEST`.
- G5. `--keep N` keeps the N newest unprotected versions by semantic version (`0.10.0` is newer than `0.9.0`).
- G6. A pin file that is present but unreadable stops the command with exit 1 and removes nothing.
- G7. A pin for a workspace folder that no longer exists is dropped; a pin whose parent folder is missing is kept.
- G8. A symlinked `runtime/` or version folder is refused and its target is untouched.
- G9. Files in a version folder that the manifest does not list are not removed, and the folder stays (as `--uninstall` does).
- G10. Install adds and moves the pin; `--uninstall` removes it; neither writes a pin on `--dry-run`.
- G11. `aipex doctor` reports `RUNTIME_OLD` as info only and removes nothing.

## 6. Test plan

New `tests/runtime-gc.test.mjs`, in a temporary `AIPEX_HOME` and temporary workspaces, no real home. One case per G1 to G11. A sentinel file outside the runtime base must survive every case. Mutation checks, in a scratch copy: dropping the protected-version check fails G2 and G3; removing the symlink guard fails G8; letting an unreadable pin file count as empty fails G6. The suite runs under `node --test` on Node 24 and 18 with the rest of `tests/`.

## 7. Open questions

1. **Default `--keep`?** Proposed: 2 (the current and the previous), so a rollback needs no reinstall. Cheap to change.
2. **Should install run `gc` itself?** Proposed: no. Deleting on install surprises people and widens the install's blast radius. `doctor` nudges (`RUNTIME_OLD`), the person runs the command.
3. **Pin file, or ask each workspace?** Proposed: pin file, as in 3.2, because the alternative is a disk scan (principle 5). A workspace that predates the pin file is unpinned; mitigated by keeping `--keep` at 2 and by the 3.2 item 2 rule once it reinstalls. Owner may prefer to protect every version newer than the oldest known workspace instead.
4. **Remove the version of a workspace that lives on an unmounted path?** Proposed: keep (section 4). Cost is some disk; the alternative is a silent break.
5. **Is a new command name wanted, or `aipex doctor --fix-runtime`?** Proposed: a small own command, because doctor is read-only (012 §8).

## 8. Changes required elsewhere

Document half (this spec's own commit):

| File | Change |
|---|---|
| `specs/README.md` | add the row for 025 (`draft`) |

Code half (to add to `PHASE2-CODE-CHANGES.md` as a later slice once approved; not before):

| File | Change |
|---|---|
| `install.mjs` | write and move the pin in `state/runtime-pins.json` on install; remove it on `--uninstall` |
| `specs/015-state-paths-migration.md` §3.2 | add `state/runtime-pins.json` (`aipex/runtime-pins/1`) to the user tree table |
| `specs/008-installer.md` §5 | replace the "not garbage-collected" gap with a pointer to this spec |
| new `scripts/runtime-gc.mjs` and `tests/runtime-gc.test.mjs` | the command and G1 to G11 |
| `scripts/doctor.mjs` | `RUNTIME_OLD` info finding |
