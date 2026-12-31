# Spec 008: Multi-harness installer

Status: implemented (retroactive)

## Index

1. Problem
2. Contract
3. Limits
4. Acceptance criteria
5. Gaps
6. Context cost

## 1. Problem

`aipex/install.mjs` installs runtime and integration blocks for Claude, Codex and
Gemini without depending on a clone or npx cache. It is idempotent, supports a
dry run and removes only the blocks it owns.

## 2. Contract

CLI flags are `--workspace DIR`, `--harness claude,codex,gemini` (or `auto`), `--lang en|pt`,
`--scope user|project`, `--dry-run` and `--uninstall`. Unknown flags and missing
values throw `UsageError` with exit code 2 (`aipex/install.mjs:17-19,215-233`).

Claude runs marketplace add/install, or prints commands when the CLI is missing;
uninstall prints its removal command (`aipex/install.mjs:197-213`). Codex upserts the
managed block in `AGENTS.md`, Gemini in `GEMINI.md`
(`aipex/install.mjs:101-115,241-245`). Blocks use
`<!-- aipex:begin -->`/`<!-- aipex:end -->`.

For non-uninstall install, `aipex/scripts/` and `aipex/method/` plus `package.json` are
copied to `AIPEX_HOME/runtime/<version>` (`aipex/install.mjs:76-92`). The Markdown
block points at the stable `~/.aipex/runtime/<version>` path.

In Git, the installer finds an in-repository hooks folder, handles Husky v9
`.husky/_`, and upserts a shell block at the start of the hook (after the shebang and any `set -` lines directly under it; an existing block elsewhere is moved there), so no `exit` or `exec` in the user's code can skip it. It refuses
global or outside `core.hooksPath`, printing the guard line instead
(`aipex/install.mjs:117-183`). The guard block uses `# aipex:begin/end`.

If `.aipe/` exists, it creates `.aipex/config.json` only when absent, with the
default pair. It never creates a workspace from a plain folder
(`aipex/install.mjs:185-195`). Uninstall removes owned blocks, deletes empty generated
files, and preserves user text.

Planned for phase 2 slice 0, not implemented: after `applyConfig` the installer runs
the layout step and writes the nested `.aipex/.gitignore` block (Spec 015 §5); it
writes `.aipex/manifest.json` and a runtime manifest; `--uninstall` also removes
`~/.aipex/runtime/<this version>/` and keeps `.aipex/config.json`; with `--harness X` it removes only what is X's and keeps the shim, the runtime (and its pin) and the pre-commit guard while another harness still has something of AIPEx (in the workspace, or for Claude the plugin `aipex@aipex` enabled in its `settings.json`, read as the integration report does) (`--keep-shared` forces that, and the message then says the flag asked for it); `--uninstall --purge`
removes manifest-listed files whose hash still matches (Spec 015 §5, Spec 021 §3.3).
`--harness auto` (decided in Spec 020 §7 Q1; the default stays `claude`) replaces itself with every
harness whose marker is found, and may be mixed with names (`auto,codex`). A marker is, per harness
(`detect` in `aipex/scripts/lib/harness-adapters.mjs`): its CLI name as a file on `PATH`, its folder in the user's
home (`~/.claude`, `~/.codex`, `~/.gemini`) or the same folder inside the workspace. Nothing else is read:
no subprocess, no network, and `AGENTS.md`/`GEMINI.md` do not count (the installer writes them itself). The
installer logs each pick and its reason (`auto: codex (PATH codex)`). Zero detected is a `UsageError` (exit 2)
that asks for an explicit `--harness`; it never falls back to `claude`.

**Installed harnesses (038 R10).** A real install records the harnesses it installed for in
`~/.aipex/state/installed.json` (`aipex/installed/1`), in the order first chosen; a run without `--harness`
keeps an existing record; `--uninstall` drops the harnesses it removes. `init` reads it to pick the default leader.
`--dry-run` records nothing and reports each step in the conditional (038 R11).

**Shim on PATH (amendment, idea #2 of [IDEIAS-POS-V1](../docs/IDEIAS-POS-V1.md)).** `--install` is an explicit
opt-in flag (the default run stays as above and writes no shim; `--install` with `--uninstall` is a `UsageError`).
With it, after the normal install, the installer writes one POSIX shell file `<bin>/aipex`, mode 0755, where
`<bin>` is `$AIPEX_BIN_DIR` if set, else `$HOME/.local/bin` (created if missing; `AIPEX_BIN_DIR` must be absolute and `HOME` must be set, else `--install` is a `UsageError` before anything is written; `--uninstall` without them just skips the shim). Filesystem errors on the shim log `shim: <file> <code>` and exit 0. The shim is `#!/bin/sh`, carries
the marker line `# aipex-shim` as its exact 2nd line (a file is ours only if it starts with the whole generated prefix, so a wrapper that merely mentions the marker is left alone), and runs `exec node '<this install.mjs, real path>' "$@"` (the path single-quoted
in the shim body, which is safe for any path; but today `install.mjs` itself does not start from a folder whose path has a space, quote or `%`, see ATRITOS A15); if that file is gone it prints `aipex: <path> not found; run the installer again` to
stderr and exits 127. Then it logs `shim: <file>` and `PATH: ok` or `PATH: missing`. `ok` means `<bin>` is an entry of
`$PATH` (compared after resolving to real paths; empty or relative entries never match). When missing it prints the one line
to add, `export PATH="<bin>:$PATH"` (with `$HOME` in place of the home folder when `<bin>` is under it), and
**never reads or edits `.bashrc`, `.profile` or any shell profile**. Rules for the target file:
absent or an earlier AIPEx shim (has the marker, regular file): written, so a second run is a no-op
(`unchanged`) and a moved install updates the path; anything else (a file without the marker, a symlink of any kind,
a directory) is **never overwritten**: it logs `shim: <file> exists and is not an AIPEx shim; left untouched` and the
installer exits 0 with a warning, not an error. `--dry-run` reports and writes nothing. `--uninstall` removes
`<bin>/aipex` only when it is a regular file with the marker (otherwise leaves it), and leaves `<bin>` in place.
On Windows (`win32`) `--install` logs `shim: not supported on Windows yet` and writes nothing; the `.cmd` shim waits
for idea 13. This is the only write outside the workspace and `AIPEX_HOME`, and it happens only with `--install`.

Harnesses beyond `claude`, `codex` and `gemini` follow the Tier 1/Tier 2 adapter
contract of [Spec 020](020-harness-contract.md).

## 3. Limits

- No push, PR, global hook edit or write outside the target workspace/runtime, except the `--install` shim above and nothing else (never a shell profile).
- Existing config is never overwritten.
- Dry run writes nothing and still reports Claude commands.
- Unknown harnesses are reported but do not select another harness.
- Existing shell hooks are preserved; non-shell hooks are left untouched.

## 4. Acceptance criteria

`aipex/tests/install.test.mjs:26-177` covers block idempotence, Codex/Gemini files,
hook append/uninstall, config preservation, dry run, plain folders, exit 2,
global hooks, top-level exit ordering, Husky, clone-path absence, runtime
copy/fallback and cleanup of empty files.

Shim criteria (`aipex/tests/install-shim.test.mjs`, isolated HOME): `--install` creates an executable shim that runs
`aipex status`/`--help` through node; second run is `unchanged`; `PATH: ok` with the bin dir on PATH, `PATH: missing` plus the
export line without it and with an empty `PATH`; a foreign file and a symlink (dangling or not) stay untouched; a path with
spaces and a quote works; `--dry-run` writes nothing; `--uninstall` removes only an AIPEx shim; no shell profile in HOME changes.

## 5. Gaps

- The installer has no manifest recording all touched files; uninstall relies on markers and current paths. Planned: Spec 021 §3.3.
- Version changes create a new runtime directory; old runtime versions are garbage-collected by `aipex runtime gc` ([Spec 025](025-runtime-gc.md)).
- Claude subprocess exit statuses are not surfaced as installer failures after a command runs.

## 6. Context cost

The rendered managed fragment is 1,427 characters, about 357 estimated tokens,
per `specs/014-token-budget.md:28-36`, and must remain under the 40-line limit
in `specs/014-token-budget.md:57-63`. Runtime method files are copied but not
injected into every session.
