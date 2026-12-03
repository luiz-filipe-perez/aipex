# Spec 011: Economics, comparable plans, spend view and pacing

Status: implemented (2026-11-25; `aipex/scripts/lib/spend-core.mjs`, `aipex/scripts/spend.mjs`, `aipex/tests/spend.test.mjs`). Lead decision (D6): approved `referenceCost`, `useItOrLoseIt: false` in v1, `hardLimit` extension, and 50/80/100 alerts. Scope: what is missing after specs 010, 016, 017 and 023 so a person sees what AI use costs and spends the plans already paid for: a common unit across plans, a spend view from the ledger, pacing before a reset, a dollar ceiling for pay-per-use accounts, and reports. Read-only over existing data; it adds no routing rule except where §3.5 says so.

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
| `reference cost` | input and output tokens of a routed task priced separately at the dated catalog row, in that row's currency | comparable usage only within one currency |

`reference cost` is what the same input and output tokens would have cost on the pay-per-use price of that rung. For a dated `priceAt` row with `in = pIn` and `out = pOut`, both in currency `C` per million tokens, and an outcome with `inputTokens = i` and `outputTokens = o`, the exact amount is `i × pIn / 1,000,000 + o × pOut / 1,000,000` in `C`. The blended price in [010](010-router.md) §3.4 remains only a routing-order heuristic; it is never used for this amount. Subscriptions use the rung's list-price row. An outcome without both token directions, a rung without a dated list price, or an unsupported/mismatched price unit has `referenceCost: null` and increments `unpriced`; it is never zero.

`referenceCost` is `{ amount, currency } | null`, not a bare number. A group has one amount total per currency and a separate `unpriced` count; it never converts, adds, compares or displays totals across currencies. A price row's currency is the prefix of its `unit` (for example `usd/Mtok` means `USD`); the output preserves that currency code. Accepted grammar: `unit` is `<currency>/Mtok`, where `<currency>` is three lowercase letters (an ISO 4217 code); any other unit is unsupported and the outcome is `unpriced`. A subscription rung's `listPrice` row has the same shape as a `priceAt` row (`from`, optional `until`, `in`, `out`, `unit`, `source`, `checkedAt`, [010](010-router.md) §3.4) and is the pay-per-use price used only for this comparison.

A **leverage** figure compares a subscription with what it covered: `leverage = referenceCost(window or month) / fee(window or month)`, only when both amounts have the same currency, shown per account, with the fee prorated by days. A different-currency pair is `unpriced`, not converted or divided. A leverage below 1 says the plan cost more than pay-per-use would have; it advises, it does not change billing.

`plans.json` offers ([010](010-router.md) §4.1) gain a dated fee: `fee: [{ "amount": 20, "currency": "USD", "period": "month", "from": "2026-11-20", "until": null }]`. Currency is never converted; two currencies are listed side by side.

### 3.2 Spend view

`aipex spend [--by front|day|week|account|harness|class] [--front unit|journey] [--since <date>] [--until <date>] [--json]`, read-only. `--front` is valid only with `--by front` and defaults to `unit`. It sums `outcome` and `cortex.close` lines ([010](010-router.md) §3.9, [023](023-cortex.md) §3.7) of the current workspace's ledger.

| Group | Key in the ledger |
|---|---|
| `front` | `unit` (opaque id of the line); `--front journey` groups by `journey` instead |
| `day`, `week` | `at`, in the person's timezone ([009](009-workspace-and-i18n.md)); weeks start on Monday |
| `account`, `harness`, `class` | `account`, `harness`, `class` of the matching `decision` line |

Each row: `tokens`, `referenceCostByCurrency`, `minutes`, `tasks`, `retries` (lines whose `previous` is set), `estimated`, `unpriced`. `referenceCostByCurrency` is an object keyed by currency; the human table prints one total column per currency, never a mixed-currency grand total. The envelope is `aipex/spend/1` with `generatedAt`, `priceDate`, `caveats[]` (always `LEDGER_BLIND_SPOT`; `UNPRICED` when `unpriced > 0`; `NO_OUTCOME` when no line exists). Human output is a table of at most 20 rows plus a total line.

### 3.3 Pacing before a reset

For each account window with `kind` `rolling` or `fixed` and a known reset time, from a `fresh` record:

`idleTokens = max(0, remainingTokens − expectedUseTokens(untilReset))`. `capTokens` is the declared positive `limits.manualCaps[account.id][window.id]`; `remainingTokens = capTokens × remainingPct / 100`. `expectedUseTokens` is the mean of the account's `tokens` in `usageOf` ledger entries (`aipex/scripts/lib/ledger-core.mjs:31-50`) over the last 14 complete UTC days, multiplied by the fractional days until reset. Fewer than 3 distinct complete days with a ledger entry, no declared `capTokens`, no `remainingPct`, or a non-fresh record gives `idleTokens: null`. This is deliberately token-based: the ledger stores tokens and cost, not a historical capacity-unit series.

`aipex limits` and `aipex status` (024) add one line per account when `idleTokens ≥ 0.25 × capTokens` and the band is `clear`: `use-it`, with the reset time and the token amount. It is a line of output, never injected context ([014](014-token-budget.md)). A window of `kind` `credit`, `budget` or `none` never gets the line (nothing resets).

### 3.4 Ceiling for pay-per-use accounts

An API ceiling extends the existing per-account `accounts[id].hardLimit` contract ([010](010-router.md) §4.2 question 5), rather than creating a harness- or all-account cap. Its schema is `{ "per": "day" | "month", "amount": <positive number>, "currency": <ISO-like currency code>, "alertPct": [<integer 1..99>, ...] }`; `alertPct` is sorted, unique and defaults to `[50, 80]`. `accounts` remains a user-layer account-profile fact ([012](012-config-management.md) §1.1): workspace and session layers cannot create, replace or loosen it. An `api-company` limit is set only through its human-approved account change with its declared approver; no personal override or workspace policy can alter it.

- Existing `policy.caps.spend.<harness>.<window>Pct` remains a harness-wide percentage policy. This spec adds `ledgerSummary.spend.<harness>.<window>.accounts[accountId] = { currency, cost, pct }` for an account with a matching `hardLimit`; a route skips only that account at 100% with `CAP_SPEND`, leaving other accounts on the harness eligible. The current harness-wide `caps.spend` behaviour is unchanged.
- Spend is the sum of `cost` only from outcome lines for that account and exact `currency`; a `referenceCost` is used only when it has the same currency. Different currencies are separate totals and never share a percentage, denominator or cap. Lines with no currency are `unpriced` for this ceiling and cannot make it look spent or clear.
- Alerts are level-triggered, not stored crossings: every route result that selects an account at or above an `alertPct` includes `SPEND_ALERT` with `pct`, `window` and `currency`. At 50% it asks nothing; at 80% the next route to that account needs approval `notify` at least. This deterministic rule needs no warning state and cannot suppress an alert after a restart.
- Without `hardLimit` an `api-*` account has no money cap: the person is told once by `doctor` (`NO_SPEND_CEILING`, info).

### 3.5 Optional pacing input to the router (off in v1)

`policy.economics.useItOrLoseIt: false` by default. When `true` and a `use-it` line exists for a subscription account, `route` may take, among candidates of equal approval level, the one on that account before a cheaper one on a pay-per-use account. It adds the order key `IDLE_FIRST` after approval level and before `COSTLIER_SIBLING`. It never lifts a gate, a floor or a brake. Off by default because [010](010-router.md) §11 Q1 already puts the owner's order and billing order first.

### 3.6 Reports

`aipex spend report --period week|month [--lang en|pt] [--md|--json]` prints to stdout the spend view, leverage per subscription, idle units, ceiling use and the five largest fronts. Nothing is written to disk in v1. A report holds no prompt text, label or contact, and obeys the 2 KB-per-line privacy of the ledger.

### 3.7 Week digest and the ledger switch (amendment, idea #5)

`aipex spend --week [--json]`, read-only, current week (Monday of the person's timezone to today, the window of `report --period week`). It cannot be combined with `--by`, `--front`, `--since` or `--until` (`USAGE`, exit 2). It prints:

1. one summary line: `since .. until`, tasks, tokens split into **reported** and **estimated**, reference cost per currency, `unpriced`;
2. `By class:` and `By harness:`, one line per key (same row shape as §3.2), at most 10 lines each.

"Reported" is an outcome whose `estimated` is not `true` and that carries `tokens` (the person or the harness gave them); an outcome closed without `--tokens` counts in `tasks` but in neither `reported` nor `estimated`; "estimated" is `--estimated` (the number is a guess). The split is counted per task and per token total; it never mixes the two into one unlabeled figure. JSON: `data.schema` `aipex/spend-week/1` with `since`, `until`, `generatedAt`, `priceDate`, `tasks`, `tokens`, `reported: { tasks, tokens }`, `estimated: { tasks, tokens }`, `referenceCostByCurrency`, `unpriced`, `skippedLines`, `byClass[]`, `byHarness[]`, `caveats[]`. Key order is fixed and rows are sorted by tokens (largest first, then key), so two runs over the same ledger are byte-identical apart from `generatedAt`. `skippedLines` counts non-blank ledger lines that are not a JSON object with a `t` string: a corrupt ledger loses those lines and nothing else, and an empty or missing ledger gives zeros and `NO_OUTCOME`, exit 0.

**Turning the ledgers on.** Two ledgers feed the numbers and neither needs a switch to read:

| Ledger | What fills it | Switch |
|---|---|---|
| router ledger (`<ws>/.aipex/router/ledger.jsonl`) | `aipex route` writes the decision; the person or the leader closes each task with `aipex route outcome --id <decision> --result ok --tokens <n> [--input-tokens <n> --output-tokens <n>] [--estimated]` | none; it fills as soon as `route` is used and outcomes are recorded |
| value ledger (`~/.aipex/state/value.jsonl`, [028](028-net-value-ledger.md)) | `aipex value record` at task close | `aipex value on` (needs the yes of 012 §4.3) |

`docs/TOKENS.md` carries this same recipe. `aipex status` shows the line `Ledger:` ([024](024-status.md) §3.3): the count of routed tasks with an outcome and the value entries per group; when both value groups (`before`, `after`) hold at least `value.minSample` (10) entries it adds the reminder to run `aipex value compare` and `aipex spend --week`. No file is written, no network, no SessionStart text.

## 4. Limits

- Reads the ledger; never reads inside `route` ([010](010-router.md) §8). The pure `route` receives `idleTokens` and ceilings through the existing `ledgerSummary` input, no seventh input.
- No network, no price lookup at run time; refreshing prices is `aipex catalog refresh` ([012](012-config-management.md) §6.3), not this spec.
- Under 200 ms for 50,000 ledger lines, measured, not promised.
- No currency conversion, no tax, no invoice reconciliation. A figure is an estimate and says so.
- No SessionStart characters added ([014](014-token-budget.md)).
- Out of scope: charging back cost to a client, budgets per person in a team, and any prediction beyond the 14-day average of §3.3.

## 5. Acceptance criteria

- E1. `referenceCost` of a fixture task equals `inputTokens × in / 1,000,000 + outputTokens × out / 1,000,000` in the dated `priceAt` currency; two dates across a price change give the two prices. Input and output prices are separate, and two currencies remain separate totals.
- E2. A rung without a list price counts in `unpriced` and adds nothing to the total; the report carries `UNPRICED`.
- E3. `aipex spend --by front` on a fixture ledger sums per `unit`; `--front journey` regroups the same lines; totals match across all `--by` values.
- E4. `--by week` starts weeks on Monday in the configured timezone; a line at 23:30 UTC lands in the next local day when the zone is ahead.
- E5. A ledger with no `outcome` line prints a total of 0 with `NO_OUTCOME` and exit 0.
- E6. `leverage` prorates the fee by days; a fee row that ends mid-month is split by date.
- E7. `idleTokens` is `null` with under 3 distinct complete ledger days, no positive `manualCaps[account][window]`, or a non-fresh record; `use-it` prints only when `idleTokens ≥ 0.25 × capTokens` and the band is `clear`.
- E8. A `credit`, `budget` or `none` window never prints `use-it`.
- E9. An account `hardLimit` of `month` 100 at 50 and 80 emits level-triggered `SPEND_ALERT` on every route that selects it; at 100 only that account is removed with `CAP_SPEND`, and a second account on the same harness remains eligible.
- E10. `hardLimit` is refused outside the user-layer account profile; an `api-company` change requires its human approver and one currency is never counted against another.
- E11. With `useItOrLoseIt: false` the decision is byte-identical to a run without this spec; with `true`, `IDLE_FIRST` never reorders across approval levels.
- E12. Money never moves silently: no code path turns a `use-it` line, a leverage figure or a ceiling into a billing or plan change, or into use of extra usage credits.
- E13. No report or envelope holds a billing label, account login, prompt text or absolute path; the static check of [010](010-router.md) A20 covers it.
- E14. Every price in a test fixture is invented; no price number appears in code (grep).
- E15. `spend --week` on a fixture with reported and estimated outcomes splits tasks and tokens exactly; `reported + estimated` equals the total.
- E16. `spend --week` with a missing or empty ledger exits 0 with zeros and `NO_OUTCOME`; with garbage lines mixed in it still sums the valid ones and reports `skippedLines`.
- E17. `spend --week --json` has the fixed key order of §3.7 and is byte-identical across two runs once `generatedAt` is removed; combining `--week` with `--by`, `--front`, `--since` or `--until` exits 2.
- E18. `status` prints `Ledger: n tasks` (en and pt) with zero and with data; the reminder appears only when both value groups have at least 10 entries; `status --json` carries `ledger`; the verdict does not change.

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit | `referenceCost`, proration, `idleTokens`, level alerts, grouping, timezone and week rules, with fixed `now` |
| Property | Sum over any grouping equals the sum over the raw lines; shuffling ledger lines changes no total |
| Fixture | Ledger with a price change inside the period; ledger with retries; ledger from two accounts of one harness |
| CLI | Temp `AIPEX_HOME` and workspace: `spend`, `spend report`, `limits` with a `use-it` line, `route` with `SPEND_ALERT` |
| Router | Golden decisions with `useItOrLoseIt` off (identical) and on (`IDLE_FIRST` only inside one approval level) |
| Doctor | `NO_SPEND_CEILING` appears for an `api-*` account without a ceiling and not for a subscription |

## 7. Open questions

All proposed by the drafter; the owner decides.

1. **Is `referenceCost` the right common unit, or should plans be compared by fee per capacity unit?** Proposed: `referenceCost`. A capacity unit is per harness and cannot be compared across them; tokens at a dated price can. Fee per unit stays a display column for same-harness comparison.
2. **Should `use-it` change routing?** Proposed: no in v1 (§3.5 off). Show the line for a few weeks, then decide with the ledger, as 010 §7 does for learning.
3. **Where does the ceiling live: a new key or the existing `caps.spend`?** Proposed: extend the existing per-account `hardLimit`, not `caps.spend`; it already owns the account, day/month and currency. Account-aware `ledgerSummary` is the explicit router-contract extension needed for a safe per-account removal.
4. **Alert levels.** Proposed: 50 and 80, configurable in `hardLimit.alertPct`, level-triggered rather than stored once-per-crossing warnings; stop that account at 100.
5. **Is a report file wanted?** Proposed: stdout only in v1; a file needs an entry in 015 §3.1 and a retention rule, so it waits.
6. **How is a company account's ceiling set?** Proposed: only in that account's human-approved user-layer profile with its declared approver; workspace and personal policy overrides cannot alter it.
7. **Free and local accounts: do they appear in the spend view?** Proposed: yes, with `referenceCost: null`, `unpriced` and a `free` or `local` tag, so the view shows work without falsely treating it as a priced zero.
8. **Does onboarding ask the money questions?** Proposed: only two, in the quick path of [010](010-router.md) §4.2: the ceiling per month (question 5 there already exists) and whether extra credits may be used; everything else keeps its default.

## 8. Changes required elsewhere

| Target | Change |
|---|---|
| [010](010-router.md) §3.4, §4.1 | `plans.json` offers gain dated `fee`; catalog rungs may carry a `listPrice` row for subscriptions |
| [010](010-router.md) §3.6, §5.2 | account-aware `ledgerSummary` spend, `SPEND_ALERT`, `IDLE_FIRST`; `ledgerSummary` gains `idleTokens` and ceiling use |
| [010](010-router.md) §3.9 | `outcome` gains `inputTokens`, `outputTokens` and `currency`; an older line stays `unpriced` rather than being guessed from `tokens` |
| [012](012-config-management.md) §1.1, §8 | Extend user-layer `accounts[id].hardLimit` with `alertPct`; `policy.economics.useItOrLoseIt` and `NO_SPEND_CEILING` finding |
| [016](016-effective-config.md) §3.2 | Type the new keys in the effective object |
| [017](017-usage-limits.md) §3.6, §3.7 | `use-it` line and `idleTokens`; account `hardLimit` remains the `spendCap` capacity |
| [014](014-token-budget.md) | None: no injected text |
| [019](019-agentistics-adapter.md) §3.6 | Hint texts may mention `aipex spend` only after this spec is approved |
| 024 | One line for ceiling use and the `use-it` line |
| [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md) | New rows: `aipex spend`, `spend report`, ceilings, pacing |
| `specs/README.md` | Index row 011 changes from reserved to this draft |

Left out (ponytail): invoice reconciliation, currency conversion, per-person team budgets, learned pacing, and any live price fetch.

## 9. Known gaps after QA-D2 (recorded, not implemented)

- **N3**: the human approver for the `hardLimit` of an `api-company` account is not enforced; acceptance criterion E10 is still unmet.
- **N4**: the order of `IDLE_FIRST` is a spec decision still to be taken and written in §3.5 (the leader decides, per the autonomous-mode rule).
- **Pending, onboarding currency**: `aipex init` (`onboard-core.mjs`, `onboard-ask.mjs`) always writes `hardLimit` without a currency, so every ceiling it creates is not enforced. It must ask for the currency. Until then `doctor` and `status` warn with `HARDLIMIT_NO_CURRENCY`.
- **N7**: the duplicated `KIND` table is tech debt.
