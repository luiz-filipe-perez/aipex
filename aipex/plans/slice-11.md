# Plan: phase 2, slice 11 (Cortex: document half and `aipex cortex`)

Specs: 023 (all; CX1-CX14, A1-A18), plus the 023 §8 rows of 003, 010, 012, 014-020, 022.

## Rows

Document half (023 §8), one commit after this plan. Already applied before this slice, skipped: Spec 004 §2,
Spec 005 §2, Spec 015 §3.1 rows `personas.cortex.yaml` and `personas/<repo>/<slug>/`.

Code (PHASE2-CODE-CHANGES rows tagged 11, plus Cortex rows not shipped yet):

| Row | State at start | This slice |
|---|---|---|
| `role.mjs --role cortex`, `--consult-id`/`consultId`, context line | shipped (slice 2) | verify only |
| `resolve-core` role `cortex`, overlay, general, `CORTEX_GENERAL_FALLBACK` | shipped (slice 2) | labels from `term.cortex` (A13) |
| `route-core --consult`, `--away`, `--heavier-approved`, `CORTEX_HEAVIER_SKIPPED`, `CORTEX_EFFORT_CAPPED` | shipped (slice 5) | further Cortex count for `CAP_PARALLEL` |
| `agents/cortex.md`; ledger `parallelLive`, `ledger` adapter sums `cortex.close` | shipped (slices 5, 7) | live Cortex follow `replaced_by` |
| `cortex.*` keys in the effective object (016 §3.2, 012 §1.1-§1.2, §7.1) | missing | add |
| `CORTEX_ROLE`, `term.cortex` (023 §3.1) | missing | add |
| `aipex cortex open/approve/close/status/hire` with `--id`, `pending.json`, `account` on `cortex.open`, `caller` on `cortex.approval` | missing | add |
| `tests/cortex.test.mjs`, `tests/fixtures/cortex/` | missing | add |

## Design

- Pure `scripts/lib/cortex-core.mjs`: caps and approval matrix (gates in order `overCap`, `heavier`, `budget`, `rung`,
  `dayCap`), coordinator chains along `replaced_by`, live counts per coordinator and per manager tree, local-day token
  sum and ceiling, nudge, rollups, report-shape parser. No `fs`, no clock: the shell passes lines, records and `now`.
- Shell `scripts/cortex.mjs` (`aipex cortex`): reads the role registry, the ledger, the effective object and limits;
  calls the pure `route` in-process (the `route.mjs` helpers are exported, nothing duplicated); every write through
  `safe-fs` inside `.aipex/` (state dir `cortex/<id>/`, ignored), or the persona folders for `hire`.
- Ledger lock: `router/ledger.lock`, exclusive create, stale after 30 s; `open`, `open --id`, `approve`, `close` hold it.
- Resume (`open --id`) reuses the pending decision (no re-route), so a `route approve` yes stays on its decision; it
  re-checks band, away, caps and the day ceiling at that moment, and opens only when each gate has an approval for `<id>`.
- Session approvals (`heavier`, `rung`) belong to the raw session id (CX5: a successor asks again); caps, the day sum and
  the day ceiling raises follow `replaced_by`.
- Arrangement B needs a live manager; liveness unknown counts as not live (A, with `MANAGER_OFFLINE`): the safe side asks.
- The tree cap `perManager` binds whenever the caller has a manager (or is one), also after a manager's yes.
- Band `limit` or `unknown` of the routed account: a coordinator with a live Cortex gets exit 11 `BRAKE_LIMIT`, whatever
  the approvals. Band `stop`: the router already exits 11 `BRAKE_STOP`; a resume re-checks it.
- Away with `ask-first` and a session `heavier` approval below the routed class: route again without
  `--heavier-approved` (pure call) instead of asking.
- Snapshot: in git, `git status --porcelain -z --untracked-files=all` plus a sha256 per listed path; outside git, a walk
  of non-dot folders (cap 20,000 files). `.aipex/cortex/` is excluded in both.
- A further Cortex of one coordinator counts for `CAP_PARALLEL` (CX14); `open --parallel-live <n>` passes the worker count.

## Steps (test first for each)

1. This plan.
2. Document half of 023 §8 (one commit, specs first).
3. Safety tests first, red: caps or day ceiling letting one more through, `leader-choice` and manager approval rules,
   writes outside `cortex/<id>/` flagged, slice 7 brakes on `open`, CX14 counted once; one property over a generated
   space with a fixed seed: live Cortex never exceed the caps.
4. Config keys and term: `cortex.*` in config-core, schema, presets; `CORTEX_ROLE`, `term.cortex`.
5. `cortex-core` (pure) until the unit tests pass.
6. `aipex cortex open`, `approve`, `close` (CLI integration, ledger lines, snapshot, pending flow, A1-A9, A15-A18).
7. `status` (rollups, nudge, A9-A10) and `hire` (A11), the term grep (A13), budget (A14), transports (A12).
8. Docs (README en/pt, AGENTS.md, llms.txt); suite on Node 24 and 18.

## Decisions taken while building

- Exit 11 `BRAKE_LIMIT` when the routed account's band is `limit` or `unknown` and the caller already has a live Cortex
  (no pending consult); without limits readings (band `unknown`) a coordinator therefore stays at one live Cortex.
- A budget raise is gate `budget` with code `CORTEX_BUDGET_ASK` (exit 10); a rung ask is gate `rung` with code
  `ROUTE_APPROVAL`, and `aipex cortex approve` forwards the quote to `route approve` for it.
- `approve --by-manager` with the tree full, off a clear band, or for any gate but `overCap` exits 2 and writes nothing;
  `approve --quote` for `overCap` in arrangement B exits 2 `CORTEX_MANAGER_DECIDES`.
- The ledger lock times out with exit 9 `CORTEX_LOCKED`.
- A mutation pass over the safety rules (perLeader, tree cap, brakes, away, day ceiling and `replaced_by`, manager
  gate, CX14 in both directions, worker caller, snapshot) fails the suite for each; the band check inside the manager
  gate is redundant with the brake refusal and kept as defence.

## Out of scope

Nay roster and hints (slice 10), launching any harness or Agentistics session (the skill does it from the printed
launch), automatic consults, drafts adoption, learning the nudge bands, pruning `cortex/`.
