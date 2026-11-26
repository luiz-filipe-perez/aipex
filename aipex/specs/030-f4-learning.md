# Spec 030: F4 learning, learned floors and Cortex band revision from the ledger

Status: draft. Scope: `aipex learn`, a read-only analysis of the local router ledger (`outcome`, `decision`, `cortex.*` lines) that (a) proposes learned floors per kind and class and (b) proposes revised Cortex bands and event minimums. It amends [010](010-router.md) §7 (`policy.learning` is ignored today) and closes [023](023-cortex.md) §7 Q3. Nothing leaves the machine. No code in this spec.
Related: [010](010-router.md) §3.3, §3.9, §6.1, §7 (kinds, ledger, ladder, deferred F4), [012](012-config-management.md) §4 (approval flow), [014](014-token-budget.md) (no injected context), [015](015-state-paths-migration.md) §3.1 (state paths), [016](016-effective-config.md) §3.2 (`policy.learning`), [017](017-usage-limits.md) (windows), [023](023-cortex.md) §3.8 (nudge bands), [026](026-sync-upstream.md) (`policy.learning` stays out of upstream proposals), [028](028-net-value-ledger.md) (same opt-in, `minSample` and UTC-day conventions), [029](029-fork-of-aipe.md) §12 (paths become `aipex/scripts/...` in the fork).

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [Open questions](#7-open-questions)
8. [What waits on real data](#8-what-waits-on-real-data)
9. [Changes required elsewhere](#9-changes-required-elsewhere)

## 1. Problem

| Today | Effect |
|---|---|
| 010 §3.3 floors (class and effort per kind) are fixed by the author | A kind that keeps failing at its floor is retried by the 6.1 ladder every time; nothing remembers it |
| `policy.learning` is parsed (016) and ignored by `route` | The key promises behavior it does not have |
| `outcome` lines (`result`, `qa`, `tokens`, `minutes`) have been recorded since F2 and read only by `caps.spend` | The only data that says whether a route worked is unused |
| 023 §3.8 bands (10-30 / 20-50 / 30-70%) and the 3/5 event minimums are guesses | The nudge may over- or under-fire |

## 2. Principles

1. **Learning only raises, v1.** A learned floor can lift a kind one step above its static floor. It never lowers a floor, never skips a gate, never touches `qa.differentModel`, the silent floor, `gates.human`, hard caps or `policy.pause`. Cheaper-than-floor findings are shown as a report, never applied.
2. **The owner's explicit word beats learning.** `policy.kinds.<kind>` (owner override) wins over a learned floor.
3. **Proposals by default.** Same flow as any config change (012 §4): the router never rewrites a layer (016 §3.2).
4. **Opt-in and local.** Off until the owner turns it on; the ledger and the learned file stay in the workspace.
5. **Little data means no opinion.** Below the sample minimums the output is `insufficient sample` with the count, as 028 does. No rate, no arrow.
6. **Deterministic and replayable.** Pure function of (ledger lines, catalog, `now`); same inputs, same proposals.
7. **Decelerate, never stop.** A learned floor changes class or effort; it can add spend but never refuses a dispatch. A cap still wins.

## 3. Contract

### 3.1 Input: what is read

| Source | Fields used | Join |
|---|---|---|
| `decision` (010 §3.9) | `id`, `at`, `kind`, `class`, `effort`, `harness`, `rung`, `model`, `matchedRule` (silent variant), `unit`, `consult` | `outcome.id = decision.id` |
| `outcome` | `result` (`ok`/`retry`/`failed`), `qa` (`pass`/`reject`), `tokens`, `minutes`, `cost`, `estimated` | |
| `cortex.open`, `cortex.close` | `trigger`, `at`, usage | `decision.consult` and `unit` |

An `outcome` with no matching `decision` is dropped and counted (`ORPHAN_OUTCOME`). Lines are read with the 015 safe reader; a malformed line is skipped and counted, never fatal. No prompt text, path, label or billing is in these lines (010 §3.9), so none can reach the output.

### 3.2 Cell, failure and unit of evidence

A **cell** is `(kind, variant, harness family key, class)`, where `variant` is plain or silent, and the family key is the rung `family` (or `model` if none), so a model swap starts a new cell instead of inheriting a stale one. Effort is a secondary dimension, reported but not part of the key in v1 (too sparse).

A routed unit is **failed** when its outcome has `result: failed`, or `result: retry`, or `qa: reject`. Otherwise **passed**. One unit counts once: the final outcome along the `previous` chain (010 §6) decides; earlier attempts count as failures of their own cell, which is exactly the signal wanted.

### 3.3 Learned floor rule (raise only)

For a kind, let the static floor class be `F` (after `policy.kinds` and the silent floor, 010 §3.3). The kind's cell at class `F` gets a **raise** when all hold, inside the window (default 28 days, UTC days):

| Test | Default (provisional, §8) |
|---|---|
| Sample at `F` | `n >= 20` units and at least 5 distinct UTC days |
| Failure rate at `F` | `>= 35%`, and the Wilson 95% lower bound `>= 20%` |
| Evidence the next step works | cell at the class one step up (or the ladder step actually taken) has `n >= 10` and a failure rate at least 15 points lower |
| Not explained by a provider block | units with `rate-limited` or `BLOCKED` reasons are excluded from both cells |

Effect: `learned floor = F + 1 step`, never more (`maxStepsUp` of 6.1 still bounds the ladder above it); never `frontier`; never above the kind's own ceiling in 010. The router applies it as a new pipeline step after `policy.kinds` and the silent floor, before the profile shift, with reason `LEARNED_FLOOR` and the cell counts in `--why`. A kind where `policy.kinds` is set by the owner is skipped (`OWNER_OVERRIDE`).

**Release.** A learned floor lapses when the cell at the raised class has `n >= 20` and the lower class would now pass the tests in the reverse direction on fresh data, or when the floor is 60 days old without being re-confirmed. Lapse is automatic and only removes the raise.

### 3.4 Where it lives

`<ws>/.aipex/router/learned.json` (schema `aipex/learned-floors/1`, git-ignored, 015 §3.1, owner: the shell). Content: per floor `kind`, `variant`, `familyKey`, `fromClass`, `toClass`, `counts` (n, failed, days), `computedAt`, `ledgerRange`, `catalog` hash, `status` (`proposed`, `active`, `lapsed`). Numbers and ids only. Written atomically through the 015 helpers; a write on layout 0 exits 8.

`route` receives it as a seventh pure input `learnedFloors` built by the shell (like `ledgerSummary`, 010 §5.1). Absent file, `enabled: false`, or an unreadable file means no learned floor and `route` behaves exactly as today; `LEARNED_UNREADABLE` is a warning, never an exit.

### 3.5 Command surface

```
aipex learn status [--json]                 what is on, sample sizes, what is proposed/active
aipex learn propose [--window 28d] [--json] compute; write proposed floors; never changes route behavior
aipex learn apply --id <floor> --quote "..."   approve a proposal (012 §4.3 rules)
aipex learn forget [--id <floor>]           lapse one floor or all, and clear learned.json
aipex learn cortex [--json]                 Cortex band report (§3.7), read-only
```

Exits and the JSON envelope follow 012 §2.1 and §2.2. `propose` and `status` are idempotent and read the ledger once. `apply` and `forget` write only `learned.json`.

### 3.6 Modes and opt-in

`policy.learning`: `enabled` (**default `false` in all presets**, change from the 016 example), `window` (`28d`, bounded 14d to 90d), `apply` (`propose` or `apply-notify`).

| State | Behavior |
|---|---|
| `enabled: false` | `route` ignores learning; `aipex learn status` and `learn cortex` still work as reports (read-only, local) |
| `enabled: true`, `apply: propose` | `learn propose` writes `proposed` floors; they take effect only after `learn apply` with a quote; the check-in line says "N learned floors waiting" |
| `enabled: true`, `apply: apply-notify` | `learn propose` activates floors that pass §3.3 and prints one line per activation; `forget` undoes. Bounded by the same rules; no extra power |

`enabled` and `apply` are user-layer keys; a workspace may only keep them or set `enabled: false` (tighten-only, 012 §1.2). Turning learning on is an owner act.

### 3.7 Cortex band revision (closes 023 §7 Q3)

`aipex learn cortex` reads, per workspace, rolling 14-day windows (the 023 §3.8 window) stepped by 7 days over the ledger range, and reports for each: `events`, `consults`, `rate`, and, per trigger, units routed with and without a consult and their failure rates (§3.2).

Proposal rules (all report-only; nothing is auto-applied):

| Item | Rule | Minimum evidence |
|---|---|---|
| Band | propose `[p25, p75]` of the observed `rate` across windows with `events >= 5`, rounded to 5 points, clamped to `[0, 90]%` and to at most 20 points off the preset band per revision | `>= 6` such windows over `>= 6` weeks, `>= 40` events total |
| Event minimums (3 and 5) | propose the smallest `m` such that, in windows with `events >= m`, `rate` has a coefficient of variation `<= 0.5` | same as band |
| Direction check | consults help if units with a consult fail at least 10 points less than comparable units without, each side `n >= 10`; if not, the report says `NO_BENEFIT_SEEN` and proposes no band increase | `n >= 10` per side |

The output is a ready-to-review diff against the preset table of 010 §3.6 and 023 §3.8 (rows and values), never a layer write. Adopting it is a spec amendment by the owner (the bands are preset constants in 016). Below the minimums: `insufficient sample`.

### 3.8 Privacy

- Read and write only the workspace `.aipex/router/` files; no network, no telemetry, no other workspace (cross-workspace learning is out of scope; `LEDGER_BLIND_SPOT` of 010 §5.1 applies and is printed).
- Output holds ids (`decision`, floor), enums, counts, rates, dates and catalog hashes. No `reason` text, `quote`, label, account name, path or prompt. The 2 KB line cap and the 028 hostile-string tests apply to every field echoed.
- `learned.json` and reports are never injected into SessionStart context (014); the check-in line is one short line.
- `sync-upstream` never proposes `policy.learning` or learned floors (026 §Q stays as is).
- The ledger is git-ignored; `prune`-style deletion of old lines is out of scope, and `learn forget` does not touch the ledger.

## 4. Limits

- Learning raises one step, per kind, per family cell. No per-task, per-file or per-person model; no effort learning in v1; no lowering; no cross-harness reallocation (that stays with F2 mix and brakes).
- Needs the shell to have recorded `outcome` lines: units reported without `aipex route outcome` are invisible, so recording discipline is a precondition (the method already requires it for `caps.spend`).
- The ledger sees only this workspace's routed work (`LEDGER_BLIND_SPOT`); work a coordinator does alone is invisible, as in 023 §3.8.
- A small cell can mislead; the thresholds are guards, not proof. Hence proposals by default and the lapse rule.
- No automatic QA-depth or cap change; those remain owner policy.

## 5. Acceptance criteria

- A1. With `enabled: false`, `route` output is byte-identical to today for any ledger (including `--why`, which copies `policy.learning` as before).
- A2. `learn propose` on a ledger with a cell meeting every §3.3 test writes one `proposed` floor; a cell failing any single test writes none.
- A3. Below `n >= 20`, below 5 distinct days, or Wilson bound `< 20%`, status prints `insufficient sample` with the count and proposes nothing.
- A4. A proposed floor changes no route until `learn apply` (propose mode); with `apply-notify` it activates and prints a line.
- A5. An active floor raises the class by exactly one step, adds `LEARNED_FLOOR` to the reasons and cell counts to `--why`, and never exceeds `frontier` or the ladder bound.
- A6. An owner `policy.kinds.<kind>` override suppresses the floor (`OWNER_OVERRIDE`); a gate, cap, `policy.pause` or `QA_NO_OTHER_MODEL` outcome is unchanged by any learned floor.
- A7. Rate-limited and blocked units are excluded; a ledger full of them yields no proposal.
- A8. A model swap (new `family` in the catalog) starts a fresh cell; the old floor is `lapsed` with reason `FAMILY_CHANGED`.
- A9. A floor lapses after 60 days unconfirmed, and by the reverse test of §3.3; `forget` lapses it at once and `route` forgets it immediately.
- A10. An orphan `outcome`, a malformed line and a line over 2 KB are skipped and counted; the command still exits 0.
- A11. Same ledger, catalog and `AIPEX_NOW` give byte-identical proposals (determinism); inputs are not mutated.
- A12. No output field contains `reason`, `quote`, label, path or prompt text; a hostile string in an echoed id is escaped.
- A13. `learn cortex` below §3.7 minimums prints `insufficient sample`; above them it prints the proposed band as a diff and writes nothing to any layer or preset.
- A14. `NO_BENEFIT_SEEN` appears, and no band increase is proposed, when consults do not reduce failures.
- A15. `learned.json` write on layout 0 exits 8; a read-only workspace degrades with a warning, never breaks `route`.
- A16. `enabled` and `apply` cannot be raised by a workspace layer (tighten-only).

## 6. Test plan

- Synthetic ledgers built in tests (no real data): borderline cells at `n = 19/20`, failure rate at 34/35%, Wilson bound at 19/20%, day count 4/5.
- Pure core `scripts/lib/learn-core.mjs` (cells, rates, Wilson, floors, bands) with no fs, env or clock, like 028; the shell `scripts/learn.mjs` reads and writes.
- Property tests: floors never lower a class; never exceed one step; deterministic; order of ledger lines does not change the result.
- Route integration: golden `--why` before and after, `enabled: false` regression (A1), override and gate cases (A6).
- Replay test: a recorded anonymized fixture ledger of a few hundred lines, checked in, to pin proposals across refactors.
- Hostile-string and 2 KB cap tests, as in 028. `win32` path run deferred with the release gates.
- Cortex: windows stepped by 7 days over fixtures with known p25/p75; trigger with and without consult.

## 7. Open questions

All decided by author; owner may override.

1. Raise only, one step, no lowering in v1? Yes: raising adds spend visibly and is undone by `forget`; lowering risks silent failure (010 Q2 reasoning). Show cheaper-possible as a report later.
2. `enabled` default `false`, contrary to the 016 example (`true`)? Yes: learning changes spend, so the owner opts in (as 028's `value.enabled`).
3. Cell key uses `family`, not model id? Yes, so a pure re-pricing does not reset evidence and a model swap does.
4. Failure includes `retry` and `qa: reject`, not only `failed`? Yes: a retry is the cost the floor is meant to avoid.
5. Cortex bands report-only, never `policy` keys? Yes: they are preset constants; changing them is an owner amendment of 016/023.
6. Window 28 days and the thresholds of §3.3, §3.7? Provisional; see §8.
7. Should a learned floor apply per account? No; per workspace ledger only, no account label in the data.
8. Where does the check-in line print: `aipex status` (024) too? Proposed yes, one line `Learned floors: <n> waiting / <n> active`; 024 owns the format.

## 8. What waits on real data

| Item | Why it waits | Gate to start |
|---|---|---|
| Every threshold in §3.3 and §3.7 (35%, 20%, 15 points, `n`, days, 60-day lapse) | They are reasoned guesses; the real failure-rate spread per kind is unknown | `>= 4 weeks` of real use with `outcome` recorded, `>= 200` outcome lines, `>= 3` kinds with `n >= 20` |
| Whether one step of raise is enough, or `effort` should be learned | Needs cells at two classes per kind | Same ledger, plus `>= 2` classes seen per kind |
| Cortex bands and the 3/5 minimums | Need `>= 6` weeks of windows with `events >= 5` | 023 §7 Q3 gate |
| Whether `apply-notify` is safe | Needs a clean shadow period | `learn propose` run read-only for `>= 2` weeks with the owner reviewing every proposal; zero rejected proposals judged wrong |
| Cheaper-than-floor report | Needs `>= 30` passes at a lower class per kind | After the raise rule proves stable |

Procedure: ship `learn status`, `learn propose` and `learn cortex` first as pure reports (no `route` change, A1 holds). The owner reads them for two to four weeks, then adjusts the defaults in a spec amendment, then `enabled` may be set. The clock starts when `outcome` recording is on ([ROADMAP](ROADMAP.md) §3 item 7).

## 9. Changes required elsewhere

| Target | Change |
|---|---|
| Spec 010 §7 | Replace "deferred" with a pointer to this spec; `route` reads `learnedFloors` as a seventh pure input (§3.4); add reason `LEARNED_FLOOR` to the pipeline of 3.3 after `policy.kinds` and the silent floor; §3.6 table: `learning.apply` row drops "(F4 deferred)" |
| Spec 016 §3.2, example | `policy.learning.enabled` default `false`; `window` bounds 14d-90d; tighten-only rule |
| Spec 012 | Command rows for `aipex learn`; approval flow for `learn apply` (§4.3); schema keys `policy.learning.enabled/window/apply` |
| Spec 015 §3.1 | Add `.aipex/router/learned.json` (owner: shell, git-ignored) |
| Spec 023 §3.8 and §7 Q3 | Pointer to §3.7 of this spec; bands stay provisional until adopted by amendment |
| Spec 024 | Optional one line in `aipex status` (§7 Q8) |
| `ROADMAP.md` | Move "F4 learning" from §2 to §1 once approved; keep the gate of §8 |
| Code (tracked in `PHASE2-CODE-CHANGES.md` successor) | `scripts/learn.mjs`, `scripts/lib/learn-core.mjs`, `route-core.mjs` seventh input, `tests/learn.test.mjs` (paths become `aipex/scripts/...` in the fork, 029 §12) |
