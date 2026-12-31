# 038: a fresh install says what to do next

Status: partial (2026-12-02): R1, R3, R4 (workspace, pending line), R5 implemented; **R6 (installer migrates the workspace) and R7 (`status --workspace` missing folder) added 2026-12-02 round 2**; R2 implemented, decided by the PE on 2026-12-02 (yes); **R8 (catalog gap next step, A13) added 2026-12-02 round 3**. QA by another model: approved with notes (Codex, 2026-12-07; `qa-reports/QA-UX-038-041.md` outside the repo), notes N1-N3 closed by tests. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md) F5 to F9, [ATRITOS](../docs/ATRITOS.md) A5, A6, A9. Code: `scripts/status.mjs`, `scripts/limits.mjs`, `scripts/adjust.mjs`, `scripts/report.mjs`, `install.mjs`. Tests: `tests/ux-037-041.test.mjs`.

## 1. Problem

After install `status` shows `attention` and "not set up" with no next step, lists print nothing when empty, `report list` hides the summary, a missing `--workspace` folder is not an error, a missing `claude` CLI still ends `Done.`, and `--uninstall --purge` after a plain uninstall is a silent no-op.

## 2. Decision

- **R1 Next line.** `status` (human output) ends with one `Next:` line: `Next: aipex migrate` when the layout migration is pending, else `Next: aipex init` when config, limits or router is "not set up". *Amendment 2026-12-09:* a router that is absent only with reason `NO_LEDGER` while config is set (no routed work yet; `init` never creates a ledger) does not count, so it never sends the person back to `init`; its human line reads `Router: no routed work yet` (pt `Roteador: nenhum trabalho roteado ainda`). JSON `state`/`reason` are unchanged. The verdict word and every gate are **unchanged**: a fresh install stays `attention` when a doctor warning or a pending migration says so. (The draft wanted `ok`; that changes what the verdict means, so it is left to its own decision.)
- **R3 Empty states.** `aipex limits` with no account, `adjust list` with no item and `report list` with no report print one line saying how to add one. `report list` shows `code`, or the summary when there is no code.
- **R4 Install.** `--workspace <dir>` that does not exist exits 2 (`workspace folder not found: <dir>`). When the `claude` CLI is missing the last line is `Done, but the plugin step is pending: run the claude commands above.` (exit stays 0).
- **R5 Purge.** `--uninstall --purge` in a folder with no `.aipe/` prints `no install manifest in this workspace; nothing to purge.` instead of silence. User-level files under `~/.aipex` are user data and stay (`--purge` is per workspace, documented in the line).

- **R6 Installer and layout (round 2).** `applyLayout` already runs step 0 to 1 on **both** trees when the workspace has `.aipe/` (015 §5); the test `038 R6` pins it (a legacy workspace is current after install). New: when that migration ends non-zero (conflict, newer or invalid layout) the installer prints `Next: aipex migrate --workspace <dir> (see the lines above)` before the last line. A folder without `.aipe/` has no workspace layer: nothing to migrate, and `noAipe` already says so.
- **R7 Missing `--workspace` outside the installer (QA N4).** `aipex --workspace /nope status` (and every command that takes `--workspace`) exits 2 with `workspace folder not found: <dir>`; the `Next: aipex migrate` line carries `--workspace <dir>` when the workspace was given by flag.
- **R8 Catalog gap next step (ATRITOS A13, round 3).** The shipped catalog now has models for `codex` and `gemini` ([010](010-router.md) §3.4 amendment), so a correct `init` with only Codex or only Gemini routes (exit 0). When a gap remains that the user can fill (an enabled harness with a model argument has a null-model rung), `init` (human output, after `Saved as change ...`) and `status` (as its own last line, after any `Next:` of R1: both can show) end with `Next: set "model" on the empty rows of catalog.json in your AIPEx user folder, then run: aipex catalog validate` (`aipex catalog refresh --review` is not used: it fills nothing here). `account add` shares the commit path and prints it too. A gap that nothing in the catalog can fill (`cursor`, `copilot`, `kimi` have no model argument) prints no `Next:`; `doctor` shows it as an `info` note (`CATALOG_GAP`, exit 0), not a warning. Verdict word of `status` unchanged.

- **R9 A correct `init` leaves nothing to fix (first-trip test, 1.0).** What is expected right after `init` is never a warning and never sends the person back to `init`. (a) `CAPACITY_UNKNOWN` is `info`: `init` itself offers "another plan or not sure" (`scripts/lib/onboard-core.mjs` `billingOptions`); `status` counts it once, not again from the loader warning. (b) `LIMITS_STALE` is `info` while the account never had a reading (freshness `none` with `SOURCE_ABSENT` or `NO_READING`); it stays `warn` when a reading went stale or expired, or the source failed (`scripts/doctor.mjs` `limitsFindings`). (c) With accounts declared, `status` (human) reads `Role: none (no role declared yet)`, `Router: no routed work yet`, `Cortex: no consults yet` and `Ledger: no tasks yet` instead of "not set up" when those are only empty (no AIPe workspace, no session, no ledger), and R1 does not count a router absent for `NO_WORKSPACE`. JSON `state`/`reason` are unchanged. Before `init` (no accounts) everything reads as before and ends with `Next: aipex init`.
- **R10 Leadership default is the installed assistant.** The installer records the harnesses it installed for in `~/.aipex/state/installed.json` ([015](015-state-paths-migration.md) §3.2, [008](008-installer.md)). `init` picks the leader as `--harness`, else `AIPEX_HARNESS`, else the first recorded harness found on `PATH`, else the first one found (`scripts/init.mjs`, before: alphabetical, so a Codex install on a machine that also has Claude saved `claude`).
- **R11 A dry run speaks in the conditional.** `install.mjs --dry-run` and the layout step print `would write`, `would copy runtime to`, `would remove`, `would delete` (en, es, pt), never the past tense.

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
- **A10** Right after a quick `init`, with no workspace and no usage reading, `status` has no "not set up" and no `Next:` for `init`, and `doctor` has no `warn` from `CAPACITY_UNKNOWN` or `LIMITS_STALE`.
- **A11** After `--harness codex` with `claude`, `codex` and `gemini` on `PATH`, `init` saves `policy.leadership.harness: codex`.
- **A12** `--dry-run` output has no `wrote`, `copied` or `written` (and their pt and es forms).
- **A9** `init --dry-run` and `init --answers f --dry-run` with no terminal exit 0, issue no token and leave the user folder byte-identical (tree and file contents); `init --answers-template` prints valid JSON with `schema` and one account per detected assistant, exit 0; `init` real with no terminal still exits 5 and writes nothing.

## 5. Deferred (not implemented, with the reason)

- **R2 (round 4, 2026-12-02; implemented; **decided by the PE on 2026-12-02 (yes)**, DECISOES item 4)** `init --dry-run` without a terminal and `init --answers-template` (F5, A4, A5, A8). The approval gate for a **real** write does not move.
  - `init --dry-run` with no terminal is **read-only**: it validates, shows the diff or the pending questions, issues **no token**, writes **nothing** (no token file, no journal, no config), exit 0, `tokenIssued:false`. With a terminal it behaves as before (token to the terminal).
  - `init --answers <file> --dry-run` with no terminal: diff plus the line `[dry run] Read-only: no token was issued (no terminal). Nothing was written.`, exit 0. (Was exit 5 `NO_TERMINAL`.)
  - `init --dry-run` with no terminal and no `--answers`: nothing to diff; lists the assistants that still need a billing answer and points at `--answers-template`, exit 0.
  - `init --answers-template [--json]` prints an answers file to fill in: `schema`, one `accounts` row per detected assistant that has no person's answer yet (`accounts: []` and a `_help` that says so when none is detected; `--harness <h>` keeps only that assistant) with `billing` set to a placeholder that fails validation (billing is never prefilled, 010 A14), and a `_help` line. Needs no terminal, reads no secret, writes nothing. Combines with no other flag except `--json`/`--lang`/`--harness`.
  - `init` real (no `--dry-run`) with no terminal still exits 5 `NO_TERMINAL`; `--answers` without a valid token still exits 5.
- Installer migrating the workspace layout (A2): **done in R6** (it already did; now pinned by a test and the conflict case says the command). The `--workspace`-less install writing into the current folder (A3) is unchanged.
- R2 (round 4): implemented, see §5. Not done: naming the bad answer key in every error (the validator already carries `key`).
- `status` "Router: not set up" after `init` (A7): reproduced and fixed by the amendment of 2026-12-09 (R1).

## 6. Out of scope

Changing the verdict, any approval gate, or what `init` writes.
