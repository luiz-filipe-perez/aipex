# 038: a fresh install says what to do next

Status: partial (2026-12-02): R1, R3, R4 (workspace, pending line), R5 implemented; **R6 (installer migrates the workspace) and R7 (`status --workspace` missing folder) added 2026-12-02 round 2**; R2 stays pending the owner's decision (§5); **R8 (catalog gap next step, A13) added 2026-12-02 round 3**. QA by another model pending. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md) F5 to F9, [ATRITOS](../docs/ATRITOS.md) A5, A6, A9. Code: `scripts/status.mjs`, `scripts/limits.mjs`, `scripts/adjust.mjs`, `scripts/report.mjs`, `install.mjs`. Tests: `tests/ux-037-041.test.mjs`.

## 1. Problem

After install `status` shows `attention` and "not set up" with no next step, lists print nothing when empty, `report list` hides the summary, a missing `--workspace` folder is not an error, a missing `claude` CLI still ends `Done.`, and `--uninstall --purge` after a plain uninstall is a silent no-op.

## 2. Decision

- **R1 Next line.** `status` (human output) ends with one `Next:` line: `Next: aipex migrate` when the layout migration is pending, else `Next: aipex init` when config, limits or router is "not set up". The verdict word and every gate are **unchanged**: a fresh install stays `attention` when a doctor warning or a pending migration says so. (The draft wanted `ok`; that changes what the verdict means, so it is left to its own decision.)
- **R3 Empty states.** `aipex limits` with no account, `adjust list` with no item and `report list` with no report print one line saying how to add one. `report list` shows `code`, or the summary when there is no code.
- **R4 Install.** `--workspace <dir>` that does not exist exits 2 (`workspace folder not found: <dir>`). When the `claude` CLI is missing the last line is `Done, but the plugin step is pending: run the claude commands above.` (exit stays 0).
- **R5 Purge.** `--uninstall --purge` in a folder with no `.aipe/` prints `no install manifest in this workspace; nothing to purge.` instead of silence. User-level files under `~/.aipex` are user data and stay (`--purge` is per workspace, documented in the line).

- **R6 Installer and layout (round 2).** `applyLayout` already runs step 0 to 1 on **both** trees when the workspace has `.aipe/` (015 §5); the test `038 R6` pins it (a legacy workspace is current after install). New: when that migration ends non-zero (conflict, newer or invalid layout) the installer prints `Next: aipex migrate --workspace <dir> (see the lines above)` before the last line. A folder without `.aipe/` has no workspace layer: nothing to migrate, and `noAipe` already says so.
- **R7 Missing `--workspace` outside the installer (QA N4).** `aipex --workspace /nope status` (and every command that takes `--workspace`) exits 2 with `workspace folder not found: <dir>`; the `Next: aipex migrate` line carries `--workspace <dir>` when the workspace was given by flag.
- **R8 Catalog gap next step (ATRITOS A13, round 3).** The shipped catalog now has models for `codex` and `gemini` ([010](010-router.md) §3.4 amendment), so a correct `init` with only Codex or only Gemini routes (exit 0). When a gap remains that the user can fill (an enabled harness with a model argument has a null-model rung), `init` (human output, after `Saved as change ...`) and `status` (as its own last line, after any `Next:` of R1: both can show) end with `Next: set "model" on the empty rows of catalog.json in your AIPEx user folder, then run: aipex catalog validate` (`aipex catalog refresh --review` is not used: it fills nothing here). `account add` shares the commit path and prints it too. A gap that nothing in the catalog can fill (`cursor`, `copilot`, `kimi` have no model argument) prints no `Next:`; `doctor` shows it as an `info` note (`CATALOG_GAP`, exit 0), not a warning. Verdict word of `status` unchanged.

## 3. Output and codes

stdout lines as above; only R4 changes a code (exit 2 for a missing workspace). The golden install output (`tests/fixtures/harness-golden.json`) changes in its last line only.

## 4. Acceptance criteria

- **A1** Fresh `status` last line matches `^Next: aipex (init|migrate)$`; verdict logic untouched.
- **A2** Empty `limits`, `adjust list`, `report list` print their one-line hint; `report list` row for a draft with `--summary` shows it.
- **A3** `parseArgs(['--workspace', '/nonexistent'])` throws a usage error (exit 2).
- **A4** Install with no `claude` on PATH ends with the pending line.
- **A5** `--uninstall --purge` outside a workspace says there is nothing to purge.
- **A6** Install in a workspace with a legacy tree leaves `layout.json` at 1 in both trees; with a conflict it ends with the `Next: aipex migrate --workspace` line and exit 3.
- **A7** `run(['--workspace','/nope','status'])` throws a usage error (exit 2); `Next:` carries `--workspace <dir>` when given.
- **A8** `init` then `route --kind docs` with only `codex` answered (and only `gemini`) exits 0 and names a model; with a user catalog that nulls a codex model, `init` and `status` end with that catalog `Next:` line and `doctor` warns `CATALOG_GAP`; with only `cursor` answered `doctor` shows `CATALOG_GAP` as `info`, exits 0, and no `Next:` mentions the catalog.

## 5. Deferred (not implemented, with the reason)

- **R2** `init --dry-run` without a terminal, `init --answers-template`, naming the bad answer key (F5, A4, A5, A8): `init` is an approval gate; a dry run that prints a diff without a token is decided together with 040's open question, not here.
- Installer migrating the workspace layout (A2): **done in R6** (it already did; now pinned by a test and the conflict case says the command). The `--workspace`-less install writing into the current folder (A3) is unchanged.
- **Pending the owner's decision (not coded):** R2, `init --dry-run` without a terminal and `init --answers-template`. 040 §5 does not decide it either: `init` is an approval gate and a dry run that prints a diff without a token needs its own yes/no from the owner.
- `status` "Router: not set up" after `init` (A7): needs its own repro.

## 6. Out of scope

Changing the verdict, any approval gate, or what `init` writes.
