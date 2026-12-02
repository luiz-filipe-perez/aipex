# Changelog

All notable changes to AIPEx are listed here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: own semver, independent of AIPe ([029](specs/029-fork-of-aipe.md) §12 item 9).
Owner notes and the release checklist: [docs/OWNER/RELEASE-V0.2.0.md](docs/OWNER/RELEASE-V0.2.0.md).

## [Unreleased]

Candidate for v0.2.0 (hidden prerelease). Not tagged. Rename this heading and add the date when the owner tags it.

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
- Partial: spec 012 (`config edit`, `reset --all-state`, doctor configuration findings, undo of account and catalog changes), 013 (`aipex undo` does not revert adjustments), 031 (no live usage meters, every harness is `usage: none`), 032 (no publishing), 029 (first real sync, rename of the old repository).
- Not tested on Windows. Plugin manifest check (`claude plugin validate`) not re-run on the current tree.
- `init --dry-run` works without a terminal (read-only, no token, nothing written) and `init --answers-template` prints an answers file to fill in ([038](specs/038-onboarding-next-step.md) R2). A real `init` without a terminal still refuses.

## [0.1.0]

First AIPEx version: roles, leadership, dispatch and proportional-check methods as an add-on for AIPe.
