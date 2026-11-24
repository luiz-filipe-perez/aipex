# Plan: phase 2, slice 7 (router F2: brakes and mix)

Specs: 010 §5 (all), §3.9 (ledger), §9 A22-A24, §10; 017 §3.2 (`ledger` origin), §3.7 (brakes from `band`, `policy.brakes`, presets), A7;
023 §3.3 and §3.7 (live Cortex in `parallelLive`, `cortex.close` usage in the ledger adapter).
Everything in 010 §3 stays; F2 adds a sixth pure input and steps between §3.5 step 9 and the order.

## Rows (PHASE2-CODE-CHANGES.md, tag slice 7)

1. Line 50, router ledger: `ledgerSummary`, brakes, mix, caps; `outcome` line and `aipex route outcome`; `caps.spend` and the 017 `ledger` origin read it.
2. Line 63, router ledger (023): `parallelLive` counts live Cortex; the `ledger` adapter sums `cortex.close` usage.
3. Line 78 (compat, decision 7): the 015 static `.aipex` literal check covers code only. Already true since slice 0
   (`tests/paths.test.mjs` "P2: code has no .aipex literal..." scans `scripts`, `bin`, `hooks`, `install.mjs` only); verified, no change.
4. Slice 6 QA notes: `ACCOUNT_UNKNOWN` text drops "or assistant"; `account add --harness h --identifier i` against an account stored
   only by its id finds it through `matchAccounts` instead of adding a second one.

## Files

- `scripts/lib/ledger-core.mjs` (new, pure): parse ledger lines; join `outcome` to `decision` and `cortex.close` to `cortex.open`;
  `ledgerObservations` (017 `ledger` origin, `confidence: estimated`, `LEDGER_BLIND_SPOT`, `NO_READING`), `ledgerSummary`
  (`aipex/ledger-summary/1`: mix shares, spend per harness and window, live Cortex).
- `scripts/lib/route-core.mjs`: `route(task, effective, limits, catalog, now, ledgerSummary)`; F2 stage after step 9; band as first
  order key; `quota`, `brake`; exit 11.
- `scripts/route.mjs`: `--parallel-live`, `--browser`, `--coordinator` for every route; builds the summary and ledger observations;
  `aipex route outcome`.
- `scripts/limits.mjs`: the `ledger` origin inside a workspace.
- `scripts/account.mjs`, `scripts/lib/onboard-i18n.mjs`: the two QA notes.

## Decisions inside the brief (leader may override)

- `caps.spend.<harness>.<w>Pct` (`w` = `day`, `week`, `month`): percent of the declared denominator of that window for the harness's
  accounts, from the ledger (`limits.manualCaps[account][w]` in tokens, or `hardLimit` per `day`/`month` in cost). No denominator: the cap
  cannot fire (never a stop on absence of signal). Specs only show the key shape.
- `maxFronts` of a `limit` band: the smallest `maxFronts` of the `limit` brakes (the tighter one); `unknown` and stale use the same.
- With several reserve candidates and nothing else left, all of them stay (`LEADER_RESERVE_LAST`), ordered as usual.
- A `--consult` route is treated as the caller's first live Cortex (exempt from `LEADER_RESERVE` and `CAP_PARALLEL`, `CONSULT_RESERVE`);
  live Cortex beyond each caller's first, read from the ledger, are added to `parallelLive`. Per-caller counting lands with `aipex cortex` (slice 11).
- Exit 11 returns a decision with `brake` and null pick fields; the shell records it in the ledger like any decision.
- A second `outcome` for the same id writes nothing and answers `already: true` (no double count).
- Ledger windows are UTC: `day`, ISO `week`, `month`, rolling `<n>h`/`<n>d`. The 017 `ledger` origin is added only inside a
  workspace that has a ledger file; it counts tokens against `limits.manualCaps` per declared window and cost against `hardLimit`.
- `account add --harness --identifier`: `matchAccounts` first, then an entry of that harness with that identifier (an account
  stored under its own id); two matches exit 3 `ACCOUNT_AMBIGUOUS`.

## Steps (test first in each)

1. Plan (this file).
2. Safety tests first (pure route): A22 (stop removes; limit with `parallelLive = maxFronts` removes; all removed exits 11 with `brake`),
   A23 (22% vs 15+5 moves the pick, or asks at level 2 when alone), A24 (coordinator only while `clear`; last candidate stays with
   `LEADER_RESERVE_LAST`; one account with `unknown` routes), `stop` never receives work, stale one band tighter, `unknown` acts as `limit`
   never `clear` nor `stop`. Properties: more usage never loosens a decision; a tighter preset never brakes later. Then the route code.
3. `PACE_DOWNSHIFT`, `POOL_NO_MIX`, `CAP_PARALLEL` (with `withBrowser`), `CAP_SPEND`, `quota` and `brake` fields.
4. `ledger-core`: summary and observations (outcome and `cortex.close`, `LEDGER_BLIND_SPOT`, `estimated`, `NO_READING`), live Cortex.
5. Shell: `aipex route outcome`, new flags, summary wiring, ledger origin in `route` and `aipex limits` (017 A7); CLI tests.
6. Slice 6 QA notes with tests.
7. Docs (README en/pt, AGENTS.md, llms.txt where behavior changed); suite on Node 24 and Node 18.

## Out of scope

- F3 escalation (`next`, `--attempt`, `--prev`, `qa.suggested`), F4 learning.
- `aipex cortex` itself and `replaced_by` rollups (slice 11).
- `doctor` findings for the ledger.
