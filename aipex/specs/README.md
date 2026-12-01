# AIPEx specifications

Specs marked `implemented (retroactive)` record current code behavior, not a
desired future design. Specs marked `draft` describe planned phase 2 work.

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
| [010](010-router.md) | model router (F1/F1b full, F2/F3 contract) | draft |
| [011](011-economics.md) | economics | implemented (2026-11-25) |
| [012](012-config-management.md) | configuration management | draft |
| [013](013-project-adjustments.md) | project adjustments | draft |
| [014](014-token-budget.md) | token and credit budget | draft (§8.1 approved by the lead under the owner's delegation, 2026-11-25) |
| [015](015-state-paths-migration.md) | state paths, file owners and migration | draft |
| [016](016-effective-config.md) | effective configuration contract | draft |
| [017](017-usage-limits.md) | usage limits and sources | draft |
| [018](018-leadership-handoff.md) | leadership handoff over two transports | draft |
| [019](019-agentistics-adapter.md) | Agentistics adapter, Nay and hints | draft |
| [020](020-harness-contract.md) | harness contract and degradation | draft |
| [021](021-phase1-compat-budget.md) | phase 1 compatibility and budget | draft |
| [022](022-verification-release.md) | verification matrix and release criteria | draft |
| [023](023-cortex.md) | Cortex, on-demand heavy-reasoning worker for coordinators | draft |
| [024](024-status.md) | `aipex status`, the read-only where-am-I command | implemented (slice 13, 2026-11-25) |
| [025](025-runtime-gc.md) | garbage collection of old runtime versions | implemented (2026-11-25) |
| [026](026-sync-upstream.md) | `aipex sync-upstream`, proposed upstream policy files and diff | implemented (2026-11-25) |
| [027](027-usage-readers.md) | real usage readers per harness | implemented (D8: contract, `mapPlanLimits` parser, `networkByCli` opt-in; harnesses stay `none` until live check) |
| [028](028-net-value-ledger.md) | `aipex value`, voluntary local before/after ledger (net value) | implemented (D9: `kind` grouping, `minSample: 10`, UTC `day`, `value.enabled` opt-in) |
| [029](029-fork-of-aipe.md) | AIPEx as a real fork of AIPe: layout, history, sync, coexistence, contributing back | approved by the owner 2026-11-26 (final review); fork not yet created, waits for the owner |
| [030](030-f4-learning.md) | F4 learning: learned floors from `outcome` lines (amends 010 §7) and Cortex band revision (023 §7 Q3) | draft |
| [031](031-tier2-live-verification.md) | live verification of level 2 harnesses (Cursor, Copilot, Kimi): `none` to `reported`/`counted` | draft, awaiting owner approval |
| [032](032-marketplace-packaging.md) | marketplace packaging for Cursor, Copilot and Gemini extensions (`aipex package`) | draft |
| [033](033-role-declare-verify.md) | declare the session role at open and verify it by read-back (`aipex role assert`) | implemented (core, CLI, tests, `agentistics` skill wiring); QA by another model pending |
| [034](034-problem-reports.md) | problem reports (bug, flow defect, friction): redacted local draft, sent only with the owner's yes | draft, first and second slice (redaction and draft core) |
| [034](034-problem-reports.md) | problem reports (bug, flow defect, friction): redacted local draft, sent only with the owner's yes | draft, first slice (redaction and draft core) |
| [035](035-contract-check.md) | contract check: what AIPEx reads from the AIPe tree and how the test fails (029 §5.6 item 3, A6) | draft |
| [036](036-first-sync.md) | first sync of an AIPe tag: runbook, `UPSTREAM.md`, PR flow, what it proves (029 §5, §8 step 12) | draft |
| [RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md) | release gates recorded for the hidden prerelease v0.2.0 | record |

Code changes that specs 015-024 require are listed by phase 2 slice in
[PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md).

The queue of work after phase 2 is in [ROADMAP.md](ROADMAP.md).

Read each retroactive spec with its cited source files and tests. Spec 011
is implemented (`aipex/scripts/spend.mjs`, `aipex/scripts/lib/spend-core.mjs`).
