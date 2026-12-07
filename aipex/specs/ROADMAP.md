# AIPEx roadmap after phase 2

Status: updated 2026-12-07 against [STATUS-AUDIT](STATUS-AUDIT.md) (first drafted 2026-11-25). Facts only; each row cites its source. Phase 2 slices 0 to 11 are merged on `main`
([PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md) §1, [022](022-verification-release.md) §3.3). Size: S under a day, M a few days, L a week or more.

## 0. Done since this roadmap was drafted (2026-11-25)

| Item | Where |
|---|---|
| Slice 12, finishing | merged on `main` (QA blocker fixed: `prune` refuses a symlinked `cortex/` base; `aipex/scripts/cortex.mjs:535-538`) |
| Spec 024, `aipex status` | implemented (slice 13; `aipex/scripts/status.mjs`, `aipex/scripts/lib/route-core.mjs`, `aipex/tests/status.test.mjs`; [024](024-status.md)) |
| `aipex doctor --budget` (item 2 below) | merged on `main` (`aipex/scripts/doctor.mjs:15-108`; `aipex/scripts/lib/budget-core.mjs`, shared with `aipex/tests/budget.test.mjs`) |
| Release gates of 022 §3.4 (item 1 below) | recorded in [RELEASE-0.2.0-GATES.md](RELEASE-0.2.0-GATES.md): 1, 2, 4, 6 passing; 3 (`win32`) deferred to a later release; 5 failing on one local path in history (re-recorded 2026-12-02: 1, 2, 5 passing). Tag `aipex-v0.2.0` exists (pre-release, "tested on Linux only") |
| `aipex/install.mjs --harness auto` | merged on `main` (`aipex/install.mjs:35-70`; [020](020-harness-contract.md) §7 Q1, [008](008-installer.md) §2) |
| `aipex catalog refresh [--review]` and `catalog apply` | merged on `main` (`aipex/scripts/catalog.mjs:1-140`; [012](012-config-management.md) §6.3) |
| Cortex report pruning | merged with slice 12 (`aipex cortex prune --older-than`; [023](023-cortex.md) §3.6) |
| Old runtime version garbage collection | implemented (`aipex/scripts/runtime-gc.mjs`, `aipex/scripts/lib/runtime-pins.mjs`, `aipex/tests/runtime-gc.test.mjs`; [025](025-runtime-gc.md)) |
| Spec 011 economics (`aipex spend`, `spend report`, `use-it`, `hardLimit` alerts) | implemented (`aipex/scripts/spend.mjs`, `aipex/scripts/lib/spend-core.mjs`, `aipex/tests/spend.test.mjs`; [011](011-economics.md)) |
| Spec 026 `aipex sync-upstream` | implemented (`aipex/scripts/sync-upstream.mjs`, `aipex/scripts/lib/upstream-render.mjs`, `aipex/tests/sync-upstream.test.mjs`; [026](026-sync-upstream.md)) |
| Combined cap on injected descriptions | [014](014-token-budget.md) §8.1 approved by the lead under the owner's delegation (2026-11-25) and enforced (`CAP.descriptionsCombined = 3000`) |
| `aipex/skills/dispatch/SKILL.md` and `aipex/method/dispatch.md` point at `aipex route` | already true on `main` (`aipex/skills/dispatch/SKILL.md:13-20`; `aipex/method/dispatch.md:21-23`) |

## 1. Approved spec, not coded

| Spec:section | Item | Why it is not done | Size |
|---|---|---|---|
| [020](020-harness-contract.md) §3.2.1 | Real `usage: reported \| counted` readers; every harness is `none` until verified live | Needs a live meter per harness; [017](017-usage-limits.md) §3.2 `cli` origin waits on it | L |
| [018](018-leadership-handoff.md) §8, [019](019-agentistics-adapter.md) §7 Q1 | Native `session.adopt` reparent; today `unsupported` + `WORKER_PARENT_STALE` | Agentistics lacks the API (`L1`); not AIPEx's to build | S (AIPEx side) |
| [022](022-verification-release.md) §3.4 items 3, 5, 6 | Release gates: `win32` run, hygiene/history resolution, independent QA | Items 1, 2, 4 and 6 pass; item 3 is deferred to a later release and item 5 fails ([RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md) §1) | M |

## 1.1 Done since (2026-11-26 to 2026-12-02)

| Item | Where |
|---|---|
| F4 learning (`aipex learn`), tier 2 adapters (Cursor, Copilot, Kimi: alpha), `aipex package gemini` | specs 030, 031, 032: implemented and merged |
| Role declared and verified at session open | spec 033: implemented (`aipex role assert`) |
| Fork of AIPe created and populated | spec 029 §12.2 |
| Spec 028 net-value ledger (`aipex value`; D9: `kind` grouping, `minSample: 10`, UTC `day`, `value.enabled` opt-in) | implemented (`aipex/scripts/value.mjs`; [028](028-net-value-ledger.md)); answers [014](014-token-budget.md) §8 Q1 |
| Cortex band revision (023 §7 Q3) | report-only through `aipex learn cortex` ([030](030-f4-learning.md) §3.7); bands stay provisional until adopted by amendment |
| Specs 012 and 013 (configuration management, project adjustments) | 013 implemented (`aipex adjust`, `adjust-chat`, SessionStart injection, `preferences[]` of 016 §3.4); 012 implemented (2026-12-04, [STATUS-AUDIT](STATUS-AUDIT.md); `config edit`, editor in `profile create` and v2 migration step left out by decision) |
| Specs 027 (usage readers), 031 (Tier 2 live verification), 032 (marketplace packaging) | 027 implemented as contract and parser with every harness at `none`; 031 and 032 partial (see §1.2) |
| Specs 034 to 036 | 034 problem reports implemented (`aipex report`; `send` prints only, by design); 035 contract check implemented (`scripts/contract-check.mjs`); 036 first-sync runbook and `scripts/sync-check.mjs` implemented, the merge itself not done |

## 1.1.1 Done since (2026-12-02 to 2026-12-07)

| Item | Where |
|---|---|
| Spec 012 closed (2026-12-04): `reset --all-state`, undo of account and catalog changes, doctor §8 findings, schemas | commits `f1a916a`, `9a16a33`, `629f609`; [012](012-config-management.md) |
| `reset --all-state` hardening: content-bound token, locked recheck, byte-exact snapshot, rename-based removal, journal-failure rollback | `81e3d1d`, `7099bc9`, `c56d8ba`, `3b447ff`, `7bd3da6` |
| 012 follow-ups: `approvals.json` mode 0600 through snapshot and undo; undo restores without clobbering; one common config lock, `CONFIG_BUSY` exit 9 | `0dc9d58`, `1029f2a`, `11fe1ce`, `39f9502`, `79364c0` |
| Suite runs with an isolated HOME (preload `tests/_isolate-home.mjs`, guard test `tests/isolate-home.test.mjs`) | `482c970` |
| Tag `aipex-v0.2.0` (pre-release) exists | `git tag -l 'aipex-v*'` |
| `aipex undo` of adjustments (013 A7), `aipex handoff auto` (018 §3.10), `fork-sync propose` and candidates/export (029, 036), mode-parity tests (042) | `7179acd`, `f3d0192`, `2b1b092`, `6809bf0`, `44c6f1c` |

## 1.2 Partly done, rest open

| Spec:section | Item | What is missing | Size |
|---|---|---|---|
| [031](031-tier2-live-verification.md) | Live meters for Cursor, Copilot, Kimi (alpha) | Need the owner's accounts; adapters stay at `usage: none` | M |
| [032](032-marketplace-packaging.md) | Live `**verify**` fields, publishing | Open questions Q1/Q2/Q4/Q5 (public name)/Q7 (marketplace accounts) | M |
| [029](029-fork-of-aipe.md) §8 | First real sync PR (step 12), rename or archive of the old repository (step 10), first contribution to AIPe (step 13) | The merge itself and the owner's calls | M |
| [022](022-verification-release.md) §3.4 | Gate 3 (`win32`) | Deferred to a later release; tag `aipex-v0.2.0` exists (pre-release, "tested on Linux only"); the fork history is kept as is by the owner's decision (2026-12-04) | S |

## 2. No spec yet

F4 learning ([030](030-f4-learning.md)), Tier 2 live verification ([031](031-tier2-live-verification.md)) and marketplace packaging ([032](032-marketplace-packaging.md)) used to be rows here; each now has a spec (see §1.1 and §1.2). F4 learned floors stay off by default until weeks of real ledger data exist (030 §8 gate).


| Item | Extends or new | Why it matters | Size |
|---|---|---|---|
| Worker-level handoff, automatic predecessor shutdown | Amend [018](018-leadership-handoff.md) | Left out on purpose; revisit only if orphaned workers recur | M |

## 3. Proposed order

1. Release gates of 022 §3.4: recorded 2026-12-02; gate 3 (`win32`) informative CI job only, gate 4 and the company-name check not re-run, gate 6 is the owner's; left:  the version text (G5f); the tag `aipex-v0.2.0` exists ([RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md) §1).
2. `aipex doctor --budget`: done.
3. Spec 011 economics: done (`aipex/scripts/spend.mjs`, `aipex/scripts/lib/spend-core.mjs`).
4. `aipex catalog refresh`: done.
5. Real `usage` readers per harness: they make every limit `measured` instead of `declared`, which 011 pacing needs.
6. `sync-upstream` and `--harness auto`: done ([026](026-sync-upstream.md)). Left from the fork work: the first real AIPe sync ([036](036-first-sync.md)), which is the owner's merge.
7. F4 learning (`aipex learn`), Cortex band revision and the net-value ledger (`aipex value`) are implemented but learn and value are off by default; they need weeks of real ledger data before their numbers mean anything.
8. Finish spec 012 and 013 A7 undo: done (2026-12-04; `config edit`, editor in `profile create` and v2 migration step left out by decision).
