# 040: approval gates explain themselves and work from scripts

Status: draft (2026-12-02), specs-first, nothing implemented. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md).

## 1. Problem

F11, F12: `--dry-run` of a gated change needs a terminal (exit 0, only a message), so the token flow cannot start from a non-terminal; the `adjust` gate message does not say what passes without a person.

## 2. Rules (proposed)

- **R1** A gated `--dry-run` prints the diff and, when a person is present, the token; without a person it prints the diff and exits 5 (not 0) with `Approval needs a terminal`.
- **R2** `NEEDS_YES` names the exact reason (`rule text is free text`, `team file`, `someone else's item`) and the nearest form that does not need a yes, if any.
- **R3** Same wording and exit code (5) for `config set`, `adjust`, `pause`, `init`.

## 3. Open question

Whether a closed `--kind` with a templated rule can skip the yes (013); decide there, not here.
