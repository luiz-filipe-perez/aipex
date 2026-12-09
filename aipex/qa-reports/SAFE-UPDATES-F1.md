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
