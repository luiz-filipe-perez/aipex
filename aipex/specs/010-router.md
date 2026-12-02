# Spec 010: Model router

Status: implemented (F1, F1b, F2, F3; F4 is spec 030; audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md)). Scope: `aipex route`, the pure decision that picks harness, account, model and effort for a worker; the catalog it reads (models with dated prices); the account profile and onboarding that feed it; and the guard that refuses a dispatch without an explicit model. Full contract for slices F1 and F1b; contract-level sections for F2 (brakes and mix) and F3 (escalation and QA); F4 (learning) deferred. No code in this spec.
Related: [012](012-config-management.md) (layers, journal, approval, `aipex init`), [013](013-project-adjustments.md) (project preferences), [014](014-token-budget.md) (context budget), [015](015-state-paths-migration.md) (every path), [016](016-effective-config.md) (the only configuration input, `aipex/effective/1`), [017](017-usage-limits.md) (limit records, `band`, `priceAt`, `costOrder`), [018](018-leadership-handoff.md) (coordinators), [020](020-harness-contract.md) (per-harness launch), [022](022-verification-release.md) (slices 5-8).

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract: F1 static route and guard](#3-contract-f1-static-route-and-guard)
4. [Contract: F1b account profile and onboarding](#4-contract-f1b-account-profile-and-onboarding)
5. [Contract level: F2 brakes and mix](#5-contract-level-f2-brakes-and-mix)
6. [Contract level: F3 escalation and QA on another model](#6-contract-level-f3-escalation-and-qa-on-another-model)
7. [F4 learning: deferred](#7-f4-learning-deferred)
8. [Limits](#8-limits)
9. [Acceptance criteria](#9-acceptance-criteria)
10. [Test plan](#10-test-plan)
11. [Open questions](#11-open-questions)
12. [Changes required elsewhere](#12-changes-required-elsewhere)

## 1. Problem

Today the model of a worker is chosen by memory. The only rule is a table of four role agents with a fixed `model:` line (`aipex/agents/*.md:5-6`, `aipex/skills/dispatch/SKILL.md:11-25`) and the sentence "always pass the model explicitly" for other harnesses (`aipex/method/dispatch.md:22`). Three failures follow:

| Failure | Effect |
|---|---|
| A dispatch without a model inherits the session's model or the harness default (`aipex/method/dispatch.md:4`) | The most expensive model does cheap work, silently |
| Cost order is assumed fixed | Prices change by date: on the Gemini 4 API, Argon becomes pricier than Neon from 2026-12-01. A stored ranking routes to the wrong model the day the price changes |
| How an account is paid is guessed | The same harness is a flat subscription on one machine and per-token company money on another. A fixed "top model always asks" wastes an unused window on the first and is too loose on the second |

Specs 016 and 017 already define the inputs (effective object, limit records, dated prices) and reserve exits 10, 12 and 13 for the router (`specs/012-config-management.md:134`). This spec is the decision that consumes them.

## 2. Principles

1. **Pure decision.** `route(task, effective, limits, catalog, now)` reads no file, no environment, no clock and no network. The CLI shell gathers the inputs and writes the ledger (D2, Spec 016 §3.7).
2. **Never the harness default.** Every decision names a model. A gap in the catalog is exit 13, never a fallback.
3. **Billing is declared, never presumed (D7).** Only `accounts[].billing` from the effective object counts. `unknown` gets no work; when it is the only way forward, the router returns the billing question (exit 12).
4. **Cost order is computed per date.** The catalog stores dated prices, never a rank (017 §3.8).
5. **Save where the error shows, spend where it is silent.** No profile, preset or preference lowers a kind marked `silent` or `startsStrong`.
6. **Floors only tighten.** Billing floors are code constants; no preset, level, override or preference goes below them.
7. **Leadership is not routed.** Coordinators (manager, leader) run on the strongest model of the harness the owner chose, opened by the owner; that is the method's default. Only when the user chooses multimodel leadership may coordinators run on other models the user listed (§4.4; owner decision 2026-11-24). `route` routes workers only.
8. **Deterministic and explained.** Same inputs, same decision; every decision lists why it picked and why it skipped, with stable codes.

### 2.1 Owners

| Concern | Owner |
|---|---|
| Kinds, classes, presets table, billing floors, permissiveness levels, catalog and plans schema, route algorithm, decision and ledger shape, guard | 010 (this spec) |
| Storage, layers, journal, approval tokens, `aipex init` sections, catalog refresh | 012 |
| The effective object and its validation | 016 |
| Limit records, `band`, `priceAt`, `costOrder` | 017 |
| Paths (`<ws>/.aipex/router/ledger.jsonl`, `~/.aipex/catalog.json`, `plans.json`) | 015 |
| How each harness takes a model and an effort | 020 |

## 3. Contract: F1 static route and guard

### 3.1 Signature and shell

```
route(task, effective, limits, catalog, now) → { exit, decision | question | error }
```

| Input | Source (gathered by the shell, never by `route`) |
|---|---|
| `task` | CLI flags (3.2) |
| `effective` | `loadEffectiveConfig` of 012, schema `aipex/effective/1`; `route` accepts only `/1`, else exit 8 `EFFECTIVE_VERSION` (016 §3.5) |
| `limits` | `UsageLimit[]` from the 017 `selectLimit`; F1 uses them only through the subscription top floor (3.7) |
| `catalog` | frozen `aipex/catalog/1` from the 012 library (016 Q1) |
| `now` | ISO timestamp; `AIPEX_NOW` in tests. The price date is the UTC date of `now` |

From F2 a sixth pure input is added, `ledgerSummary` (5.1). The shell: builds the inputs with one `now`, calls `route`, assigns the decision id, appends the ledger line unless `--dry-run`, prints the 012 JSON envelope. A load failure of the effective object exits 3 with no decision (016 A5).

### 3.2 Task input and CLI

```
aipex route [--kind <k>] [--signals <s>[,<s>]] [--size small|medium|large]
            [--harness <h>] [--rung <id>] [--author-model <m>] [--author-harness <h>]
            [--reason "<text>"] [--unit <id>] [--journey <id>] [--task <id>]
            [--why] [--dry-run] [--json]
aipex route approve --id <decision> --quote "<the person's words>"
aipex catalog show|validate [--json]
```

| Field | Rule |
|---|---|
| `kind` | one of 3.3, or derived from `signals` when `--kind` is absent; at least one of `--kind` and `--signals` (exit 2 without); `lead` is refused with exit 2 `LEADERSHIP_NOT_ROUTED` |
| `signals` | `silent`, `decided`, `unknownCause`, `visualOnly`, `readOnly`, `conflict`, `reversible`; plus `size`. With `--kind` they never reclassify the kind: they only select its silent variant (`silent`, `conflict`) and `size` |
| `harness`, `rung` | restrict candidates; every filter and gate still applies; a restricted candidate that is filtered out returns that filter's exit |
| `authorModel`, `authorHarness` | required for `qa` and `review` (exit 2 without) |
| `reason` | at least 15 characters; satisfies `gates.reason` and goes to the ledger |
| `unit`, `journey`, `task` | opaque ids, copied to the ledger only |

F2 adds `--parallel-live <n>`, `--browser`, `--coordinator <harness>` and `aipex route outcome` (5.1); a Cortex consult adds `--consult`, `--trigger T<n>`, `--coordinator-rung <rung>`, `--coordinator-effort <e>`, `--away` and `--heavier-approved` ([Spec 023](023-cortex.md) §3.4); F3 adds `--attempt <n>`, `--last-failure <event>`, `--prev <decision>`.

### 3.3 Kinds, classes and effort

Classes, low to high: `fast`, `standard`, `reasoning`, `frontier`. Efforts: `low`, `medium`, `high`, `max`.

| Kind | Class / effort | Silent variant | QA by default | `startsStrong` |
|---|---|---|---|---|
| `hard-bug` | reasoning / high | n/a | yes | yes |
| `design` | reasoning / high | n/a | yes | yes |
| `merge` | standard / medium | `conflict` → reasoning / medium | suites | with `conflict` |
| `spec-impl` | standard / medium | `silent` → reasoning / medium | yes | with `silent` |
| `polish` | standard / low | not allowed (classifies as `spec-impl`) | no: the owner looks | no |
| `mechanical` | fast / medium | not allowed | no | no |
| `docs` | standard / medium | n/a | no | no |
| `sweep` | fast / low | n/a | no | no |
| `probe` | fast / medium | n/a | no | no |
| `qa` | standard / medium | target `silent` → reasoning / medium | n/a | with `silent` |
| `review` | standard / medium | n/a | n/a | no |
| `lead` | not routed (principle 7) | | | |

The "QA by default" column is what `policy.qa.depth: all-non-visual` requires. `risk` requires QA only for silent variants, `design` and `hard-bug`; `silent` only for silent variants (3.6). The decision's `qa.required` follows `policy.qa.depth`, never the column alone.

Classification by signals, first row that matches wins; the decision names the row as `matchedRule`:

| # | Signals | Kind |
|---|---|---|
| 1 | `unknownCause` | `hard-bug` |
| 2 | `conflict` | `merge` (silent variant) |
| 3 | `readOnly` | `sweep` |
| 4 | not `decided` | `design` |
| 5 | `visualOnly` and `decided`, not `silent` | `polish` |
| 6 | `silent` | `spec-impl` (silent variant) |
| 7 | `decided`, `size: small`, `reversible` | `mechanical` |
| 8 | otherwise | `spec-impl` |

`docs`, `probe`, `qa`, `review` come only from `--kind`. No kind maps to `frontier`: the top class is reached only by `policy.kinds` override or the F3 ladder.

Class and effort pipeline, in order: kind table → `policy.kinds.<kind>` override (016) → silent floor (any writing kind with `silent` is at least `standard`/`medium` with QA) → profile shift:

| Profile | Kinds without `silent`/`startsStrong` | Kinds with `silent` or `startsStrong` |
|---|---|---|
| `frugal` | class and effort one step down (floors `fast`, `low`) | unchanged |
| `balanced` | unchanged | unchanged |
| `max-quality` | unchanged | effort one step up (cap `high`) |

With `--consult`, `max-quality` allows effort `max` (the `high` cap is lifted) and trigger T5 takes one ladder step up (6.1) ([Spec 023](023-cortex.md) §3.4, `CX2`, `CX6`).

Preference group, used to read `policy.harnesses.prefer`: `qa` for `qa` and `review`; `heavy` for class `reasoning` or above; `bulk` otherwise.

### 3.4 Catalog: `aipex/catalog/1`

Facts only. Shipped default plus user edits at `~/.aipex/catalog.json` (015 §3.2); changed by `aipex catalog refresh --review` (012 §6.3). A rung is one model on one harness.

```json
{
  "schema": "aipex/catalog/1", "version": 1, "updated": "2026-11-24",
  "harnesses": {
    "h-a": { "launch": { "command": ["h-a"], "model": ["--model", "{model}"], "effort": { "how": "arg", "arg": ["--effort", "{effort}"] } } },
    "h-b": { "launch": { "command": ["h-b", "exec"], "model": ["-m", "{model}"], "effort": { "how": "suffix", "format": "{model}-{effort}", "map": { "max": "xhigh" } } } },
    "h-c": { "launch": { "command": ["h-c"], "model": ["-m", "{model}"], "effort": { "how": "none" } } }
  },
  "rungs": [
    { "id": "h-a-mid", "harness": "h-a", "model": "model-a-mid", "family": "fam-a", "class": "standard",
      "capability": 4, "efforts": ["low", "medium", "high"], "bucket": "mid", "costIndex": 10,
      "price": [ { "from": "2026-01-01", "in": 2, "out": 10, "unit": "usd/Mtok", "source": "provider page", "checkedAt": "2026-11-20" } ],
      "agents": { "medium": "mirror-and-docs" } },
    { "id": "h-b-strong-1", "harness": "h-b", "model": "model-b-6", "class": "reasoning", "capability": 6, "bucket": "strong", "efforts": ["low", "medium", "high"],
      "price": [ { "from": "2026-01-01", "until": "2026-12-01", "in": 2, "out": 10, "unit": "usd/Mtok" },
                 { "from": "2026-12-01", "in": 4, "out": 20, "unit": "usd/Mtok" } ] },
    { "id": "h-b-strong-2", "harness": "h-b", "model": "model-b-7", "class": "reasoning", "capability": 7, "bucket": "strong", "efforts": ["low", "medium", "high"],
      "price": [ { "from": "2026-01-01", "in": 3, "out": 15, "unit": "usd/Mtok" } ] }
  ]
}
```

| Field | Rule |
|---|---|
| `harnesses.<h>.launch` | argv template from the 020 adapter; `effort.how` is `arg`, `suffix`, `frontmatter` or `none`; `map` renames an effort for that harness; optional `readOnly` and `budget` declarations copied from 020 §3.2.2 ([Spec 023](023-cortex.md) §3.4) |
| `rungs[].model` | string or `null`. `null` is a gap: a route that needs it exits 13 |
| `family` | optional model identity across harnesses (one model served by two harnesses shares a family); used by "different model" |
| `class` | a class of 3.3, or `null` for a new, unclassified model (012 §6.3). `null` is never a candidate |
| `capability` | 1-10, orders rungs inside a class and builds the F3 ladder |
| `efforts` | accepted efforts. A request outside the list takes the nearest one; a tie goes up for `silent`/`startsStrong` kinds, down otherwise; the reason says `EFFORT_ADJUSTED` |
| `bucket` | mix bucket (F2); many rungs may share one |
| `price[]` | 017 §3.8 rows: `from`, optional `until`, `in`, `out`, `unit`, `source`, `checkedAt` |
| `costIndex` | fallback when no price row covers the date |
| `agents` | optional effort → role agent whose definition already carries this model and effort |
| `retired` | `true` keeps the rung for ledger history; never a candidate |

Cost of a rung at a date: `priceAt(rung, date)` of 017, blended as `(3 × in + out) / 4` (agent work reads far more than it writes). Rungs compared on cost must share a `unit`; if they do not, or a rung has no row for the date, both are compared by `costIndex` and the reason says `COST_BY_INDEX`. `costOrder` is computed on every call; nothing stores an order. With the fixture above, `h-b-strong-1` is cheaper on 2026-11-30 and `h-b-strong-2` from 2026-12-01.

`aipex catalog validate` errors: `CAT_DUP_ID`, `CAT_HARNESS_UNKNOWN` (rung names a harness with no `launch`), `CAT_NO_COST` (neither a price row nor `costIndex`), `CAT_PRICE_OVERLAP` (two rows valid on one date), `CAT_EFFORTS_EMPTY`. Warnings: `CAT_MODEL_NULL`, `CAT_CLASS_NULL`. The shipped default catalog is data and the code holds no model name (grep test, catalog files excluded).

**Rows for every harness (amendment 2026-12-02, ATRITOS A13).** The shipped catalog has one row per class for every harness, and a row may carry `verified: false` (no one checked the name against the live CLI; absent means checked). Rule by harness:

- A harness whose launch has a model argument (`claude`, `codex`, `gemini`) ships a non-null `model` on every row. Where no one checked the name live the row says `verified: false`; the names are the vendor's published aliases, they go stale, and `aipex catalog refresh` or a user-catalog row replaces them.
- A harness whose launch has **no** model argument (`cursor`, `copilot`, `kimi`: 020 §3.2, 031) keeps `model: null`. A catalog name cannot be passed, so a route would silently inherit the session's model, and `inherit` is never a routing choice. This is the only case where `route` exits 13 `CATALOG_GAP` on a catalog that `aipex init` produced, and it is expected, not a defect to fix in the catalog.
- `aipex init` writes **no** catalog rows. The shipped rows already cover the harness it asked about, and a user-catalog row would win over the shipped one and freeze a name that goes stale. (The ranking idea said init fills the row; the shipped row is the fill.)
- `aipex route` never exits 13 `CATALOG_GAP` for an enabled harness with a model argument unless the user catalog nulled a model. With only `codex` or only `gemini` answered, `route --kind docs` exits 0 and names the catalog's model.

**`CATALOG_GAP` severity (012 §8).** `warn` when an enabled harness that has a model argument has a null-model rung (the user can fill it by editing the user catalog `~/.aipex/catalog.json` and checking it with `aipex catalog validate`; `catalog refresh --review` does not fill it, because no harness declares a `listing` and it never sets a class). `info` ("expected note", the doctor exit stays 0 for it) when every enabled harness behind the gap has no model argument: nothing in the catalog can fill it. `aipex init` (human output) and `aipex status` end with `Next: set "model" on the empty rows of catalog.json in your AIPEx user folder, then run: aipex catalog validate` when the warn case holds, after any `Next:` line of 038 that comes first; the info case adds no `Next:` line, only the doctor note.

### 3.5 Candidates and order

A candidate is a pair (rung, account) where `rung.harness` = `account.harness`. Each step records what it removed in `skipped[]` with a code.

| Step | Rule | Skip code |
|---|---|---|
| 1 | Rung class equals the required class; not `retired`; `class` not `null` | `NO_RUNG_FOR_CLASS` |
| 2 | Harness has at least one account in `effective.accounts` | `HARNESS_UNPROFILED` |
| 3 | Harness not in `policy.harnesses.disabled` or `overrides.freeze.harnesses`; rung and class not in `overrides.freeze`; rung not matched by `policy.neverUse` (gate-ref syntax of 016) | `DISABLED`, `FROZEN`, `NEVER_USE` |
| 4 | Account `billing` is not `unknown` | `BILLING_UNKNOWN` |
| 5 | Billing kind allows the class and kind (3.7) | `BILLING_FLOOR` |
| 6 | `qa`/`review`: model and family differ from the author's (6.2) | `SAME_MODEL` |
| 7 | `--harness`, `--rung` restrictions | `RESTRICTED` |
| 8 | Rung has a model | `MODEL_NULL` |
| 9 | Per (harness, account, bucket), keep the cheapest rung at the price date; ties by higher `capability` | `COSTLIER_SIBLING` |
| 10 | Only with `--consult --away` and no `--heavier-approved`: remove candidates heavier than `--coordinator-rung` ([Spec 023](023-cortex.md) §3.4) | `CORTEX_HEAVIER_SKIPPED` |

A candidate removed by `BILLING_UNKNOWN` is still checked against steps 5 to 8; it counts for exit 12 only when it passes them, so that answering the question would unlock work.

Approval (3.7) is computed for each remaining candidate. The total order is, key by key: approval level (lower first) → `CROSS_PROVIDER` (only with `--consult`: harness and `family` differ from the coordinator's first; [Spec 023](023-cortex.md) §3.4) → position of the harness in `policy.harnesses.prefer[group]` (unlisted harnesses after, by name) → billing order `local`, `free`, `subscription`, `api-company` with `pool`, `api-personal`, `api-company` (spend what is already paid first) → cost at the date → higher `capability` (capability first, Spec 014 §4.3) → rung id, then account id. The first candidate is the pick. A gate exists so that an ungated alternative is used when one serves; among equally gated candidates, the owner's order wins over billing order.

Then 016 §3.4 preferences: a `route` preference may move the pick sideways or down only, among remaining candidates with the same or lower approval level and cost; the decision says `followed adj-N` or `ignored adj-N: <code>`.

No candidate left, exits in this priority: 13 when no enabled harness has a rung of the class with a model (`CATALOG_GAP`) → 12 when a candidate was removed only by `BILLING_UNKNOWN` (answering unlocks work) → 11 wait when a candidate was removed by a reason that clears by itself (F2: a front frees or a window resets) → 14 when removed only by the owner's spend cap → 13 `NO_CANDIDATE` otherwise, with `skipped[]` explaining each removal. `policy.pause` exits 14 `OWNER_PAUSE` before any candidate is built (§5.2).

### 3.6 Presets: the default layer

016 builds the default layer from this table for the resolved `policy.preset` (`specs/016-effective-config.md:55`). Every value is an ordinary policy key; later layers override it, and floors (3.7) still win.

| Key | `conservative` | `moderate` (default, D7) | `liberal` |
|---|---|---|---|
| `policy.profile` | `frugal` | `balanced` | `max-quality` |
| `policy.permissiveness` (`subscription`, `local`, `free` / `api-personal` / `api-company`) | 1 / 1 / 0 | 2 / 1 / 1 | 3 / 2 / 1 |
| `policy.caps.parallel.max` | 2 | 3 | 4 |
| `policy.brakes` binding window: `reserveUnits` before limit / before minimum (capacity in base-plan units; the same as limit at / minimum at percent on a base plan) / `maxFronts` of `limit` (owner decision 2026-11-24); the `minimum` brake carries `maxFronts: 1` in all three (owner decision 2026-11-25) | 0.40 / 0.25 (60 / 75%) / 1 | 0.30 / 0.15 (70 / 85%) / 2 (017 §3.7 defaults) | 0.20 / 0.08 (80 / 92%) / 3 |
| `policy.qa.depth` | `silent` | `risk` (`silent`, `design`, `hard-bug`) | `all-non-visual` |
| `policy.escalation` `afterFailures` / `maxStepsUp` | 2 / 1 | 2 / 2 | 1 / 2 |
| `policy.learning.apply` | `propose` | `propose` | `propose` (F4 deferred) |
| `cortex.budget.tokens` / `cortex.caps.perDayTokens` ([Spec 023](023-cortex.md) §3.7) | 150,000 / 600,000 | 300,000 / 1,200,000 | 600,000 / 2,400,000 |
| expected Cortex nudge band, `consults / events` ([Spec 023](023-cortex.md) §3.8) | 10 to 30% | 20 to 50% | 30 to 70% |

Equal in all three: `qa.differentModel: true`, the person's `gates.human`, the floors, hard caps.

### 3.7 Approval: floors, levels, gates

Approval kinds, lightest first: `none`, `notify` (say it in one line and go on), `ask` (the person in the session says yes), `approver` (the account's named approver says yes). The approval of a candidate is the heaviest of:

**a. Billing floor** (code constants; nothing loosens them):

| Billing | `reasoning` | `frontier` | Never routed |
|---|---|---|---|
| `subscription` | `none` | `notify` while the account band is `clear` and pace is not `over`; else `ask`. In F1, without a band, `ask` | |
| `api-personal` | `none` | `ask` | |
| `api-company` | `ask` | `approver` | |
| `api-company`, `pool: true` | `notify` (to the approver) | `approver` | |
| `free` | | | `reasoning`, `frontier`, any `silent` kind |
| `local` | `none` when the catalog has the rung | `none` when the catalog has the rung | any `silent` kind |
| `unknown` | | | everything (step 4) |

**b. Permissiveness level** of the account's billing kind (`policy.permissiveness`, always a per-billing map in 016):

| Level | `fast`, `standard` | `reasoning` | `frontier` |
|---|---|---|---|
| 0 `ask-always` | `ask` | `ask` | `ask` |
| 1 `ask-expensive` | `none` | `ask` | `ask` |
| 2 `decide-notify` | `none` | `none` | `ask` |
| 3 `autonomous` | `none` | `none` | `notify` |

Property: a higher level never asks more than a lower one.

**c. Policy gates** (016 gate refs `<harness or *>:<class or bucket>` or a rung id): `gates.human` → `ask`; `gates.notify` → `notify`; `gates.reason` → `reasonRequired: true` (needs `--reason`, at least 15 characters), independent of the kind.

Resolution: `ask` on an account whose `approver` key resolves to `{ "label" }` in `approvals.approvers` becomes `approver`; `approver` that resolves to `"self"` is satisfied like `ask`. An active `approvals.allowances` entry matching the rung and kind satisfies `ask` until its expiry; it never satisfies `approver`.

Exit 10 when the pick needs `ask` or `approver`, or `reasonRequired` without `--reason`. `notify` exits 0 and the coordinator states it in one line.

`aipex route approve --id <id> --quote "<words>"` appends an `approval` line and makes that decision dispatchable once. For `ask`, the quoted words of the person in the session suffice. For `approver`, the 012 §4.3 mechanism applies: an interactive confirm, or `AIPEX_HUMAN_APPROVAL=<token>` issued for that decision id on the terminal only, single use; the token never appears in the decision JSON. The router never approves anything itself.

### 3.8 Decision: `aipex/route-decision/1`

```json
{
  "schema": "aipex/route-decision/1",
  "id": "r-20261124T140500-3f9a", "at": "2026-11-24T14:05:00Z", "priceDate": "2026-11-24",
  "kind": "spec-impl", "matchedRule": "signals#6 silent", "group": "heavy",
  "class": "reasoning", "effort": "medium",
  "harness": "h-b", "account": "sha256:…", "rung": "h-b-strong-1", "model": "model-b-6",
  "launch": { "agent": null, "argv": ["h-b", "exec", "-m", "model-b-6-medium"] },
  "approval": "none", "needsApproval": false, "approverLabel": null, "reasonRequired": false,
  "qa": { "required": true, "mustDiffer": { "models": ["model-b-6"], "families": [] }, "suggested": null },
  "reasons": [ { "code": "SILENT_FLOOR" }, { "code": "PREF_ORDER", "detail": "heavy: h-a, h-b" }, { "code": "APPROVAL_FIRST", "detail": "h-a needs ask" } ],
  "skipped": [ { "harness": "h-c", "code": "BILLING_UNKNOWN" }, { "rung": "h-b-strong-2", "code": "COSTLIER_SIBLING" } ],
  "preferences": [ "ignored adj-4: COSTLIER" ],
  "effective": { "fingerprint": "sha256:…", "warnings": ["BILLING_UNKNOWN"] },
  "catalog": "sha256:…",
  "next": null, "quota": null, "brake": null, "decelerate": null
}
```

`decelerate` (F2, owner decision 2026-11-25) is `null` unless the pick runs at the minimum shape; then it is `{ "maxFronts": 1, "class": "fast", "until": "<resetAt or null>", "message_en": "decelerating: 1 front, class fast, until <resetAt>", "message_pt": "desacelerando: 1 frente, classe fast, até <resetAt>" }` and the coordinator says the line and goes on. `brake` (exit 11 or 14) is `{ code, detail?, parallelLive, maxFronts, until }`: `until` is the earliest `resetAt` among the accounts a quota reason removed (`BLOCKED`, `DECELERATE_FRONTS`, `BRAKE_LIMIT`), or `null`.

`launch.agent` is set when the rung's `agents` maps the effort to a role agent of the harness; otherwise `launch.argv` is built from the catalog template. A harness with `effort.how: none` returns `effort: null` and reason `EFFORT_UNSUPPORTED`. `--why` adds `trace[]`, one entry per step of 3.5 with the candidates before and after. `next`, `quota`, `brake` stay `null` until F2 and F3. The decision never contains billing, account label, approver contact or file path.

| Exit | Meaning | Payload |
|---|---|---|
| 0 | dispatch with `launch` | decision |
| 2 | usage, including `LEADERSHIP_NOT_ROUTED` and missing author for QA | error |
| 3 | effective object invalid (016) | error |
| 8 | effective schema version not accepted, or layout 0 on a write (015 §5) | error |
| 10 | needs approval or a written reason | decision with `needsApproval` |
| 11 | wait: nothing opens now, and the work is not refused. It resumes by itself when a front frees (`CAP_PARALLEL`, `BRAKE_LIMIT`, `DECELERATE_FRONTS`) or at `brake.until` (a provider block, `BLOCKED`); the coordinator keeps the unit queued and routes it again then (F2; shared with 012; owner decision 2026-11-25) | decision with `brake` |
| 12 | only accounts without a billing answer could serve | question (4.3) |
| 13 | catalog gap or no candidate | error with `skipped[]` |
| 14 | stopped by the owner's explicit order: `policy.pause` (`OWNER_PAUSE`, error) or every remaining candidate past the owner's `caps.spend` (`CAP_SPEND`, decision with `brake`). Only the owner lifts it; the coordinator tells the owner in one line and opens nothing (owner decision 2026-11-25) | error or decision with `brake` |

### 3.9 Ledger

`<ws>/.aipex/router/ledger.jsonl` (015 §3.1, git-ignored), append-only, written by the shell, never by `route`. One JSON object per line, at most 2 KB.

| Line `t` | Fields | Slice |
|---|---|---|
| `decision` | `id`, `at`, `kind`, `matchedRule`, `class`, `effort`, `harness`, `account` (id), `rung`, `model`, `approval`, `reasonRequired`, `reason`, `unit`, `journey`, `task`, `effective.fingerprint`, `effective.warnings`, `catalog` hash, `priceDate`; `consult` (`trigger`, `heavierThanLeader`, `crossProvider`) on a Cortex route | F1 |
| `approval` | `id`, `at`, `by` (`self` or approver label key), `quote` (at most 200 characters) | F1 |
| `cortex.open`, `cortex.approval`, `cortex.close` | `cortex.open` carries `account` (id or `null`); `cortex.approval` carries `caller`; all three keep the 2 KB cap and privacy rules. Fields in [Spec 023](023-cortex.md) §3.7 | 11 |
| `outcome` | `id`, `at`, `result`, `qa`, `tokens`, `minutes`, `cost`, `estimated`; the only spend record, read by `caps.spend` (5.1) and the Spec 017 `ledger` origin | F2 |

No billing, label, contact, prompt text or path. A write on layout 0 exits 8 (015 §5).

### 3.10 Explicit-model guard

| Harness capability (020) | Guard |
|---|---|
| Pre-tool hook on subagent dispatch | Refuse a subagent call that names no role agent whose definition carries `model`, and passes no explicit model. Message en: "This dispatch names no model, so it would inherit the session's. Run `aipex route` and pass its model." pt: "Este despacho não diz o modelo e herdaria o da sessão. Rode `aipex route` e passe o modelo dele." |
| Pre-tool hook on shell commands | Refuse a command that starts with a catalog `launch.command` of a harness and lacks that harness's `launch.model` flag |
| No pre-tool hook | Degrade per 020 §3.2: one line in the managed instruction block, within the 40-line cap |

A harness whose launch has no model argument (Spec 020 §3.2) is not routable: its rungs carry `model: null`, so a route to it exits 13; `inherit` is never a routing choice.

The guard checks that a model is explicit; it does not require that `route` chose it. It reads the catalog through the 012 library, never a hard-coded command list. No environment bypass exists; removing the hook is the person's explicit act. The guard refuses only once the router can answer, when the effective object holds at least one account with a known billing; before onboarding it allows every call silently and the Spec 020 §3.2 instruction-block line stands in (leader decision 2026-11-24; owner may revert).

## 4. Contract: F1b account profile and onboarding

### 4.1 Account profile

The profile is `effective.accounts[]` (016 §3.2, §3.3): `id` (hash of harness plus the identifier the harness shows; `sha256(harness + ":default")` when the harness shows none), `harness`, `label`, `billing`, `plan`, `capacity`, `pool`, `windows`, `hardLimit`, `approver`, `answeredAt`, `answeredBy: human`. Stored only at the user layer (`accounts.json`, 012 §1.1). The router reads it only through the effective object. Plan facts (`plans.json`) never enter `route`; the loader resolves the account's `capacity` from its declared `plan` (or `hardLimit`) before the object is built (owner decision 2026-11-24, 017 §3.1).

`aipex/plans/1` explains options at onboarding and never preselects one: `{ "schema": "aipex/plans/1", "harnesses": { "h-a": { "offers": [ { "id": "plan-s", "label": "monthly plan with 5-hour window", "billing": "subscription", "windows": ["5h", "week"], "capacityUnits": 1, "source": "…", "checkedAt": "2026-11-20" }, { "id": "plan-m", "label": "larger monthly plan", "billing": "subscription", "windows": ["5h", "week"], "capacityUnits": 5, "source": "…", "checkedAt": "2026-11-20" } ] } } }`. `doctor` reports `PLANS_STALE` after 30 days (012 §8).

`capacityUnits` (owner decision 2026-11-24) is the plan's size in units of that harness's base plan (`1`), declared from the provider's published plan facts, never measured or guessed. It is what Spec 017 §3.7 scales the brakes by: a five-unit plan keeps the same absolute margin as a one-unit plan, so it brakes at a higher percentage. An offer without it, or an account without a declared plan, counts as one unit (`CAPACITY_UNKNOWN`, the strictest reading).

### 4.2 Onboarding

`aipex init` offers two paths; both write only through the 012 library as one journaled multi-key change (`via: init`) at the user layer. Onboarding never writes the workspace layer; a team policy is a separate `--layer workspace` change with its own human yes (decided by author; owner may override).

| Path | Questions | Result |
|---|---|---|
| quick (default) | one per detected account: how it is paid and, for a subscription, on which plan (one question, the plan offers listed as its options; owner decision 2026-11-24) | preset `moderate`; leadership harness = the harness running `init`, shown in the summary |
| full (`aipex init --full`, or later `aipex init --only <section>`) | the ten below | values per answer |

| # | Question (plain words, en and pt in the 012 catalog) | Default | Key and layer |
|---|---|---|---|
| 1 | Which assistants may I use? (detected list) | all detected | `policy.harnesses.disabled` (user) |
| 2 | Which one leads, coordinating the others? One, on its strongest model, or several (multimodel leadership)? | the one running `init`, strongest model | `policy.leadership.harness`, `policy.leadership.mode`, `policy.leadership.harnesses` (user; §4.4) |
| 3 | For each account: how is it paid? Subscription with a usage window (which plan?), company API, your own API, free tier, a model on this machine, or "I don't know" | **none**; "I don't know" stores `unknown`; a subscription without a plan stores `plan: null` (one unit, `CAPACITY_UNKNOWN`) | `accounts[id].billing`, `accounts[id].plan` (user; owner decision 2026-11-24) |
| 4 | (company API only) Are these credits shared with a team? | no | `accounts[id].pool` |
| 5 | Is there a ceiling you must not pass (per day or month)? | no | `accounts[id].hardLimit`, a 017 `budget` window; on an API account this spend cap is the account's capacity for the brakes (017 §3.7, owner decision 2026-11-24) |
| 6 | Who approves the most expensive model: you, another person (label only), or nobody? | you | `accounts[id].approver`, `approvals.approvers.*`; "nobody" adds no gate and floors still apply |
| 7 | What matters most: quality, balance or economy? | balance | `policy.preset` (`liberal`, `moderate`, `conservative`) |
| 8 | How free am I to decide alone? Always ask, ask the expensive, decide and tell, decide within limits | the preset's | `policy.permissiveness` per billing kind |
| 9 | How many tasks at once? | the preset's | `policy.caps.parallel.max` |
| 10 | Any mix rule or forbidden model you were given? | no | `policy.mix`, `policy.neverUse` |

Rules:
- Question 3 has no default and is never prefilled from harness name, plan label, environment variable, key shape or detected file (012 A33). The plan facts may be shown as explanation next to the options. The plan, like the billing kind, is the person's answer, never inferred (a guessed larger plan would loosen the brakes).
- Billing, pool, approver answers are human facts (012 §4.3): accepted on an interactive confirm, or from `--answers <file>` only with `AIPEX_HUMAN_APPROVAL` issued by `aipex init --answers <file> --dry-run`.
- `aipex init --edit` keeps hand-edited values and marks them "kept (your edit)" (012 §6.1).
- `aipex account add` asks questions 3 to 6 for one account.

### 4.3 The billing question (exit 12)

```json
{ "needs": "billing", "account": "sha256:…", "harness": "h-c", "label": "second plan",
  "question_en": "How is \"second plan\" paid? I will not send it work until you tell me.",
  "question_pt": "Como \"second plan\" é cobrada? Não mando trabalho para ela até você me dizer.",
  "options": ["subscription", "api-company", "api-personal", "free", "local", "unknown"],
  "store": "aipex account add --id sha256:…" }
```

The coordinator asks the person in one line, stores the answer with the `store` command, then routes again. It never picks an option itself. Payload goes to stdout only; the ledger gets no line for exit 12.

### 4.4 Leadership mode (owner decision 2026-11-24)

Leadership on the strongest model is the method's default. Multimodel leadership exists only as the user's own choice.

| `policy.leadership.mode` | Coordinators run on | Set by |
|---|---|---|
| `strongest` (default) | the strongest model of `policy.leadership.harness` | default; quick path of `init` |
| `multimodel` | any entry of `policy.leadership.harnesses`, an ordered list of harness ids (that harness's strongest model) or rung ids (that model); the user names the entry when opening each coordinator, else the first entry | the user, in their own words (question 2 of the full path, or `aipex config set`); the AI may propose it only when the user asks for it |

Rules:
- The router still routes no coordinator in either mode (principle 7); the mode only says which models a coordinator may be opened on, and which accounts get the F2 reserve (§5.2).
- `multimodel` with an empty or unknown `harnesses` list falls back to `strongest` with warning `LEADERSHIP_EMPTY` (016 §3.6); it never blocks a session.
- User and session layers only; a workspace value is ignored (`WORKSPACE_LOOSENS`, 012 §1.1).
- A Cortex is a worker, so the router sizes it; coordinators stay unrouted and `strongest` by default. `multimodel` makes `CROSS_PROVIDER` look for a third provider ([Spec 023](023-cortex.md) §3.4, `CX6`).

## 5. Contract level: F2 brakes and mix

Slice 7. Changes the inputs and adds steps between 3.5 step 9 and the order; everything in section 3 stays.

### 5.1 Inputs

| Input | Content |
|---|---|
| `limits` | 017 records; `band(record, policy.brakes)` is the only reading of them (shared with `aipex limits`, 017 §3.7) |
| `ledgerSummary` (`aipex/ledger-summary/1`, new sixth input) | per (harness, bucket) share of the `mix.window` by `mix.measure`; per harness spend in the `caps.spend` windows, summed from `outcome` lines (3.9, recorded from F2 by `aipex route outcome`). Built by the shell from the ledger, pure for `route`; carries `LEDGER_BLIND_SPOT` (work outside this workspace is not seen) |
| task | `parallelLive` (live workers the coordinator owns, plus live Cortex except each coordinator's first, `CX14`), `browser`, `coordinator` harness |

### 5.2 Rules

AIPEx decelerates near a ceiling and never stops on its own (owner decision 2026-11-25). No automatic brake refuses work: each one only shapes it (fewer fronts, a cheaper class, another harness first). Only the owner's explicit orders stop: `policy.pause`, `overrides.freeze`, `policy.harnesses.disabled` and `caps.spend`. A provider-side block cannot be overridden on that account; the router uses another one, or answers wait (exit 11) until the earliest `resetAt`.

| Signal | Effect | Code |
|---|---|---|
| `policy.pause: true` (user layer only, set and lifted by the owner, 012 §4.3; the commands are `aipex pause` and `aipex resume`, 012 §2.3) | exit 14 before any candidate is built; it wins over every wait (a blocked account, a front ceiling), because a wait tells the coordinator to requeue and resume at reset, which would undo the owner's stop. The 11-over-14 order below is only between a wait and a spend cap | `OWNER_PAUSE` |
| band `blocked` (017 §3.7 rule 1: `blocked: true` or a reported window at 100 percent) | candidate removed: the provider has nothing left there; when nothing else is left, exit 11 wait with `brake.until` the earliest `resetAt` | `BLOCKED` |
| band `minimum` (formerly `stop`) | candidate kept and ordered after every `clear` and `limit` one; among `minimum` candidates the one with the most `remainingUnits` comes first, so with every account tight the least-tight one runs; when `parallelLive >= maxFronts` of the `minimum` brake (default and floor 1) the account is removed and the unit waits for a front; otherwise it runs at the minimum shape: class one step down at step 1 of 3.5 (floor `fast`, never below the `standard` silent floor, never on a ladder pair, and only when the harness has a rung of that class), the decision's `decelerate` filled | `DECELERATE`, `DECELERATE_CLASS`, `DECELERATE_FRONTS` |
| band `limit` or `unknown` (017: unknown acts as limit) | candidate ordered after any `clear` candidate; when `parallelLive >= maxFronts` of that brake (floor 1), removed: the unit waits for a front | `BRAKE_LIMIT` |
| an account with a window at pace `over` | for kinds without `silent`/`startsStrong`, that account's candidates take the class one step down (floor `fast`) at step 1 of 3.5; other accounts keep the class | `PACE_DOWNSHIFT` |
| `stale` record | one band tighter (017 `band` rule 3); `quota` shows age | `STALE` |
| account where the coordinator runs (`--coordinator`, else `policy.leadership.harness`; with `policy.leadership.mode: multimodel`, every entry of `policy.leadership.harnesses`, §4.4) | used for workers only while its band is `clear`, so workers never starve the coordinator; it never removes the last remaining candidate: that candidate stays and the decision adds warning `LEADER_RESERVE_LAST` | `LEADER_RESERVE`, `LEADER_RESERVE_LAST` |
| bucket share > target + tolerance (`policy.mix.<harness>`) | candidate ordered last; if it is still the pick, approval at least `ask` (levels 0-2) or `notify` (level 3) | `MIX_OVER` |
| pool account without `mix` | every bucket but the cheapest needs `ask` | `POOL_NO_MIX` |
| `parallelLive >= caps.parallel.max` (or `withBrowser`) | exit 11 wait: the live fronts keep working and the unit opens when one ends | `CAP_PARALLEL` |
| `caps.spend.<harness>` reached | harness removed; exit 14 when it removed every remaining candidate. A spend cap is the owner's order: its default is empty, only the owner writes one, and it guards money that is gone once spent, unlike plan quota, which resets and is wasted when unused | `CAP_SPEND` |
| subscription top floor | `notify` only with band `clear` and pace not `over` (3.7) | |

With `--consult` ([Spec 023](023-cortex.md) §3.3, §3.4): the caller's first live Cortex is exempt from `LEADER_RESERVE` and from `CAP_PARALLEL`; a `limit` brake's `maxFronts` counts the tree's live Cortex beyond each coordinator's first instead of `parallelLive`; in away mode an effort above `--coordinator-effort` is capped with `CORTEX_EFFORT_CAPPED`.

With no candidate left after F2, the exit is 11 wait when any removal was `CAP_PARALLEL`, `BLOCKED`, `DECELERATE_FRONTS` or `BRAKE_LIMIT` (`brake.code` the first of those, in that order), else 14 when one was `CAP_SPEND`. A `maxFronts` of 0 at any layer reads as 1: a brake never closes the last front (owner decision 2026-11-25).

Band ordering is a new first key of the total order in 3.5 (`clear` before `limit` before `minimum`). The decision fills `quota` (per considered account: origin, freshness, confidence, band, binding window, remaining percent and remaining capacity units) and `brake` (the brake that fired). Billing never changes the band (017).

## 6. Contract level: F3 escalation and QA on another model

Slice 8. Adds task fields `attempt`, `lastFailure`, `previous` (the shell reads `--prev <id>` from the ledger), and reads the `outcome` lines that `aipex route outcome --id <id> --result ok|retry|failed [--qa pass|reject] [--tokens n] [--minutes n] [--cost x]` records since F2 (5.1).

### 6.1 Ladder

The ladder of a harness is its (rung, effort) pairs, ascending by class, then `capability`, then effort. A step is the next pair. Start: the pick of section 3 (`startsStrong` already starts high).

| `lastFailure` | Effect |
|---|---|
| `qa-reject`, `self-report-stuck` | one step up |
| `attempt >= afterFailures + 1` without a named event | one step up |
| `tests-red-after-fix` | one step up and the unit becomes `silent` |
| `wrong-scope` | no step; reason `REWRITE_BRIEF` (the brief is the defect) |
| `rate-limited` | same step on another harness; never up |
| retry of `mechanical` or `sweep` with a corrected brief | back to the kind's floor |

- With `escalation.preferCrossHarness`, before stepping inside the same harness, a preferred harness whose next-step candidate has band `clear` is taken (`CROSS_HARNESS_STEP`).
- A step into a gated rung passes the gate; a step never skips `ask` or `approver`.
- After `escalation.maxStepsUp` steps above the floor: exit 10 with `ESCALATION_EXHAUSTED`, the proposed `next`, and the method's rule (two attempts, then deliver as is and the owner decides, `aipex/skills/dispatch/SKILL.md:69-72`).
- The decision fills `next` (the following step, or `null`).

### 6.2 QA on a different model

- `qa` and `review` remove every rung whose `model` or `family` equals the author's (3.5 step 6). `qa.differentModel` cannot be `false` (016 `QA_SAME_MODEL`).
- `qa.preferDifferentHarness` orders the author's harness last.
- A writing decision whose kind requires QA under `qa.depth` fills `qa.suggested` with the `qa` route computed for its own model as author.
- No different-model candidate: exit 13 `QA_NO_OTHER_MODEL`, never a same-model QA.
- QA runs the suites itself; `outcome --qa reject` feeds 6.1.

## 7. F4 learning: deferred

Deferred until real data exists. `outcome` lines (recorded since F2) are the data. Before any learned floor, a later amendment to this spec must set thresholds from measured outcomes, per kind and class, on at least a few weeks of real use. Until then `route` ignores `policy.learning` except to copy it into `--why`; nothing is learned, proposed or applied. When it lands: learned floors are router state, proposals go through the 012 approval flow, and no layer is rewritten by the router (016 §3.2).

## 8. Limits

- `route` is pure: no `fs`, `child_process`, `process.env`, `Date.now()` or network import (static check). Target under 20 ms for 200 rungs and 20 accounts, measured, not promised.
- Out of scope here: `catalog refresh` (012 §6.3), `doctor` findings (012 §8), `sync-upstream` (015 §3.6), generation of role agents per class and effort.
- Adds zero characters to SessionStart (014). The dispatch skill text that points to `route` stays within the 014 caps.
- Ledger line at most 2 KB; the ledger is never read inside `route`.
- No telemetry. Decisions and ledger never leave the machine.

## 9. Acceptance criteria

F1
- A1. No exit-0 decision has a `null` model; a needed rung with `model: null` exits 13 `CATALOG_GAP`.
- A1b. (A13) The shipped catalog has a non-null model on every `codex` and `gemini` row, each marked `verified: false`; `cursor`, `copilot`, `kimi` stay null. With only `codex` (or only `gemini`) answered, `route --kind docs` exits 0. `CATALOG_GAP` is `info` when no enabled harness behind it has a model argument, `warn` otherwise; `init` and `status` end with the catalog `Next:` line (edit the user catalog, then `aipex catalog validate`) in the warn case only. The severity is per gap but decided by one rule: `warn` when any enabled harness has a model argument (a user row of that class can fill it), whatever the class. For `info` the route 13 message says the harness takes no model argument (`CATALOG_GAP_NOARG`).
- A2. Every kind of 3.3 returns its class and effort under `balanced` with a single-account fixture.
- A3. `frugal` lowers `docs` and never lowers `hard-bug`, `design` or `spec-impl --signals silent`.
- A4. Each classification row of 3.3 is reached by one signal set and named in `matchedRule`.
- A5. `--kind lead` exits 2 `LEADERSHIP_NOT_ROUTED`.
- A6. With the dated fixture, the cheaper of `h-b-strong-1` and `h-b-strong-2` swaps between 2026-11-30 and 2026-12-01 from the same catalog file; no file holds an order.
- A7. A rung in `gates.human` exits 10 at levels 0 to 3; `gates.reason` without `--reason` exits 10 with `reasonRequired`, and with a 15-character reason exits 0 and the reason is in the ledger.
- A8. Same inputs produce the byte-identical decision (minus `id`); the ledger line carries the effective `fingerprint` and changes when any routing-relevant value changes.
- A9. `route` runs with `fs`, `process.env` and the clock stubbed to throw (016 A2); no CLI flag accepts a path to configuration, accounts, catalog or limits.
- A10. The guard refuses a subagent dispatch with no role agent and no model, and a shell launch of a catalog harness without its model flag; it allows both with an explicit model.
- A11. The code contains no model name (grep over `aipex/scripts/`, catalog files excluded).
- A12. A route preference toward a cheaper, equally gated candidate is `followed`; toward a costlier or gated one it is `ignored` (016 A10).

F1b
- A13. With every account `unknown`, `route` exits 12 with the question; with one known and one `unknown` account, the known one is picked and the other is in `skipped[]` with `BILLING_UNKNOWN`.
- A14. No code path sets `billing` from harness name, plan label, environment, key shape or detected file (static search plus fixture).
- A15. The same `frontier` rung is `ask` on `subscription` (F1, no band) and `approver` on `api-company` with an approver label under `moderate`; under `liberal` on `api-company` it stays `approver` and permissiveness stays 1.
- A16. A `free` account never receives `reasoning`, `frontier` or a `silent` kind; a `local` account never receives a `silent` kind.
- A17. For each level, a higher level never yields a heavier approval than a lower one (property over class × billing × level).
- A18. Changing an account to a costlier billing kind never lightens any approval (property).
- A19. The quick path asks exactly one question per detected account (billing, with the plan for a subscription) and stores `moderate`; each of the ten full-path answers changes exactly the keys of 4.2.
- A20. After onboarding, the workspace directory holds no billing, account, label or approver (grep); the ledger holds none either.
- A21. `--answers` without a valid approval token writes nothing and exits 5.
- A21b. (038 R2) `init --dry-run` (with or without `--answers`) with no terminal exits 0, issues no token, writes nothing; `init --answers-template` prints a fillable answers file; `init` real with no terminal exits 5.

F2 and F3 (contract level; detailed fixtures in their slices)
- A22. Band `minimum` keeps the account at the minimum shape (one front, class one step down, `decelerate` filled, reason `DECELERATE`); at `limit` with `parallelLive` equal to `maxFronts` the account is removed; all removed by a front or a provider block exits 11 wait with `brake` (owner decision 2026-11-25).
- A23. A bucket at 22 percent with target 15 and tolerance 5 moves the pick to another candidate, or asks at level 2 when none exists.
- A24. The coordinator's account receives workers only while its band is `clear`, unless it is the last remaining candidate: it then stays and the decision carries warning `LEADER_RESERVE_LAST` (a one-account user with band `unknown` still routes instead of exiting 11).
- A25. `qa-reject` steps up once; `wrong-scope` does not step and says `REWRITE_BRIEF`; the step after `maxStepsUp` exits 10 `ESCALATION_EXHAUSTED`.
- A26. A `qa` route never returns the author's model or family; with no other model it exits 13 `QA_NO_OTHER_MODEL`.

F2 never-stop (owner decision 2026-11-25)
- A27. At the band formerly `stop` (now `minimum`) a route with `parallelLive: 0` exits 0 with the class one step down (`DECELERATE_CLASS`), reason `DECELERATE` and `decelerate.maxFronts: 1`; with `parallelLive: 1` it exits 11 wait with `DECELERATE_FRONTS`, never a refusal.
- A28. With every account in `minimum`, the account with the most `remainingUnits` is picked at the minimum shape; with one `clear` account on another harness, that account is picked.
- A29. With every account `blocked`, `route` exits 11 with `brake.code: BLOCKED` and `brake.until` the earliest `resetAt`; with one blocked and one `minimum` account, the `minimum` one runs.
- A30. `policy.pause: true` exits 14 `OWNER_PAUSE`; a freeze or a disabled harness still removes its candidates; a spend cap that removes every candidate exits 14 `CAP_SPEND`. `policy.pause` from the workspace or session layer is refused or ignored (012 §1.1).
- A31. A brake list written with `stopNew` loads as `minimum` with `BRAKE_ACTION_RENAMED` and routes exactly like `minimum`; a `maxFronts: 0` reads as 1.

## 10. Test plan

| Layer | Proof |
|---|---|
| Unit | classification table, class pipeline, profile shifts, effort adjust, cost blend and unit fallback, candidate steps, `LEADER_RESERVE` keeping the last candidate with `LEADER_RESERVE_LAST` (A24), total order, approval resolution, exit priority; pure, injected `now` |
| Property | higher level never asks more; costlier billing never lightens; profile never lowers `silent`/`startsStrong`; QA never on the author's model; no exit-0 decision without a model; determinism over shuffled catalog and account order |
| Golden | `aipex/route-decision/1` per kind × preset × billing kind, and the exit-12 question, in `aipex/tests/fixtures/router/` |
| Catalog | every `catalog validate` id on a crafted file; the dated inversion fixture on both sides of the date |
| Onboarding | answers files: subscription only, company API with approver, team pool, local plus free, mixed, the same harness answered as subscription and as company API in two user homes |
| CLI integration | temp `AIPEX_HOME` and workspace; `route`, `approve`, `catalog validate`; JSON envelope, exits, ledger append, `--dry-run` writes nothing, layout 0 exits 8 |
| Guard | hook fixtures for subagent and shell calls, allowed and refused, en and pt messages |
| Leak | grep: no model name in code; no billing, label or contact in workspace files or ledger |

No network, no real harness, no Agentistics in any test (022 §4).

## 11. Open questions

1. Owner preference or billing order first? Decided by author; owner may override: approval level first, then the owner's `prefer` order, then billing order. The owner's explicit order beats "spend what is paid first", and a gate beats both.
2. When a harness has no rung of the required class, take the nearest class? Decided by author; owner may override: no. Up raises spend silently, down risks a silent failure; the harness is skipped with `NO_RUNG_FOR_CLASS`.
3. Cost blend `(3 × in + out) / 4`. Decided by author; owner may override; revisit with F3 token data.
4. Quoted words approve `ask`; `approver` needs the 012 token. Decided by author; owner may override.
5. Allowances satisfy `ask` but never `approver`. Decided by author; owner may override: the allowance record does not say which approver gave it.
6. Exit priority 13 > 12 > 11 > 14 when no candidate is left (11 wait before 14 owner stop: work that resumes by itself is never reported as stopped, owner decision 2026-11-25). Decided by author; owner may override.
7. Onboarding writes the user layer only. Decided by author; owner may override.
8. Escalation exhausted is exit 10 (owner decides), not 11. Decided by author; owner may override.
9. A sixth pure input (`ledgerSummary`) from F2 instead of reading the ledger inside `route`. Decided by author; owner may override.
10. No environment bypass for the guard. Decided by author; owner may override.
11. Should the leadership harness be a key at all, when leadership is not routed? Decided by author; owner may override: yes, `policy.leadership.harness`, used only for the F2 reserve, onboarding summary and display.
12. Must leadership always run on the strongest model? Owner decision 2026-11-24: it is the method's default (`policy.leadership.mode: strongest`); the user may choose `multimodel` instead (§4.4). AIPEx never switches the mode on its own.
13. Brakes in percent or in capacity? Owner decision 2026-11-24: in absolute capacity. Each preset sets its margin in `reserveUnits`; percentages are base-plan defaults scaled by `capacityUnits`, and an API account uses its declared spend cap (017 §3.7).

## 12. Changes required elsewhere

The leader applies these in series. Line numbers as of 2026-11-24. Code rows belong in `PHASE2-CODE-CHANGES.md`.

| File:line | Current | Proposed |
|---|---|---|
| `specs/README.md:18` | `\| 010 \| router \| planned, reserved \|` | `\| [010](010-router.md) \| model router \| draft \|` |
| `specs/README.md:35-36` | "Specs 010 and 011 remain reserved" | "Spec 011 remains reserved" |
| `specs/016-effective-config.md:55` | "preset's table (owned by 010)" | "preset's table (Spec 010 §3.6)" |
| `specs/016-effective-config.md` §3.2 object and field table (`:79-86`, `:122`) | no leadership key | add `"leadership": { "harness": "h-a" }` under `policy`; row "`policy.leadership.harness` · a harness id; display, onboarding and the 010 F2 reserve; never routes a coordinator"; vocabulary row cites "Spec 010 §3.3" |
| `specs/016-effective-config.md` §7 Q5 | "floors … in 010, as code constants" | append "(Spec 010 §3.7)" |
| `specs/012-config-management.md:35` (§1.1) | profile, permissiveness, … row | add `policy.leadership.harness` to the row; workspace may not set it (row note: "user and session only") |
| `specs/012-config-management.md:134` | "10, 12 and 13 are reserved for the router (010)" | "Router exits (Spec 010 §3.8): 10 needs approval or a written reason; 12 billing question; 13 catalog gap or no candidate; 11 is shared." |
| `specs/012-config-management.md:226` (§6.1 sections) | `harnesses, accounts, …` | add `leadership`; append "The quick and full paths and their questions are Spec 010 §4.2." |
| `specs/012-config-management.md:262-263` (§7.1) | `catalog.json`, `plans.json` rows | add "schema owned by Spec 010 §3.4 / §4.1" |
| `specs/012-config-management.md` §8 | no catalog gap finding | add `CATALOG_GAP` (warn): a class used by a kind has no rung with a model in any enabled harness |
| `specs/017-usage-limits.md:157` | `priceAt` returns the row | append "Cost compares the blend `(3 × in + out) / 4` within one `unit`; different units fall back to `costIndex` (Spec 010 §3.4)." |
| `specs/017-usage-limits.md:162` | "(router spec)" | "(Spec 010 §3.5: billing order across accounts, price only inside one account)" |
| `specs/020-harness-contract.md` after §3.2.1 (`:63-66`) | none | new §3.2.2 "Launch template (for Spec 010)": each adapter declares `launch.command`, the model argument, `effort.how` (`arg`, `suffix`, `frontmatter`, `none`) and whether it has a pre-tool hook for the 010 guard; the shipped catalog copies these |
| `specs/022-verification-release.md:68-69` | owner "010 (reserved)" | "[010](010-router.md): slice 5 F1, 6 F1b, 7 F2" and "[010](010-router.md) §6: slice 8 F3" |
| `specs/PHASE2-CODE-CHANGES.md:39` | one router row | rows: new `aipex/scripts/lib/route-core.mjs` (pure `route`, classify, approval, cost) and `aipex route`, `route approve`, ledger (slice 5); `aipex catalog show\|validate` and shipped catalog data (5); guard hook in `aipex/hooks/hooks.json:2-15` plus the 020 degradation line (5); `aipex init` quick/full, `--answers`, `account add`, exit 12 (6); `ledgerSummary`, brakes, mix, caps, `route outcome` (7); ladder, `qa.suggested` (8); `aipex/tests/router.test.mjs`, `aipex/tests/fixtures/router/` (5-8) |
| `aipex/skills/dispatch/SKILL.md:11-25` (document deferred until slice 5 ships, consolidator decision 8) | role table is the only choice | first line of §1: "Before any dispatch run `aipex route --kind <k>` and use only its JSON: 0 dispatch with `launch`; 10 ask in one line, then `route approve`; 11 open nothing new; 12 ask the billing question; 13 fix the catalog, never the harness default." Keep the role table as the Claude launch target |
| `aipex/method/dispatch.md:13-22` (same deferral) | class table by hand | pointer: "With the router installed the class comes from `aipex route` (Spec 010); this table is the reasoning behind it." |
| design note ROTEADOR-MODELOS.md (outside this repo), §1-§12 | generic router design | mark the generic sections superseded by Spec 010; keep only the machine-specific notes |

Left out (ponytail): F4 thresholds, `catalog refresh` and `sync-upstream` details (owned by 012 and 015), per-account switching inside one harness at launch time (020 adapter detail), and generation of role agents per class and effort.
