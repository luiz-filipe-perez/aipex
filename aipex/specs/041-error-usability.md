# 041: errors name the problem and the way out

Status: partial (2026-12-02): R1, R2 (`route --kind`), R3 (pointer), R4 implemented; R5 and the rest of R2/R3 deferred (§5). QA by another model pending. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md) F13 to F18. Code: `scripts/lib/report-core.mjs`, `scripts/report.mjs`, `scripts/lib/route-core.mjs`, `scripts/account.mjs`, `scripts/release-check.mjs`. Tests: `tests/ux-037-041.test.mjs`.

## 1. Problem

`report draft` said `unknown class: undefined`; `KIND_UNKNOWN` did not list the kinds; `account list` printed the usage of `add`; a missing `claude` made release gate G4 fail.

## 2. Decision

- **R1** A missing required flag is named: `report: missing --class hard|flow|friction` (or `--confidence ...`) followed by the usage, exit 2. `report show|send` without an id prints `report: <sub> needs a report id` and the usage, exit 2 (an id that is not found stays exit 3).
- **R2** `KIND_UNKNOWN` lists the valid kinds, built from the same table the router uses (en and pt). Other `*_UNKNOWN` errors: §5.
- **R3** `aipex account list` exits 2 and says where accounts are listed (`aipex limits`, `config show --effective`) and how to add one. A real `account list` and `config get` are not built.
- **R4** G4 is `SKIPPED (tool missing: claude ...)` when `claude` is not on PATH **or** the command exits 127 with `No such file` / `not found` (a PATH wrapper whose target is gone). Any other `claude --version` failure is still `FAIL`. The verdict line for skipped gates is unchanged (`ready: no gate failed; not verified here: G4 (skipped), ...`; never "ready" without that list).

## 3. Output and codes

stderr messages as above; exit 2 for usage, 3 unknown id, release-check 4 only for a real failed gate.

## 4. Acceptance criteria

- **A1** `makeReport({})` throws `missing --class`; `report draft` exits 2 with the usage; `report show` exits 2.
- **A2** `route --kind nonsense` prints `KIND_UNKNOWN: Unknown kind. Valid kinds: ...spec-impl...`.
- **A3** `account list` exits 2 and mentions `aipex limits`.
- **A4** G4 with `claude` exit 127 + `No such file` is `skipped` with `tool missing: claude`; with exit 127 and other output it is still `fail`.

## 5. Deferred

`SIGNAL_UNKNOWN` and other `*_UNKNOWN` lists; `agentistics` printing one usage; grouping `config show --effective`; saying what `package --check` checked (F15, F16, F18). Each is polish with its own existing tests to touch.

## 6. Out of scope

Building `account list` or `config get`; changing which gates exist or what a failed gate means.
