# 039: status and layout-gated commands agree

Status: round 2 (2026-12-02): R1 to R4 implemented; F10 **not reproduced** with one workspace (§5). Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md).

## 1. Problem

F10: in one run `status` said `migration pending (ws 0, user 1)`, later `route`/`spend` failed `LAYOUT_OLD` while `status` said `current`. The installer migrates only the user layer. `sync-upstream` prints `LAYOUT_OLD: LAYOUT_OLD`. Not reproducible on demand yet.

## 2. Rules (proposed)

- **R1** One function decides "layout current" for `status`, `doctor`, `route`, `spend`, `sync-upstream`; a test runs the dogfood sequence and asserts they agree.
- **R2 (done, 038 R6)** The installer migrates the workspace layer too, or ends with `Next: aipex migrate`.
- **R3** `LAYOUT_OLD` always carries the message and the command (`Run aipex migrate --workspace <dir>`), in every command.
- **R4** First step of the work: reproduce F10 (see the dogfood doc, run 1 and run 2), then fix.

## 5. Investigation (round 2)

Test: `tests/ux-037-041.test.mjs` "039". It runs the dogfood sequence (legacy tree, install, `status`, `route`, `spend`, `sync-upstream`, `migrate --dry-run`) on **one** workspace and asserts that every command agrees at each step. It does not reproduce F10: with one workspace, `status` and the layout-gated commands read the same `layout.json`.

Root-cause candidates found in the code (the log of F10 does not say which applied):
1. `status` and `migrate` accept `--workspace`; `route`, `spend`, `sync-upstream` (and `learn`, `cortex`) find the workspace from the environment only (`AIPEX_WORKSPACE`, then `CLAUDE_PROJECT_DIR`, then the current folder). A run with the flag on one command and none on another looks at two workspaces. A test shows two workspaces disagreeing exactly as F10 did.
2. `status` counted any `layout.json` it could not read as 0 and a newer layout as "current", while the gated commands said `SCHEMA_NEWER`/`LAYOUT_OLD`. Fixed by R1: `status` now reads through the same `layoutOf` as `requireLayout1`.

Decision: R1 (one reader, `layoutOf`), R3 (message and command everywhere; `sync-upstream` and `runtime gc` no longer print `LAYOUT_OLD: LAYOUT_OLD`). `status` human output is unchanged; when the workspace was given by `--workspace`, its `Next:` line repeats the flag, so the command it names acts on the same workspace. Adding `--workspace` to every command is not done here (a flag more per command; 037 R4 covers the global form).
