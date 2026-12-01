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
`.husky/_`, and upserts a shell block before top-level `exit`/`exec`. It refuses
global or outside `core.hooksPath`, printing the guard line instead
(`aipex/install.mjs:117-183`). The guard block uses `# aipex:begin/end`.

If `.aipe/` exists, it creates `.aipex/config.json` only when absent, with the
default pair. It never creates a workspace from a plain folder
(`aipex/install.mjs:185-195`). Uninstall removes owned blocks, deletes empty generated
files, and preserves user text.

Planned for phase 2 slice 0, not implemented: after `applyConfig` the installer runs
the layout step and writes the nested `.aipex/.gitignore` block (Spec 015 §5); it
writes `.aipex/manifest.json` and a runtime manifest; `--uninstall` also removes
`~/.aipex/runtime/<this version>/` and keeps `.aipex/config.json`; `--uninstall --purge`
removes manifest-listed files whose hash still matches (Spec 015 §5, Spec 021 §3.3).
`--harness auto` (decided in Spec 020 §7 Q1; the default stays `claude`) replaces itself with every
harness whose marker is found, and may be mixed with names (`auto,codex`). A marker is, per harness
(`detect` in `aipex/scripts/lib/harness-adapters.mjs`): its CLI name as a file on `PATH`, its folder in the user's
home (`~/.claude`, `~/.codex`, `~/.gemini`) or the same folder inside the workspace. Nothing else is read:
no subprocess, no network, and `AGENTS.md`/`GEMINI.md` do not count (the installer writes them itself). The
installer logs each pick and its reason (`auto: codex (PATH codex)`). Zero detected is a `UsageError` (exit 2)
that asks for an explicit `--harness`; it never falls back to `claude`.

Harnesses beyond `claude`, `codex` and `gemini` follow the Tier 1/Tier 2 adapter
contract of [Spec 020](020-harness-contract.md).

## 3. Limits

- No push, PR, global hook edit or write outside the target workspace/runtime.
- Existing config is never overwritten.
- Dry run writes nothing and still reports Claude commands.
- Unknown harnesses are reported but do not select another harness.
- Existing shell hooks are preserved; non-shell hooks are left untouched.

## 4. Acceptance criteria

`aipex/tests/install.test.mjs:26-177` covers block idempotence, Codex/Gemini files,
hook append/uninstall, config preservation, dry run, plain folders, exit 2,
global hooks, top-level exit ordering, Husky, clone-path absence, runtime
copy/fallback and cleanup of empty files.

## 5. Gaps

- The installer has no manifest recording all touched files; uninstall relies on markers and current paths. Planned: Spec 021 §3.3.
- Version changes create a new runtime directory; old runtime versions are garbage-collected by `aipex runtime gc` ([Spec 025](025-runtime-gc.md)).
- Claude subprocess exit statuses are not surfaced as installer failures after a command runs.

## 6. Context cost

The rendered managed fragment is 1,427 characters, about 357 estimated tokens,
per `specs/014-token-budget.md:28-36`, and must remain under the 40-line limit
in `specs/014-token-budget.md:57-63`. Runtime method files are copied but not
injected into every session.
