# Spec 023: Cortex, an on-demand heavy-reasoning worker for coordinators

Status: implemented; audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: the Cortex role, an on-demand worker on a heavier model and effort that answers one hard question for a leader or manager; who may call it, how many may run, how its model is chosen and approved, the fixed shape of its brief and report, its spend ledger, the anti-underuse nudge, its per-repo personas, and its two transports (with and without Agentistics). No code in this spec.
**Owner decisions 2026-11-24 (CX1-CX14):** fixed in §2.1 and cited as `CX<n>`; they are not reopened here.
**Owner decision 2026-11-25 (never stop):** AIPEx decelerates near a ceiling and never stops on its own. It amends CX13 and the brake rule of §3.3: in away mode the day ceiling and band `minimum` open a decelerated consult instead of refusing; the three pending owner choices (`perDayTokens >= 10,000`, `perManager <= 16`, the approvals view) are unchanged.
Related: [Spec 003](003-subagent-roles.md) (role files), [Spec 004](004-role-registry.md) (role registry), [Spec 005](005-specialist-resolver.md) (resolver), [Spec 010](010-router.md) (router, leadership not routed), [Spec 012](012-config-management.md) (layers, approval, message catalog), [Spec 014](014-token-budget.md) (context budget), [Spec 015](015-state-paths-migration.md) (paths), [Spec 016](016-effective-config.md) (effective object, presets), [Spec 017](017-usage-limits.md) (capacity and brakes), [Spec 018](018-leadership-handoff.md) (handoff document), [Spec 019](019-agentistics-adapter.md) (Agentistics adapter), [Spec 020](020-harness-contract.md) (launch and degradation), [Spec 022](022-verification-release.md) (slices).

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

Coordinators run on the strongest model of their harness (Spec 010 §2 principle 7, §4.4), but at an effort sized for coordination, not for the hardest question of the day. A few moments need more: an architecture decision, a defect of unknown cause, a merge with conflicts, a plan across many fronts. Today there is no right tool for them.

| Gap | Effect |
|---|---|
| Role files are writers with a decided brief (Spec 003 §2); none is an advisor | The leader either reasons alone at its usual effort, or dispatches a writer before the decision exists |
| Raising the leader's own effort for the whole session | Every routine message pays the heavy price |
| The router routes workers by kind (Spec 010 §3.3) and has no read-only consult | No sizing, no second provider, no approval when the advisor is heavier than the leader |
| No ledger or cap for advice | Advice spend is invisible in the check-in and in the brakes (Spec 017 §3.7) |
| A feature only reached "when really needed" | In practice it is never called; the cost of the wrong decision lands later, silently |

## 2. Principles

1. **Advisor, not doer.** A Cortex answers one question and writes only its report and drafts. The coordinator decides and adopts (CX7, CX8).
2. **Sized per task, never "always max".** Model and effort come from the router with the task's kind, the preset and the capacity left (CX6). The top class is earned, not assumed.
3. **Used now and then.** Never calling a Cortex on heavy work is a defect, like calling it for routine work. The system nudges in both directions and never forces a call (CX10).
4. **Spend is spend.** Every consult has a budget, a ledger line and a place in the brakes; more Cortex must not raise total spend instead of saving it (CX4, CX9).
5. **Coordinators only.** Leaders and managers call; a worker asks its leader (CX3).
6. **Asks only add.** The Cortex approval modes and caps add asks on top of Spec 010 §3.7; they never remove a router floor, gate or approver.
7. **Two transports, one contract.** Same brief, report, caps and ledger with and without Agentistics; without it nothing breaks (CX12, Spec 020 §2 principle 4).
8. **One name, one place.** The term lives in one table (§3.1); renaming is a one-line change of labels.

### 2.1 Owner decisions (2026-11-24)

| # | Decision | Section |
|---|---|---|
| CX1 | Name Cortex, pt-BR label Córtex, role id `cortex`; easy to rename | 3.1 |
| CX2 | On-demand worker, heavier model and effort, sometimes heavier than the leader; big guns, but used now and then | 3.2, 3.4 |
| CX3 | Only leaders and managers call; a worker asks its leader. Owner amendment 2026-11-26: leaders may use Cortex too; when a manager exists the leader asks the manager for authorization on every use, and with no manager the decision is the user's, or the leader's own in autonomous mode (overrides the "beyond one live" threshold of CX4 for the ask itself; CX4 caps still apply) | 3.2 |
| CX4 | 1 live Cortex per leader; more asks the manager, who decides alone (also when the user is away); 8 per manager tree by default, configurable, and beyond that only with the user's own yes (never the manager's), and never while the user is away; without a manager, more than 1 asks the user and away stays at 1 | 3.3 |
| CX5 | Approval of a model heavier than the leader's: `ask-first` (default) or `leader-choice` | 3.3 |
| CX6 | Router picks harness, model, effort per task; prefer another provider; leadership stays `strongest`; pairs with `multimodel` | 3.4 |
| CX7 | Read-only on code; writes its report and optional drafts; never commits, edits code or opens sessions | 3.6, 4 |
| CX8 | One question per consult; fixed input and output shape | 3.5, 3.6 |
| CX9 | Per-consult budget, ledger per Cortex rolled up per leader and manager, visible in check-in, counted in Spec 017 brakes and Spec 014 budget | 3.7 |
| CX10 | Triggers and an expected frequency band per preset; nudge, never force | 3.2, 3.8 |
| CX11 | A `cortex` persona per repo plus one cross-repo general Cortex | 3.9 |
| CX12 | With Agentistics: worker session on the leader's subtask, plan limits, manager approval by message. Without: native subagent or harness exec with model override, local ledger | 3.10 |
| CX13 | A daily token ceiling per coordinator (`cortex.caps.perDayTokens`); when reached the next consult asks the user, and in away mode opens decelerated instead of being refused (amended by owner decision 2026-11-25) | 3.3, 3.7 |
| CX14 | The first live Cortex of each coordinator does not count toward `CAP_PARALLEL`, `parallelLive` or `maxFronts`; further ones do | 3.3 |

## 3. Contract

### 3.1 Term table

| Key | Value | Where it lives |
|---|---|---|
| role id | `cortex` | one constant `CORTEX_ROLE` in the 012 library; every script imports it |
| label en / pt | `Cortex` / `Córtex` | message catalog of Spec 012 §7.2, entry `term.cortex` |
| ledger line prefix | `cortex.` | Spec 010 §3.9 ledger |
| state directory | `cortex/` | workspace state tree, Spec 015 §3.1 |

Documents say "Cortex" and point to this table. A rename changes the two labels; a change of the role id is a schema migration (Spec 012 §7.3).

### 3.2 Who calls, and when

Caller: a session whose role record (Spec 004) is `leader` or `manager`. Any other caller gets exit 2 `CORTEX_COORDINATOR_ONLY`. A worker that needs one sends its leader one line: `CORTEX? <question> | why: <trigger>`; the leader decides (CX3).

Triggers: the moments a coordinator should consider a Cortex (CX10). Each maps to the router kind used to size it (§3.4).

| # | Trigger | Router input | Counted for the nudge (§3.8) from |
|---|---|---|---|
| T1 | Defect of unknown cause, after a first look | `--kind hard-bug` | `decision` lines of kind `hard-bug` |
| T2 | Architecture decision, or a spec with several viable approaches | `--kind design` | `decision` lines of kind `design` |
| T3 | Merge with conflicts | `--signals conflict` (`merge` silent variant) | `decision` lines of kind `merge`, rule `conflict` |
| T4 | Plan with many fronts (3 or more live, or 5 or more units) | `--kind design` | not counted (no ledger signal) |
| T5 | The coordinator or its worker failed twice on the same thing | `--kind <unit kind>` (given to `open`), one ladder step up (Spec 010 §6.1) | `outcome` lines with a second `retry` or `failed` on one unit |
| T6 | Plan for a large refactor (several modules or repos) | `--kind design` | counted with T2 |

A trigger is a prompt to consider, not an order. The coordinator may answer it alone.

### 3.3 Concurrency and approval

A live Cortex is a consult with an `open` ledger line and no `close` line (§3.7), whatever its transport.

| Key (Spec 016) | Default | Meaning |
|---|---|---|
| `cortex.caps.perLeader` | `1` | live Cortex per coordinator session (a manager's own consults count in its own slot; after `inherit`, the predecessor's live consults count for its successor through `replaced_by`, Spec 018 §3.3) |
| `cortex.caps.perManager` | `8` | live Cortex across a manager's whole tree, its own included. Not a hard wall (owner decision 2026-11-25): with the tree at this value, one more needs the user's own quoted yes (`aipex cortex approve --id <id> --quote "<words>"`), in arrangements A and B alike; a manager's approval never clears it. In away mode no ask is sent: the configured value is the ceiling, `open` exits 11 `CORTEX_OVER_CAP_AWAY` and writes no pending consult |
| `cortex.caps.perDayTokens` | by preset (§3.7) | tokens a coordinator may spend on Cortex over the local calendar day (CX13) |
| `cortex.approval` | `ask-first` | how a model heavier than the leader's is approved (below) |

A live Cortex also counts in `parallelLive` against `policy.caps.parallel.max` (Spec 010 §5.1), so a Cortex takes a worker slot instead of adding one (CX4 parsimony), with one exception (CX14): the first live Cortex of each coordinator counts toward neither `CAP_PARALLEL`, `parallelLive` nor a brake's `maxFronts`, so a leader with every slot busy can still consult. Further live Cortex of the same coordinator count, and every live Cortex still counts for spend, brakes (the band, not `maxFronts`), `perLeader` and `perManager`. For a `--consult` route, a `limit` brake's `maxFronts` counts the live Cortex of the tree beyond each coordinator's first, not the caller's workers (below).

Opening one more than `perLeader`:

| Arrangement | Who decides | Rule |
|---|---|---|
| B, the leader has a live manager | the manager, alone, without asking the user, also in away mode | approves only while the tree is below `perManager` and the band of the Cortex account is `clear`; records it with `aipex cortex approve --id <id> --by-manager <session>`. A superior manager that is not live counts as absent: row A applies, with warning `MANAGER_OFFLINE` |
| A, no live manager (also a manager over its own cap) | the user, in one line | in away mode the cap stays at `perLeader`: no ask is sent, `open` exits 11 `CORTEX_OVER_CAP_AWAY` and writes no pending consult; the coordinator retries when a slot frees |

Daily ceiling (CX13): the tokens of the caller's `cortex.close` lines of the local calendar day (estimated ones included, followed along `replaced_by`) are summed from the ledger; live consults count once closed, so one consult may end past the ceiling by at most its budget. When the sum is at or over `cortex.caps.perDayTokens`, the next `open` asks the user in one line: exit 10 `CORTEX_DAY_CAP_ASK` with a pending `<id>` (gate `dayCap`). The yes (`aipex cortex approve --id <id> --quote "<words>"`) opens that consult and raises that coordinator's ceiling for the rest of the day by one more `perDayTokens` (a `cortex.approval` line with gate `dayCap`), so the next ask comes only after another full day budget, never at every consult. In away mode no ask is sent and nothing is refused (owner decision 2026-11-25): the consult opens decelerated, routed at the minimum shape of Spec 010 §5.2 (class one step down, `DECELERATE_CLASS`) with half the preset budget at most (`DECELERATE_BUDGET`) and warning `CORTEX_DAY_CAP_AWAY`; while the coordinator already has a live Cortex it waits instead (exit 11 `DECELERATE_FRONTS`, nothing pending), so only one decelerated consult runs at a time. Outside away mode the ask stays, because it is owner protection, not a brake: the owner chose this ceiling by hand (CX13), is present to answer in one line, and the coordinator's other work goes on meanwhile. A manager cannot approve this gate. Temporary approvals view (owner decision 2026-11-25; remove it when an authenticating transport identifies the approver, so `by` can be trusted without a human reading it): every `cortex.approval` ledger line is already the record; `aipex cortex status` lists the recent ones so a manager and its leaders can read who approved what and why. No separate log file. Trust model for every approval: a local CLI cannot authenticate who runs it, so Agentistics (its session identity) or the human is the source of trust, never the command. The one check AIPEx can make: when `approve` knows the approving session (`--session` or the session environment), it refuses (exit 2 `CORTEX_SELF_APPROVE`, nothing written) if that session is the consult's own caller or its successor along `replaced_by`; a caller cannot approve its own consult. With no session known (a person at a terminal) the approval is accepted as before. Brakes (Spec 017 §3.7) bind before any approval, and they decelerate, never refuse (owner decision 2026-11-25): band `limit`, `unknown` or `minimum` keeps every coordinator at 1 live Cortex (a further one waits, exit 11 `BRAKE_LIMIT`) and the tree at `maxFronts` of that brake (beyond each coordinator's first live Cortex, CX14); band `minimum` also routes the consult one class down (Spec 010 §5.2) and gives it half the preset budget at most (`DECELERATE_BUDGET`); band `blocked` on every candidate answers wait (exit 11 `BLOCKED`, `brake.until`). The away-mode exits 11 of this section (`CORTEX_OVER_CAP_AWAY`, `CORTEX_HEAVIER_SKIPPED`) are waits under Spec 010 §3.8, not refusals: the first waits for a live slot; the second keeps the owner's own `ask-first` choice (CX5), owner protection that the owner lifts on return. The caller's first live Cortex is exempt from `LEADER_RESERVE` (Spec 010 §5.2): it takes the coordinator's own place, bounded by `perLeader` and its budget, so a band `unknown` without Agentistics never blocks every consult.

Heavier than the leader (CX5): the Cortex rung is heavier when its class is higher, or its class is equal and its `capability` higher, or it is the leader's own rung at a higher effort (catalog of Spec 010 §3.4). The leader's rung is the one it was opened on (`policy.leadership`, Spec 010 §4.4), given to `open` as `--coordinator-rung` and `--coordinator-effort` (default §3.4).

| `cortex.approval` | First heavier consult in a session | Later heavier consults in that session |
|---|---|---|
| `ask-first` (default) | exit 10 `CORTEX_HEAVIER_ASK` with pending `<id>`; the user's yes (`aipex cortex approve --id <id> --quote "<words>"`) records `cortex.approval` (`kind: heavier`, with the rung's class) for `caller`'s session and lets `open --id <id>` proceed | free within the per-consult budget up to the approved class; a higher class asks again |
| `leader-choice` | free within the budget | free within the budget |

In both modes the Spec 010 §3.7 approval of the rung still applies (floors, permissiveness, gates, approver), and opening above `perLeader` or at the daily ceiling still follows the paragraphs above. A user's yes recorded for `caller`'s session (`cortex.approval` of kind `heavier` or `rung`) acts as a Spec 010 allowance for that session's later consults of the same class or lower: it satisfies an `ask`, never an `approver`, so one yes per class and session is enough. Session approvals stay with the session that got them (CX5: a successor asks again). Setting `leader-choice` raises permissiveness and needs the human yes of Spec 012 §4.3. `--away` is passed by the coordinator: with Agentistics the skill reads the session's away state through the adapter and passes it; without it, only from the user's own words (§7 Q4). In away mode with `ask-first` and no session `heavier` approval for `caller`, `open` passes `--away` without `--heavier-approved` to `route --consult`, which removes candidates heavier by class or capability (`CORTEX_HEAVIER_SKIPPED`), runs a candidate heavier only by effort at the coordinator's effort (`CORTEX_EFFORT_CAPPED`), and takes no T5 ladder step, so the leader's own rung stays a candidate unless a brake or gate removes it.

### 3.4 Routing: model and effort

A Cortex is a worker, so the router sizes it; leadership stays unrouted (Spec 010 §2 principle 7) and the coordinators' default stays `strongest` (Spec 010 §4.4).

`aipex cortex open` calls `route (--kind <trigger kind> | --signals conflict) --consult --trigger T<n> --coordinator <harness> --coordinator-rung <rung> --coordinator-effort <effort> [--away] [--heavier-approved]`, using `--signals conflict` for T3 (Spec 010 §3.2-§3.3), the `--kind` given to `open` for T5, and the kind of §3.2 for the other triggers. `--trigger` fills `consult.trigger` and allows the T5 rules below. `--coordinator-rung` and `--coordinator-effort` come from `open`'s flags of the same names; without them, the leadership rung of Spec 010 §4.4 (the strongest rung of `policy.leadership.harness`, or the first `multimodel` entry) at effort `high`; `--coordinator` is that rung's harness. `--heavier-approved` is set when `cortex.approval` is `leader-choice` or `caller` already holds a session `heavier` approval for that class in the ledger. The `--consult` flag changes only:

| Rule | Effect | Code |
|---|---|---|
| Read-only launch | the decision's `launch` uses the harness's read-only mode or the `cortex` role agent (§3.10) | `CONSULT_READONLY` |
| Effort floor | at least `high` for every trigger kind, except a candidate capped at the coordinator's effort in away mode (next row); `max` only under profile `max-quality` or on T5 | `CONSULT_EFFORT` |
| Skip unasked heavier in away | when `--away` is set without `--heavier-approved`, Spec 010 §3.5 removes candidates heavier than `--coordinator-rung` by class or capability, runs one heavier only by effort at `--coordinator-effort`, and T5 takes no ladder step | `CORTEX_HEAVIER_SKIPPED`, `CORTEX_EFFORT_CAPPED` |
| Coordinator reserve | the caller's first live Cortex is exempt from `LEADER_RESERVE`; a `limit` brake's `maxFronts` counts the tree's live Cortex beyond each coordinator's first, not workers; the first live Cortex is also exempt from `CAP_PARALLEL` and `parallelLive` (§3.3) | `CONSULT_RESERVE` |
| Another provider first | new order key right after approval level: candidates whose harness and `family` differ from the coordinator's come first | `CROSS_PROVIDER` |
| Class | the kind's class after the profile shift (Spec 010 §3.3); `frontier` only on T5 (one ladder step) or by `policy.kinds` override | |

Everything else of Spec 010 (floors, gates, brakes, mix, `CAP_PARALLEL` for further Cortex, exits 10-13) applies unchanged. The decision gains `consult: { trigger, heavierThanLeader, crossProvider }`. With `policy.leadership.mode: multimodel`, the coordinator may already sit on another provider; `CROSS_PROVIDER` then prefers a third one when available.

Without the router installed (before slice 5): the coordinator picks by the method's class table (strongest class, effort high), prefers another provider, and passes the model explicitly; the ledger line records `routed: false`.

### 3.5 Brief: what the coordinator sends

One question per consult (CX8). A second question is a new consult.

| Field | Rule |
|---|---|
| `question` | one question, at most 300 characters |
| `trigger` | `T1`..`T6` |
| `context` | at most 10 pointers: file and section, commit, report path, spec section. No pasted file text (Spec 014 §2 principle 6) |
| `budget` | `tokens`, and `cost` when the account is pay-per-use (§3.7) |
| `drafts` | `none`, `spec` or `plan`: whether a draft may be left (§3.6) |
| `caller`, `manager` | session ids, filled by `open` from the role registry |
| `persona` | with `--repo`: the `SKILL.md` path of the persona that Spec 005 resolves with `--role cortex` (§3.9), listed first in `context`; the Cortex reads it before anything else, on any harness |

`aipex cortex open` writes the brief to `cortex/<id>/brief.md` and prints its path with the launch. The first line of `brief.md` is the role line of §3.9.

### 3.6 Report: what the Cortex returns

Written by the Cortex to `cortex/<id>/report.md`, with these headings in this order, at most 60 lines. Under a strict read-only launch that cannot write files, the Cortex returns the same text as its final message, `close --report -` writes it, and drafts are `none`:

| Heading | Content |
|---|---|
| Recommendation | the answer, at most 5 lines |
| Alternatives | at most 3, each with why it lost |
| Risks | at most 5, each with what would show it |
| Confidence | `low`, `medium` or `high`, plus one line why |
| Check next | at most 3 things it would verify before acting |
| Usage | tokens, cost (with unit) and minutes, each marked `measured` or `estimated` |

Drafts, when the brief allowed them, go to `cortex/<id>/drafts/` (at most 3 files). Nothing else is written. The coordinator reads the report, decides, and adopts: it moves any draft to its real place and commits it under its own name. At `close`, more than 3 files under `drafts/` (nested ones count) is exit 3 `CORTEX_DRAFTS_LIMIT` for `adopted` and `partial`: nothing is closed and the coordinator removes the extras; for `discarded` and `aborted` the consult closes with warning `CORTEX_DRAFTS_LIMIT`, so a dead consult never stays live. `aipex cortex adopt --id <id> --draft <name> --to <path>` copies one draft to its real place for the coordinator: the consult is closed `adopted` or `partial`; `<name>` is a plain file name in `drafts/`; `<path>` is relative, inside the workspace, never under `.aipe/` or `.aipex/`, and not an existing file (exit 2 `CORTEX_ADOPT_REFUSED`, nothing written). It never commits; the coordinator does, under its own name.

Pruning: `aipex cortex prune --older-than <days> [--dry-run]` removes `cortex/<id>/` folders of consults whose `cortex.close` line is older than `<days>` (at least 1), and nothing else: a consult with `cortex.open` and no `cortex.close` (live), a pending one (no `cortex.open`), a folder the ledger does not know, and anything outside `cortex/` stay. The ledger is never edited. Removal goes through `safe-fs` and does not follow a symlink.

`aipex cortex close --id <id> [--result adopted|partial|discarded|aborted]` validates the headings for `adopted` and `partial` (`CORTEX_REPORT_SHAPE` on a miss), records usage (§3.7) and compares `git status --porcelain` (tracked changes and untracked files outside `cortex/<id>/` and ignored state; or a non-ignored file-tree snapshot outside git) with the baseline captured at `open`: any modified or new file outside `cortex/<id>/` is warning `CORTEX_WROTE_CODE`, listing the files. The snapshot cannot tell a Cortex edit from a live worker's, so the warning is advisory: the coordinator checks each file and discards only changes no live worker owns. `discarded` and `aborted` (crash, timeout, handoff) close without a valid report, with warning `CORTEX_NO_REPORT`, so a dead consult never stays live.

### 3.7 Budget and ledger

| Key (Spec 016) | `conservative` | `moderate` | `liberal` | Layers |
|---|---|---|---|---|
| `cortex.budget.tokens` | 150,000 | 300,000 | 600,000 | default (preset), user, workspace (lower only), session |
| `cortex.caps.perDayTokens` | 600,000 | 1,200,000 | 2,400,000 | default (preset), user, workspace (lower only), session; four times the preset's per-consult budget (CX13, §3.3); the bound is `min 10,000` (owner decision 2026-11-25, replacing `min 0`: at 0 every consult asked and the raise added 0); reason in §4 |
| `cortex.budget.cost` | `null` | `null` | `null` | user only; a cap in the account's currency for pay-per-use accounts |

The budget is passed to the launch when the harness declares a way to cap a run (`budget.how`, to be declared by Spec 020 §3.2.2 (see §8)); otherwise it is stated in the brief and checked at `close`. Without `budget.how` the budget is advisory. An overrun is warning `CORTEX_OVER_BUDGET` and counts for the nudge's upper side (§3.8). A coordinator may raise one consult's budget once, to at most twice the preset value, only with the user's yes (`cortex.approval` of kind `budget`), in both approval modes: a raise is outside "within the budget" of CX5.

Ledger: the Spec 010 §3.9 file, three new line types, same 2 KB cap and privacy rules (no prompt text, no path outside the workspace, accounts by id):

| Line `t` | Fields |
|---|---|
| `cortex.open` | `id`, `at`, `caller`, `manager`, `trigger`, `decision` (route id or `null`), `account` (id or `null`), `rung`, `effort`, `heavierThanLeader`, `crossProvider`, `routed`, `budget`, `transport` (`agentistics` or `native`) |
| `cortex.approval` | `id`, `at`, `caller`, `kind` (`overCap`, `heavier`, `budget`, `rung`, or `dayCap`), `class` (for `heavier` and `rung`), `by` (`self`, `manager:<id>`), `quote` (at most 200 characters) |
| `cortex.close` | `id`, `at`, `result` (`adopted`, `partial`, `discarded`, `aborted`), `tokens`, `cost`, `unit`, `minutes`, `estimated`, `warnings` |

`close` without `--tokens` records the consult's `budget.tokens` as `estimated` usage, so an aborted or crashed consult still counts its whole budget.

Rollups are computed, never stored: per Cortex (one `id`), per leader (`caller`, followed along `replaced_by`, so a successor owns its predecessor's live consults and their cap slots), per manager (the caller's current superior). The `ledger` adapter of Spec 017 §3.2 sums `cortex.close` usage with `outcome` lines, so Cortex spend reaches the brakes even without another source; with Agentistics the plan limits already see it. CX9's Spec 014 part is the context cap (A14), and spend rolls up through Spec 017 only.

Check-in: `aipex cortex status [--leader <id> | --manager <id>] [--json]` prints one line per coordinator, for example `Cortex: 1 live of 1 · 3 consults in 14 days · 410k tokens (est 3.10 usd) · band clear · nudge none`. The leader's check-in (`aipex/method/leadership.md §5`) includes it. It adds nothing to SessionStart.

### 3.8 Anti-underuse nudge

Measured per workspace over a rolling 14 days from the ledger: `events` = trigger events of §3.2 (T1, T2, T3, T5, T6), not counting decision lines that carry `consult` (a consult's own route is not an event), `consults` = `cortex.open` lines, `rate = consults / events`. Heavy work a coordinator does alone is not routed, so the nudge cannot see it; it measures routed work only.

| Preset | Expected band of `rate` |
|---|---|
| `conservative` | 10% to 30% |
| `moderate` | 20% to 50% |
| `liberal` | 30% to 70% |

| Condition | `aipex cortex status` line | Code |
|---|---|---|
| `events >= 3` and `consults = 0` | `Heavy work passed with no Cortex: <n> events. Consider one on the next.` | `CORTEX_UNDERUSED` |
| `events >= 5` and `rate` below the band | same line with the rate | `CORTEX_UNDERUSED` |
| `events >= 5` and `rate` above the band, or 2 or more `CORTEX_OVER_BUDGET` | `Cortex above the expected band: <rate>. Keep it for the triggers.` | `CORTEX_OVERUSED` |
| otherwise, or fewer events | `nudge none` | |

The nudge is a line in the check-in only. It never opens a consult, never blocks a dispatch, and adds nothing to injected context. The bands are provisional until the ledger has a few weeks of real use (same rule as Spec 010 §7).

### 3.9 Personas per repo, and the general Cortex

Like dev and QA, each repo may have its own `cortex` persona, plus one general Cortex for cross-repo questions (CX11).

| Piece | Rule |
|---|---|
| Registry | AIPEx never writes `.aipe/` (Spec 015 §3.3), so Cortex personas live in an AIPEx overlay `personas.cortex.yaml` in the workspace state tree, with the record shape of `.aipe/personas.yaml` and role `cortex`. A proposal for AIPe's own registry goes through `sync-upstream` (Spec 015 §3.6) |
| Files | repo persona in `<repo>/.claude/skills/<slug>/SKILL.md`, reference copy in the workspace state tree `personas/<repo>/<slug>/SKILL.md`, byte-equal and hashed as Spec 005 §2 requires; the general Cortex has `repo: null`, lives at `<workspace>/.claude/skills/<slug>/SKILL.md`, and keeps its reference copy at `personas/_general/<slug>/SKILL.md` |
| Resolver | `--repo <r> --role cortex` returns that repo's Cortex; without one it returns the general Cortex with warning `CORTEX_GENERAL_FALLBACK`; `--role cortex` without `--repo` returns the general one. Exits as Spec 005 |
| Hire | `aipex cortex hire (--repo <r> \| --general) [--name <name>]`: the name comes from the person (exit 5 asks for it), as in the dev and QA hire flow; the body is a template filled from the brain (repo purpose, stack, paths) and points to that repo's dev persona instead of copying it. No subagent per repo |
| Body | the report shape of §3.6, the read-only rule, and pointers; within the Spec 014 §5 caps |

Role registry (Spec 004): `aipex cortex open` runs in the coordinator's session and writes no role record. A Cortex that runs as its own session (an Agentistics worker, or a harness exec whose launch sets the session-id env to `cortex-<id>`) registers itself as its first act with `role.mjs set --role cortex --superior <coordinator> --consult-id <id>`; the superior must hold `leader` or `manager`, and `--consult-id` is required for `cortex` and stored as `consultId` on the role record. The SessionStart line for a Cortex session reads `Role: cortex for <superior>. Read-only on code; one question; report at cortex/<consultId>/report.md.` and counts inside the 1,200-character total. A native subagent shares its parent's session, so it gets no record: the same line opens its `brief.md` instead.

### 3.10 Two transports

| Step | With Agentistics (adapter active, Spec 019 §3.1) | Without Agentistics |
|---|---|---|
| Open | the leader creates a subtask `Cortex: <question>` and opens a worker session through the adapter's launcher, filed on that subtask (Spec 019 §3.2 unit rule), native role `worker`, label `aipex:cortex` | the harness's native subagent with the route's model passed explicitly, using role file `aipex/agents/cortex.md` (read-only tools, no fixed model); or the harness's own exec from `launch.argv` with its read-only mode |
| Limits | `agentistics` origin of Spec 017 (plan limits) | `cli`, `manual` or `ledger` origins of Spec 017 |
| Manager approval | `agentistics_session_message(kind="question")` from leader to manager; the manager answers and runs `aipex cortex approve --by-manager` | any message channel the sessions share; the same `approve` command records it |
| Handback | `kind="handback"` without `awaiting`, pointing to `report.md` | the subagent's final message points to `report.md` |
| Ledger | local ledger, `transport: agentistics` | local ledger, `transport: native` |
| Handoff | a live Cortex session is a row in section 4 of the handoff document (kind `cortex`) and is adopted like a worker (Spec 018 §3.5); the F7 reconcile registers an unregistered child labelled `aipex:cortex` as `cortex`, never `worker`; its consult then counts for the successor (§3.7) | a Cortex subagent does not transfer (Spec 018 §3.6 F6): the outgoing coordinator waits for it or closes it as `discarded` |

Degradation: `agentistics.mode: on` without signals warns `AGENTISTICS_UNAVAILABLE` and takes the native path. A harness with no way to pass a model gets no Cortex on it (`MODEL_NULL` or exit 13, Spec 010 §3.5), never the session's own model by default. A harness with no read-only mode still runs, protected by the snapshot check of §3.6.

### 3.11 CLI

All commands use the Spec 012 envelope and exit meanings.

| Command | Behaviour | Exits |
|---|---|---|
| `aipex cortex open (--question "<q>" --trigger T<n> [--kind <k>] [--context <ptr>]... [--drafts none\|spec\|plan] [--budget-tokens n] [--repo r] [--coordinator-rung <rung>] [--coordinator-effort <e>] [--away] [--parallel-live <n>] \| --id <id>) [--json]` | checks caller role, brakes, caps and approval mode; routes (§3.4). `--kind` is required with T5 (the failing unit's kind) and refused otherwise. `--parallel-live <n>` is the coordinator's own count of live workers, passed to the router as `parallelLive` (Spec 010 §5.1; default 0) so `CAP_PARALLEL` sees them. If blocked at exit 5 or 10, allocates `<id>`, writes `brief.md` and `cortex/<id>/pending.json` (`{ id, caller, trigger, createdAt, gates: [ { kind, code } ] }`, one gate per open ask: `overCap`, `heavier`, `budget`, `rung`, `dayCap`; no `cortex.open`, so not live), and returns `<id>`. `--id <id>` resumes a pending consult: under the ledger lock it re-checks brakes, away and caps at that moment, and opens only when every gate has a matching unused `cortex.approval`; otherwise it exits with the next open gate's code and keeps `<id>`. The caller of `--id` is the pending caller or its successor (`replaced_by`). On success writes `brief.md`, the baseline snapshot and `cortex.open`, and prints the launch | 0 launch; 2 not a coordinator, bad input, or unknown/used `--id`; 5 `CORTEX_OVER_CAP` needs the manager or the user; 10 rung approval (Spec 010), `CORTEX_HEAVIER_ASK` or `CORTEX_DAY_CAP_ASK`; 11 `CORTEX_OVER_CAP_AWAY` or `CORTEX_DAY_CAP_AWAY` (§3.3) or from the router; 12, 13 from the router |
| `aipex cortex approve --id <id> (--quote "<words>" \| --by-manager <session>)` | clears one gate of pending consult `<id>`, in `gates[]` order; records `cortex.approval` with `caller`, the gate's `kind` and, for `heavier` and `rung`, the class (and forwards `--quote` to `route approve` when a Spec 010 `decision` is pending); `--by-manager` must name the caller's current superior in the role registry, and that manager must be live; manager approval clears only `overCap` (never `dayCap`) and never satisfies a Spec 010 `approver` gate | 0; 2 unknown/non-pending `<id>`, `--by-manager` names a session that is not the caller's current, live manager, or the approving session is the consult's own caller (`CORTEX_SELF_APPROVE`, §3.3) |
| `aipex cortex adopt --id <id> --draft <name> --to <path>` | §3.6 | 0; 2 `CORTEX_ADOPT_REFUSED` |
| `aipex cortex prune --older-than <days> [--dry-run]` | §3.6 | 0; 2 bad `<days>` |
| `aipex cortex close --id <id> [--result adopted\|partial\|discarded\|aborted] [--tokens n --cost x --minutes m] [--report -]` | validates the report for `adopted` and `partial`, records usage and warnings (§3.6, §3.7); `--report -` writes `report.md` from stdin | 0; 3 report missing, `CORTEX_REPORT_SHAPE` or `CORTEX_DRAFTS_LIMIT` on `adopted` or `partial` |
| `aipex cortex status [--leader id \| --manager id] [--json]` | live count, caps, rollups, band, nudge, and the temporary approvals view (§3.3) | 0 |
| `aipex cortex hire (--repo <r> \| --general) [--name <name>]` | §3.9 | 0; 5 without `--name`: ask the person for the persona's name |

Ledger lock: every command that re-checks and appends (`open`, `open --id`, `approve`, `close`, `adopt`, `prune`) holds `router/ledger.lock` through `withLock` (`aipex/scripts/cortex.mjs:192-199`), which uses the shared protocol of Spec 015 §4.3.1 (`acquireLock`, `aipex/scripts/lib/safe-fs.mjs:153-172`): exclusive create; the lock is stale only when its holder cannot be running: its pid is dead, or alive but with another start time or boot id than recorded (a reused pid); a live holder with the recorded start is never broken, however old; with no comparable start a live pid is stale after 10 minutes; another host or unreadable content falls back to 30 s; a stale lock is broken only under a guard tied to the exact instance observed, never by pathname, so two writers never both enter; still held after 50 tries 40 ms apart exits 9 `CORTEX_LOCKED`.

## 4. Limits

- One question per consult; report at most 60 lines; at most 3 alternatives, 5 risks, 3 checks, 3 drafts.
- A Cortex never edits code, commits, pushes, opens sessions or dispatches subagents; it writes only inside `cortex/<id>/`.
- `cortex.caps.perLeader` at most 3 and `cortex.caps.perManager` at most 16, whatever the layer; workspace may only lower them. The user's yes can take one consult past `perManager` (§3.3); the 16 bounds only what the configuration may set.
- `cortex.caps.perDayTokens` at least 10,000 at any layer (the value 0 is refused): below one small consult the ceiling would only mean "ask every time", which is `ask-first` stated through a number; 10,000 is under a fifteenth of the smallest preset budget (150,000), so no honest use is blocked.
- `cortex.caps.perDayTokens` is lowered, never raised, by the workspace layer, and never below 10,000.
- `cortex.budget.tokens` at most 1,200,000 at any layer; one raise per consult, to at most twice the preset value, with the user's yes (§3.7).
- No SessionStart line for sessions that are not a Cortex; the Cortex line counts inside the 1,200 characters of Spec 014 §4.2.
- `aipex/agents/cortex.md` and any Cortex persona body stay within Spec 014 §5 (300-character description, 120-line body).
- No telemetry; the ledger never leaves the machine; no prompt text in the ledger.
- The nudge never blocks, never opens a consult, and never appears in `--json` stdout other than as a field.

## 5. Acceptance criteria

- A1. `aipex cortex open` from a `worker` or a session with no role exits 2 `CORTEX_COORDINATOR_ONLY` and writes nothing.
- A2. A second live Cortex for one leader exits 5 `CORTEX_OVER_CAP`; in arrangement B `approve --by-manager <its manager>` opens it while the tree is below `perManager` (default 8); once the tree is at `perManager`, the manager's approval is refused (`CORTEX_NOT_MANAGER`) and only the user's own quoted yes (`approve --quote`, arrangement A or B) opens one more, never in away mode (exit 11 `CORTEX_OVER_CAP_AWAY`, nothing pending).
- A3. In arrangement A, a live Cortex above `cortex.caps.perLeader` needs the user's quoted yes; in away mode no question is emitted, `open` exits 11 `CORTEX_OVER_CAP_AWAY` without a pending consult, and the cap stays at `cortex.caps.perLeader` (1 by default). A leader whose manager is not live follows arrangement A with `MANAGER_OFFLINE`.
- A4. With `ask-first`, the first heavier-than-leader consult in a session exits 10 `CORTEX_HEAVIER_ASK`; after the yes, a second heavier consult in the same session opens without asking; with `leader-choice` none asks. In both modes a Spec 010 §3.7 `ask` or `approver` still exits 10.
- A5. With band `minimum` the coordinator's first Cortex opens one class down with at most half the preset budget (`DECELERATE_BUDGET`), and a second one waits (exit 11); with band `blocked` on every candidate `open` exits 11 wait (`BLOCKED`) (owner decision 2026-11-25); with band `limit` or `unknown` the per-leader cap is 1 whatever the approvals, and a coordinator with no live Cortex still opens one on its own account (exempt from `LEADER_RESERVE`; `maxFronts` counts the tree's live Cortex beyond each coordinator's first, not workers).
- A6. `--consult` decisions carry effort at least `high`, a read-only launch, and order a different-provider candidate first when one passes every filter (`CROSS_PROVIDER`).
- A7. A coordinator's first live Cortex does not count in `parallelLive` (CX14): with `caps.parallel.max: 3` and three live workers, its first Cortex still opens and a further worker exits 11 `CAP_PARALLEL`; a second live Cortex of the same coordinator counts, so with `caps.parallel.max: 3`, two live workers and that second Cortex, a further worker exits 11.
- A8. `close` refuses a report missing any §3.6 heading (`CORTEX_REPORT_SHAPE`) and flags `CORTEX_WROTE_CODE` when a tracked or untracked file outside `cortex/<id>/` changed or appeared after `open`.
- A9. Every consult produces `cortex.open` and `cortex.close` lines; `status` rolls them up per Cortex, leader and manager; the Spec 017 `ledger` adapter includes `cortex.close` usage.
- A10. With 3 trigger events and no consult in 14 days, `status` shows `CORTEX_UNDERUSED`; above the preset band it shows `CORTEX_OVERUSED`; neither changes any exit code.
- A11. `resolve --repo r --role cortex` returns the repo persona, or the general one with `CORTEX_GENERAL_FALLBACK`; nothing is written under `.aipe/`.
- A12. Without Agentistics the whole flow runs on the native path with `transport: native`; with the adapter active the session is filed on a subtask, never the task root.
- A13. Renaming the labels in the term table changes every human message; user-facing message catalogs and templates hold no hardcoded label outside `term.cortex` (grep test, excluding protocol, CLI, role-id and path tokens such as `aipex/agents/cortex.md`, `CORTEX?`, `aipex cortex`, `cortex.*`).
- A14. Budget test: `aipex/agents/cortex.md`, the Cortex SessionStart line and a sample persona pass Spec 014 caps.
- A15. A consult blocked by both `overCap` and `heavier` keeps one `<id>`: `open --id` exits with the open gate's code until both approvals exist, then opens; two pending consults approved by the manager at 4 of 5 cannot both open (the second re-check exits 5).
- A16. `close --result aborted` with no report closes the consult (`CORTEX_NO_REPORT`), frees its cap slot, and records `budget.tokens` as estimated usage when `--tokens` is absent.
- A17. After `inherit`, the successor's cap counts the predecessor's live consult and it may resume the predecessor's pending `<id>`; a heavier consult still asks it again under `ask-first` (CX5); `open` writes no role record for the coordinator's session.
- A18. With `cortex.caps.perDayTokens` reached by the caller's `cortex.close` usage of the local day, `open` exits 10 `CORTEX_DAY_CAP_ASK` with a pending `<id>`; the user's quoted yes opens that consult and adds one more `perDayTokens` to that coordinator's ceiling for the day, so the next ask comes only after another full day budget; a manager's `--by-manager` is refused for this gate. In away mode `open` opens the consult decelerated (warning `CORTEX_DAY_CAP_AWAY`, reason `DECELERATE_CLASS` when a lower class exists, budget at most half the preset, `DECELERATE_BUDGET`) and, while the coordinator has a live Cortex, waits with exit 11 `DECELERATE_FRONTS` and no pending consult (owner decision 2026-11-25). The sum resets at local midnight and follows `replaced_by`. Presets default to 600,000, 1,200,000 and 2,400,000.
- A19. `approve` refuses (exit 2 `CORTEX_SELF_APPROVE`, nothing written) when the approving session is the pending consult's caller or its successor; with no session known, or another session, it is accepted as before.
- A20. `close` of an `adopted` or `partial` consult with more than 3 files under `drafts/` exits 3 `CORTEX_DRAFTS_LIMIT` and closes nothing; `discarded` and `aborted` close with that warning. `adopt` copies one draft of a closed consult to a new path inside the workspace and refuses anything else (existing file, `.aipe/`, `.aipex/`, outside the workspace, `..`, a draft name with a separator, a live or discarded consult).
- A21. `prune --older-than <days>` removes only `cortex/<id>/` of consults closed more than `<days>` ago; a live, a pending, an unknown or a recently closed one, the ledger and anything outside `cortex/` stay.
- A22. `cortex.caps.perDayTokens` below 10,000 (0 included) is refused by every layer; 10,000 is accepted. At the ceiling every consult asks as in A18.
- A23. Temporary approvals view: every `cortex.approval` stays in the ledger with `id`, `caller`, `kind`, `by`, `quote`; `aipex cortex status` lists the last 10 of the 14-day window (`at`, id, gate, `by`, quote cut at 80 characters), for the coordinator (`--leader`) or the tree (`--manager`) asked, and `--json` carries them as `data.approvals`. Marked temporary in §3.3.

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit | caps and approval matrix (A/B, away, daily ceiling with fake clock `AIPEX_NOW` across local midnight and `replaced_by` (A18), `ask-first`/`leader-choice`, bands), heavier-than-leader comparison, rollups, Spec 017 `ledger` adapter summing `cortex.close` usage with `outcome` lines (A9), nudge bands with fake clock `AIPEX_NOW`, report-shape parser |
| Router fixtures | `--consult` per trigger kind (including `--signals conflict` for T3) × preset, `parallelLive` exempting the coordinator's first live Cortex and counting further ones against `caps.parallel.max` (A7), `--away` skipping unasked heavier (`CORTEX_HEAVIER_SKIPPED`), cross-provider order, effort floor, heavier flag, exits 10/11/13 (Spec 010 §10 fixture set) |
| CLI integration | `open` (including pending exit 5/10, `approve --id`, `open --id`), `close`, `status`, `hire` in a temp workspace and `AIPEX_HOME`; tracked+untracked snapshot check; ledger lines (`cortex.open`, `cortex.approval` with `caller`, `cortex.close`); nothing under `.aipe/` |
| Resolver | repo persona, general fallback, overlay registry, byte-equal reference copy (`personas/<repo>/<slug>/` and `personas/_general/<slug>/`) |
| Adapter | fake Agentistics: subtask filing, manager approval by message, handback; absent adapter takes the native path |
| Budget | `aipex/tests/budget.test.mjs` covers the new role file, persona sample and context line |
| Static / grep | grep over user-facing message files confirms no hardcoded `Cortex`/`Córtex` label outside `term.cortex`, excluding protocol/CLI/path tokens (`aipex/agents/cortex.md`, `CORTEX?`, `aipex cortex`, `cortex.*`) (A13) |

All fixtures use invented harnesses, models, repos and accounts.

## 7. Open questions

All decided by author; owner may override.

1. Overlay registry or AIPe's own? Overlay now (`personas.cortex.yaml`), because `.aipe/` is read-only; the upstream proposal goes through `sync-upstream`.
2. Does a live Cortex take a `caps.parallel.max` slot? The first of each coordinator no (owner decision CX14, so a busy front can consult); further ones yes, so more Cortex cannot raise parallel spend unseen.
3. Frequency bands and the 3/5 event minimums: provisional, revised from the ledger after a few weeks of use, like Spec 010 §7.
4. How is away mode known without Agentistics? Only from the user's own words in the session; otherwise the user counts as present.
5. Are reports kept? `cortex/` is git-ignored state; what matters is adopted into committed files by the coordinator. No pruning in v1.
6. Is T4 (many fronts) counted for the nudge? No ledger signal exists; it stays a method trigger only.

## 8. Changes required elsewhere

Document rows are for the leader to apply in series; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md).

| Target | Change |
|---|---|
| Spec 003 §2 | Add role file `aipex/agents/cortex.md`: read-only advisor, no fixed `model:` (the launch always passes the route's model), tools limited to reading plus writing inside `cortex/<id>/`; launched only through `aipex cortex open` |
| Spec 004 §2 | `set` accepts `--role cortex`, `--superior` required (must be a leader or manager), and `--consult-id <id>` required for `cortex` (stored as `consultId`); `context` uses `consultId` to emit the §3.9 line |
| Spec 005 §2 | Role values add `cortex`; overlay registry `personas.cortex.yaml`; general Cortex (`repo: null`, `<workspace>/.claude/skills/<slug>/SKILL.md` with reference copy `personas/_general/<slug>/SKILL.md`); a `warnings[]` field in the JSON output (§5 Gaps) carrying `CORTEX_GENERAL_FALLBACK` |
| Spec 010 §3.2 | Flags `--consult`, `--trigger`, `--coordinator-rung`, `--coordinator-effort`, `--away`, and `--heavier-approved` |
| Spec 010 §5.2 | With `--consult`: the caller's first live Cortex is exempt from `LEADER_RESERVE` and from `CAP_PARALLEL`; a `limit` brake's `maxFronts` counts the tree's live Cortex beyond each coordinator's first instead of `parallelLive`; `CORTEX_EFFORT_CAPPED` in away mode |
| Spec 018 §3.6 F7 | A child labelled `aipex:cortex` is registered as `cortex`, not `worker` |
| Spec 010 §3.3 | Under profile shift: `--consult` with `max-quality` allows effort `max` (lifting the normal `high` cap on `silent`/`startsStrong`); T5 uses one ladder step up (Spec 010 §6.1) |
| Spec 010 §3.4 | `harnesses.<h>.launch` adds optional `readOnly` and `budget` declarations copied from Spec 020 §3.2.2 |
| Spec 010 §3.5 | Filter step removes candidates heavier than `--coordinator-rung` with `CORTEX_HEAVIER_SKIPPED` when `--consult --away` is set without `--heavier-approved`; order key `CROSS_PROVIDER` after approval level, only with `--consult` |
| Spec 010 §3.6 | Preset rows `cortex.budget.tokens`, `cortex.caps.perDayTokens` and the expected nudge band (§3.7, §3.8) |
| Spec 010 §3.8, §3.9 | Decision field `consult`; ledger line types `cortex.open` (with `account`), `cortex.approval` (with `caller`), `cortex.close` |
| Spec 010 §5.1 | `parallelLive` counts live Cortex except each coordinator's first (CX14) |
| Spec 010 §4.4 | One line: a Cortex is a worker; coordinators stay unrouted and `strongest` by default; `multimodel` makes `CROSS_PROVIDER` look for a third provider |
| Spec 012 §1.1, §1.2 | `cortex.*` keys and layers; tighten: `caps.*` lower, `budget.tokens` lower, `approval` only `ask-first` from workspace |
| Spec 012 §4.3 | `cortex.approval: leader-choice` and higher Cortex caps raise permissiveness or spend: human yes |
| Spec 012 §7.1 | `policy.json` / config schema adds `cortex.*` keys with `x-layers`, `x-risk`, and hard bounds (`cortex.caps.perLeader <= 3`, `cortex.caps.perManager <= 16`; `cortex.caps.perDayTokens >= 10,000`, lowered only by the workspace) |
| Spec 012 §7.2 | `term.cortex` en/pt and the Cortex codes of this spec |
| Spec 014 §5 | List `aipex/agents/cortex.md`, the Cortex context line and persona bodies under the existing caps |
| Spec 015 §3.1, §3.4 | `cortex/<id>/` (ignored), `personas.cortex.yaml`, `personas/<repo>/<slug>/`, and `personas/_general/<slug>/` (committed); ignore list adds `cortex/` |
| Spec 016 §3.2 | `cortex` object: `approval`, `caps.perLeader`, `caps.perManager`, `caps.perDayTokens`, `budget.tokens`, `budget.cost` |
| Spec 017 §3.2 | `ledger` adapter sums `cortex.close` usage with `outcome` lines |
| Spec 018 §3.1 | Section 4 of the handoff document lists kind `cortex` |
| Spec 019 §3.2 | Row "Cortex": session on a subtask, label `aipex:cortex`, manager approval by message, handback; the skill reads the session's away state and passes `--away` (scripts do not speak MCP) |
| Spec 020 §3.2.2 | Launch declares `readOnly.how` and `budget.how` |
| Spec 022 §3.3 | New slice 11 (Cortex), gate after slices 5, 7 and 8 |
| `specs/PHASE2-CODE-CHANGES.md` §1 | Update slice 11 gate to after slices 5, 7 and 8; update `role.mjs` (`--consult-id`/`consultId`), `route-core.mjs` (`--away`/`--heavier-approved`, `CORTEX_HEAVIER_SKIPPED`), and `aipex cortex` (`open --id`, `pending.json`, `account` on `cortex.open`, `caller` on `cortex.approval`) |
| `aipex/method/leadership.md` §2, §5 | Cortex row in the §2 roles table (on demand, read-only, coordinators call); §5 check-in/status messages include `aipex cortex status` |
| `aipex/method/dispatch.md` §2 | One line: a hard decision before a brief is a Cortex consult, not a writer dispatch; triggers in Spec 023 §3.2 |
| `aipex/skills/leadership/SKILL.md` | Pointer to the triggers and to `aipex cortex open`, within the 120-line cap |
| `README.md` | "What's inside" mentions the Cortex role; the with/without Agentistics table gains a Cortex row |

Left out on purpose: automatic consults, a Cortex that writes code, multi-question sessions, a separate Cortex ledger file, and learning the bands automatically.
