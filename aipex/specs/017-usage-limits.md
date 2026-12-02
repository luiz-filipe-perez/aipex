# Spec 017: Usage limits and their sources

Status: implemented (sources and records; every harness reader stays `none` until a live check); audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: one normalized usage-limit record per harness and account, the adapters that feed it, their single precedence, freshness and uncertainty, the account's absolute capacity, dated prices, and the threshold keys the router consumes. Resolves review finding C4. No code in this spec.
**Owner decision 2026-11-25 (never stop):** AIPEx decelerates near a ceiling and never stops on its own. The tightest automatic band is `minimum` (fewer fronts, a cheaper class), never a stop; only the owner's explicit orders and a provider-side block stop work on an account (§3.7, Spec 010 §5.2).
**Owner decision 2026-11-24 (D7):** brakes are measured in absolute capacity (the plan's size in declared capacity units, or the spend cap on an API), not only in percent of a window. Percentages stay only as defaults scaled by plan size (§3.7).
Related: [Spec 012](012-config-management.md) (storage, layers, accounts, catalog, approval), Spec 015 (state paths, in parallel), Spec 016 (effective configuration, in parallel), Spec 019 (Agentistics adapter), Spec 020 (harness contract), router ([010](010-router.md)).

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

AIPEx must slow down before an account runs out, with or without Agentistics, on subscriptions, pay-per-use APIs, prepaid credit, free tiers and local models. Today three documents name three sources and two storage paths and none says how to normalize them: `Spec 012 §8, §10` (Agentistics only, `~/.aipex/state/limits.json`), the router design (Agentistics > CLI > ledger, another path or stdin) and the plan-economics research (a list of signals with no contract). A router fed by an ad-hoc shape per source either trusts a stale number or silently drops a harness that has no reading.

Percentages have the same defect in size: 20% of a plan five times larger than the base plan is a whole base plan, and the largest plans hold several base plans each. A brake at a fixed 70% leaves a large plan's capacity unused while it is still big in absolute terms.

Prices have the same defect in time: cost order between models is not fixed. Example: on the Gemini 4 API, Argon becomes pricier than Neon from 2026-12-01. A stored ranking would route to the wrong model the day the price changes.

## 2. Principles

1. One shape. Every source produces the same `UsageLimit` record; a missing signal is a record with `origin: "none"`, never a missing entry.
2. One precedence, fixed in code. The user may disable a source, never reorder them.
3. Uncertainty is data. Age, confidence, fallback path and failure reason are fields, not log lines.
4. Uncertainty never loosens. A stale or absent signal can only tighten the router's behaviour.
5. Billing is declared, never presumed (D7). The record copies `billing` from the effective account; no source, plan label, env var or key format sets it. `unknown` stays `unknown` and the person is asked.
6. Store observations, compute records. Adapters write raw observations; freshness and the record are computed at read time against `now`, so nothing goes stale on disk unnoticed.
7. Thresholds are configuration (Spec 016), not constants. The numbers below are shipped defaults.
8. Prices are dated facts. Cost order is computed for a date, never stored.
9. Brakes measure capacity, not only percent (owner decision 2026-11-24). The size of an account is a declared fact: capacity units per plan in the plan catalog for subscriptions, or the spend cap the person set for pay-per-use. A percentage is only a default for the base plan and scales with plan size. An unknown size counts as the base plan, which is the strictest reading.

## 3. Contract

### 3.1 The record: `aipex/usage-limit/1`

One record per `(harness, account)` pair present in the effective accounts (Spec 016). All fields are always present; unknown values are `null`.

```json
{
  "schema": "aipex/usage-limit/1",
  "harness": "codex",
  "account": "sha256:…",
  "billing": "subscription",
  "origin": "agentistics",
  "confidence": "measured",
  "observedAt": "2026-11-24T14:05:00Z",
  "ageMinutes": 7,
  "freshness": "fresh",
  "windows": [
    { "id": "5h", "kind": "rolling", "span": "PT5H", "unit": "pct", "used": 62, "cap": 100,
      "usedPct": 62, "remainingPct": 38, "remaining": 38, "resetAt": "2026-11-24T17:00:00Z", "pace": "over" },
    { "id": "week", "kind": "fixed", "span": "P7D", "unit": "pct", "used": 41, "cap": 100,
      "usedPct": 41, "remainingPct": 59, "remaining": 59, "resetAt": "2026-11-27T00:00:00Z", "pace": "on" }
  ],
  "capacity": { "units": 5, "source": "plan", "plan": "plan-m" },
  "binding": { "window": "5h", "remainingPct": 38, "remainingUnits": 1.9 },
  "blocked": false,
  "failure": null,
  "fallbackFrom": [],
  "caveats": []
}
```

| Field | Values | Meaning |
|---|---|---|
| `account` | account id from effective accounts | never a login, e-mail or provider account id; mapping in 3.4 |
| `billing` | Spec 012 value or `unknown` | copied from the account; informative for the router, never derived here |
| `origin` | `agentistics`, `cli`, `manual`, `ledger`, `none` | the adapter that won precedence (3.3) |
| `confidence` | `measured`, `declared`, `derived`, `estimated`, `none` | source reported the meter / a person typed it / tokens counted and divided by a user cap / AIPEx's own ledger / nothing |
| `freshness` | `fresh`, `stale`, `none` | 3.5; `expired` observations never reach a record |
| `windows[].kind` | `rolling`, `fixed`, `credit`, `budget`, `none` | rolling span; calendar period; prepaid balance without reset; user-declared spend cap; no limit (local) |
| `windows[].unit` | `pct`, `usd`, `credits`, `requests`, `tokens` | unit of `used`, `cap`, `remaining` |
| `windows[].usedPct` | 0..100 or `null` | `null` when no cap is known; then the window cannot trigger a brake |
| `windows[].pace` | `over`, `on`, `under`, `unknown` | 3.6 |
| `capacity` | `{units, source, plan}`; `source` is `plan`, `spendCap`, `credit` or `none` | absolute size of the account (owner decision 2026-11-24). Copied from the effective account (Spec 016), like `billing`, never derived from a source: `plan` = `capacityUnits` of the declared plan in the plan catalog (Spec 010 §4.1), in units of that harness's base plan (`1`); `spendCap` and `credit` = the declared spend cap or prepaid balance, which is the capacity itself, so `units: 1` in its own currency; `none` = unknown, counted as `units: 1` with caveat `CAPACITY_UNKNOWN` |
| `binding` | window with the lowest `remainingPct`; `remainingUnits = remainingPct / 100 × capacity.units` | the record-level "remaining" the router reads first |
| `blocked` | `true`, `false`, `null` | the source says the account is refusing work now (hard limit, repeated 429, source status "hold") |
| `failure` | `null` or `{code, origin, message_en, message_pt}` | why the winning record is weaker than wanted, or why it is `none` |
| `fallbackFrom` | list of `{origin, code}` | every higher-precedence source skipped, with the reason |
| `caveats` | list of codes | e.g. `STALE`, `LEDGER_BLIND_SPOT`, `BILLING_UNKNOWN`, `NO_CAP`; text comes from the en/pt message catalog (Spec 012 §7.2) |

Failure and caveat codes: `NOT_CONFIGURED`, `SOURCE_ABSENT`, `SOURCE_ERROR` (command failed or timed out; a program that exists but has no execute permission, EACCES, is also `SOURCE_ERROR`, only a missing program is `SOURCE_ABSENT`: `aipex/scripts/limits.mjs:186`), `PARSE_ERROR`, `NO_READING` (the source exists but has no meter for this harness), `ACCOUNT_UNMAPPED`, `NO_CAP`, `EXPIRED` (the window reset after the observation), `STALE`, `LEDGER_BLIND_SPOT` (ledger sees only work AIPEx routed), `BILLING_UNKNOWN`, `CAPACITY_UNKNOWN` (a subscription account whose plan or plan size is not declared; brakes use the base plan).

### 3.2 Adapters

An adapter turns one source into observations: `{origin, harness, accountRef, observedAt, windows[], blocked, confidence}` or a failure `{origin, harness, accountRef, code, message}`. Adapters never write config, never set billing and never rank sources.

| Origin | How it enters | Confidence | Notes |
|---|---|---|---|
| `agentistics` | the skill (not the script; scripts do not speak MCP) calls the plan-limits tool and pipes its JSON to `aipex limits ingest --origin agentistics -` | `measured` | mapping of fields and the tool's own `stale` flag is Spec 019. Plan labels and `recommendation` are discarded: billing is declared (D7) and advice is not a limit |
| `cli` reported | per-harness reader declared in the harness contract (Spec 020): a usage/status command whose output gives percent or remaining | `measured` | runs only a command declared at the user layer or shipped by AIPEx (`Spec 012 §1.1`); timeout 5 s. `aipex limits` runs each declared reader before it computes records and stores the result as an observation (`--no-probe` skips it); how a reader is declared, run, parsed and tested is [Spec 027](027-usage-readers.md) |
| `cli` counted | the same reader counts tokens from the harness's local session files | `derived` | `usedPct = counted / limits.manualCaps[account][window]`; without a cap: `usedPct: null`, caveat `NO_CAP` |
| `manual` | `aipex limits set <account> --window <id> --used <n> [--unit pct] [--reset <time>]` | `declared` | a person reading the real meter; also the only path for harnesses with no reader |
| `ledger` | sums `outcome` lines (Spec 010 §3.9, recorded from slice 7) and `cortex.close` usage lines ([Spec 023](023-cortex.md) §3.7) of the current workspace's ledger inside each window; caps from the account's declared windows/budget or `limits.manualCaps` | `estimated` | always carries `LEDGER_BLIND_SPOT`; outside a workspace, or before an `outcome` line of that account exists, failure `NO_READING` (leader decision 2026-11-24) |
| `none` | no usable observation | `none` | produced by the selector, not by an adapter |

### 3.3 Precedence

Fixed order: `agentistics > cli > manual > ledger > none`. Within `cli`, `reported` beats `counted`.

`selectLimit(observations, effectiveConfig, now)` is pure. For each `(harness, account)`:

1. Drop disabled origins (`limits.sources`), failures, unmapped accounts and `expired` windows (an observation whose windows all expired is dropped whole, 3.5); record each drop in `fallbackFrom`.
2. The first `fresh` observation in precedence order wins.
3. If none is fresh, the most recent `stale` one wins, with `freshness: "stale"` and caveat `STALE`.
4. If none remains, emit `origin: "none"`, `windows: []`, `binding: null`, and `failure` = the highest-precedence drop reason.

One record comes from one observation (no merging of windows across sources). `manual` sits above `ledger` because a person read the real meter while the ledger cannot see usage outside AIPEx (decided by author; owner may override).

### 3.4 Account mapping

Sources identify accounts in their own terms. An observation carries `accountRef = sha256(harness + ":" + source identity)`, matched against the account `id` of the effective accounts, which is the same hash of the identifier the harness shows (Spec 016 §3.3). No match: failure `ACCOUNT_UNMAPPED`, never used for routing, reported by `doctor`. Raw identities are never stored.

### 3.5 Freshness

`age = now - observedAt` (`AIPEX_NOW` in tests).

| State | Rule |
|---|---|
| `fresh` | `age <= limits.ttlMinutes[origin]` |
| `stale` | older than TTL |
| `expired` | a window with `resetAt <= now` describes a past window: that window is dropped with `EXPIRED` and the observation's other windows still count; an observation whose windows all expired is dropped whole. Dropping only the expired window never loosens a live one (principle 4) |
| `none` | no observation |

`ledger` is computed at read time and is always `fresh`; its weakness is `confidence`, not age.

### 3.6 Pace

For a window with `span` and `resetAt`: `elapsedPct = 100 * (now - (resetAt - span)) / span`, `delta = usedPct - elapsedPct`. `over` if `delta > limits.paceTolerancePct`, `under` if `delta < -limits.paceTolerancePct`, else `on`. Missing `usedPct`, `span` or `resetAt`: `unknown`. A source that reports pace directly (Agentistics) is mapped, not recomputed. `credit` and `budget` windows use the calendar month unless the account declares another period.

### 3.7 Thresholds the router consumes

All are keys of the effective configuration object (Spec 016), stored and approved under Spec 012. Workspace may only tighten them (`Spec 012 §1.2`).

AIPEx decelerates near a ceiling and never stops on its own (owner decision 2026-11-25). 85 percent is not 100 percent, limits reset, and unused quota is waste of what the owner pays for: no band this section computes removes work, it only shapes it (Spec 010 §5.2).

| Key | Default | Layers | Use |
|---|---|---|---|
| `policy.brakes` | `[{"window":"binding","reserveUnits":0.30,"action":"limit","maxFronts":2},{"window":"binding","reserveUnits":0.15,"action":"minimum","maxFronts":1},{"window":"any","pace":"over","action":"downshift"},{"blocked":true,"action":"excludeHarness"}]` (preset `moderate`, Spec 010 §3.6) | default, user, workspace (tighten-only), session | slow down when 0.30 of a base plan is left, run at the minimum shape (one front, one class down) when 0.15 is left (70 and 85 percent on a base plan, later on a larger one), step down when ahead of pace, skip a blocked account (owner decisions 2026-11-24 and 2026-11-25) |
| `limits.sources` | `["agentistics","cli","manual","ledger"]` | default, user, workspace (remove only) | enable or disable origins; order ignored, precedence is 3.3 |
| `limits.ttlMinutes` | `{"agentistics":15,"cli":15,"manual":60}` | default, user, workspace (lower only) | freshness |
| `limits.paceTolerancePct` | `10` | default, user, workspace (lower only) | pace band |
| `limits.manualCaps` | `{}` | user only (personal fact) | denominator for `cli` counted and `ledger` |
| `limits.cli.<harness>.command` | none | user only (executes) | optional user probe |

`window` in a brake matches a window `id`, `binding`, or `any`.

**Capacity thresholds (owner decision 2026-11-24).** A brake gives its margin either as `reserveUnits` (capacity to keep, in base-plan units; what the presets ship) or as `atPct` (a percentage, read as the default for a base plan). `atPct: p` means `reserveUnits: (100 - p) / 100`. For a record, `scale = max(capacity.units, 1)` and the brake fires when `usedPct >= thresholdPct`, with `thresholdPct = min(99, 100 - 100 × reserveUnits / scale)`. On plans of one unit or more this is "fires when `remainingUnits <= reserveUnits`": the same absolute margin on every plan. A plan smaller than the base plan keeps the base percentage; the cap at 99 keeps a whole-percent meter able to fire before the window is spent. A `spendCap` or `credit` capacity has `units: 1`: the percentages apply to the cap the person declared, which is already absolute.

| Capacity | `limit` (reserve 0.30) | `minimum` (reserve 0.15) |
|---|---|---|
| base plan, 1 unit, or unknown (`CAPACITY_UNKNOWN`) | 70% | 85% |
| 5 units | 94% | 97% |
| 8 units | 96.25% | 98.125% |
| API spend cap of 200 (own currency) | 70% (140) | 85% (170) |

The shared helper `band(record, brakes) → clear | limit | minimum | blocked | unknown` is used by both `aipex limits` and the router so they never disagree:

Brake actions map to bands: `limit` → `limit`; `minimum` → `minimum`; `excludeHarness` on a window → `minimum`; `downshift` sets no band (it is the router's `PACE_DOWNSHIFT`, Spec 010 §5.2). The old action name `stopNew` is read as `minimum` at every layer (`BRAKE_ACTION_RENAMED`, Spec 012 §7.2), so a configuration written before 2026-11-25 keeps loading; the effective object only ever holds `minimum` (owner decision 2026-11-25).

1. `blocked: true`, or a window at `usedPct >= 100` read from a non-`ledger` origin → `blocked`: the provider has nothing left on that account until a window resets. The `ledger` origin is an estimate (`LEDGER_BLIND_SPOT`), so its 100 percent reads as `minimum`, never as a block.
2. Tightest brake reached by a matching window, at its capacity threshold → its band (`limit` or `minimum`).
3. `freshness: "stale"` → one step tighter (`clear` → `limit`, `limit` → `minimum`); `minimum` stays `minimum`: age alone never blocks.
4. Every window `kind: "none"` (a declared no-limit account, §7 Q3) → `clear`.
5. `origin: "none"` or every window `usedPct: null` → `unknown`. The router treats `unknown` as `limit` (first `limit` brake), never as `clear` and never as `minimum` on absence of signal alone (decided by author; owner may override). A band read only from the `ledger` origin is never `clear`, at most `limit` by itself, because of `LEDGER_BLIND_SPOT` (leader decision 2026-11-24).

`minimum` is the deceleration band (owner decision 2026-11-25): the router keeps the account as a candidate, after every `clear` and `limit` one, at the minimum shape (Spec 010 §5.2: the brake's `maxFronts`, default and floor 1; the class one step down). `blocked` is the only band that removes an account, and it is the provider's fact, not a brake: the router uses another account, or answers wait until the earliest `resetAt` (Spec 010 §3.8, exit 11).

Billing does not change the band; capacity does, through the thresholds above. Spend gates by billing kind stay in Spec 012 and the router. An account with `billing: unknown` receives no routed work (Spec 016 §3.3); its record still exists and carries `BILLING_UNKNOWN`, so the agent asks the Spec 012 question instead of guessing (D7).

### 3.8 Dated prices and cost order

Catalog rungs (owned by Spec 012, `catalog.json`) carry `price: [{from, until?, in, out, unit, source, checkedAt}]`, one row per validity period, never a rank.

- `priceAt(rung, date)` returns the row with `from <= date < until` (open-ended `until` = latest `from`), or `null` → caller falls back to the catalog's cost index and says so. Cost compares the blend `(3 × in + out) / 4` within one `unit`; different units fall back to `costIndex` (Spec 010 §3.4).
- `costOrder(rungs, date)` is computed on every call. No file stores an order.
- `doctor` warns `PRICE_INVERSION_AHEAD` when a dated row within the next 14 days reverses the order of two rungs of the same class, naming both and the date. It never switches anything (`Spec 012 §8`).
- Fixture: `model-b` costs less than `model-a` until 2026-11-30 and more from 2026-12-01; `costOrder` on each side of the date returns opposite orders from the same file.

Prices apply to pay-per-use and credit accounts; for subscriptions the router weighs quota, not price (Spec 010 §3.5: billing order across accounts, price only inside one account).

### 3.9 Storage

Raw observations live in the user state file named by Spec 015 under `~/.aipex/` (D1); the logical name is `state/limits.json`, schema `aipex/limits-observations/1`, one entry per `(origin, harness, accountRef)`, last write wins, atomic write per `Spec 012 §3`. Observations are state, not configuration: not journaled, no approval. The ledger location is Spec 015's. Nothing is written under `.aipe/` and nothing about limits is written to the workspace.

### 3.10 CLI

All commands accept the Spec 012 flags and JSON envelope (`Spec 012 §2`).

| Command | Behaviour |
|---|---|
| `aipex limits [--harness h] [--account a] [--no-probe] [--json]` | runs the declared `cli` readers unless `--no-probe` (3.2), then prints one record per account, plus `band` and caveat text; human output leads with the account label and the binding window, in percent and capacity, e.g. `team plan codex: 38% left in 5h = 1.9 of 5 units (agentistics, 7 min ago) · clear` |
| `aipex limits ingest --origin agentistics\|cli [-\|file]` | validates and stores observations; bad input exits 3 and stores nothing |
| `aipex limits set <account> --window <id> --used <n> [...]` | stores a `manual` observation |
| `aipex limits clear <account> [--origin o]` | removes stored observations |

The router receives `UsageLimit[]` as an argument together with the Spec 016 effective object (D2); it never reads `limits.json`.

## 4. Limits

- At most one observation per `(origin, harness, accountRef)`; the file holds no history (history belongs to the ledger).
- CLI probe timeout 5 s; no network calls of AIPEx's own.
- `aipex limits` adds nothing to session context; no SessionStart injection (Spec 014).
- No telemetry; observations never leave the machine.

## 5. Acceptance criteria

- A1. With every source absent, `aipex limits --json` returns one record per account with `origin: "none"`, all fields present, `band: "unknown"`, exit 0.
- A2. A fresh Agentistics observation wins over `cli`, `manual` and `ledger` for the same account; `fallbackFrom` is empty.
- A3. A 20-minute-old Agentistics observation (TTL 15) loses to a fresh `cli` one; the record lists `{origin: "agentistics", code: "STALE"}` in `fallbackFrom`.
- A4. With only stale observations, the most recent wins, `freshness: "stale"`, and the band is one step tighter than the value alone.
- A5. A window whose `resetAt` has passed is dropped with `EXPIRED` and never shown as current; the observation's other windows still count, so an expired `5h` never hides a `week` window at `minimum`.
- A6. `cli` counted without `limits.manualCaps` yields `usedPct: null`, caveat `NO_CAP`, and cannot trigger a brake.
- A7. The ledger record always carries `LEDGER_BLIND_SPOT` and `confidence: "estimated"`.
- A8. An unmapped source identity produces `ACCOUNT_UNMAPPED`, is not routed, and is reported by `doctor`.
- A9. No code path sets `billing` from an observation, plan label, env var or key shape (static test plus fixture); `billing: unknown` adds `BILLING_UNKNOWN`.
- A10. With defaults, `band` on a 1-unit plan at 69/70/84/85 percent returns `clear`/`limit`/`limit`/`minimum`; on a 5-unit plan at 93/94/96/97 percent returns the same; on an API spend cap the thresholds are 70 and 85 percent of the cap; a subscription without a declared plan brakes as 1 unit and carries `CAPACITY_UNKNOWN`. `band` follows changed values of `policy.brakes`, whether given as `reserveUnits` or `atPct` (owner decision 2026-11-24).
- A11. A workspace that raises `atPct`, lowers `reserveUnits` or raises a TTL is ignored and reported as `WORKSPACE_LOOSENS`.
- A12. `costOrder` returns opposite orders on 2026-11-30 and 2026-12-01 for the dated fixture; `doctor` warns `PRICE_INVERSION_AHEAD` from 2026-11-17.
- A13. Reordering `limits.sources` does not change precedence.
- A14. Nothing is written under `.aipe/` or the workspace (temp-dir assertion).
- A15. No code path sets `capacity` from an observation, plan label or env var; it comes only from the account's declared plan and the plan catalog, or the declared spend cap (static test plus fixture) (owner decision 2026-11-24).
- A16. `band` never returns a stop: a stale `minimum` stays `minimum`; `blocked: true` and a non-`ledger` window at 100 percent return `blocked`; a `ledger` window at 100 percent returns `minimum`. A brake list that still says `stopNew` gives the same bands as `minimum`, and the configuration loader turns it into `minimum` with warning `BRAKE_ACTION_RENAMED` (owner decision 2026-11-25).

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit | `selectLimit`, freshness, pace, `band` with capacity thresholds (1, 5 and 8 units, unknown, spend cap), `priceAt`, `costOrder`, account hashing; pure, fake clock via `AIPEX_NOW` |
| Fixtures | `agentistics` fresh, `agentistics` stale, `cli` reported, `cli` counted with and without cap, `manual`, `ledger`, expired, source unavailable, unmapped account, unknown billing, dated price inversion; all invented accounts and models |
| CLI integration | `limits`, `ingest`, `set`, `clear` against temp `AIPEX_HOME`; JSON envelope, exits, atomic write |
| Shape | one schema validates every record from every fixture; field set identical across origins |
| Security | probe command refused from workspace layer; observation file contains no raw identity (grep) |

## 7. Open questions

1. Merge windows from different sources (e.g. week from Agentistics, 5h from manual)? Decided: no, one observation per record; revisit with real data (decided by author; owner may override).
2. Should a manual reading be advanced by ledger usage since it was typed? Decided: no in v1; it expires by TTL (decided by author; owner may override).
3. `unknown` band as `limit`: too strict for local models with no limit? Decided: an account whose window is declared `kind: "none"` yields `clear`, not `unknown` (decided by author; owner may override).
4. 14-day horizon for `PRICE_INVERSION_AHEAD`. Decided: 14 days, not configurable in v1 (decided by author; owner may override).
5. Brakes in percent of the window, or in capacity? Decided: in absolute capacity, from declared capacity units per plan or the API spend cap; percentages only as base-plan defaults scaled by plan size, and the preset sets the margin in capacity (owner decision 2026-11-24).

## 8. Changes required elsewhere

Consolidated on 2026-11-24: document rows below are applied; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md), which also lists the conflicts decided by the consolidator.

| File | Line | Proposed change |
|---|---|---|
| `specs/012-config-management.md` | 39 | `limits.source.command` → `limits.cli.<harness>.command` (Spec 017 §3.7) |
| `specs/012-config-management.md` | 51-58 | add tighten rows: `limits.ttlMinutes.*` lower; `limits.paceTolerancePct` lower; `limits.sources` remove only; `policy.brakes[].maxFronts` lower; `policy.brakes[].reserveUnits` higher (owner decision 2026-11-24) |
| `specs/012-config-management.md` | 235 | append: "Order is computed per date by `costOrder` (Spec 017 §3.8); `doctor` warns `PRICE_INVERSION_AHEAD` before a dated inversion." |
| `specs/012-config-management.md` | 247 | `limits source` → `limits sources (Spec 017)` |
| `specs/012-config-management.md` | 292-296 | add rows `LIMITS_STALE` (warn, every enabled source stale or absent for an account), `ACCOUNT_UNMAPPED` (warn), `PRICE_INVERSION_AHEAD` (warn) |
| `specs/012-config-management.md` | 323, 326 | replace the "Read limits" and "Defaults" rows with: "Read limits: see Spec 017. The skill pipes the tool's JSON to `aipex limits ingest --origin agentistics -`; default `limits.sources` is `[agentistics, cli, manual, ledger]`, absent sources fall through." |
| `specs/012-config-management.md` | 391 | A40: "`limits` reads observations ingested by the skill (Spec 017)" |
| Spec 015 | state tree | list `~/.aipex/state/limits.json` (`aipex/limits-observations/1`) and the ledger location used by the `ledger` adapter |
| Spec 016 | effective object | type `policy.brakes`, `limits.sources`, `limits.ttlMinutes`, `limits.paceTolerancePct`, `limits.manualCaps`, `limits.cli` with source and layer; `accounts[].plan` and resolved `accounts[].capacity` (owner decision 2026-11-24) |
| Spec 010 | presets and plan catalog | brakes per preset in `reserveUnits`; `capacityUnits` per plan offer; plan asked with billing at onboarding (owner decision 2026-11-24) |
| Spec 019 | limits section | map plan-limits fields to the 3.2 observation (window ids, `stale`, `status: hold` → `blocked`, pace); discard plan labels and `recommendation` |
| Spec 020 | harness contract | per-harness `usage: reported \| counted \| none` capability and its reader |
| Spec 022 | matrix | include the fixture set of §6 per harness, with and without Agentistics |
| `specs/README.md` | 22 | add row `017 · usage limits and sources · draft` |
