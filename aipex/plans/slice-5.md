# Plan: phase 2, slice 5 (router F1: static route and guard)

Specs: 010 §3 (all), §8, §9 A1-A12, §10, §12; 023 §3.4 and §3.10 (Cortex rows); 020 §3.2.2 (launch template).
Owner decisions of 2026-11-24 (D7 billing declared, D10) bind it. F1b (onboarding, A13-A21) and F2/F3 (brakes, mix,
escalation, A22-A26) are later slices: not built here, and nothing here blocks them.

## Rows (PHASE2-CODE-CHANGES.md, tag slice 5)

1. New pure `scripts/lib/route-core.mjs`: `route(task, effective, limits, catalog, now)`, classify, approval, cost; `aipex route`, `route approve`, ledger; exits 10, 11, 12, 13 (010 §3, §3.8, §3.9).
2. `aipex catalog show|validate`, shipped catalog data with dated prices, shipped `plans.json` offers with `id` and `capacityUnits`; `CATALOG_GAP` in `doctor` (010 §3.4, §4.1, 012 §8).
3. `hooks/hooks.json`: explicit-model guard, plus the 020 degradation line for harnesses without a pre-tool hook (010 §3.10, 020 §3.2.2).
4. `skills/dispatch/SKILL.md` first line of §1 and the pointer in `method/dispatch.md` (010 §12; role table kept).
5. Harness adapters declare `launch.command`, model argument, `effort.how`, pre-tool hook; the shipped catalog copies them (020 §3.2.2).
6. `route-core`: `--consult`, `--coordinator-rung` (read-only launch, effort floor, `CROSS_PROVIDER`, decision field `consult`) (023 §3.4).
7. New `agents/cortex.md`: read-only advisor role file, no fixed model (023 §3.10).
8. `tests/router.test.mjs`, `tests/fixtures/router/` (5-8 row, slice 5 part).

## Files

- `scripts/lib/route-core.mjs`: pure; imports only `limits-core.mjs` (`priceAt`, `costKeys`, `band`). No `fs`, env, clock.
- `scripts/lib/limits-core.mjs`: export `costKeys` (the keys `costOrder` already computes), so route ranks by the same numbers. No second copy.
- `scripts/lib/catalog.mjs`: `loadCatalog` (shipped data merged with `~/.aipex/catalog.json`: harnesses by key, rungs by id), `validateCatalog` (pure), `catalogHash`, `shippedPlans`.
- `scripts/lib/harness-adapters.mjs`: launch declarations of the installed harnesses (020 §3.2.2). No model names.
- `scripts/data/catalog.json`, `scripts/data/plans.json`: shipped data (the A11 grep excludes `scripts/data/`).
- `scripts/route.mjs`, `scripts/catalog.mjs`, `scripts/guard.mjs`; `install.mjs` dispatches `route` and `catalog`.
- `scripts/doctor.mjs`: `CATALOG_GAP`; `scripts/lib/config-core.mjs`: shipped plans when the user has no `plans.json`.

## Steps (test first in each)

1. **Classification and class pipeline.** Tests first: A4 (each of the 8 rows by one signal set, named in `matchedRule`), A2 (each kind, `balanced`, one account), A3 (frugal), A5, silent floor, max-quality cap, usage errors (exit 2).
2. **Candidates, approval, order.** Tests first: A1 (no exit-0 decision with a null model; `CATALOG_GAP`), A7 (gates.human exit 10 at levels 0-3; gates.reason), A12 (preferences), A6 (dated swap), floors table, permissiveness property (higher level never asks more), `BILLING_UNKNOWN` → exit 12 question, skip codes, exit priority, determinism over shuffled catalog and accounts, A8, A9 (stubbed fs/env/clock throw; static import check).
3. **Consult (023 §3.4).** Read-only launch, effort floor, `CROSS_PROVIDER`, away without `--heavier-approved`, `consult` field.
4. **Catalog.** `catalog validate` ids on crafted files; shipped catalog validates; adapters equal catalog `launch`; shipped plans carry `id` and `capacityUnits`; `doctor` `CATALOG_GAP`; A11 grep.
5. **CLI and ledger.** `aipex route` envelope and exits, ledger line fields (no billing, label, path), `--dry-run` writes nothing, layout 0 exits 8, `route approve` (ask by quote, approver by token, unknown id), A7 reason in ledger.
6. **Guard.** Tests first: A10 (subagent without role agent and model refused, en and pt; with model or a role agent carrying `model` allowed; shell launch of a catalog harness without its model flag refused, with it allowed); malformed input or missing catalog never breaks the harness.
7. **Docs.** Dispatch skill line, method pointer, `agents/cortex.md`, managed-block degradation line, README en/pt, AGENTS.md, llms.txt; suite on Node 24 and Node 18.

## Out of scope

- F1b: `aipex init`, `account add`, `--answers`, onboarding questions (slice 6). Exit 12 is built (it is F1's `BILLING_UNKNOWN` path); its `store` command names `aipex account add`, which slice 6 adds.
- F2: `ledgerSummary`, brakes, mix, caps, `route outcome`, exit 11 (no code path returns 11 yet), `LEADER_RESERVE`, `CONSULT_RESERVE`.
- F3: ladder, `qa.suggested` (always `null`), `QA_NO_OTHER_MODEL` (F1 gives `NO_CANDIDATE` with `SAME_MODEL` skips).
- `catalog refresh`, `PLANS_STALE`, golden decision files per kind × preset × billing (one golden per exit kind here).
- Guard hooks for Codex and Gemini: AIPEx installs no pre-tool hook there yet, so they get the degradation line.
