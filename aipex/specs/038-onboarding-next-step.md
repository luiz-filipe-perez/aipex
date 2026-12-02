# 038: a fresh install says what to do next

Status: draft (2026-12-02), specs-first, nothing implemented. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md).

## 1. Problem

F5 to F9: after install the user gets `attention` with no next step, `init` cannot run without a person even as a dry run, its answers file is undocumented, empty lists print nothing, a nonexistent workspace is not an error, and `--uninstall --purge` after `--uninstall` is a silent no-op.

## 2. Rules (proposed)

- **R1** `status` ends with one `Next:` line when a part is "not set up" (e.g. `Next: aipex init`). A fresh install is `ok` with that line, not `attention`.
- **R2** `init --dry-run` never needs a terminal; it prints what it would write. `--answers` errors name the missing or invalid key, and `init --answers-template` prints a valid file.
- **R3** Every list command prints a one-line empty state (`No accounts yet. Add one: aipex account add ...`); `report list` shows the summary.
- **R4** A `--workspace` that does not exist exits 2. A missing harness CLI ends with `Done, but the plugin step is pending` instead of a bare `Done.`
- **R5** `--uninstall --purge` works after a plain `--uninstall` (the manifest survives until purge), or says why it did nothing.
