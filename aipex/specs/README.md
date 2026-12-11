# AIPEx specifications

Specs marked `implemented (retroactive)` record current code behavior, not a
desired future design. Specs marked `draft` describe planned work. The audit of 2026-12-02 against the code (updated 2026-12-07) is in [STATUS-AUDIT.md](STATUS-AUDIT.md).

| Spec | Subject | Status |
|---|---|---|
| [001](001-method.md) | method documents and relationships | implemented (retroactive) |
| [002](002-skills.md) | operate-laws, leadership, dispatch, proportional-checks | implemented (retroactive) |
| [003](003-subagent-roles.md) | four role files and selection rule | implemented (retroactive) |
| [004](004-role-registry.md) | role registry and SessionStart context | implemented (retroactive) |
| [005](005-specialist-resolver.md) | specialist resolution and confinement | implemented (retroactive) |
| [006](006-pair-guard.md) | CLAUDE.md/AGENTS.md commit guard | implemented (retroactive) |
| [007](007-plugin-and-hooks.md) | plugin, marketplace, hook and shims | implemented (retroactive) |
| [008](008-installer.md) | multi-harness installer | implemented (retroactive) |
| [009](009-workspace-and-i18n.md) | workspace, environment and language helpers | implemented (retroactive) |
| [010](010-router.md) | model router (F1/F1b full, F2/F3 contract) | implemented (F1, F1b, F2, F3; audited 2026-12-02) |
| [011](011-economics.md) | economics | implemented (2026-11-25) |
| [012](012-config-management.md) | configuration management | implemented (2026-12-04): `config show/get/set/unset/validate/migrate`, `explain`, `history`, `undo` (incl. account, catalog, `reset --all-state`), `reset` (incl. `--all-state`), `import`, `profile`, `export`, `overrides`, `pause`/`resume`, `doctor` §8 findings and `--fix-safe`, generated schemas, `config-chat`; follow-ups closed 2026-12-05: `approvals.json` keeps mode 0600 through reset snapshot and undo, reset undo restores without clobbering, one common config lock with `CONFIG_BUSY` (exit 9); left out by decision: `config edit`, editor in `profile create`, v2 migration step |
| [013](013-project-adjustments.md) | project adjustments | implemented (`aipex adjust`, `adjust-chat`, SessionStart injection, 016 `preferences[]`) |
| [014](014-token-budget.md) | token and credit budget | implemented (`aipex doctor --budget`, caps enforced; §8.1 approved by the lead under the owner's delegation, 2026-11-25) |
| [015](015-state-paths-migration.md) | state paths, file owners and migration | implemented |
| [016](016-effective-config.md) | effective configuration contract | implemented |
| [017](017-usage-limits.md) | usage limits and sources | implemented (sources and records); every harness reader stays `none` until a live check |
| [018](018-leadership-handoff.md) | leadership handoff over two transports | implemented (native `session.adopt` waits on Agentistics) |
| [019](019-agentistics-adapter.md) | Agentistics adapter, Nay and hints | implemented |
| [020](020-harness-contract.md) | harness contract and degradation | implemented (Tier 1 and Tier 2 adapters at `usage: none`; live readers and `win32` pending) |
| [021](021-phase1-compat-budget.md) | phase 1 compatibility and budget | implemented |
| [022](022-verification-release.md) | verification matrix and release criteria | partial: gates re-recorded 2026-12-02 (1, 2, 5 passing; 3 `win32` informative CI job only; 4 and the company-name check not re-run; 6 is the owner's); tag `aipex-v0.2.0` exists (pre-release, tested on Linux only) |
| [023](023-cortex.md) | Cortex, on-demand heavy-reasoning worker for coordinators | implemented |
| [024](024-status.md) | `aipex status`, the read-only where-am-I command | implemented (slice 13, 2026-11-25) |
| [025](025-runtime-gc.md) | garbage collection of old runtime versions | implemented (2026-11-25) |
| [026](026-sync-upstream.md) | `aipex sync-upstream`, proposed upstream policy files and diff | implemented (2026-11-25) |
| [027](027-usage-readers.md) | real usage readers per harness | implemented (D8: contract, `mapPlanLimits` parser, `networkByCli` opt-in; harnesses stay `none` until live check) |
| [028](028-net-value-ledger.md) | `aipex value`, voluntary local before/after ledger (net value) | implemented (D9: `kind` grouping, `minSample: 10`, UTC `day`, `value.enabled` opt-in) |
| [029](029-fork-of-aipe.md) | AIPEx as a real fork of AIPe: layout, history, sync, coexistence, contributing back | approved by the owner 2026-11-26; fork created and populated 2026-12-01; first real sync, old-repository rename and first contribution pending |
| [030](030-f4-learning.md) | F4 learning: learned floors from `outcome` lines (amends 010 §7) and Cortex band revision (023 §7 Q3) | implemented (`aipex learn`) |
| [031](031-tier2-live-verification.md) | live verification of level 2 harnesses (Cursor, Copilot, Kimi: alpha): `none` to `reported`/`counted` | partial: adapters at `usage: none`, gate test and matrix implemented; live meters need the owner's accounts |
| [032](032-marketplace-packaging.md) | marketplace packaging for Cursor (alpha), Copilot (alpha) and Gemini extensions (`aipex package`) | partial: `aipex package gemini\|cursor\|copilot\|all` offline builders implemented; live `**verify**` fields (§6 step 1), publishing (§6 step 5) and Q5/Q7 remain pending |
| [033](033-role-declare-verify.md) | declare the session role at open and verify it by read-back (`aipex role assert`) | implemented (core, CLI, tests, `agentistics` skill wiring); QA by another model recorded (`qa-reports/QA-033-034.md`, `qa-reports/QA-integracao-4.md`); blocker B1 (`aipex role assert` route) fixed in `1667ef6` |
| [034](034-problem-reports.md) | problem reports (bug, flow defect, friction): redacted local draft, sent only with the owner's yes | implemented: redaction, draft core, CLI, skill, Agentistics notice, prefilled link, R7 improvements; sending stays with the owner |
| [035](035-contract-check.md) | contract check: what AIPEx reads from the AIPe tree and how the test fails (029 §5.6 item 3, A6) | implemented |
| [036](036-first-sync.md) | first sync of an AIPe tag: runbook, `UPSTREAM.md`, PR flow, what it proves (029 §5, §8 step 12) | implemented (runbook and check; the merge itself is not done) |
| [037](037-cli-discoverability.md) | one entry point, help, routed commands | implemented (2026-12-02; no PATH shim, help prints the command line and an alias) |
| [038](038-onboarding-next-step.md) | next step, empty states, init dry run, purge | implemented (R1 to R8; `init --dry-run` without a terminal decided by the owner 2026-12-02); QA by another model approved with notes (Codex, 2026-12-07), N1-N3 closed by tests |
| [039](039-layout-consistency.md) | status and layout-gated commands agree | implemented (R1 to R4; a newer layout is `attention` in status and `LAYOUT_NEWER` exit 3 in the gated commands) |
| [040](040-approval-messages.md) | approval gates explain themselves | implemented (R1 to R5; one wording in `lib/common-i18n.mjs`); QA by another model approved with notes (Codex, 2026-12-07), N1-N3 closed by tests |
| [041](041-error-usability.md) | errors name the problem and the way out | implemented (R1 to R9; `account list` not built, out of scope; `config get` came later with 012); QA by another model approved with notes (Codex, 2026-12-07), N1-N3 closed by tests |
| [042](042-standalone.md) | AIPEx works without Agentistics | implemented |
| [043](043-three-languages.md) | AIPEx in English, Spanish and Brazilian Portuguese | implemented |
| [044](044-safe-updates.md) | Safe updates: update test from the previous release, newer state refused (exit 3), changelog Breaking / Migration | implemented (slice F1) |
| [045](045-adopt-folder.md) | `aipex adopt`: rename an `aipe-*` work folder to `aipex-*` without breaking paths or assistant history; `--dry-run`, record, `--undo` | implemented |
| [046](046-harness-parity.md) | Harness parity: Codex and Gemini native fields proven live (version, date, probe, fixture) or `unknown`; adapters unchanged until proven | slice F1 implemented (contract and proofs; adapters F2 to F5 planned) |
| [047](047-git-integration.md) | Git integration: local hook multiplexer, branch/worktree guard (F6; push policy and trailers F7) | implemented (F6) |
| [048](048-keep-terminals.md) | Keep managed sessions on a terminal: `aipex agentistics terminals --fix`, SessionStart hook, doctor `SESSION_NO_TERMINAL` | implemented |
| [COHERENCE](COHERENCE.md) | coherence pass of 2026-12-02: divergences between specs, method, README, ROADMAP and UPSTREAM, corrected or pending | record |
| [RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md) | release gates recorded for the hidden prerelease v0.2.0 | record |

Code changes that specs 015-024 require are listed by phase 2 slice in
[PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md).

The queue of work after phase 2 is in [ROADMAP.md](ROADMAP.md).

Read each retroactive spec with its cited source files and tests. Spec 011
is implemented (`aipex/scripts/spend.mjs`, `aipex/scripts/lib/spend-core.mjs`).
