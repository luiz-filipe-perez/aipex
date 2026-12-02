# 038: a fresh install says what to do next

Status: partial (2026-12-02): R1, R3, R4 (workspace, pending line), R5 implemented; R2 deferred (see §5). QA by another model pending. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md) F5 to F9, [ATRITOS](../docs/ATRITOS.md) A5, A6, A9. Code: `scripts/status.mjs`, `scripts/limits.mjs`, `scripts/adjust.mjs`, `scripts/report.mjs`, `install.mjs`. Tests: `tests/ux-037-041.test.mjs`.

## 1. Problem

After install `status` shows `attention` and "not set up" with no next step, lists print nothing when empty, `report list` hides the summary, a missing `--workspace` folder is not an error, a missing `claude` CLI still ends `Done.`, and `--uninstall --purge` after a plain uninstall is a silent no-op.

## 2. Decision

- **R1 Next line.** `status` (human output) ends with one `Next:` line: `Next: aipex migrate` when the layout migration is pending, else `Next: aipex init` when config, limits or router is "not set up". The verdict word and every gate are **unchanged**: a fresh install stays `attention` when a doctor warning or a pending migration says so. (The draft wanted `ok`; that changes what the verdict means, so it is left to its own decision.)
- **R3 Empty states.** `aipex limits` with no account, `adjust list` with no item and `report list` with no report print one line saying how to add one. `report list` shows `code`, or the summary when there is no code.
- **R4 Install.** `--workspace <dir>` that does not exist exits 2 (`workspace folder not found: <dir>`). When the `claude` CLI is missing the last line is `Done, but the plugin step is pending: run the claude commands above.` (exit stays 0).
- **R5 Purge.** `--uninstall --purge` in a folder with no `.aipe/` prints `no install manifest in this workspace; nothing to purge.` instead of silence. User-level files under `~/.aipex` are user data and stay (`--purge` is per workspace, documented in the line).

## 3. Output and codes

stdout lines as above; only R4 changes a code (exit 2 for a missing workspace). The golden install output (`tests/fixtures/harness-golden.json`) changes in its last line only.

## 4. Acceptance criteria

- **A1** Fresh `status` last line matches `^Next: aipex (init|migrate)$`; verdict logic untouched.
- **A2** Empty `limits`, `adjust list`, `report list` print their one-line hint; `report list` row for a draft with `--summary` shows it.
- **A3** `parseArgs(['--workspace', '/nonexistent'])` throws a usage error (exit 2).
- **A4** Install with no `claude` on PATH ends with the pending line.
- **A5** `--uninstall --purge` outside a workspace says there is nothing to purge.

## 5. Deferred (not implemented, with the reason)

- **R2** `init --dry-run` without a terminal, `init --answers-template`, naming the bad answer key (F5, A4, A5, A8): `init` is an approval gate; a dry run that prints a diff without a token is decided together with 040's open question, not here.
- Installer migrating the workspace layout (A2/F10, see 039, not reproduced) and the `--workspace`-less install writing into the current folder (A3).
- `status` "Router: not set up" after `init` (A7): needs its own repro.

## 6. Out of scope

Changing the verdict, any approval gate, or what `init` writes.
