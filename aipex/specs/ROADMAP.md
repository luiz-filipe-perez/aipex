# AIPEx roadmap after phase 2

Status: draft, 2026-11-25. Facts only; each row cites its source. Phase 2 slices 0 to 11 are merged on `main`
([PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md) §1, [022](022-verification-release.md) §3.3). Size: S under a day, M a few days, L a week or more.

## 0. Done since this roadmap was drafted (2026-11-25)

| Item | Where |
|---|---|
| Slice 12, finishing | merged on `main` (QA blocker fixed: `prune` refuses a symlinked `cortex/` base; `aipex/scripts/cortex.mjs:535-538`) |
| Spec 024, `aipex status` | implemented (slice 13; `aipex/scripts/status.mjs`, `aipex/scripts/lib/route-core.mjs`, `aipex/tests/status.test.mjs`; [024](024-status.md)) |
| `aipex doctor --budget` (item 2 below) | merged on `main` (`aipex/scripts/doctor.mjs:15-108`; `aipex/scripts/lib/budget-core.mjs`, shared with `aipex/tests/budget.test.mjs`) |
| Release gates of 022 §3.4 (item 1 below) | recorded in [RELEASE-0.2.0-GATES.md](RELEASE-0.2.0-GATES.md): 1, 2, 4, 6 passing; 3 (`win32`) deferred to a later release; 5 failing on one local path in history. `v0.2.0` is not tagged |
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
| [023](023-cortex.md) §7 Q3 | Revise Cortex frequency bands and event minimums from the ledger | Needs a few weeks of real use | S |
| [028](028-net-value-ledger.md) | Net-value proof: voluntary local before/after ledger (answers [014](014-token-budget.md) §8 Q1) | Implemented (D9: `kind` grouping, `minSample: 10`, UTC `day`, `value.enabled` opt-in) | M |

## 1.1 Done since (2026-11-26 to 2026-12-01)

| Item | Where |
|---|---|
| F4 learning (`aipex learn`), tier 2 adapters (Cursor, Copilot, Kimi), `aipex package gemini` | specs 030, 031, 032: implemented and merged |
| Role declared and verified at session open | spec 033: implemented (`aipex role assert`) |
| Fork of AIPe created and populated | spec 029 §12.2 |

## 2. No spec yet

| Item | Extends or new | Why it matters | Size |
|---|---|---|---|
| F4 learning: learned floors from `outcome` lines | Amend [010](010-router.md) §7 | Deferred until weeks of real data exist; `policy.learning` is ignored today | M |
| Tier 2 harness live verification (Cursor, Copilot, Kimi) | Amend [020](020-harness-contract.md) | Out of scope until Tier 1 contract tests passed (they do) | M |
| Marketplace packaging for Cursor, Copilot, Gemini extensions | New spec | Out of scope in 020; widens reach | M |
| Worker-level handoff, automatic predecessor shutdown | Amend [018](018-leadership-handoff.md) | Left out on purpose; revisit only if orphaned workers recur | M |

## 3. Proposed order

1. Release gates of 022 §3.4: recorded; gate 3 (`win32`) deferred to a later release, gate 6 passing; left: the owner's call on the history hit (item 5) ([RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md) §1).
2. `aipex doctor --budget`: done.
3. Spec 011 economics: done (`aipex/scripts/spend.mjs`, `aipex/scripts/lib/spend-core.mjs`).
4. `aipex catalog refresh`: done.
5. Real `usage` readers per harness: they make every limit `measured` instead of `declared`, which 011 pacing needs.
6. `sync-upstream` (`--harness auto` is done): convenience; 015 §3.6 is one paragraph, so it needs a fuller spec first.
7. F4 learning, Cortex band revision, net-value ledger: all wait on weeks of real ledger data; start the clock now.
