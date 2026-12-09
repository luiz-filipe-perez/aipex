# QA report: safe updates, slice F1 (spec 044)

Verdict: delivered for review. Suite green on Node 24 (1277 of 1277) and Node 18 (1277 of 1277, 0 skipped).

## What changed
- `specs/044-safe-updates.md` (new, registered in `specs/README.md`).
- `scripts/lib/state-schema.mjs` (new): `isNewer`, `assertNotNewer`, `newerIn`, `SchemaNewerError` (exit 3, `SCHEMA_NEWER`, en/pt/es).
- `scripts/lib/safe-fs.mjs`: `writeGuarded` refuses to replace or append to any state file whose schema is newer (one choke point for every writer; reads at most 1 MiB, head and tail of a long log). An uncaught `SchemaNewerError` ends with exit 3, never a stack trace.
- Explicit refusal on read in `limits`, approvals (`issueApproval` returns `SCHEMA_NEWER`, `check`/`consume` return false), `value`, `learn` (`learned.json`), `handoff` (packets) and `config` (journal, through the existing `SCHEMA_NEWER` text). Hints and the Nay roster show nothing and are not rewritten.
- `tests/downgrade-schema.test.mjs` (24 tests), `tests/upgrade-from-tag.test.mjs` (2 tests), `tests/release-check.test.mjs` (+2), golden list updated for the new runtime file.
- `scripts/release-check.mjs`: gate G5g (CHANGELOG "Breaking / Migration" for the version in package.json).
- `CHANGELOG.md`: [Unreleased] tidied (spec 043, report send, this slice), "Breaking / Migration" in [Unreleased] and [0.2.0].
- `.github/workflows/aipex-ci.yml`: explicit `git fetch --tags` in both jobs (the checkout already used `fetch-depth: 0`).
- `aipex/install.mjs` was NOT touched.

## Proofs
- Update test ran for real: previous tag found by rule (newest `aipex-v*` not at HEAD) = `aipex-v0.2.0`; install, 4 user config keys, an adjustment, a handoff packet, hints/approvals/limits/ledger files, then this tree's installer over it: no file changed or vanished, `config get` equal, 9 commands exit 0, second install identical.
- Mutation 1 (temporary, reverted with `git checkout`): the installer deleted `hints` from the user config -> `upgrade-from-tag` failed with "home/.aipex/config.json changed in the update".
- Mutation 2 (temporary, reverted): removed the guard in `writeGuarded` and the check in `limits` -> `downgrade-schema` went from 24 passing to 6 passing, 18 failing.
- Both mutations are undone: `git status` clean apart from the commits.

## Left for later
- Ledger lines have no schema field (cannot detect a newer format). Runtime pins and the effective config keep exit 8 for newer. F2 (installer: `--version`, backup/rollback, install by tag, per-version runtime copy; today a same-version reinstall overwrites `runtime/<version>` in place) and F3 (`doctor` at use time) are separate slices.
- The `aipex-ci` Windows job runs the update test with `tar`/`git archive`; not run here (Linux only).

## Decisions
- One central guard plus explicit readers, instead of editing every command: new writers are covered by default.
- Exit code for newer state is 3 (config/layout), as the briefing asked.
- `version` fields are not used for detection (only `schema`), to avoid false positives on files whose `version` means something else.

## Round 2 (second-model QA: 2 findings, 5 notes)
Suite green on Node 24 (1284 of 1284) and Node 18 (1284 of 1284), 0 skipped.

- **A1** `approvals.mjs`: `issueApproval`, `checkApproval` and `consumeApproval` now rethrow `SchemaNewerError`; every caller ends with exit 3 `SCHEMA_NEWER` instead of reading it as "no terminal" or "invalid token" (exit 5). Tests: unit (all three throw, file intact), `pause --dry-run` with a terminal and `pause` with a token on a version-2 store. Mutation (the old `approvals.mjs` restored): 3 of those tests fail; fix back, they pass.
- **A2** `safe-fs.mjs` `refuseNewer`: opens with `O_RDONLY|O_NONBLOCK` and returns when the descriptor is not a regular file. Test: `writeGuarded` onto a FIFO in a child process with an 8 s timeout (skipped on win32). Mutation (old guard restored): the test fails after the 8 s timeout (hang); fixed, it passes in ms.
- **N1** `SUPPORTED_SCHEMA` and `supportedFor(name)` in `state-schema.mjs`: the single table (empty today, so 1 everywhere; an unlisted name is 1). `isNewer`, `assertNotNewer`, `firstNewerLine` and `newerIn` use it when no explicit version is given. Test raises one entry and sees only that file change.
- **N2** Every new ledger line is stamped `schema: aipex/ledger/1` in `route.mjs` `append` (cortex lines share it). `tests/ledger-schema.test.mjs`: new lines carry it; `limits`, `spend`, `learn status`, `status`, `value list` and `route` answer identically on a ledger with and without the field. Spec 044 gets R6 (JSONL formats bump N to 2) and R7.
- **N3** `upgrade-from-tag.test.mjs`: the old release's own `limits set`, `route` and `route outcome` build the limits and ledger (the declared account is a hand-written file: the old release has no command for it); only hints and the approvals store are still written by hand. PATH is a temp folder with a link to node. With `CI=true` a missing previous tag fails the run instead of skipping. `doctor` may exit 4 (warning: the declared subscription has no plan size), never an error.
- **N4** `handoff` JSON error for `SCHEMA_NEWER` uses `e.messages()`: `message_en`, `message_pt`, `message_es` each in its own language (test).
- **N5** CHANGELOG [Unreleased]: blank line between items removed; the ledger schema stamp is mentioned.

`aipex/install.mjs` was not touched.
