# AIPEx roadmap after phase 2

Status: draft, 2026-11-25. Facts only; each row cites its source. Phase 2 slices 0 to 11 are merged on `main`
([PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md) §1, [022](022-verification-release.md) §3.3). Size: S under a day, M a few days, L a week or more.

## 0. Done since this roadmap was drafted (2026-11-25)

| Item | Where |
|---|---|
| Slice 12, finishing | merged on `main` (QA blocker fixed: `prune` refuses a symlinked `cortex/` base; `scripts/cortex.mjs:535-538`) |
| Spec 024, `aipex status` | merged on `main` as draft; code is slice 13, after owner approval ([024](024-status.md) §1) |
| `aipex doctor --budget` (item 2 below) | merged on `main` (`scripts/doctor.mjs:15-108`; `scripts/lib/budget-core.mjs`, shared with `tests/budget.test.mjs`) |
| Release gates of 022 §3.4 (item 1 below) | recorded in [RELEASE-0.2.0-GATES.md](RELEASE-0.2.0-GATES.md): 1, 2, 4 passing; 3 (`win32`) pending; 5 failing on one local path in history; 6 pending. `v0.2.0` is not tagged |
| `install.mjs --harness auto` | merged on `main` (`install.mjs:35-70`; [020](020-harness-contract.md) §7 Q1, [008](008-installer.md) §2) |
| `aipex catalog refresh [--review]` and `catalog apply` | merged on `main` (`scripts/catalog.mjs:1-140`; [012](012-config-management.md) §6.3) |
| Cortex report pruning | merged with slice 12 (`aipex cortex prune --older-than`; [023](023-cortex.md) §3.6) |
| Old runtime version garbage collection | draft spec [025](025-runtime-gc.md), awaiting owner approval ([025](025-runtime-gc.md) §1) |
| Combined cap on injected descriptions | draft amendment [014](014-token-budget.md) §8.1 with the measured baseline, awaiting owner approval |
| `skills/dispatch/SKILL.md` and `method/dispatch.md` point at `aipex route` | already true on `main` (`skills/dispatch/SKILL.md:13-20`; `method/dispatch.md:21-23`) |

## 1. Approved spec, not coded

| Spec:section | Item | Why it is not done | Size |
|---|---|---|---|
| [015](015-state-paths-migration.md) §3.6 | `sync-upstream` writing `.aipex/upstream/*.proposed.yaml` | Left out of slice 0; depends on how AIPe publishes its personas | M |
| [020](020-harness-contract.md) §3.2.1 | Real `usage: reported \| counted` readers; every harness is `none` until verified live | Needs a live meter per harness; [017](017-usage-limits.md) §3.2 `cli` origin waits on it | L |
| [018](018-leadership-handoff.md) §8, [019](019-agentistics-adapter.md) §7 Q1 | Native `session.adopt` reparent; today `unsupported` + `WORKER_PARENT_STALE` | Agentistics lacks the API (`L1`); not AIPEx's to build | S (AIPEx side) |
| [022](022-verification-release.md) §3.4 items 3, 5, 6 | Release gates: one `win32` run, hygiene/history resolution, independent QA | Items 1, 2 and 4 pass; item 3 is pending, item 5 fails and item 6 is pending ([RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md) §1) | M |
| [023](023-cortex.md) §7 Q3 | Revise Cortex frequency bands and event minimums from the ledger | Needs a few weeks of real use | S |

## 2. No spec yet

| Item | Extends or new | Why it matters | Size |
|---|---|---|---|
| F4 learning: learned floors from `outcome` lines | Amend [010](010-router.md) §7 | Deferred until weeks of real data exist; `policy.learning` is ignored today | M |
| Net-value proof: voluntary local before/after ledger | Draft spec [028](028-net-value-ledger.md), awaiting owner approval (answers [014](014-token-budget.md) §8 Q1) | Only way to show value without telemetry; needs ten tasks per class | M |
| Tier 2 harness live verification (Cursor, Copilot, Kimi) | Amend [020](020-harness-contract.md) | Out of scope until Tier 1 contract tests passed (they do) | M |
| Marketplace packaging for Cursor, Copilot, Gemini extensions | New spec | Out of scope in 020; widens reach | M |
| Approval tokens ([012](012-config-management.md) §4.3, `scripts/lib/approvals.mjs`; used by `init`, `account add`, `pause`, `resume`): ignore `AIPEX_NOW` outside tests (an expired token can be revived), and bind the token to the hash of the file it was issued for (an unused token survives a pause/resume cycle for 15 min) | Amend [012](012-config-management.md) | Found by the pause QA (N3, N4); older than `pause`; low risk because the token shows only on the owner's terminal | S |
| Worker-level handoff, automatic predecessor shutdown | Amend [018](018-leadership-handoff.md) | Left out on purpose; revisit only if orphaned workers recur | M |

## 3. Proposed order

1. Release gates of 022 §3.4: recorded; left: one real `win32` run (item 3), the owner's call on the history hit (item 5), and independent QA by another model (item 6) ([RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md) §1).
2. `aipex doctor --budget`: done.
3. Spec 011 economics, after the owner approves it: the router already records `outcome` cost, so the view is mostly read-only.
4. `aipex catalog refresh`: done.
5. Real `usage` readers per harness: they make every limit `measured` instead of `declared`, which 011 pacing needs.
6. `sync-upstream` (`--harness auto` is done): convenience; 015 §3.6 is one paragraph, so it needs a fuller spec first.
7. F4 learning, Cortex band revision, net-value ledger: all wait on weeks of real ledger data; start the clock now.
