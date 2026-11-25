# Spec 011: Economics, comparable plans, spend view and pacing

Status: draft, awaiting owner approval. Scope: what is missing after specs 010, 016, 017 and 023 so a person sees what AI use costs and spends the plans already paid for: a common unit across plans, a spend view from the ledger, pacing before a reset, a dollar ceiling for pay-per-use accounts, and reports. Read-only over existing data; it adds no routing rule except where §3.5 says so.

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [Open questions](#7-open-questions)
8. [Changes required elsewhere](#8-changes-required-elsewhere)

## 1. Problem

Today AIPEx knows, per account, how much of a window is used ([017](017-usage-limits.md) records), how big the plan is in units of its own harness's base plan (`capacityUnits`, [016](016-effective-config.md) §3.3), which rung is cheapest on a date (`priceAt`, `costOrder`, [017](017-usage-limits.md) §3.8) and what each routed task cost (`outcome` lines, [010](010-router.md) §3.9). Four questions have no answer:

1. Is one unit of plan A worth more than one unit of plan B? Units are per harness, so they cannot be added or compared across accounts.
2. Where did the spend go this week: which front, which day, which account? The ledger holds the lines; nothing sums them for a person.
3. Is there unused capacity that will vanish at the next reset? `pace` ([017](017-usage-limits.md) §3.6) says over, on or under, but nothing says "you can still spend this much before it resets".
4. How much money, not capacity, may pay-per-use accounts spend per day and per month, and who is told at half and at four fifths? `caps.spend` ([010](010-router.md) §5.2) removes a harness at its cap; it never warns, and it has no day or month calendar.

Research input (generic): providers bill in six shapes: a subscription with a rolling window, a subscription with a monthly credit pool, a personal pay-per-use key, a company pay-per-use key, a free tier, and local models. Windows and prices change several times a year, so every number is dated data in the catalog, never a constant in code.

## 2. Principles

1. **Prices are dated configuration.** A price, fee or multiplier lives in catalog rows with `from` and `until` ([017](017-usage-limits.md) §3.8); code never holds a number, and a report prints the price date it used.
2. **Money is declared, capacity is read.** A plan fee comes from the person's declared plan and the catalog; capacity used comes from the 017 records. AIPEx derives neither billing nor plan from an observation ([017](017-usage-limits.md) A15).
3. **Estimates say so.** Every figure computed from tokens carries `estimated: true`; only a source that reports money may drop it. The ledger sees only work AIPEx routed (`LEDGER_BLIND_SPOT`), and every report repeats that.
4. **Spending money needs a yes.** Extra usage credits and any overflow to a pay-per-use account are `raises-spend` ([012](012-config-management.md) §4.3). Pacing never opens that door.
5. **Read-only first.** The view and the reports change no configuration and no routing. Pacing is advice; its one routing effect is the optional input of §3.5, off in v1.
6. **One mechanism per decision.** Ceilings compile into the existing `caps.spend` and spend-cap capacity ([010](010-router.md) §5.2, [017](017-usage-limits.md) §3.7); no second cap system.
7. **Local only.** No telemetry; reports stay on the machine ([010](010-router.md) §8).

## 3. Contract

### 3.1 Comparable units

Two units, kept apart:

| Unit | Meaning | Use |
|---|---|---|
| `capacity unit` | existing: size of an account in base plans of its own harness | brakes and bands only; never compared across harnesses |
| `reference cost` | tokens of a routed task priced at the catalog price of the date it ran, blended `(3 × in + out) / 4` as in [010](010-router.md) §3.4, in the catalog's own currency | the one number that adds up across harnesses |

`reference cost` is what the same tokens would have cost on the pay-per-use price of that rung. Subscriptions have no per-token price, so their tasks carry `reference cost` from the rung's list price in the catalog; a rung with no list price gets `null` and is counted in `unpriced`, never as zero.

A **leverage** figure compares a subscription with what it covered: `leverage = referenceCost(window or month) / fee(window or month)`, shown per account, with the fee prorated by days. A leverage below 1 says the plan cost more than pay-per-use would have; it advises, it does not change billing.

`plans.json` offers ([010](010-router.md) §4.1) gain a dated fee: `fee: [{ "amount": 20, "currency": "USD", "period": "month", "from": "2026-11-20", "until": null }]`. Currency is never converted; two currencies are listed side by side.

### 3.2 Spend view

`aipex spend [--by front|day|week|account|harness|class] [--since <date>] [--until <date>] [--json]`, read-only. It sums `outcome` and `cortex.close` lines ([010](010-router.md) §3.9, [023](023-cortex.md) §3.7) of the current workspace's ledger.

| Group | Key in the ledger |
|---|---|
| `front` | `unit` (opaque id of the line); `--front journey` groups by `journey` instead |
| `day`, `week` | `at`, in the person's timezone ([009](009-workspace-and-i18n.md)); weeks start on Monday |
| `account`, `harness`, `class` | `account`, `harness`, `class` of the matching `decision` line |

Each row: `tokens`, `referenceCost`, `minutes`, `tasks`, `retries` (lines whose `previous` is set), `estimated`, `unpriced`. The envelope is `aipex/spend/1` with `generatedAt`, `priceDate`, `caveats[]` (always `LEDGER_BLIND_SPOT`; `UNPRICED` when `unpriced > 0`; `NO_OUTCOME` when no line exists). Human output is a table of at most 20 rows plus a total line.

### 3.3 Pacing before a reset

For each account window with `kind` `rolling` or `fixed` and a known reset time, from a `fresh` record:

`idleUnits = max(0, remainingUnits − expectedUseUnits(untilReset))`, where `expectedUseUnits` is the average daily use of the same window kind over the last 14 days of the ledger (capacity units per day) times the days to reset. Fewer than 3 days of history: `idleUnits: null`.

`aipex limits` and `aipex status` (024) add one line per account when `idleUnits ≥ 0.25 × capacity.units` and the band is `clear`: `use-it`, with the reset time and the amount. It is a line of output, never injected context ([014](014-token-budget.md)). A window of `kind` `credit`, `budget` or `none` never gets the line (nothing resets).

### 3.4 Ceiling for pay-per-use accounts

A person's money ceiling is one user-layer key, `economics.ceilings[]`:

`{ "scope": "account" | "harness" | "all", "id": "...", "window": "day" | "month", "amount": 50, "currency": "USD", "alertPct": [50, 80] }`

- It compiles into `caps.spend.<harness>` and the `spendCap` capacity of the account ([017](017-usage-limits.md) §3.7); no new removal rule exists. At 100% the harness is removed with `CAP_SPEND`, as today.
- `alertPct` is new: when the spend of the window first crosses a listed value, `aipex route` (any exit) adds the code `SPEND_ALERT` with `pct` and `window` to `warnings[]`, and `aipex spend` prints it. At 50% the router asks nothing; at 80% the next route to that account needs approval `notify` at least.
- Spend of the day or month is `referenceCost` of `outcome` lines for accounts whose billing is `api-personal` or `api-company`, plus `cost` when a source reports money.
- Workspace layer may only lower an amount ([012](012-config-management.md) §1.2). A company account's ceiling comes from the approved layer, never from a person's override.
- Without a ceiling an `api-*` account has no money cap: the person is told once by `doctor` (`NO_SPEND_CEILING`, info).

### 3.5 Optional pacing input to the router (off in v1)

`policy.economics.useItOrLoseIt: false` by default. When `true` and a `use-it` line exists for a subscription account, `route` may take, among candidates of equal approval level, the one on that account before a cheaper one on a pay-per-use account. It adds the order key `IDLE_FIRST` after approval level and before `COSTLIER_SIBLING`. It never lifts a gate, a floor or a brake. Off by default because [010](010-router.md) §11 Q1 already puts the owner's order and billing order first.

### 3.6 Reports

`aipex spend report --period week|month [--lang en|pt] [--md|--json]` prints to stdout the spend view, leverage per subscription, idle units, ceiling use and the five largest fronts. Nothing is written to disk in v1. A report holds no prompt text, label or contact, and obeys the 2 KB-per-line privacy of the ledger.

## 4. Limits

- Reads the ledger; never reads inside `route` ([010](010-router.md) §8). The pure `route` receives `idleUnits` and ceilings through the existing `ledgerSummary` input, no seventh input.
- No network, no price lookup at run time; refreshing prices is `aipex catalog refresh` ([012](012-config-management.md) §6.3), not this spec.
- Under 200 ms for 50,000 ledger lines, measured, not promised.
- No currency conversion, no tax, no invoice reconciliation. A figure is an estimate and says so.
- No SessionStart characters added ([014](014-token-budget.md)).
- Out of scope: charging back cost to a client, budgets per person in a team, and any prediction beyond the 14-day average of §3.3.

## 5. Acceptance criteria

- E1. `referenceCost` of a fixture task equals `(3 × in + out) / 4` times the `priceAt` row of the task's date; two dates across a price change give the two prices.
- E2. A rung without a list price counts in `unpriced` and adds nothing to the total; the report carries `UNPRICED`.
- E3. `aipex spend --by front` on a fixture ledger sums per `unit`; `--front journey` regroups the same lines; totals match across all `--by` values.
- E4. `--by week` starts weeks on Monday in the configured timezone; a line at 23:30 UTC lands in the next local day when the zone is ahead.
- E5. A ledger with no `outcome` line prints a total of 0 with `NO_OUTCOME` and exit 0.
- E6. `leverage` prorates the fee by days; a fee row that ends mid-month is split by date.
- E7. `idleUnits` is `null` with under 3 days of history, and `use-it` prints only when `idleUnits ≥ 0.25 × capacity.units`, the record is `fresh` and the band is `clear`.
- E8. A `credit`, `budget` or `none` window never prints `use-it`.
- E9. A ceiling of `month` 100 crossing 50 and 80 emits `SPEND_ALERT` once per crossing and per window; at 100 the harness is removed with `CAP_SPEND`.
- E10. A workspace layer that raises an amount is refused; one that lowers it is accepted ([012](012-config-management.md) §1.2).
- E11. With `useItOrLoseIt: false` the decision is byte-identical to a run without this spec; with `true`, `IDLE_FIRST` never reorders across approval levels.
- E12. Money never moves silently: no code path turns a `use-it` line, a leverage figure or a ceiling into a billing or plan change, or into use of extra usage credits.
- E13. No report or envelope holds a billing label, account login, prompt text or absolute path; the static check of [010](010-router.md) A20 covers it.
- E14. Every price in a test fixture is invented; no price number appears in code (grep).

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit | `referenceCost`, proration, `idleUnits`, ceiling crossings, grouping, timezone and week rules, with fixed `now` |
| Property | Sum over any grouping equals the sum over the raw lines; shuffling ledger lines changes no total |
| Fixture | Ledger with a price change inside the period; ledger with retries; ledger from two accounts of one harness |
| CLI | Temp `AIPEX_HOME` and workspace: `spend`, `spend report`, `limits` with a `use-it` line, `route` with `SPEND_ALERT` |
| Router | Golden decisions with `useItOrLoseIt` off (identical) and on (`IDLE_FIRST` only inside one approval level) |
| Doctor | `NO_SPEND_CEILING` appears for an `api-*` account without a ceiling and not for a subscription |

## 7. Open questions

All proposed by the drafter; the owner decides.

1. **Is `referenceCost` the right common unit, or should plans be compared by fee per capacity unit?** Proposed: `referenceCost`. A capacity unit is per harness and cannot be compared across them; tokens at a dated price can. Fee per unit stays a display column for same-harness comparison.
2. **Should `use-it` change routing?** Proposed: no in v1 (§3.5 off). Show the line for a few weeks, then decide with the ledger, as 010 §7 does for learning.
3. **Where does the ceiling live: a new key or the existing `caps.spend`?** Proposed: a new user-layer key `economics.ceilings[]` that compiles into `caps.spend`, because `caps.spend` has no calendar day or month and no alert.
4. **Alert levels.** Proposed: 50 and 80, configurable per ceiling, stop at 100, matching the generic questionnaire answers.
5. **Is a report file wanted?** Proposed: stdout only in v1; a file needs an entry in 015 §3.1 and a retention rule, so it waits.
6. **How is a company account's ceiling set?** Proposed: only by the approved (team) layer; a person may lower it, never raise it.
7. **Free and local accounts: do they appear in the spend view?** Proposed: yes, with `referenceCost` 0 and a `free` or `local` tag, so the view shows how much work did not cost money.
8. **Does onboarding ask the money questions?** Proposed: only two, in the quick path of [010](010-router.md) §4.2: the ceiling per month (question 5 there already exists) and whether extra credits may be used; everything else keeps its default.

## 8. Changes required elsewhere

| Target | Change |
|---|---|
| [010](010-router.md) §3.4, §4.1 | `plans.json` offers gain dated `fee`; catalog rungs may carry a `listPrice` row for subscriptions |
| [010](010-router.md) §3.6, §5.2 | `economics.ceilings` compile into `caps.spend`; `SPEND_ALERT`, `IDLE_FIRST`; `ledgerSummary` gains `idleUnits` and ceiling use |
| [010](010-router.md) §3.9 | No new line type; `outcome` must carry `cost` and `tokens` for every routed task (already stated) |
| [012](012-config-management.md) §1.1, §1.2, §8 | New keys `economics.ceilings`, `policy.economics.useItOrLoseIt` with layers; `NO_SPEND_CEILING` finding |
| [016](016-effective-config.md) §3.2 | Type the new keys in the effective object |
| [017](017-usage-limits.md) §3.6, §3.7 | `use-it` line and `idleUnits`; ceilings feed the `spendCap` capacity |
| [014](014-token-budget.md) | None: no injected text |
| [019](019-agentistics-adapter.md) §3.6 | Hint texts may mention `aipex spend` only after this spec is approved |
| 024 | One line for ceiling use and the `use-it` line |
| [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md) | New rows: `aipex spend`, `spend report`, ceilings, pacing |
| `specs/README.md` | Index row 011 changes from reserved to this draft |

Left out (ponytail): invoice reconciliation, currency conversion, per-person team budgets, learned pacing, and any live price fetch.
