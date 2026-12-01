# Spec 025: garbage collection of old runtime versions

Status: implemented (2026-11-25). Lead decision (D5): approved with `--keep 2`, `state/runtime-pins.json`, no auto-gc on install, and review fixes n1–n8. Scope: how superseded `~/.aipex/runtime/<version>/` folders are found and removed, what must never be removed, and how the person asks for it. No code in this spec.
Related: [008](008-installer.md) §2, §5 (runtime copy, the gap this closes), [012](012-config-management.md) §2.1, §2.2, §7.3 (envelope, exit codes, doctor is read-only), [015](015-state-paths-migration.md) §3.2, §5 (user tree, uninstall), §1 and Q6 (AIPe's `workspaces.json`), [021](021-phase1-compat-budget.md) §3.3 (manifests).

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

Each install copies `aipex/scripts/`, `aipex/method/` and `package.json` into `~/.aipex/runtime/<version>/` (008 §2). A version bump makes a new folder and never removes the old one (008 §5, 021 "left out"). The only removal today is `--uninstall`, and it takes only the version being uninstalled (`aipex/install.mjs:143-153`). The folders therefore grow without limit. They cannot simply be deleted by age, because pointers name a specific `runtime/<version>/` path and the break is silent until something fires. Three kinds of pointer exist, and only one of them has a manifest:

- the managed block in `AGENTS.md`/`GEMINI.md` and the git pre-commit hook, written in **any** install target folder, with or without `.aipe/` (`aipex/install.mjs:405-416`);
- the workspace `.aipex/manifest.json`, written **only** when `.aipe/` exists (`aipex/install.mjs:200`, `208-213`);
- the `GUARD_LINE` that install only **prints** when `core.hooksPath` comes from global or system config (`aipex/install.mjs:270-281`); the person pastes it, AIPEx never sees where. It has no existence check, so a missing script makes every commit fail.

The pre-commit hook file lives in the git common directory, so all worktrees of a repository share it.

## 2. Principles

1. **Never break a live pointer.** A version is removed only when AIPEx itself recorded it and recorded that nothing uses it now. A version AIPEx never saw is kept. When in doubt, keep.
2. **Dry run first, by default.** The command lists what it would remove and removes nothing until asked with `--yes`.
3. **Only what the installer wrote.** A folder is removed only when its runtime `manifest.json` (021 §3.3) is present and valid, and only the files that manifest lists go, as `--uninstall` already does. Unlisted files stay, and so does their folder. A folder without a manifest is reported and left.
4. **One removal primitive.** Every removal is `removeListed` (`aipex/install.mjs:131-140`) once per version folder, with `~/.aipex/runtime/<version>/` as its only stop. Nothing recursive: `removeTreeGuarded` is not used (it would delete unlisted files, against principle 3). Before any removal, `lstat` (not `stat`) must show `~/.aipex`, `~/.aipex/runtime` and `~/.aipex/runtime/<version>` as real folders; a symlink at any of the three refuses that version. This check is needed because `removeListed` goes through `removeGuarded` and `assertContained` (`aipex/scripts/lib/safe-fs.mjs:40-43`, `aipex/scripts/lib/paths.mjs:99-107`), which resolve roots through realpath and so follow a link instead of refusing it. No new deletion code beyond the check.
5. **No scanning of the disk for workspaces.** The command knows only the pins AIPEx itself recorded (3.2). It never walks the home folder, and it never reads the workspace list that AIPe keeps for itself (015 §1, Q6: that file belongs to AIPe).

## 3. Contract

### 3.1 Command

`aipex runtime gc [--keep N] [--yes] [--forget <path>] [--forget-guard <version>] [--json]`

| Flag | Effect |
|---|---|
| `--keep N` | keep the N newest versions that are otherwise removable (default 2, minimum 1) |
| `--yes` | actually remove (and apply `--forget`/`--forget-guard`); without it the command is a dry run and says so on its first line |
| `--forget <path>` | drop the pin of that folder (realpath'd), for a workspace the person knows is gone for good; needs `--yes` |
| `--forget-guard <version>` | stop protecting a version for which a global-hook guard line was printed (3.2, item 5), after the person removed the line; needs `--yes` |
| `--json` | the 012 §2.1 envelope, `command: "runtime gc"`, `data: {dryRun, candidates, removed, kept, skipped, unknown, stale}`; each entry has the version and the reason |

The command runs from any folder; it needs no workspace. `aipex doctor` gains an info finding `RUNTIME_OLD` when more than `2 + P` versions exist, where `P` is the number of distinct pinned or guard-protected versions outside the 2 newest. It names the command and never removes anything (doctor is read-only, 012 §7.3, `aipex/scripts/doctor.mjs:2`).

### 3.2 What counts as in use

**Pin file** `~/.aipex/state/runtime-pins.json`, schema `aipex/runtime-pins/1`:

```
{ "schema": "aipex/runtime-pins/1",
  "pins":  { "<version>": ["<realpath of an install target folder>", ...] },
  "guard": ["<version>", ...] }
```

Every non-dry-run install records its **target folder** (the `ws` argument, whether or not it holds `.aipe/` or a manifest) under the installing version, realpath'd, creates the version key if absent, and removes that folder from the lists of all other versions. The key stays when its list becomes empty: an empty list is how the file says "AIPEx saw this version and nothing uses it now". When install prints a `GUARD_LINE` for a global `core.hooksPath`, it adds that version to `guard`. `--uninstall` removes the folder from the file. The shared git hook belongs to whichever worktree installed last; each worktree's own pin is recorded separately, so a version named by any worktree stays protected.

A version is **protected**, and never listed for removal, when any of these holds:

1. It is the version of the running install (`version()` of the `aipex` that executes the command).
2. Its pin list in the file is non-empty. The pin is trusted as recorded; `gc` never opens a workspace manifest and never checks that the folder still exists.
3. It is in `guard`: the person pasted a global hook line that names it. It is kept, reported `GUARD_LINE_PRINTED`, until `--forget-guard`.
4. It is **unknown**: the pin file has no key for it (an install from before pins existed, or from another machine's copy). It is kept and reported `unknown`.
5. It is among the `--keep N` newest of the remaining versions, ordered by semantic version, not by date.
6. Its runtime manifest cannot be read or parsed (kept, reported `RUNTIME_GC_NO_MANIFEST`).

A **candidate** is therefore a version that is known, has an empty pin list, is not in `guard`, is not among the `--keep` newest, and has a valid manifest.

`gc` never drops a pin. A pin whose folder is gone, unmounted or unreadable is reported under `stale` and still protects its version; only install, uninstall or an explicit `--forget <path>` remove it.

### 3.3 Order of work

1. Load the pin file; if absent, treat as empty (every version is then `unknown`, so nothing is removed). Remember its hash.
2. List `runtime/*`; ignore anything not shaped like a version.
3. Compute protected and candidate sets (3.2).
4. Dry run: print candidates, `unknown`, `stale` and the reason for each kept version. Stop.
5. With `--yes`: for each candidate, in order: re-read the pin file and compare the hash; if it changed, stop and report what was already removed (exit 9, as 012 §2.2). Then revalidate the runtime manifest, run the `lstat` check of principle 4, and call `removeListed` once for that version (listed files, then the folder if empty). One failure is reported and the next candidate is still tried.

### 3.4 Exit codes

0 done or dry run (removing nothing is exit 0); 1 an I/O error reading the pin file; 2 usage; 3 pin file present but malformed or of a newer schema (validation failed, 012 §2.2); 8 layout migration required (015); 9 the pin file changed during the run.

## 4. Limits

- Only `~/.aipex/runtime/<version>/` folders are removed, and inside them only manifest-listed files and the then-empty folders; never `state/`, `config.json`, `accounts.json`, journals, `layout.json` or any workspace file.
- A symlinked `~/.aipex`, `runtime/` or version folder is refused (the `lstat` check of principle 4).
- A version used by a workspace that predates the pin file is `unknown` and is kept for good until that workspace reinstalls. Cost: some disk. The alternative is a silent break.
- A global hook line is invisible to AIPEx except through `guard`. A line pasted before `guard` existed names a version that is `unknown`, so it is kept too.
- No network, no background job, no automatic run: the command runs only when someone invokes it.

## 5. Acceptance criteria

- G1. Without `--yes`, nothing is removed and the first output line says it is a dry run.
- G2. The running install's version is never a candidate, even with `--keep 1` and a newer folder present.
- G3. A version with a non-empty pin list is kept; once install moves the folder to a newer version (empty list) it becomes a candidate.
- G4. A version whose manifest is missing or malformed is kept and reported `RUNTIME_GC_NO_MANIFEST`.
- G5. `--keep N` keeps the N newest otherwise-removable versions by semantic version (`0.10.0` is newer than `0.9.0`).
- G6. A pin file that cannot be read stops the command with exit 1 and removes nothing; one that is malformed stops it with exit 3 and removes nothing.
- G7. A pin for a folder that no longer exists, or whose parent is missing, is kept, protects its version and is reported under `stale`; `--forget <path> --yes` drops it.
- G8. A symlinked `~/.aipex`, `runtime/` or version folder is refused, and its target is untouched.
- G9. Files in a version folder that the manifest does not list are not removed, and the folder stays.
- G10. Install pins every target folder, including a plain folder with no `.aipe/` and no manifest, and moves the pin on a version bump; `--uninstall` removes it; neither writes a pin on `--dry-run`.
- G11. `aipex doctor` reports `RUNTIME_OLD` as info only and removes nothing.
- G12. With `--yes`, an unprotected candidate's listed files and its empty folder are gone, and it is listed in `data.removed`.
- G13. A version absent from the pin file is kept and reported `unknown`, even when it is old and not among the newest.
- G14. A version in `guard` is kept until `--forget-guard <version> --yes`.
- G15. If the pin file changes between the dry-run computation and a removal (an install pins a candidate), the command stops with exit 9 and that candidate is still on disk.

## 6. Test plan

New `aipex/tests/runtime-gc.test.mjs`, in a temporary `AIPEX_HOME` and temporary workspaces, no real home. One case per G1 to G15. A sentinel file outside the runtime base must survive every case. Mutation checks, in a scratch copy: dropping the protected-version check fails G2 and G3; removing the `lstat` refusal fails G8; letting an unreadable or malformed pin file count as empty fails G6; treating `unknown` as removable fails G13; a gc that removes nothing fails G12; skipping the hash re-check fails G15. The suite runs under `node --test` on Node 24 and 18 with the rest of `aipex/tests/`.

## 7. Open questions

1. **Default `--keep`?** Proposed: 2 (the current and the previous), so a rollback needs no reinstall. Cheap to change.
2. **Should install run `gc` itself?** Proposed: no. Deleting on install surprises people and widens the install's blast radius. `doctor` nudges (`RUNTIME_OLD`), the person runs the command.
3. **Pin file, or ask each workspace?** Proposed: pin file, as in 3.2, because the alternative is a disk scan (principle 5). A version the pin file never saw is `unknown` and kept, never removable, so a workspace that predates the pin file cannot be broken; it becomes pinned the next time it installs. Owner may prefer an explicit opt-in to adopt old versions (for example `--adopt <version>`), which this draft leaves out.
4. **Remove the version of a workspace that lives on an unmounted path?** Proposed: keep. `gc` never drops pins, so a missing mount point cannot cause a removal (section 3.2, `stale`).
5. **Is a new command name wanted, or `aipex doctor --fix-runtime`?** Proposed: a small own command, because doctor is read-only (012 §7.3).

### 7.1 Second review notes, to settle before the code slice

The second review (2026-11-25, a different model, read-only) approved this draft with these notes. Each proposed fix is the default the code slice applies unless the owner says otherwise.

| # | Where | Note | Proposed fix |
|---|---|---|---|
| n1 | 3.2, 3.3 | Two installs at the same time both rewrite the pin file; one pin can be lost | Lock file under `state/` (like `state/.migrate.lock`, `aipex/scripts/lib/paths.mjs:25`) around every pin update and around each gc removal |
| n2 | 3.1, 3.3 | When `--forget` and `--forget-guard` apply is unstated; gc's own write would change the hash and trip exit 9 | Apply them first, re-hash, then plan; the dry run lists them as `forgotten`; without `--yes` they are a preview only |
| n3 | 3.1 | `RUNTIME_OLD` can fire while gc has nothing to remove | Fire exactly when the gc dry run has at least one candidate |
| n4 | 3.4 | A newer pin-file schema exits 3 | Malformed: exit 3; newer schema: exit 8 `SCHEMA_NEWER` (as `aipex/scripts/route.mjs:139`, 012 §7.3) |
| n5 | 4 | "Kept until that workspace reinstalls" is wrong: a reinstall never adopts the old version | Unknown versions are kept for good (until a future explicit adopt) |
| n6 | 8 | `--uninstall` deletes `runtime/<v>` while other pins still name it (`aipex/install.mjs:143-153`, existing behavior) | Uninstall removes the runtime only when the pin list of `<v>` is empty after removing that workspace |
| n7 | G15 | No test seam for a write in the middle of a run | Injected `beforeRemove(version)` callback in the gc function |
| n8 | G10 | Whether a `--dry-run` install writes `guard` is unstated (`aipex/install.mjs:280` prints the line on dry run) | No `guard` write on `--dry-run` |

## 8. Changes required elsewhere

Document half (this spec's own commit):

| File | Change |
|---|---|
| `specs/README.md` | add the row for 025 (`draft`) |

Code half (to add to `PHASE2-CODE-CHANGES.md` as a later slice once approved; not before):

| File | Change |
|---|---|
| `aipex/install.mjs` | write and move the pin (every target folder) and the `guard` entry in `state/runtime-pins.json`; remove the pin on `--uninstall`; export `removeListed`; wire the `runtime` subcommand next to `argv[0] === "doctor"` (`aipex/install.mjs:388`) |
| `aipex/scripts/lib/paths.mjs` | add the `USER_ROWS` entry for `state/runtime-pins.json` (`aipex/tests/paths.test.mjs:34` fails when §3.2 and `USER_ROWS` differ) |
| `specs/015-state-paths-migration.md` §3.2 | add `state/runtime-pins.json` (`aipex/runtime-pins/1`) to the user tree table, in the same change as the `USER_ROWS` entry |
| `specs/008-installer.md` §5 | replace the "not garbage-collected" gap with a pointer to this spec |
| new `aipex/scripts/runtime-gc.mjs` and `aipex/tests/runtime-gc.test.mjs` | the command and G1 to G15 |
| `aipex/scripts/doctor.mjs` | `RUNTIME_OLD` info finding |
| `README.md`, `README.pt-BR.md` | document `aipex runtime gc` next to the other commands |
