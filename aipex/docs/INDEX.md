# AIPEx docs index

One line per doc. Paths are relative to this file. Status of each spec: [specs/README.md](../specs/README.md); real state vs code: [STATUS-AUDIT](../specs/STATUS-AUDIT.md). Fork-level: [fork README](../../.github/README.md), [UPSTREAM](../../UPSTREAM.md).

## Start
- [README](../README.md) / [README.pt-BR](../README.pt-BR.md): what AIPEx is, install, runtime layout.
- [AGENTS.md](../AGENTS.md): entry point and rules for AI sessions; per-command rules in [MODULE-RULES](MODULE-RULES.md).
- [llms.txt](../llms.txt): short summary and doc list for LLM readers.
- [GETTING-STARTED](GETTING-STARTED.md) / [PRIMEROS-PASOS](PRIMEROS-PASOS.md) / [GUIA-INICIO](GUIA-INICIO.md): install and first use (EN / ES / PT).
- [TOKENS](TOKENS.md): measured vs estimated token cost; [ATRITOS](ATRITOS.md): first-use frictions; [DOGFOOD-2026-12-02](DOGFOOD-2026-12-02.md): new-user run.
- [IDEIAS-POS-V1](IDEIAS-POS-V1.md): ranked ideas after v1 (value x cost x risk, hours), cheap wins vs big bets.

## Specs (`../specs/`)
- Core, retroactive: [001](../specs/001-method.md) method, [002](../specs/002-skills.md) skills, [003](../specs/003-subagent-roles.md) roles, [004](../specs/004-role-registry.md) registry, [005](../specs/005-specialist-resolver.md) resolver, [006](../specs/006-pair-guard.md) pair guard, [007](../specs/007-plugin-and-hooks.md) plugin and hooks, [008](../specs/008-installer.md) installer, [009](../specs/009-workspace-and-i18n.md) workspace and i18n.
- Router and money: [010](../specs/010-router.md) model router, [011](../specs/011-economics.md) economics, [014](../specs/014-token-budget.md) token budget, [017](../specs/017-usage-limits.md) usage limits, [027](../specs/027-usage-readers.md) usage readers, [028](../specs/028-net-value-ledger.md) value ledger, [030](../specs/030-f4-learning.md) learning.
- Config and state: [012](../specs/012-config-management.md) config management, [013](../specs/013-project-adjustments.md) adjustments, [015](../specs/015-state-paths-migration.md) state paths, [016](../specs/016-effective-config.md) effective config, [025](../specs/025-runtime-gc.md) runtime gc.
- Leadership and Agentistics: [018](../specs/018-leadership-handoff.md) handoff, [019](../specs/019-agentistics-adapter.md) adapter, [048](../specs/048-keep-terminals.md) keep terminals, [023](../specs/023-cortex.md) Cortex, [033](../specs/033-role-declare-verify.md) role assert, [034](../specs/034-problem-reports.md) problem reports.
- Harnesses and packaging: [020](../specs/020-harness-contract.md) harness contract, [021](../specs/021-phase1-compat-budget.md) phase 1 compat, [031](../specs/031-tier2-live-verification.md) tier 2 live checks, [032](../specs/032-marketplace-packaging.md) packaging.
- Fork: [026](../specs/026-sync-upstream.md) sync-upstream, [029](../specs/029-fork-of-aipe.md) fork of AIPe, [035](../specs/035-contract-check.md) contract check, [036](../specs/036-first-sync.md) first sync.
- Verification and status: [022](../specs/022-verification-release.md) release criteria, [024](../specs/024-status.md) `aipex status`.
- UX: [037](../specs/037-cli-discoverability.md) CLI help, [038](../specs/038-onboarding-next-step.md) next step, [039](../specs/039-layout-consistency.md) layout (draft), [040](../specs/040-approval-messages.md) approvals, [041](../specs/041-error-usability.md) errors, [042](../specs/042-standalone.md) standalone (no Agentistics), [043](../specs/043-three-languages.md) three languages.
- Updates, folders, harnesses and Git: [044](../specs/044-safe-updates.md) safe updates, [045](../specs/045-adopt-folder.md) `aipex adopt`, [046](../specs/046-harness-parity.md) harness parity, [047](../specs/047-git-integration.md) Git integration.
- Records: [ROADMAP](../specs/ROADMAP.md) queue after phase 2; [STATUS-AUDIT](../specs/STATUS-AUDIT.md) spec vs code; [COHERENCE](../specs/COHERENCE.md) cross-doc fixes; [RELEASE-0.2.0-GATES](../specs/RELEASE-0.2.0-GATES.md) gates; [PHASE2-CODE-CHANGES](../specs/PHASE2-CODE-CHANGES.md) code changes by slice; [DOCS-SWEEP](DOCS-SWEEP.md) this docs pass.

## Owner (`OWNER/`)
- [RELEASE-V0.2.0](OWNER/RELEASE-V0.2.0.md) release notes and gate checklist; [DECISOES](OWNER/DECISOES.md) open owner decisions; [MENSAGEM-BRYAN](OWNER/MENSAGEM-BRYAN.md) draft message to the AIPe author; [CHANGELOG](../CHANGELOG.md).

## Method (`../method/`, [index](../method/README.md))
- [leadership](../method/leadership.md) leader/manager roles; [leadership-handoff](../method/leadership-handoff.md) passing the baton; [handoff-template](../method/handoff-template.md) prototype handoff.
- [dispatch](../method/dispatch.md) role, model class and brief for workers; [agentistics-adapter](../method/agentistics-adapter.md) mirroring to Agentistics.
- [proportional-ceremony](../method/proportional-ceremony.md) / [proportional-verification](../method/proportional-verification.md): how much process a change deserves.
- [closing-a-front](../method/closing-a-front.md), [one-source-per-rule](../method/one-source-per-rule.md), [prototype-mode](../method/prototype-mode.md).

## Skills (`../skills/<name>/SKILL.md`)
[operate-laws](../skills/operate-laws/SKILL.md) coordinator laws; [leadership](../skills/leadership/SKILL.md); [dispatch](../skills/dispatch/SKILL.md); [proportional-checks](../skills/proportional-checks/SKILL.md); [agentistics](../skills/agentistics/SKILL.md) (only inside Agentistics); [adjust-chat](../skills/adjust-chat/SKILL.md) project preferences; [config-chat](../skills/config-chat/SKILL.md) behavior changes via CLI; [report](../skills/report/SKILL.md) problem reports.

## Plans, QA, handoffs
- [plans/slice-0..12](../plans/slice-0.md): phase 2 slice plans (history; the spec wins).
- [qa-reports](../qa-reports/QA-033-034.md): QA by another author: [033-034](../qa-reports/QA-033-034.md), [035](../qa-reports/QA-035.md), [036](../qa-reports/QA-036.md), [integração 4](../qa-reports/QA-integracao-4.md).
- [PASSAGEM 2026-11-26](../PASSAGEM-2026-11-26-aipex.md), [PASSAGEM 2026-11-30](../PASSAGEM-2026-11-30-aipex.md): leadership handoff records.
- [templates/AGENTS.fragment.md](../templates/AGENTS.fragment.md): block the installer writes into user AGENTS.md/CLAUDE.md.
