# 039: status and layout-gated commands agree

Status: last-items round (2026-12-02): R1 to R4 implemented, newer layout aligned (§5); F10 **not reproduced** with one workspace (§5). Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md).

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
2. `status` counted a `layout.json` it could not read as 0 (pending, like the gated commands, exit 8) but a newer layout (above 1) as "current", while the gated commands refuse it with exit 3. Round 2 (QA-UX-r2 N1) read it through the same `layoutOf` but left that gap. Last-items round: `status` reports a layout above 1 as `layout.newer`, verdict `attention`, `Layout: written by a newer AIPEx, update AIPEx`, `Next: update AIPEx (do not run migrate)`, never `current` and never `migrate`; the gated commands (`route`, `spend`, `learn`, `sync-upstream`) answer a newer layout with exit 3 and the id `LAYOUT_NEWER` ("update AIPEx; do not run `aipex migrate`"), and keep `LAYOUT_OLD` (exit 8, with the migrate command) for layout 0 or an unreadable file. `cortex` has no layout gate (its dead `LAYOUT_OLD` entry was removed). Tests: `tests/ux-last.test.mjs`, `learn-cli` A15b, `runtime-gc` G16.
3. A repeated `--workspace` is refused (usage error, exit 2): the existence check read the first one and the parsers the last (QA-UX-r2 N4).

Decision: R1 (one reader, `layoutOf`), R3 (message and command everywhere; `sync-upstream` and `runtime gc` no longer print `LAYOUT_OLD: LAYOUT_OLD`). `status` human output is unchanged; when the workspace was given by `--workspace`, its `Next:` line repeats the flag, so the command it names acts on the same workspace. Adding `--workspace` to every command is not done here (a flag more per command; 037 R4 covers the global form).
