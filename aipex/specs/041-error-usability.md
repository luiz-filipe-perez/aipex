# 041: errors name the problem and the way out

Status: draft (2026-12-02), specs-first, nothing implemented. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md).

## 1. Problem

F13 to F18: `unknown class: undefined`, `KIND_UNKNOWN` without the valid kinds, `account list` missing, a double usage plus JSON from `agentistics`, a raw `config show --effective` dump, and a missing tool reported as a failed release gate.

## 2. Rules (proposed)

- **R1** A missing required flag prints its name and the usage line; wrong usage exits 2 everywhere (`report show` without id too).
- **R2** Every `*_UNKNOWN` error lists the valid values (`route --kind`: the kinds).
- **R3** `account list` and `config get <key>` exist, or the bare command points to the one that does.
- **R4** `release-check` marks a gate whose tool is absent as `SKIPPED (tool missing: claude)`, not `FAIL`; the verdict then says `not verified`, never `ready`.
- **R5** `package --check` says what it checked (path or `built in memory`). `agentistics` prints one usage.
