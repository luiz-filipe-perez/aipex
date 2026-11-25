# AIPEx roadmap after phase 2

Status: draft, 2026-11-25. Facts only; each row cites its source. Phase 2 slices 0 to 11 are merged on `main`
([PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md) §1, [022](022-verification-release.md) §3.3). Size: S under a day, M a few days, L a week or more.

## 0. Done since this roadmap was drafted (2026-11-25)

| Item | Where |
|---|---|
| Slice 12, finishing | merged on `main` (QA blocker fixed: `prune` refuses a symlinked `cortex/` base) |
| Spec 024, `aipex status` | merged on `main` as draft; code is slice 13, after owner approval |
| `aipex doctor --budget` (item 2 below) | merged on `main` (`scripts/lib/budget-core.mjs`, shared with `tests/budget.test.mjs`) |
| Release gates of 022 §3.4 (item 1 below) | recorded in [RELEASE-0.2.0-GATES.md](RELEASE-0.2.0-GATES.md): 1, 2, 4 passing; 3 (`win32`) pending; 5 failing on one local path in history; 6 pending. `v0.2.0` is not tagged |
| `install.mjs --harness auto` | merged on `main` (020 §7 Q1, 008 §2) |
| `aipex catalog refresh [--review]` and `catalog apply` | merged on `main` (012 §6.3; approval derived from what is written, token bound to the exact set) |
| Cortex report pruning | merged with slice 12 (`aipex cortex prune --older-than`) |
| Old runtime version garbage collection | draft spec [025](025-runtime-gc.md), awaiting owner approval |
| Combined cap on injected descriptions | draft amendment [014](014-token-budget.md) §8.1 with the measured baseline, awaiting owner approval |
| `skills/dispatch/SKILL.md` and `method/dispatch.md` point at `aipex route` | already true on `main`; nothing left |

## 1. Approved spec, not coded

| Spec:section | Item | Why it is not done | Size |
|---|---|---|---|
| [012](012-config-management.md) §6.3 (`:118`) | `aipex catalog refresh [--review]` | Slice 5 shipped only `catalog show\|validate` (`scripts/catalog.mjs`); needs a network-free review flow first | M |
| [015](015-state-paths-migration.md) §3.6 | `sync-upstream` writing `.aipex/upstream/*.proposed.yaml` | Left out of slice 0; depends on how AIPe publishes its personas | M |
| [014](014-token-budget.md) §4, [022](022-verification-release.md) §3.3 slice 8-9 | `aipex doctor --budget` (exact char and token counts) | `tests/budget.test.mjs` shipped, the command did not (`scripts/doctor.mjs` has no budget mode) | S |
| [020](020-harness-contract.md) §7 Q1 | `install.mjs --harness auto` | Phase 1 default `claude` kept; auto-detect planned for phase 2 | S |
| [020](020-harness-contract.md) §3.2.1 | Real `usage: reported \| counted` readers; every harness is `none` until verified live | Needs a live meter per harness; [017](017-usage-limits.md) §3.2 `cli` origin waits on it | L |
| [010](010-router.md) §3.10, §12 | `skills/dispatch/SKILL.md` and `method/dispatch.md` pointer to `aipex route` | Text deferred until the router code shipped (PHASE2 §2 decision 8); check it landed in slice 12 | S |
| [018](018-leadership-handoff.md) §8, [019](019-agentistics-adapter.md) §7 Q1 | Native `session.adopt` reparent; today `unsupported` + `WORKER_PARENT_STALE` | Agentistics lacks the API (`L1`); not AIPEx's to build | S (AIPEx side) |
| [022](022-verification-release.md) §3.4 items 1, 2, 3, 4 | Release gates: real Node 18 run, one `win32` run, disposable E2E script, `claude plugin validate`, leakage grep | Recorded as `pending`; nothing may be reported passing unrun (§2 principle 3) | M |
| [023](023-cortex.md) §7 Q3 | Revise Cortex frequency bands and event minimums from the ledger | Needs a few weeks of real use | S |

## 2. No spec yet

| Item | Extends or new | Why it matters | Size |
|---|---|---|---|
| Economics: plans as comparable units, spend view, use-it-or-lose-it pacing, API ceiling, reports | New [011](011-economics.md) (draft) | Specs 010, 016, 017, 023 hold the inputs; no spec turns them into a view or pacing | L |
| F4 learning: learned floors from `outcome` lines | Amend [010](010-router.md) §7 | Deferred until weeks of real data exist; `policy.learning` is ignored today | M |
| Net-value proof: voluntary local before/after ledger | Amend [014](014-token-budget.md) §8 Q1 | Only way to show value without telemetry; needs ten tasks per class | M |
| Tier 2 harness live verification (Cursor, Copilot, Kimi) | Amend [020](020-harness-contract.md) | Out of scope until Tier 1 contract tests passed (they do) | M |
| Marketplace packaging for Cursor, Copilot, Gemini extensions | New spec | Out of scope in 020; widens reach | M |
| Combined cap on injected descriptions | Amend [014](014-token-budget.md) §8 Q2 | Needs the measured per-harness baseline first | S |
| Worker-level handoff, automatic predecessor shutdown | Amend [018](018-leadership-handoff.md) | Left out on purpose; revisit only if orphaned workers recur | M |
| Cortex report pruning (no pruning in v1) | Amend [023](023-cortex.md) §7 Q5 | `cortex/` grows unbounded | S |
| Old runtime version garbage collection | Amend [008](008-installer.md) / [021](021-phase1-compat-budget.md) | Left out; `~/.aipex/runtime/<version>/` accumulates | S |

## 3. Proposed order

1. Release gates of 022 §3.4: recorded; left: one real `win32` run and the owner's call on the history hit (item 5).
2. `aipex doctor --budget`: done.
3. Spec 011 economics, after the owner approves it: the router already records `outcome` cost, so the view is mostly read-only.
4. `aipex catalog refresh`: done.
5. Real `usage` readers per harness: they make every limit `measured` instead of `declared`, which 011 pacing needs.
6. `sync-upstream` (`--harness auto` is done): convenience; 015 §3.6 is one paragraph, so it needs a fuller spec first.
7. F4 learning, Cortex band revision, net-value ledger: all wait on weeks of real ledger data; start the clock now.
