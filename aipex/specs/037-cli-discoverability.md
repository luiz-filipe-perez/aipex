# 037: one entry point a new user can find

Status: implemented (2026-12-02; QA by another model pending). Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md) F1 to F4, [ATRITOS](../docs/ATRITOS.md) A1, A10. Code: `install.mjs` (`COMMANDS`, `helpText`, `hoistGlobals`, `run`), `scripts/status.mjs`. Tests: `tests/ux-037-041.test.mjs`.

## 1. Problem

After install there is no `aipex` on PATH, `--help` is an error, no screen lists the commands, `release-check` and a bare `role` are not routed, and `--lang`/`--workspace` before the command is rejected.

## 2. Decision (smallest that fixes it)

- **R1 No shim.** The installer writes nothing outside the workspace and the runtime folder for this (008 §2). Instead `aipex --help` ends with the exact line to run (`node "<install.mjs>" <command>`) and an `alias` line to paste into the shell profile. (Superseded in part: 008 now has an opt-in `--install` that writes a POSIX shim `<bin>/aipex` and reports `PATH: ok|missing`; the help line and alias stay as the fallback. `npm i -g` and the Windows `.cmd` stay open.)
- **R2 Help.** `aipex --help`, `-h` and `help` print one screen from one table (`COMMANDS`, a command and a line each) and exit 0. A first word that is not a command and not a flag is `unknown command: X.` with `Did you mean: ...?` when one is within edit distance 2 or a prefix, then `Run \`aipex --help\` for the list.` (exit 2).
- **R3 Routing.** `aipex release-check [--suite] [--json]` runs `scripts/release-check.mjs` unchanged. `aipex role` with anything but `assert` prints `usage: aipex role assert ...` (exit 2).
- **R4 Global flags.** `--lang` and `--workspace` (with values) before a known command are moved after it. `status` accepts `--workspace <dir>`. Installer flags (`--workspace` with no command) are untouched.

## 3. Output and codes

Help: stdout, exit 0. Unknown command and bare `role`: stderr `aipex: <message>`, exit 2. No other code is added.

## 4. Acceptance criteria

- **A1** `--help`, `-h`, `help` exit 0 and name every command of R2/R3 (status, init, route, release-check, role, report...).
- **A2** `aipex statu` exits 2 with `Did you mean: status`; `aipex zzzzzz` exits 2 and points to `--help`.
- **A3** `aipex release-check --bogus` reaches the script (usage, exit 2); `aipex role` exits 2.
- **A4** `hoistGlobals(['--lang','pt','status'])` is `['status','--lang','pt']`; `['--workspace','/x','--dry-run']` is unchanged; `status --workspace <ws>` finds that workspace.

## 5. Out of scope

A real PATH shim or `npm i -g`; Windows; translating the help screen (English only, like the usage lines of the other commands); `config get` (012).
