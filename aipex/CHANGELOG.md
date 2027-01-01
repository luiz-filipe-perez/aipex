# Changelog

All notable changes to AIPEx are listed here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: own semver, independent of AIPe ([029](specs/029-fork-of-aipe.md) §12 item 9).
Owner notes and the release checklist: [docs/OWNER/RELEASE-V0.2.0.md](docs/OWNER/RELEASE-V0.2.0.md).

## [Unreleased]

Nothing yet.

### Breaking / Migration

None.

## [1.0.0] - 2027-01-01

First stable release, open to testers.

- Changed: a correct first install and `init` leave nothing to fix: `aipex status` no longer says `not set up` or points back to `init`, and `aipex doctor` exits 0. With no usage reading yet, `LIMITS_STALE` and `CAPACITY_UNKNOWN` are info, not warnings ([038](specs/038-onboarding-next-step.md) R9-R11).
- Changed: an old date on the catalog or plan data that ships with AIPEx is info, not a doctor warning; your own catalog or plans still warn when old ([012](specs/012-config-management.md) §8).
- Changed: `init` offers the assistant you installed for as the default for leadership, instead of the first one in alphabetical order (the installer records it in `~/.aipex/state/installed.json`; older installs get it the next time the installer runs).
- Fixed: `install.mjs --dry-run` says what it *would* write, copy or delete (en, es, pt), instead of "wrote".
- Updated: shipped model names for Codex (`gpt-6-luna`, `gpt-6-sol`, `gpt-6-astra`) and Gemini CLI (`gemini-3.1-flash-lite`, `gemini-3.8-flash`, `gemini-3.1-pro-preview`), still `verified: false`; the Claude Max 20x plan is now Ultra (10 times Pro per week; the provider lists no 5-hour window for verified accounts), so the router's limits for that plan change.
- Windows: the suite runs on Windows in CI; the installer finds `.cmd` CLI shims, keeps existing git hooks, reads git paths with either separator and Codex trust keys written as literal strings (`'C:\...'`). Fixed on Windows: `.cmd` CLIs were not found, existing git hooks were not chained, `aipex value` failed on fsync, short (8.3) and CRLF paths, a delete-pending lock. Tests that need POSIX (permissions, symlinks, `sh` stubs, `tmux`, `/proc`) are skipped there with the reason (1627 tests: 1545 pass, 82 skipped, 0 fail in CI). Not available or not verified on Windows: reattaching Agentistics terminals (needs `tmux`; AIPEx says so), the `aipex` command from `--install` (use `node aipex/install.mjs`; it says so), Codex and Gemini native hooks (not verified; the installer warns), `adopt` detecting live processes (it warns).
- Fixed: `aipex doctor` and `aipex agentistics terminals`, run from a plain terminal, no longer report live Agentistics sessions as having no terminal (they now also ask the tmux socket Agentistics uses; [048](specs/048-keep-terminals.md)).
- Tests: the suite no longer inherits the project folder of the session that runs it, and the update-from-the-previous-release test is deterministic.
- Docs: the README, the three getting-started guides and the repository landing page describe 1.0 as it is (three languages, platforms tested, how to report a problem).

### Breaking / Migration

- If your account was set up as `claude-max-20x` (the plan was renamed Ultra), its capacity is now 10 units. The usage windows saved with your answer are kept, 5-hour window included: to drop it, run `aipex init --only accounts` and pick the Ultra plan again. No state is migrated.

## [0.5.1] - 2026-12-11

Pre-release. Fix found by using 0.5.0 on a real machine.

- Fixed: the Agentistics probe reads the whole `agentop session ls --json` answer (through a temp file), so machines with a long session list no longer look like "Agentistics absent" and `terminals --fix` finds sessions without a terminal.

### Breaking / Migration

None.

## [0.5.0] - 2026-12-11

Pre-release. Asked for after a machine restart brought every managed session back without a terminal.

- Added: `aipex agentistics terminals [--fix] [--background]` and a `SessionStart` hook reattach live Agentistics sessions that came back without a terminal after a restart (config `agentistics.keepTerminals`, doctor `SESSION_NO_TERMINAL`, [spec 048](specs/048-keep-terminals.md)).

### Breaking / Migration

None.

## [0.4.3] - 2026-12-11

Pre-release. Second fix found by using AIPEx on a real workspace.

- Fixed: the pair guard no longer fails open with `ENOBUFS` in a repository with tens of thousands of tracked files; it asks git only about the group members ([006](specs/006-pair-guard.md)).

### Breaking / Migration

None.

## [0.4.2] - 2026-12-10

Pre-release. Fix found by using AIPEx on a real workspace.

- Fixed: the installer puts the commit guard at the start of an existing `pre-commit` hook (and moves an old block there), so an indented `exit 0` in the user's hook can no longer skip it; a hook with the block twice ends with one, and uninstalling removes every copy ([008](specs/008-installer.md)).
- Tests: the update test starts from the newest release whose version differs from the tree's own (between two releases, installing over the last tag is a same-version reinstall, not an update).

### Breaking / Migration

None.

## [0.4.1] - 2026-12-10

Pre-release. Fix for updating over an older release.

- Updating over an older release now leaves the Claude Code plugin on the new version: the installer moves the `ref` of its own `aipex` marketplace entry in the Claude settings (printing the change; when the settings file is a symlink, the real file is rewritten and the link kept; a file it cannot change is reported with the edit to make by hand), then runs `marketplace add`, `install` and `plugin update`. It checks the exit status of each `claude` command; on a failure it prints the command to run by hand (en/pt/es), skips "Done" and exits 1 (spec [044](specs/044-safe-updates.md) R13).

### Breaking / Migration

None.

## [0.4.0] - 2026-12-10

Pre-release. Folder adoption and harness parity: `aipex adopt` renames an `aipe-*` folder safely, and Codex and Gemini get native hooks, roles and skills with an exact uninstall, a per-assistant integration report and opt-in git integration.

- `aipex adopt <folder> [--to <dest>] [--dry-run] [--json]` and `aipex adopt --undo <record>` (spec [045](specs/045-adopt-folder.md)): rename an `aipe-*` work folder to `aipex-*` without breaking absolute paths, git worktrees or the assistant's per-folder history. The dry run lists every item it would touch and writes nothing; applying moves the folder, leaves a link at the old path, runs `git worktree repair`, renames the history folders, copies the project keys of the assistant settings files (backed up first) and records each step in `~/.aipex/adopt/` so `--undo` can reverse it. It refuses with a live process inside, an existing destination, a different file system or a link as source. The installer prints one line suggesting it for an `aipe-*` workspace; it never converts. The folder's `.aipe/` is never touched.

- Harness parity, slices F1 to F8 (plan [HARNESS-PARITY-PLAN](plans/HARNESS-PARITY-PLAN.md), spec [046](specs/046-harness-parity.md)); every native Codex and Gemini field is recorded with the CLI version, a probe command and a fixture, and anything unrecorded stays `unknown` with the Markdown fallback:
  - F1 to F3: the parity contract as data, marker-owned install of native files (hooks, agents, skills) with exact uninstall, native role files for Codex and Gemini.
  - F4: native hook scripts and their install for Codex and Gemini; the install never turns trust on and prints what to trust yourself.
  - F5: `aipex status` and `aipex doctor --integration` show, per assistant, whether its integration is absent, partial, malformed or complete (en/pt/es, exit 5 when something AIPEx installs is missing), with the next step to run; `aipex --uninstall --harness <h>` removes only that assistant's files and keeps the shared `aipex` command, runtime and pre-commit guard while another assistant (the Claude Code plugin included) still uses them; `--keep-shared` forces that. `AIPEX_VERSION_TIMEOUT_MS` can raise the 3 s limit of the `<cli> --version` check.
  - F6 and F7: `aipex git hooks` (local, opt-in multiplexer and branch/worktree guard) and the opt-in push policy and trailers (spec [047](specs/047-git-integration.md)).
  - F8: `release-check` gate G5h refuses a release when a native capability is declared supported without a sound recorded proof on the CLI version of the harness record (every adapter but the `claude` baseline; en/pt/es message, names the capability and what is missing). `aipex package codex` (off by default; `--feature-codex` or `AIPEX_FEATURE_CODEX_PACKAGE=1`) builds and checks a Codex package; its smoke is skipped until the offline install CLI is verified. The Gemini package smoke runs with a closed proxy, so it sends nothing out. `npm run test:live` is an optional proof against the real CLIs (versions and loading only, throwaway HOME, no login); it is not part of `npm test`.
- Cleanup after the parity work: uninstall sentence only on an uninstall, folders removed before the manifest, two load-sensitive tests made stable ([PARITY-CLEANUP](qa-reports/PARITY-CLEANUP.md)).

### Breaking / Migration

None. New: `~/.aipex/adopt/` (records and settings-file backups, created only by `aipex adopt`); nothing changes unless you run the command. Codex and Gemini native files are written only by an explicit `--harness codex|gemini` install and removed by `--uninstall`; the Codex package channel and the live proof are off unless you ask for them.

## [0.3.0] - 2026-12-09

Pre-release. Three languages and safe updates: install a release tag, update over it with a backup first, go back with `--rollback`.

- Spanish (`es`) next to English and Brazilian Portuguese (spec [043](specs/043-three-languages.md)): every message a person reads in the CLI and the plugin hooks, `--lang es`, `AIPEX_LANG=es` or `LANG=es_*`; `--help` and the usage errors now speak all three languages; new guide [docs/PRIMEROS-PASOS.md](docs/PRIMEROS-PASOS.md). JSON errors gain `message_es`. The core stays English.
- `aipex report send <id> --issue` (spec 034 §7): opens an issue in the fork through `gh`, only after the owner reads the text on the terminal and approves it with a single-use token; redacted again and refused if a suspicious pattern remains; safe queue (text and manual command) when `gh` is missing or not signed in.
- Safe updates, slice F1 (spec [044](specs/044-safe-updates.md)): an update test installs the previous `aipex-v*` release in a throwaway HOME, builds state with its commands, installs this tree over it and checks nothing changed or vanished; every state file that carries `schema: aipex/<name>/N` is now refused when N is newer than this version supports (exit 3, `SCHEMA_NEWER`, text in en/pt/es, nothing written), so a downgrade can no longer corrupt it; each release section of this file now carries a "Breaking / Migration" subsection, and `release-check` (gate G5g) fails without it. New ledger lines carry `schema: aipex/ledger/1` (older lines have none and still read).
- Safe updates, slice F2 (spec [044](specs/044-safe-updates.md) §4): `aipex --version` and a `Version:` line in `status` (`version` in `--json`); the installer copies your state to `~/.aipex/backups/<date-time>-from-<version>/` (with hashes, three kept) before installing over an existing install, and aborts without writing if it cannot; a runtime folder is never overwritten in place (the old one is kept as `<version>-prev.<hash>`); `--rollback [--with-state] [--dry-run]` goes back to the previous runtime (and state); `--ref <aipex-vX.Y.Z|latest>` installs a release tag (the Claude plugin is pinned to the same tag with `#<tag>`). Any install over an existing state backs it up first (also one that only adds a harness; one that writes nothing leaves no backup), backup folders carry milliseconds in the name so the newest always stays, `--rollback --with-state` checks every file (and the backup) for a newer schema before writing the first byte, `--ref` with a leftover `~/.aipex/src/<tag>` says so instead of failing with a stack trace. The repository root gains `.claude-plugin/marketplace.json` so `claude plugin marketplace add luiz-filipe-perez/aipex` works. The guides tell how to install a release, update and go back.

### Breaking / Migration

None. State files keep their schema versions; a newer state file is only refused, never rewritten. New: `~/.aipex/state/runtime-current.json`, `~/.aipex/backups/` and `~/.aipex/src/` (created by the installer); the runtime manifest gains `origin`; a reinstall of the same version with different content now keeps the old runtime as `runtime/<version>-prev.<hash>` instead of overwriting it.

## [0.2.0] - 2026-12-02

Pre-release. The tag `aipex-v0.2.0` is created by the owner (or the leader) once the gates close ([RELEASE-V0.2.0](docs/OWNER/RELEASE-V0.2.0.md)). Only what is on `main` is listed.

### Breaking / Migration

None. First release: nothing to migrate from.

### Added since the first candidate (2026-12-02)
- Owner decisions recorded in [DECISOES](docs/OWNER/DECISOES.md), including item 5(a): go to 0.2.0 and tag `aipex-v0.2.0` when the gates close.
- `aipex init --dry-run` works read-only without a terminal, and `aipex init --answers-template` prints the answers file ([038](specs/038-onboarding-next-step.md) R2); a real `init` without a terminal still refuses.
- Catalog rows per harness (A13): codex and gemini rows (`verified: false`), `CATALOG_GAP` as an info note when it cannot be fixed, and a next-step line that points to the user catalog ([010](specs/010-router.md), [012](specs/012-config-management.md)).
- `aipex` on the PATH: `install.mjs --install` writes an opt-in `aipex` shim in `~/.local/bin`, reports PATH `ok|missing`, and `--uninstall` removes it (POSIX; [008](specs/008-installer.md)).
- `aipex spend --week`: weekly digest (reported vs estimated, by class and harness), a Ledger line in `status`, and a ledger recipe in TOKENS.md ([011](specs/011-economics.md) §3.7).
- Docs coherence pass: `--help` lists the real `--workspace` commands, catalog docs match A13, readable `NO_STATE_DIR` text, PT/EN parity.

### Added
- Model router: `aipex route` (floors, accounts, catalog, `catalog refresh`/`apply`) and `aipex status` ([010](specs/010-router.md), [024](specs/024-status.md)).
- Economics: `aipex spend`, `spend report`, `use-it`, hard-limit alerts ([011](specs/011-economics.md)); usage limits with `declared`/`measured` origins ([017](specs/017-usage-limits.md)).
- Token budget: `aipex doctor --budget` with caps on injected text ([014](specs/014-token-budget.md)).
- Configuration: layers with provenance, `config show --effective`, `get`, `set`, `unset`, `validate`, `migrate` (reports only), `explain`, `history`, `undo`, `reset`, `import`, `export`, `profile *`, `overrides *`, `pause`/`resume`, `init --only`, `doctor --fix-safe`, generated schemas ([012](specs/012-config-management.md), [016](specs/016-effective-config.md)).
- Project adjustments: `aipex adjust` with a closed list of safe kinds and a human yes for free text ([013](specs/013-project-adjustments.md)).
- Leadership: Cortex, handoff, `aipex role assert` to declare and verify a role at session open ([018](specs/018-leadership-handoff.md), [023](specs/023-cortex.md), [033](specs/033-role-declare-verify.md)); Agentistics adapter and hints ([019](specs/019-agentistics-adapter.md)).
- Learning from outcomes, off by default: `aipex learn` and net-value ledger `aipex value` ([030](specs/030-f4-learning.md), [028](specs/028-net-value-ledger.md)).
- Other harnesses: adapters for Cursor, Copilot and Kimi (alpha, untested on real installs) at `usage: none`; `aipex package gemini|cursor|copilot|all` builds offline packages ([031](specs/031-tier2-live-verification.md), [032](specs/032-marketplace-packaging.md)).
- Fork of AIPe: `UPSTREAM.md`, contract check, `sync-upstream`, first-sync check, daily upstream watcher ([026](specs/026-sync-upstream.md), [029](specs/029-fork-of-aipe.md), [035](specs/035-contract-check.md), [036](specs/036-first-sync.md)).
- Problem reports `aipex report` (prints only, never sends) ([034](specs/034-problem-reports.md)); `aipex release-check` ([022](specs/022-verification-release.md)); runtime garbage collection ([025](specs/025-runtime-gc.md)).
- Usability: clearer help, next-step line, layout and approval messages, error texts ([037](specs/037-cli-discoverability.md) to [041](specs/041-error-usability.md)).

### Changed
- AIPEx now lives in the `aipex/` folder of a fork of AIPe; cited paths follow that layout.
- Learning is off by default (`enabled: false`, window 28 days) ([030](specs/030-f4-learning.md) §7 Q2).

### Known limits
- Coming later: undo of adjustments (`aipex undo` still prints the inverse command) is not in this release.
- Partial: spec 012 (`config edit`, `reset --all-state`, doctor configuration findings, undo of account and catalog changes), 013 (`aipex undo` does not revert adjustments), 031 (no live usage meters, every harness is `usage: none`), 032 (no publishing), 029 (first real sync, rename of the old repository).
- Not tested on Windows. Plugin manifest check (`claude plugin validate`) not re-run on the current tree.
- `init --dry-run` without a terminal and `init --answers-template` ([038](specs/038-onboarding-next-step.md) R2): decided by the PE on 2026-12-02 (yes); a real `init` without a terminal still refuses.

## [0.1.0]

First AIPEx version: roles, leadership, dispatch and proportional-check methods as an add-on for AIPe.
