# Spec 044: Safe updates

Status: implemented (slice F1). Owner (2026-12-09): "Make AIPEx always stable, even with updates; be careful that future updates never blow anything up. I will install it on this machine, work on it, and keep developing it using the feature itself."

## 1. Summary

Updating AIPEx must never lose, change or corrupt a person's state, and a release that would must not ship. The owner installs only a tagged release (`aipex-vX.Y.Z`); `main` is development. This spec is the safety net: a test that updates from the previous release, a refusal of state written by a newer version, and a changelog that says what breaks. The installer's own changes (backup, rollback, `--version`, install by tag) are slice F2; use-time checks of `.aipe/` and the plugin are F3.

## 2. Rules

- **R1** Update test: the newest `aipex-v*` tag that does not point at HEAD is installed (its own `install.mjs`, no network, no `claude` on PATH) in a throwaway HOME and workspace; real state is built with that release's commands; the installer of this tree runs over it. Nothing is hard-coded to a version.
- **R2** Newer state is refused: a state file whose `schema` is `aipex/<name>/N` with N above what this version supports is never read as empty, never rewritten and never appended to. The command ends with exit 3 and `SCHEMA_NEWER`, in en, pt and es (`message_en`, `message_pt`, `message_es` in JSON). One check, `scripts/lib/state-schema.mjs`, enforced at the one place AIPEx writes (`writeGuarded` in `safe-fs.mjs`) and at the readers that would otherwise show "empty": `limits`, approvals, `value`, `learn`, `handoff`, `config` (journal). Already refusing before this spec: config files, layout (exit 3), runtime pins and the effective config (exit 8).
- **R3** The update test is part of `npm test`. It skips with a clear reason when the tag is not in the clone; the `aipex-ci` workflow fetches tags so it runs there.
- **R4** Release gate: `release-check` has gate G5g.
- **R5** Each release section of `CHANGELOG.md` has a `### Breaking / Migration` subsection; "None." when nothing breaks. G5g fails when the section of the version in `package.json` lacks it or leaves it empty.
- **R6** Append-only logs (JSONL): every new line carries its `schema` (`aipex/<name>/N`, ledger lines `aipex/ledger/1`); readers accept lines with and without the field (older lines have none). A change to the format of any JSONL file raises N to 2 or more in each line it writes, so an older AIPEX can refuse it (R2). The supported N of each file is one table, `SUPPORTED_SCHEMA` in `state-schema.mjs` (1 for a name not listed); a release that raises a file to /2 changes that table.
- **R7** A refusal is never read as something else: approvals (`issueApproval`, `checkApproval`, `consumeApproval`) throw `SchemaNewerError` and the command ends with exit 3 `SCHEMA_NEWER`, not as "no terminal" or "invalid token" (exit 5). The guard in `writeGuarded` opens files non-blocking and ignores anything that is not a regular file (a FIFO at the path is replaced, as before this spec).

## 3. Acceptance criteria

- **A1** After the update: every file the previous release wrote (outside `runtime/` and layout migration reports) has the same bytes; `config get` returns the same values; `status`, `doctor`, `config show --effective`, `config validate`, `limits`, `spend`, `learn status`, `adjust list` and `handoff show` exit 0.
- **A2** A second install of this tree changes no file.
- **A3** For each state file family (limits, hints, approvals, overrides, accounts, catalog, plans, journals, value, runtime pins, learned floors, workspace, manifest, Nay roster, handoff packet) a simulated version 2 file makes the writer refuse and stays byte-identical; the commands above refuse with exit 3 in the three languages.
- **A4** `release-check` fails a tree whose changelog lacks the subsection.

Tests: `aipex/tests/upgrade-from-tag.test.mjs` (with `CI=true` a missing tag fails instead of skipping), `aipex/tests/downgrade-schema.test.mjs`, `aipex/tests/ledger-schema.test.mjs`, `aipex/tests/release-check.test.mjs`.

## 4. Known limits (left for later)

- Ledger lines (`router/ledger.jsonl`) carry no schema field, so a newer ledger format cannot be told apart; a version field is a format change, to be decided before it is needed.
- Runtime pins and the effective config keep exit 8 for a newer schema (spec 010, 025); aligning them with exit 3 is a behaviour change left out here.
- **F2** (`install.mjs`): `aipex --version` and the version in `status`; dated backup of `~/.aipex` before a reinstall; `install --rollback`; install by tag; a runtime copy per version that is not overwritten in place (today a same-version reinstall overwrites `runtime/<version>`).
- **F3**: `aipex doctor` checks the workspace `.aipe/` and the Claude plugin at use time and degrades with a warning.
