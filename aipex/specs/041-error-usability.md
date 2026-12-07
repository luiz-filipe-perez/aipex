# 041: errors name the problem and the way out

Status: round 2 (2026-12-02): R1 to R4 implemented; **R5 to R9 implemented** (§2). QA by another model: approved with notes (Codex, 2026-12-07; `qa-reports/QA-UX-038-041.md` outside the repo), notes N1-N3 closed by tests. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md) F13 to F18. Code: `scripts/lib/report-core.mjs`, `scripts/report.mjs`, `scripts/lib/route-core.mjs`, `scripts/account.mjs`, `scripts/release-check.mjs`. Tests: `tests/ux-037-041.test.mjs`.

## 1. Problem

`report draft` said `unknown class: undefined`; `KIND_UNKNOWN` did not list the kinds; `account list` printed the usage of `add`; a missing `claude` made release gate G4 fail.

## 2. Decision

- **R1** A missing required flag is named: `report: missing --class hard|flow|friction` (or `--confidence ...`) followed by the usage, exit 2. `report show|send` without an id prints `report: <sub> needs a report id` and the usage, exit 2 (an id that is not found stays exit 3).
- **R2** `KIND_UNKNOWN` lists the valid kinds, built from the same table the router uses (en and pt). Other `*_UNKNOWN` errors: §5.
- **R3** `aipex account list` exits 2 and says where accounts are listed (`aipex limits`, `config show --effective`) and how to add one. A real `account list` and `config get` are not built.
- **R4** G4 is `SKIPPED (tool missing: claude ...)` when `claude` is not on PATH **or** the command exits 127 with `No such file` / `not found` (a PATH wrapper whose target is gone). Any other `claude --version` failure is still `FAIL`. The verdict line for skipped gates is unchanged (`ready: no gate failed; not verified here: G4 (skipped), ...`; never "ready" without that list).

- **R5 (round 2) More `*_UNKNOWN` lists.** `SIGNAL_UNKNOWN` lists the signals and sizes, `FAILURE_UNKNOWN` lists the `--last-failure` values, both from the tables the router checks against. Ids of things the person typed (`ADJ_UNKNOWN`, `ROUTE_UNKNOWN_ID`, `LEARN_UNKNOWN_FLOOR`, `CORTEX_UNKNOWN_ID`) have no closed list; their message points at the command that lists them (`adjust list`, `learn`, ...) where one exists.
- **R6 `agentistics` usage once.** The usage is printed once on stderr; the JSON error keeps it in `message_*` and the empty `hint` (it was repeated in `hint`).
- **R7 `config show --effective`.** Human output is grouped under one heading per section (`policy`, `limits`, `agentistics`, `hints`, `accounts`); the key column is unchanged inside a group, so `policy.profile  "frugal"  user` still matches. `--json` is untouched.
- **R8 `package --check`.** Says what was checked: `Checked gemini: built from the source in a scratch folder and checked (structure, links, sizes, privacy); nothing was written to dist/gemini. No problem.`
- **R9 (QA N2, N3) Global flags with subcommands.** `hoistGlobals` puts the flags **after the whole command path**: `--lang pt adjust list` becomes `adjust list --lang pt`; the `config-cmd` commands (`undo`, `history`, `profile`, `explain`, `overrides`, `import`, ...) are listed in `COMMANDS`/help. `aipex install` stays an unknown command (spec 042: installing is the default), but the error says so and no longer suggests `install` to itself.
- **R10 (QA N8)** The installer exit stays 0 when `claude` is missing (message only, as 038 R4).

## 3. Output and codes

stderr messages as above; exit 2 for usage, 3 unknown id, release-check 4 only for a real failed gate.

## 4. Acceptance criteria

- **A1** `makeReport({})` throws `missing --class`; `report draft` exits 2 with the usage; `report show` exits 2.
- **A2** `route --kind nonsense` prints `KIND_UNKNOWN: Unknown kind. Valid kinds: ...spec-impl...`.
- **A3** `account list` exits 2 and mentions `aipex limits`.
- **A4** G4 with `claude` exit 127 + `No such file` is `skipped` with `tool missing: claude`; with exit 127 and other output it is still `fail`.

- **A5** `route --signals nonsense` lists the signals; `--last-failure x` lists the values. **A6** `agentistics` bare prints the usage once in the JSON. **A7** `config show --effective` has a `policy` heading and still matches `policy.profile  "frugal"  user`. **A8** `package gemini --check` output contains `nothing was written`. **A9** `hoistGlobals(['--lang','pt','adjust','list'])` is `['adjust','list','--lang','pt']`; `--lang pt undo` reaches `config-cmd`.

## 5. Deferred (round 1; closed in round 2 by R5 to R9)

`SIGNAL_UNKNOWN` and other `*_UNKNOWN` lists; `agentistics` printing one usage; grouping `config show --effective`; saying what `package --check` checked (F15, F16, F18). Each is polish with its own existing tests to touch.

## 6. Out of scope

Building `account list` or `config get`; changing which gates exist or what a failed gate means.
