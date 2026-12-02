# Spec 016: Effective configuration contract

Status: implemented (the project-preferences block is filled from spec 013); audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: the typed, in-memory object that Spec 012 builds from its layers and that the router ([Spec 010](010-router.md)) receives as a pure input. Resolves review findings C2 (two owners for policy and accounts) and C3 (Spec 013 attributes model choice to configuration). No code in this spec.
Related: [012](012-config-management.md) owns storage, layers, journal and approval; [013](013-project-adjustments.md) owns project adjustments; 015 owns every path; 017 owns the usage-limits record; 010 owns the route algorithm and the catalog schema.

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

The router design keeps its own `policy.json` and `accounts.json`, in its own folder and format, while Spec 012 already defines layers, files, journal and approval for the same keys (`Spec 012 §1, §1.1, §7.1`). Spec 013 says configuration governs model choice (`Spec 013 header, §3.5`), while the router design makes `route` choose class, effort, harness and rung. Two writers for one decision means a gate can be set in one file and missed by the reader of the other, silently.

Today no loader exists. The code reads only two loose files: the user `config.json` (`aipex/scripts/lib/common-workspace.mjs:38-50`) and the workspace `config.json` for `pairs` (`aipex/scripts/lib/pair-core.mjs:9-11`).

## 2. Principles

1. One builder, one reader shape. Only the Spec 012 loader reads configuration files. Everything else, the router included, receives the object defined here.
2. Configuration states what is allowed and preferred; the router decides. No layer, override or adjustment names "the model to use".
3. Fail closed. An object that cannot be built whole is not built; a half-merged policy could drop a gate without anyone seeing it.
4. Billing is a human answer. The loader never derives, defaults or upgrades `billing`; missing means `unknown` (D7).
5. Every value carries its source, so any routing reason can say which layer and file decided it.
6. Paths come from Spec 015. This spec names no directory.

### 2.1 Owners

| Concern | Owner |
|---|---|
| Directory tree, file names, migration of old locations | 015 |
| Layers, merge, tighten-only, journal, approval tokens, temporary overrides, file schemas | 012 |
| Shape, versioning and validation of the effective object; what the router may do with it | 016 (this spec) |
| Adjustment records and their CLI | 013 |
| Remaining quota per harness and account | 017 |
| Catalog schema, ledger, route algorithm, billing floors, presets table | 010 |

## 3. Contract

### 3.1 Builder

`loadEffectiveConfig({ workspace, env, now, lang }) → { ok, effective, errors[], warnings[] }`, exported by the Spec 012 library. Pure apart from reading the layer files that 015 locates. `now` is injected (`AIPEX_NOW` in tests). The same object is the `data` of `aipex config show --effective --json` inside the 012 envelope (`Spec 012 §2.1`), so humans, agents and the router see one shape.

Build order:

| Step | What happens |
|---|---|
| 1 | Read user, workspace and session layers (env `AIPEX_*`, active overrides for this workspace id). Each file is validated against its 012 schema; older versions migrate in memory (012 §7.3). Each layer is normalized on its own: a scalar `permissiveness` becomes the per-billing map and each brake's `atPct` becomes `reserveUnits`, so step 4 compares like with like |
| 2 | Resolve `policy.preset` alone across layers (default `moderate`, D7), with workspace tighten-only (`conservative` is tighter than `moderate`, which is tighter than `liberal`) |
| 3 | Build the default layer from that preset's table (Spec 010 §3.6) |
| 4 | Merge `default < user < workspace < session` with 012 §1.2 and §1.3: objects by key, scalars replace, `union` arrays union, `null` falls through, `policy.brakes` merged by `(window, action)`, looser workspace risk values ignored with `WORKSPACE_LOOSENS`. The workspace tighten-only floor also binds session values without a human yes (env, flags): they never loosen it (012 §5) |
| 5 | Ignore expired overrides in memory (lazy, with `now`; the file is pruned and the `expiry` journal entry written by the next 012 write command, never here) and drop any raising override without `approvedBy: human` (`OVERRIDE_UNAPPROVED`) |
| 6 | Parse gate refs |
| 7 | Attach project preferences from the 013 parser (§3.4) |
| 8 | Run the cross-checks of §3.6, compute `fingerprint`, deep-freeze, return |

The object is never written to disk and never cached between calls: each call rebuilds it, which is what makes lazy expiry correct.

### 3.2 Object

Schema id `aipex/effective/1`. Keys use the same dotted names as `aipex config get`.

```json
{
  "schema": "aipex/effective/1",
  "builtAt": "2026-11-24T10:00:00Z",
  "fingerprint": "sha256:…",
  "workspaceId": "ws-7f2c",
  "preset": "moderate",
  "policy": {
    "profile": "balanced",
    "permissiveness": { "subscription": 2, "api-personal": 1, "api-company": 1, "free": 2, "local": 2 },
    "kinds": { "docs": { "class": "standard", "effort": "medium" } },
    "harnesses": { "prefer": { "bulk": ["h-b", "h-a"], "heavy": ["h-a"], "qa": ["h-c", "h-a"] }, "disabled": [] },
    "gates": { "human": ["*:frontier"], "reason": ["h-b:strong"], "notify": ["h-b:strong"] },
    "neverUse": [],
    "mix": { "h-b": { "targets": { "light": 70, "mid": 15, "strong": 10, "top": 5 }, "tolerance": 5, "window": "month", "measure": "cost" } },
    "caps": { "parallel": { "max": 3, "withBrowser": 2 }, "spend": { "h-a": { "dayPct": 20 } } },
    "pause": false,
    "brakes": [ { "window": "5h", "reserveUnits": 0.30, "action": "limit", "maxFronts": 2 }, { "window": "5h", "reserveUnits": 0.15, "action": "minimum", "maxFronts": 1 } ],
    "escalation": { "afterFailures": 2, "maxStepsUp": 2, "preferCrossHarness": true },
    "qa": { "differentModel": true, "preferDifferentHarness": true, "depth": "risk" },
    "learning": { "enabled": true, "window": "14d", "apply": "propose" },
    "leadership": { "mode": "strongest", "harness": "h-a", "harnesses": [] }
  },
  "cortex": { "approval": "ask-first", "caps": { "perLeader": 1, "perManager": 8, "perDayTokens": 1200000 }, "budget": { "tokens": 300000, "cost": null } },
  "limits": { "sources": ["agentistics", "cli", "manual", "ledger"], "ttlMinutes": { "agentistics": 15, "cli": 15, "manual": 60 }, "paceTolerancePct": 10 },
  "agentistics": { "mode": "auto" },
  "hints": { "agentistics": true, "periodDays": 7 },
  "reports": { "enabled": true },
  "accounts": [
    { "id": "sha256:…", "harness": "h-a", "label": "personal plan", "billing": "subscription", "plan": "plan-m",
      "capacity": { "units": 5, "source": "plan" }, "pool": false,
      "windows": ["5h", "week"], "hardLimit": null, "approver": "flagship", "answeredAt": "2026-11-20", "answeredBy": "human" },
    { "id": "sha256:…", "harness": "h-b", "label": "team credits", "billing": "api-company", "plan": null,
      "capacity": { "units": 1, "source": "none" }, "pool": true,
      "windows": [], "hardLimit": { "per": "month", "amount": null, "currency": null }, "approver": "flagship", "answeredAt": "2026-11-20", "answeredBy": "human" }
  ],
  "approvals": {
    "approvers": { "flagship": "self", "overBudget": { "label": "budget owner" }, "newModel": "self" },
    "allowances": [ { "id": "ov-5", "target": "h-a:frontier", "kinds": ["design"], "expiresAt": "2026-11-24T12:00:00Z" } ]
  },
  "overrides": {
    "active": [ { "id": "ov-3", "keys": ["policy.profile"], "expiresAt": "2026-11-27T18:00:00Z", "raises": false } ],
    "freeze": { "rungs": [], "classes": ["frontier"], "harnesses": [] }
  },
  "preferences": [
    { "id": "adj-4", "source": "local", "rule": "Prefer h-c for reviews in this project.", "route": { "preferHarness": ["h-c"], "kinds": ["review", "qa"] } }
  ],
  "provenance": {
    "policy.profile": { "layer": "session", "overrideId": "ov-3", "overrode": [ { "layer": "user", "value": "balanced" } ] },
    "policy.caps.parallel.max": { "layer": "workspace", "file": "<015 workspace policy>", "line": 12, "ignored": [] }
  },
  "warnings": [ { "id": "BILLING_UNKNOWN", "key": "accounts[2].billing" } ]
}
```

| Field | Type and rule |
|---|---|
| `fingerprint` | sha256 of the canonical JSON without `builtAt`, `provenance`, `warnings`. Same inputs give the same value |
| `preset` | `conservative`, `moderate`, `liberal`. Kept for display; every value it implies is already resolved in `policy` |
| `policy.*` | the 012 `policy` schema after merge; vocabulary (class, effort, kinds, brakes) is Spec 010 §3.3's |
| `policy.leadership.harness` | a harness id; display, onboarding and the Spec 010 F2 reserve; never routes a coordinator |
| `policy.leadership.mode`, `policy.leadership.harnesses` | `strongest` (default) or `multimodel`; ordered list of harness or rung ids, read only in `multimodel`. User and session layers only. `multimodel` with an empty or unknown list resolves to `strongest` with warning `LEADERSHIP_EMPTY`. Spec 010 §4.4 (owner decision 2026-11-24) |
| `policy.permissiveness` | always the per-billing map, values 0 to 3. Billing floors are not applied here; the router applies them (010) |
| gate refs | `<harness or *>:<class or bucket>` or a rung id. Bad syntax is an error; a target missing from the catalog is a warning |
| `policy.learning.apply` | `propose` or `apply-notify`. Learned floors are router state (010), never written into a layer |
| `policy.brakes` | Spec 017 §3.7 shape and defaults; `window` is a window id, `binding` or `any`; each brake has `reserveUnits` (capacity margin in base-plan units) or `atPct` (base-plan percentage, converted to `reserveUnits` at load), never both (owner decision 2026-11-24) |
| `cortex` | `approval` (`ask-first` or `leader-choice`), `caps.perLeader`, `caps.perManager`, `caps.perDayTokens`, `budget.tokens`, `budget.cost`; defaults by preset, layers and bounds in [Spec 023](023-cortex.md) §3.3, §3.7, §4 and Spec 012 §1.1. `budget.cost` is user only |
| `limits` | `sources`, `ttlMinutes`, `paceTolerancePct` of Spec 017 §3.7, merged with the tighten rules of 012 §1.2; read by `selectLimit` and `band`. Decided by consolidator; owner may override |
| `agentistics.mode` | `auto`, `on`, `off`; default `auto`. Spec 019 §3.1 reads it from here. Tighten-only: a workspace may only set `off` (012 §1.2) |
| no `nay` keys | Nay has no switch: she is present exactly when the Agentistics adapter is active, and each manager she opens needs the user's yes at that moment (Spec 019 §3.1, §3.5; owner decision 2026-11-24) |
| `reports.enabled` | boolean default `true`; any layer. Only turns drafting on or off ([Spec 034](034-problem-reports.md) R6); nothing is ever sent without the owner's yes |
| `hints.agentistics`, `hints.periodDays` | boolean default `true`; integer `7..365` default `7` (owner decision 2026-11-24). User layer only, so a workspace value is ignored with `WORKSPACE_LOOSENS`. Read by Spec 019 §3.6 |
| `accounts[].billing` | `subscription`, `api-personal`, `api-company`, `free`, `local`, `unknown` |
| `accounts[].plan`, `accounts[].capacity` | `plan`: an offer id of the plan catalog or `null`, a human fact like `billing`. `capacity`: resolved by the loader, `{ units, source }`: the plan's `capacityUnits` (`source: plan`), `1` for a declared spend cap or prepaid balance (`spendCap`, `credit`), else `1` with `source: none` and warning `CAPACITY_UNKNOWN` on a subscription. Never set from a usage source, plan label or env var. Read by Spec 017 §3.7 (owner decision 2026-11-24) |
| `accounts[].pool` | `true` only with `api-company` |
| `accounts[].answeredBy` | must be `human`; anything else downgrades the account to `unknown` with `BILLING_NOT_HUMAN` |
| `accounts[].approver` | a key of `approvals.approvers`, never a contact |
| `approvals.approvers.*` | `"self"` or `{ "label" }`. Contacts stay in the user file and never enter the object |
| `approvals.allowances` | 012 allowance overrides that carry a human approval; pre-approval for one target, scope and time. Per-decision approvals (`route approve`) are 010 ledger, not configuration |
| `overrides.freeze` | the union of active freeze overrides (012 §5) |
| `preferences` | §3.4 |
| `provenance` | one entry per key that differs from the default layer: `layer`, `file` (display form from 015), `line` (when known, else `null`), `env`, `overrideId`, `overrode[]`, `ignored[]` |
| `warnings` | ids from §3.6; no `errors` field, because an object with errors is not returned |

Absent on purpose: secrets, contacts, commands (`limits.cli.<harness>.command`, `liveSessionsCommand`), language and editor settings, manual caps (`limits.manualCaps`, a personal fact the 017 adapters read through the same 012 library), catalog and plan facts (010 schema, delivered by the 012 library as a separate frozen input).

### 3.3 Accounts and billing

- The loader copies `billing` exactly as the human answered it. Missing, unparsable or not `answeredBy: human` means `unknown`.
- `unknown` is not a billing kind and is never treated as one, strict or otherwise. The router gives no work to an `unknown` account; when it is the only candidate, the router returns the billing question (010 exit 12, D7).
- No session-layer source (env, override, flag) may set any `accounts.*` key (`LAYER_FORBIDDEN`), matching 012 §1.1.
- Account `id` is `sha256(harness + ":" + identifier)`, where the identifier is the one the harness shows (`default` when it shows none, Spec 010 §4.1); usage sources match accounts by computing the same hash (Spec 017 §3.4). The label is free text chosen by the person.

### 3.4 Project preferences (from Spec 013)

An adjustment may carry an optional machine field `route` with one kind only: `preferHarness` (ordered list) and optional `kinds`. Free-text rules without `route` reach `preferences[]` with `route: null` and have no effect on routing; they are listed so `--why` can show them.

How the router may use a `route` preference:

| Rule | Effect |
|---|---|
| Sideways or down only | a preference may change the pick only among candidates that already passed class, gates, freezes, brakes and caps, and whose estimated cost is at most the cost of the pick without the preference |
| Never crosses a gate | a preferred candidate that needs approval the original pick did not need is skipped |
| Visible | the decision says `followed adj-4` or `ignored adj-4: costlier` |
| Precedence | 013 §3.4: local over team. Two contradicting preferences in the same source are both ignored with `PREF_CONFLICT`; routing is not blocked |
| Anything stronger | "always use X", "never use Y", "use the top model for design" is configuration, handed to `config-chat` and the 012 approval flow (workspace `neverUse` or `harnesses.disabled`, tighten-only; allowances need a human yes) |

### 3.5 Versioning

| Change | Version |
|---|---|
| New optional field, new enum value the router may ignore safely | same `aipex/effective/1`; readers ignore unknown fields |
| Removed field, renamed field, changed meaning, new required field, new billing kind | `aipex/effective/2` |

The router declares the versions it accepts. An unsupported version stops the router with 012 exit 8 and `EFFECTIVE_VERSION`. Layer-file migration stays in 012 §7.3; this object has no migration because it is never stored.

### 3.6 Validation

Errors (no object; caller exits 3, or 8 for version):

| id | When |
|---|---|
| 012 ids (`VAL_ENUM`, `VAL_RANGE`, `LAYER_FORBIDDEN`, `EXEC_FORBIDDEN`, `MIX_SUM`, `UNKNOWN_KEY` as error only inside `accounts`, `SCHEMA_NEWER`) | as in `Spec 012 §7.2`; `LAYER_FORBIDDEN` and `EXEC_FORBIDDEN` for account, approver, command or secret keys in the workspace (012 §1.2); `SCHEMA_NEWER` blocks only the object, the raw layer stays readable by `config show --layer` (012 A38) |
| `EFFECTIVE_VERSION` | the consumer does not accept this schema id |
| `GATE_SYNTAX` | a gate ref that does not parse |
| `POOL_BILLING` | `pool: true` on a billing other than `api-company` |
| `ACCOUNT_DUPLICATE` | two accounts with the same `id` |
| `QA_SAME_MODEL` | `qa.differentModel: false` |
| `OVERRIDE_UNAPPROVED` | a raising override without a human approval record (the override is dropped and the load fails, so the gap is seen) |

Warnings (object returned, ids copied into routing reasons):

| id | When |
|---|---|
| `BILLING_UNKNOWN` | an account is `unknown` |
| `BILLING_NOT_HUMAN` | an account answer did not come from a human; downgraded to `unknown` |
| `CAPACITY_UNKNOWN` | a subscription account without a declared plan, or with a plan that has no `capacityUnits`; its brakes use one base-plan unit, the strictest reading (Spec 017 §3.7, owner decision 2026-11-24) |
| `WORKSPACE_LOOSENS` | 012 §1.2 |
| `BELOW_BILLING_FLOOR` | reserved, not emitted yet (the router applies the floor at route time); a permissiveness or gate value looser than the billing floor of some account; the floor will win at route time |
| `GATE_TARGET_UNKNOWN` | reserved, not emitted yet; gate ref names nothing in the current catalog |
| `PREF_UNKNOWN_HARNESS` | reserved, not emitted yet (§3.4) |
| `PREF_CONFLICT` | §3.4 |
| `UNKNOWN_KEY` outside `accounts` | preserved under `x-unknown` (012 §7.3) |
| `LEADERSHIP_EMPTY` | `policy.leadership.mode: multimodel` with an empty or unknown `harnesses` list; resolved to `strongest` (Spec 010 §4.4, owner decision 2026-11-24) |

Messages are the 012 catalog, en and pt, never with secret values.

### 3.7 What the router may and may not do

| May | May not |
|---|---|
| Read any field of the object it is given | Open, find or name a configuration, accounts or adjustments file; accept a flag that points at one |
| Compute gates per rung from the account's `billing` and the 010 floors | Treat `unknown` as any billing kind, or loosen below a floor |
| Apply `route` preferences under §3.4 | Use a preference to raise spend, cross a gate, or lift a freeze |
| Record `fingerprint` and the warning ids in its ledger decision line | Write any layer, override, adjustment or journal entry, or change `billing` or `approvers` |
| Show `provenance` in `--why` | Branch on provenance (a value means the same whatever layer it came from) |
| Return "needs approval" with the approver label | Approve anything itself; approvals of config changes stay with 012 §4.3 |
| Hold the object for one decision | Mutate it (it is frozen) or reuse it in a later call |

The router CLI shell may call `loadEffectiveConfig` itself; the decision function receives only the object. Onboarding answers (questionnaire) are written through `aipex config set` to the layer 012 assigns, never by the router into a workspace file.

## 4. Limits

- Built per call; target under 50 ms for the shipped defaults plus three layer files (measured, not promised, until Spec 021 sets a reference machine).
- `preferences` holds at most the 15 active adjustments of 013 §4; only those with `route` affect routing.
- `provenance` lists only keys that differ from the default layer, to keep `--json` output small.
- No network, no subprocess, no command execution while building.

## 5. Acceptance criteria

- A1. With values in default, user, workspace and session, the object holds the session value and `provenance` lists the overridden layers, matching `config get --source`.
- A2. The router decision function has no file-system or environment access (static check of imports plus a test that runs it with I/O modules stubbed to throw).
- A3. No router CLI flag accepts a path to policy, accounts or adjustments (usage test).
- A4. Same layer files and `now` produce the same `fingerprint`; changing any routing-relevant value changes it; changing only a comment line or `builtAt` does not.
- A5. A schema error in any one layer returns `ok: false`, no object, and the 012 error id; the router exits 3 without a decision.
- A6. An account with no answer, or an answer with `answeredBy` other than `human`, is `unknown`; no code path sets `billing` from harness name, plan label, env var or detected file (fixture plus static search).
- A7. `AIPEX_ACCOUNTS_0_BILLING=subscription` is refused with `LAYER_FORBIDDEN`.
- A8. A preset set in the workspace looser than the user's is ignored with `WORKSPACE_LOOSENS`; the stricter one applies and its default values flow into `policy`.
- A9. An override past `expiresAt` is absent at `now + 1 s`; a raising override without human approval fails the load with `OVERRIDE_UNAPPROVED`.
- A10. A `route` preference for a cheaper candidate that passes every gate changes the pick and the reason says `followed`; the same preference toward a costlier or gated candidate leaves the pick and says `ignored`.
- A11. An adjustment text that names a model ("use the top model here") produces no `route` field and is classified by `adjust-chat` as a 012 configuration request.
- A12. An object with schema `aipex/effective/2` makes a router that accepts only `/1` exit 8 with `EFFECTIVE_VERSION`.
- A13. The object contains no secret-shaped string, contact, or command (grep over fixtures).
- A14. Mutating the returned object throws.

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit | preset two-pass resolution, merge rules reused from 012, permissiveness normalization, gate-ref parser, fingerprint canonicalization, version check, every validation id |
| Property | tightening any layer never loosens any effective risk value; adding a `route` preference never raises the estimated cost of a decision; the object is identical whether built for `config show` or for the router |
| Integration | temp user and workspace dirs (`AIPEX_HOME`, `--workspace`), injected clock; `config show --effective --json` equals the object handed to a router double |
| Contract | golden `aipex/effective/1` JSON for the three presets and for a fixture with one account of each billing kind; a JSON Schema for the object shipped with the 012 schemas |
| Security | env and override attempts on `accounts.*`, commands in workspace files, secret-shaped values; none reach the object |

No network in any test.

## 7. Open questions

1. Should the catalog be inside the effective object? Decided by author; owner may override: no. Catalog is a fact with its own refresh and review (012 §6.3) and its schema belongs to 010; it is delivered by the same 012 library as a separate frozen input.
2. Should a `route` preference be allowed to raise spend with a human yes? Decided by author; owner may override: no. That is a configuration allowance (012 §5), which already has expiry and approval; one mechanism per decision.
3. Should contradicting preferences block routing, as contradicting 013 rules block an action? Decided by author; owner may override: no. A soft preference is dropped with `PREF_CONFLICT`; blocking dispatch on a tie-break costs more than it protects.
4. Exit-code collision: the router design uses 3 for a catalog gap, 012 uses 3 for validation. Decided by author; owner may override: 3 stays validation everywhere; 010 should use 13 for a catalog gap.
5. Where do billing floors live? Decided by author; owner may override: in 010, as code constants applied per rung at route time (Spec 010 §3.7). The loader only warns (`BELOW_BILLING_FLOOR`), so a person sees early that a setting will not apply.

## 8. Changes required elsewhere

Consolidated on 2026-11-24: document rows below are applied; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md), which also lists the conflicts decided by the consolidator.

The leader applies these in series. Line numbers refer to the files as of 2026-11-24.

| File:line | Current | Proposed text |
|---|---|---|
| `Spec 013 header` | "configuration keys, spending, model choice and permissiveness remain governed by Spec 012" | "This is not configuration management. Configuration keys, spending, caps and permissiveness are governed by Spec 012. Model choice belongs to the router (Spec 010), which uses the effective policy and approvals of Spec 012 through the object of Spec 016. An adjustment may only propose a project preference." |
| `Spec 013 §3.5` | "changes a config key, spending, model, cap, or permissiveness → route to Spec 012 and its approval flow" | "changes a config key, spending, cap, or permissiveness, or demands a model ("always use X") → route to Spec 012 and its approval flow. A soft harness preference may be saved with a `route` field (Spec 016 §3.4); it never chooses a model" |
| `Spec 013 §3.1` | record fields end at `until` | add: "Optional `route: preferHarness=<h>[,<h>] [kinds=<k>[,<k>]]`, parsed into Spec 016 `preferences[].route`; never injected into a session" |
| `Spec 012 header` (Related line) and `:5` | names user and workspace dirs inline | "Paths: see Spec 015, the single source of the tree. Effective object: Spec 016." |
| `Spec 012 §0` | "Unknown stays `unknown` (treated as strictest) until a human sets it." | "Unknown stays `unknown` until a human sets it. `unknown` is never treated as any billing kind: such an account receives no routed work, and the router asks the billing question (Spec 016 §3.3)." |
| `Spec 012 §1` | inline file lists under `~/.aipex/` and `<workspace>/.aipex/` | "user: user directory of Spec 015" / "workspace: project directory of Spec 015"; keep the file names in §7.1 only |
| `Spec 012 §3, §5, §8` | literal `~/.aipex/state/...` and `<workspace>/.aipex/...` paths | replace with the Spec 015 names for journal, snapshots, overrides and limits (limits owned by Spec 017) |
| `Spec 012 §1.1` | permissiveness as a scalar | add row note: "`policy.permissiveness` may be a scalar or a per-billing map; the effective object always holds the map (Spec 016)" |
| `Spec 012 §1.2` (tighten-only table) | no `preset` row; permissiveness scalar only | add "`policy.preset` → `conservative` over `moderate` over `liberal`" and "`policy.permissiveness` → lower number, compared per billing kind" |
| `Spec 012 §1.4` (§1.4) | display only | append: "`--effective --json` returns the Spec 016 object as `data`; the router receives the same object and never reads these files." |
| `Spec 012 §4.2` | `accounts[id].billing=api` | "`accounts[id].billing=api-personal` or `api-company`, whichever the human says; if they did not say, ask" |
| `Spec 012 §2.2` (exit codes) | no router codes | add: "10, 12 and 13 are reserved for the router (Spec 010); 11 is shared." |
| `Spec 012 §7.2` (`BILLING_UNKNOWN`) | "treated as pay per use (strictest)" | en: "I do not know how `<account>` is paid, so I will not send it work. Tell me how you pay." pt: "Não sei como `<account>` é cobrada, então não mando trabalho para ela. Diga como você paga." |
| `Spec 012 §7.1` (§7.1) | no output schema | add row "`effective` (output only, never stored) · built by the loader · `aipex/effective/1` (Spec 016)" |

Note on C1 in 012: the review cites `Spec 012 §1` as mixing the AIPe and AIPEx user folders. The current file names only `~/.aipex/` and `<workspace>/.aipex/` (checked by search); the remaining fix is the rows above that defer the tree to Spec 015.

Constraints for Spec 010 when it is written: take the effective object, not files (§3.7); 13 for a catalog gap; questionnaire answers go through `aipex config set` to the 012 owning layer, not into a workspace policy file; record `fingerprint` in each decision line.
