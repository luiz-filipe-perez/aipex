# 037: one entry point a new user can find

Status: draft (2026-12-02), specs-first, nothing implemented. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md).

## 1. Problem

F1 to F4: no `aipex` on PATH after install, `--help` is an error, there is no command list, `release-check` and `role` are not routed, and flags before the command are rejected.

## 2. Rules (proposed)

- **R1** The installer creates a shim `aipex` (a one-line script in the user bin folder that runs the installed runtime `install.mjs`) or prints the exact line to add to PATH. Uninstall removes only what it wrote.
- **R2** `aipex --help` and `aipex help` print one screen: every routed command with one line each, exit 0. An unknown command suggests the closest one.
- **R3** `aipex release-check` and `aipex role ...` route to the existing scripts; the README lists them.
- **R4** Global flags (`--lang`, `--workspace`) are accepted before or after the command; `status` accepts `--workspace`.

## 3. Open questions

Windows shim (`.cmd`), and whether a shim counts as a change outside the workspace that needs the user's yes (008).
