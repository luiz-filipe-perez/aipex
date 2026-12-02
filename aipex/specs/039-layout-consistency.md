# 039: status and layout-gated commands agree

Status: draft (2026-12-02), specs-first, nothing implemented. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md).

## 1. Problem

F10: in one run `status` said `migration pending (ws 0, user 1)`, later `route`/`spend` failed `LAYOUT_OLD` while `status` said `current`. The installer migrates only the user layer. `sync-upstream` prints `LAYOUT_OLD: LAYOUT_OLD`. Not reproducible on demand yet.

## 2. Rules (proposed)

- **R1** One function decides "layout current" for `status`, `doctor`, `route`, `spend`, `sync-upstream`; a test runs the dogfood sequence and asserts they agree.
- **R2** The installer migrates the workspace layer too, or ends with `Next: aipex migrate`.
- **R3** `LAYOUT_OLD` always carries the message and the command (`Run aipex migrate --workspace <dir>`), in every command.
- **R4** First step of the work: reproduce F10 (see the dogfood doc, run 1 and run 2), then fix.
