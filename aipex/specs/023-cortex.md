# Spec 023: Cortex, an on-demand heavy-reasoning worker for coordinators

Status: draft. Scope: the Cortex role, an on-demand worker on a heavier model and effort that answers one hard question for a leader or manager; who may call it, how many may run, how its model is chosen and approved, the fixed shape of its brief and report, its spend ledger, the anti-underuse nudge, its per-repo personas, and its two transports (with and without Agentistics). No code in this spec.
**Owner decisions 2026-11-24 (CX1-CX12):** fixed in §2.1 and cited as `CX<n>`; they are not reopened here.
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
| CX3 | Only leaders and managers call; a worker asks its leader | 3.2 |
| CX4 | 1 live Cortex per leader; more asks the manager, who decides alone (also when the user is away); 5 per manager tree, configurable; without a manager, more than 1 asks the user and away stays at 1 | 3.3 |
| CX5 | Approval of a model heavier than the leader's: `ask-first` (default) or `leader-choice` | 3.3 |
| CX6 | Router picks harness, model, effort per task; prefer another provider; leadership stays `strongest`; pairs with `multimodel` | 3.4 |
| CX7 | Read-only on code; writes its report and optional drafts; never commits, edits code or opens sessions | 3.6, 4 |
| CX8 | One question per consult; fixed input and output shape | 3.5, 3.6 |
| CX9 | Per-consult budget, ledger per Cortex rolled up per leader and manager, visible in check-in, counted in Spec 017 brakes and Spec 014 budget | 3.7 |
| CX10 | Triggers and an expected frequency band per preset; nudge, never force | 3.2, 3.8 |
| CX11 | A `cortex` persona per repo plus one cross-repo general Cortex | 3.9 |
| CX12 | With Agentistics: worker session on the leader's subtask, plan limits, manager approval by message. Without: native subagent or harness exec with model override, local ledger | 3.10 |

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
| T5 | The coordinator or its worker failed twice on the same thing | `--kind <unit kind>`, one ladder step up (Spec 010 §6.1) | `outcome` lines with a second `retry` or `failed` on one unit |
| T6 | Plan for a large refactor (several modules or repos) | `--kind design` | counted with T2 |

A trigger is a prompt to consider, not an order. The coordinator may answer it alone.

### 3.3 Concurrency and approval

A live Cortex is a consult with an `open` ledger line and no `close` line (§3.7), whatever its transport.

| Key (Spec 016) | Default | Meaning |
|---|---|---|
| `cortex.caps.perLeader` | `1` | live Cortex per coordinator session (a manager's own consults count in its own slot) |
| `cortex.caps.perManager` | `5` | live Cortex across a manager's whole tree, its own included |
| `cortex.approval` | `ask-first` | how a model heavier than the leader's is approved (below) |

A live Cortex also counts in `parallelLive` against `policy.caps.parallel.max` (Spec 010 §5.1), so a Cortex takes a worker slot instead of adding one (CX4 parsimony).

Opening one more than `perLeader`:

| Arrangement | Who decides | Rule |
|---|---|---|
| B, the leader has a manager | the manager, alone, without asking the user, also in away mode | approves only while the tree stays at or under `perManager` and the band of the Cortex account is `clear`; records it with `aipex cortex approve --id <id> --by-manager <session>` |
| A, no manager | the user, in one line | in away mode (Agentistics marks the session away, or the user said so) the cap stays at `perLeader`: no ask is sent, the consult waits |

Brakes (Spec 017 §3.7) bind before any approval: band `limit` or `unknown` keeps every coordinator at 1 live Cortex and the tree at `maxFronts` of that brake; band `stop` opens no new Cortex (exit 11 `BRAKE_STOP`).

Heavier than the leader (CX5): the Cortex rung is heavier when its class is higher, or its class is equal and its `capability` higher, or it is the leader's own rung at a higher effort (catalog of Spec 010 §3.4). The leader's rung is the one it was opened on (`policy.leadership`, Spec 010 §4.4), passed as `--coordinator-rung`.

| `cortex.approval` | First heavier consult in a session | Later heavier consults in that session |
|---|---|---|
| `ask-first` (default) | exit 10 `CORTEX_HEAVIER_ASK` with pending `<id>`; the user's yes (`aipex cortex approve --id <id> --quote "<words>"`) records `cortex.approval` with `caller` as a session-scoped allowance and lets `open --id <id>` proceed | free within the per-consult budget while `caller` matches `cortex.approval` (`kind: heavier`) |
| `leader-choice` | free within the budget | free within the budget |

In both modes the Spec 010 §3.7 approval of the rung still applies (floors, permissiveness, gates, approver), and opening above `perLeader` still follows the table above. Setting `leader-choice` raises permissiveness and needs the human yes of Spec 012 §4.3. Away mode reaches `open` via `--away` (auto-read from the Agentistics adapter when active, or passed explicitly without it per §7 Q4). In away mode with `ask-first` and no prior session `heavier` approval for `caller`, `open` passes `--away` without `--heavier-approved` to `route --consult`, which skips heavier candidates and picks the next candidate at or below the leader's weight (`CORTEX_HEAVIER_SKIPPED`).

### 3.4 Routing: model and effort

A Cortex is a worker, so the router sizes it; leadership stays unrouted (Spec 010 §2 principle 7) and the coordinators' default stays `strongest` (Spec 010 §4.4).

`aipex cortex open` calls `route (--kind <trigger kind> | --signals conflict) --consult --coordinator <harness> --coordinator-rung <rung> --coordinator-effort <effort> [--away] [--heavier-approved]`, using `--signals conflict` for T3 (Spec 010 §3.2-§3.3) and `--kind` for the other triggers. `--heavier-approved` is set when `cortex.approval` is `leader-choice` or `caller` already holds a session `heavier` approval in the ledger. The `--consult` flag changes only:

| Rule | Effect | Code |
|---|---|---|
| Read-only launch | the decision's `launch` uses the harness's read-only mode or the `cortex` role agent (§3.10) | `CONSULT_READONLY` |
| Effort floor | at least `high` for every trigger kind; `max` only under profile `max-quality` or on T5 | `CONSULT_EFFORT` |
| Skip unasked heavier in away | when `--away` is set without `--heavier-approved`, Spec 010 §3.5 removes candidates heavier than `--coordinator-rung` | `CORTEX_HEAVIER_SKIPPED` |
| Another provider first | new order key right after approval level: candidates whose harness and `family` differ from the coordinator's come first | `CROSS_PROVIDER` |
| Class | the kind's class after the profile shift (Spec 010 §3.3); `frontier` only on T5 (one ladder step) or by `policy.kinds` override | |

Everything else of Spec 010 (floors, gates, brakes, `LEADER_RESERVE`, mix, exits 10-13) applies unchanged. The decision gains `consult: { trigger, heavierThanLeader, crossProvider }`. With `policy.leadership.mode: multimodel`, the coordinator may already sit on another provider; `CROSS_PROVIDER` then prefers a third one when available.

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

`aipex cortex open` writes the brief to `cortex/<id>/brief.md` and prints its path with the launch.

### 3.6 Report: what the Cortex returns

Written by the Cortex to `cortex/<id>/report.md`, with these headings in this order, at most 60 lines:

| Heading | Content |
|---|---|
| Recommendation | the answer, at most 5 lines |
| Alternatives | at most 3, each with why it lost |
| Risks | at most 5, each with what would show it |
| Confidence | `low`, `medium` or `high`, plus one line why |
| Check next | at most 3 things it would verify before acting |
| Usage | tokens, cost (with unit) and minutes, each marked `measured` or `estimated` |

Drafts, when the brief allowed them, go to `cortex/<id>/drafts/` (at most 3 files). Nothing else is written. The coordinator reads the report, decides, and adopts: it moves any draft to its real place and commits it under its own name.

`aipex cortex close --id <id> [--result adopted|partial|discarded]` validates the headings (`CORTEX_REPORT_SHAPE` on a miss), records usage (§3.7) and compares `git status --porcelain` (tracked changes and untracked files outside `cortex/<id>/` and ignored state; or a non-ignored file-tree snapshot outside git) with the baseline captured at `open`: any modified or new file outside `cortex/<id>/` is warning `CORTEX_WROTE_CODE`, and the coordinator discards those changes.

### 3.7 Budget and ledger

| Key (Spec 016) | `conservative` | `moderate` | `liberal` | Layers |
|---|---|---|---|---|
| `cortex.budget.tokens` | 150,000 | 300,000 | 600,000 | default (preset), user, workspace (lower only), session |
| `cortex.budget.cost` | `null` | `null` | `null` | user only; a cap in the account's currency for pay-per-use accounts |

The budget is passed to the launch when the harness declares a way to cap a run (`budget.how`, to be declared by Spec 020 §3.2.2 (see §8)); otherwise it is stated in the brief and checked at `close`. An overrun is warning `CORTEX_OVER_BUDGET` and counts for the nudge's upper side (§3.8). A coordinator may raise one consult's budget once with the same approval as a heavier rung (§3.3).

Ledger: the Spec 010 §3.9 file, three new line types, same 2 KB cap and privacy rules (no prompt text, no path outside the workspace, accounts by id):

| Line `t` | Fields |
|---|---|
| `cortex.open` | `id`, `at`, `caller`, `manager`, `trigger`, `decision` (route id or `null`), `account` (id or `null`), `rung`, `effort`, `heavierThanLeader`, `crossProvider`, `routed`, `budget`, `transport` (`agentistics` or `native`) |
| `cortex.approval` | `id`, `at`, `caller`, `kind` (`overCap`, `heavier`, `budget`, or `rung`), `by` (`self`, `manager:<id>`), `quote` (at most 200 characters) |
| `cortex.close` | `id`, `at`, `result`, `tokens`, `cost`, `unit`, `minutes`, `estimated`, `warnings` |

Rollups are computed, never stored: per Cortex (one `id`), per leader (`caller`), per manager (`manager`). The `ledger` adapter of Spec 017 §3.2 sums `cortex.close` usage with `outcome` lines, so Cortex spend reaches the brakes even without another source; with Agentistics the plan limits already see it. CX9's Spec 014 part is the context cap (A14), and spend rolls up through Spec 017 only.

Check-in: `aipex cortex status [--leader <id> | --manager <id>] [--json]` prints one line per coordinator, for example `Cortex: 1 live of 1 · 3 consults in 14 days · 410k tokens (est 3.10 usd) · band clear · nudge none`. The leader's check-in (`method/leadership.md §5`) includes it. It adds nothing to SessionStart.

### 3.8 Anti-underuse nudge

Measured per workspace over a rolling 14 days from the ledger: `events` = trigger events of §3.2 (T1, T2, T3, T5, T6), `consults` = `cortex.open` lines, `rate = consults / events`.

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
| Hire | `aipex cortex hire --repo <r> \| --general`: the name comes from the person, as in the dev and QA hire flow; the body is a template filled from the brain (repo purpose, stack, paths) and points to that repo's dev persona instead of copying it. No subagent per repo |
| Body | the report shape of §3.6, the read-only rule, and pointers; within the Spec 014 §5 caps |

Role registry (Spec 004): `aipex cortex open` registers the Cortex session (runs `role.mjs set --role cortex --superior <coordinator> --consult-id <id>`); the superior must hold `leader` or `manager`, and `--consult-id` is required for `cortex` and stored as `consultId` on the role record. The SessionStart line for a Cortex session reads `Role: cortex for <superior>. Read-only on code; one question; report at cortex/<consultId>/report.md.` and counts inside the 1,200-character total.

### 3.10 Two transports

| Step | With Agentistics (adapter active, Spec 019 §3.1) | Without Agentistics |
|---|---|---|
| Open | the leader creates a subtask `Cortex: <question>` and opens a worker session through the adapter's launcher, filed on that subtask (Spec 019 §3.2 unit rule), native role `worker`, label `aipex:cortex` | the harness's native subagent with the route's model passed explicitly, using role file `agents/cortex.md` (read-only tools, no fixed model); or the harness's own exec from `launch.argv` with its read-only mode |
| Limits | `agentistics` origin of Spec 017 (plan limits) | `cli`, `manual` or `ledger` origins of Spec 017 |
| Manager approval | `agentistics_session_message(kind="question")` from leader to manager; the manager answers and runs `aipex cortex approve --by-manager` | any message channel the sessions share; the same `approve` command records it |
| Handback | `kind="handback"` without `awaiting`, pointing to `report.md` | the subagent's final message points to `report.md` |
| Ledger | local ledger, `transport: agentistics` | local ledger, `transport: native` |
| Handoff | a live Cortex session is a row in section 4 of the handoff document (kind `cortex`) and is adopted like a worker (Spec 018 §3.5) | a Cortex subagent does not transfer (Spec 018 §3.6 F6): the outgoing coordinator waits for it or closes it as `discarded` |

Degradation: `agentistics.mode: on` without signals warns `AGENTISTICS_UNAVAILABLE` and takes the native path. A harness with no way to pass a model gets no Cortex on it (`MODEL_NULL` or exit 13, Spec 010 §3.5), never the session's own model by default. A harness with no read-only mode still runs, protected by the snapshot check of §3.6.

### 3.11 CLI

All commands use the Spec 012 envelope and exit meanings.

| Command | Behaviour | Exits |
|---|---|---|
| `aipex cortex open (--question "<q>" --trigger T<n> [--context <ptr>]... [--drafts none\|spec\|plan] [--budget-tokens n] [--repo r] [--away] \| --id <id>) [--json]` | checks caller role, brakes, caps and approval mode; routes (§3.4). If blocked at exit 5 or 10, allocates `<id>`, writes `brief.md` and `cortex/<id>/pending.json` (no `cortex.open`, so not live), and returns `<id>`. `--id <id>` resumes a pending consult once an unused `cortex.approval` matches `<id>`. On success writes `brief.md`, the baseline snapshot and `cortex.open`, and prints the launch | 0 launch; 2 not a coordinator, bad input, or unknown/used `--id`; 5 `CORTEX_OVER_CAP` needs the manager or the user; 10 rung approval (Spec 010) or `CORTEX_HEAVIER_ASK`; 11, 12, 13 from the router |
| `aipex cortex approve --id <id> (--quote "<words>" \| --by-manager <session>)` | resolves a pending consult `<id>`; records `cortex.approval` with `caller` (and forwards `--quote` to `route approve` when a Spec 010 `decision` is pending); manager approval (`--by-manager`) never satisfies a Spec 010 `approver` gate; makes that consult openable once via `open --id <id>` | 0; 2 unknown/non-pending `<id>` or `--by-manager` names a session that is not the caller's manager |
| `aipex cortex close --id <id> [--result r] [--tokens n --cost x --minutes m]` | validates the report, records usage and warnings | 0; 3 report missing or `CORTEX_REPORT_SHAPE` |
| `aipex cortex status [--leader id \| --manager id] [--json]` | live count, caps, rollups, band, nudge | 0 |
| `aipex cortex hire --repo <r> \| --general` | §3.9 | 0; 5 needs the person's name for the persona |

## 4. Limits

- One question per consult; report at most 60 lines; at most 3 alternatives, 5 risks, 3 checks, 3 drafts.
- A Cortex never edits code, commits, pushes, opens sessions or dispatches subagents; it writes only inside `cortex/<id>/`.
- `cortex.caps.perLeader` at most 3 and `cortex.caps.perManager` at most 10, whatever the layer; workspace may only lower them.
- No SessionStart line for sessions that are not a Cortex; the Cortex line counts inside the 1,200 characters of Spec 014 §4.2.
- `agents/cortex.md` and any Cortex persona body stay within Spec 014 §5 (300-character description, 120-line body).
- No telemetry; the ledger never leaves the machine; no prompt text in the ledger.
- The nudge never blocks, never opens a consult, and never appears in `--json` stdout other than as a field.

## 5. Acceptance criteria

- A1. `aipex cortex open` from a `worker` or a session with no role exits 2 `CORTEX_COORDINATOR_ONLY` and writes nothing.
- A2. A second live Cortex for one leader exits 5 `CORTEX_OVER_CAP`; in arrangement B `approve --by-manager <its manager>` opens it while the tree is at or under 5; a sixth in the tree is refused even with the manager's approval.
- A3. In arrangement A, a live Cortex above `cortex.caps.perLeader` needs the user's quoted yes; in away mode no question is emitted and the cap stays at `cortex.caps.perLeader` (1 by default).
- A4. With `ask-first`, the first heavier-than-leader consult in a session exits 10 `CORTEX_HEAVIER_ASK`; after the yes, a second heavier consult in the same session opens without asking; with `leader-choice` none asks. In both modes a Spec 010 §3.7 `ask` or `approver` still exits 10.
- A5. With band `stop` no Cortex opens (exit 11); with band `limit` the per-leader cap is 1 whatever the approvals.
- A6. `--consult` decisions carry effort at least `high`, a read-only launch, and order a different-provider candidate first when one passes every filter (`CROSS_PROVIDER`).
- A7. A live Cortex counts in `parallelLive`: with `caps.parallel.max: 3` and two live workers, a Cortex fills the last slot and a further worker exits 11.
- A8. `close` refuses a report missing any §3.6 heading (`CORTEX_REPORT_SHAPE`) and flags `CORTEX_WROTE_CODE` when a tracked or untracked file outside `cortex/<id>/` changed or appeared after `open`.
- A9. Every consult produces `cortex.open` and `cortex.close` lines; `status` rolls them up per Cortex, leader and manager; the Spec 017 `ledger` adapter includes `cortex.close` usage.
- A10. With 3 trigger events and no consult in 14 days, `status` shows `CORTEX_UNDERUSED`; above the preset band it shows `CORTEX_OVERUSED`; neither changes any exit code.
- A11. `resolve --repo r --role cortex` returns the repo persona, or the general one with `CORTEX_GENERAL_FALLBACK`; nothing is written under `.aipe/`.
- A12. Without Agentistics the whole flow runs on the native path with `transport: native`; with the adapter active the session is filed on a subtask, never the task root.
- A13. Renaming the labels in the term table changes every human message; user-facing message catalogs and templates hold no hardcoded label outside `term.cortex` (grep test, excluding protocol, CLI, role-id and path tokens such as `agents/cortex.md`, `CORTEX?`, `aipex cortex`, `cortex.*`).
- A14. Budget test: `agents/cortex.md`, the Cortex SessionStart line and a sample persona pass Spec 014 caps.

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit | caps and approval matrix (A/B, away, `ask-first`/`leader-choice`, bands), heavier-than-leader comparison, rollups, Spec 017 `ledger` adapter summing `cortex.close` usage with `outcome` lines (A9), nudge bands with fake clock `AIPEX_NOW`, report-shape parser |
| Router fixtures | `--consult` per trigger kind (including `--signals conflict` for T3) × preset, `parallelLive` counting live Cortex against `caps.parallel.max` (A7), `--away` skipping unasked heavier (`CORTEX_HEAVIER_SKIPPED`), cross-provider order, effort floor, heavier flag, exits 10/11/13 (Spec 010 §10 fixture set) |
| CLI integration | `open` (including pending exit 5/10, `approve --id`, `open --id`), `close`, `status`, `hire` in a temp workspace and `AIPEX_HOME`; tracked+untracked snapshot check; ledger lines (`cortex.open`, `cortex.approval` with `caller`, `cortex.close`); nothing under `.aipe/` |
| Resolver | repo persona, general fallback, overlay registry, byte-equal reference copy (`personas/<repo>/<slug>/` and `personas/_general/<slug>/`) |
| Adapter | fake Agentistics: subtask filing, manager approval by message, handback; absent adapter takes the native path |
| Budget | `tests/budget.test.mjs` covers the new role file, persona sample and context line |
| Static / grep | grep over user-facing message files confirms no hardcoded `Cortex`/`Córtex` label outside `term.cortex`, excluding protocol/CLI/path tokens (`agents/cortex.md`, `CORTEX?`, `aipex cortex`, `cortex.*`) (A13) |

All fixtures use invented harnesses, models, repos and accounts.

## 7. Open questions

All decided by author; owner may override.

1. Overlay registry or AIPe's own? Overlay now (`personas.cortex.yaml`), because `.aipe/` is read-only; the upstream proposal goes through `sync-upstream`.
2. Does a live Cortex take a `caps.parallel.max` slot? Yes, so more Cortex cannot raise parallel spend unseen.
3. Frequency bands and the 3/5 event minimums: provisional, revised from the ledger after a few weeks of use, like Spec 010 §7.
4. How is away mode known without Agentistics? Only from the user's own words in the session; otherwise the user counts as present.
5. Are reports kept? `cortex/` is git-ignored state; what matters is adopted into committed files by the coordinator. No pruning in v1.
6. Is T4 (many fronts) counted for the nudge? No ledger signal exists; it stays a method trigger only.

## 8. Changes required elsewhere

Document rows are for the leader to apply in series; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md).

| Target | Change |
|---|---|
| Spec 003 §2 | Add role file `agents/cortex.md`: read-only advisor, no fixed `model:` (the launch always passes the route's model), tools limited to reading plus writing inside `cortex/<id>/`; launched only through `aipex cortex open` |
| Spec 004 §2 | `set` accepts `--role cortex`, `--superior` required (must be a leader or manager), and `--consult-id <id>` required for `cortex` (stored as `consultId`); `context` uses `consultId` to emit the §3.9 line |
| Spec 005 §2 | Role values add `cortex`; overlay registry `personas.cortex.yaml`; general Cortex (`repo: null`, `<workspace>/.claude/skills/<slug>/SKILL.md` with reference copy `personas/_general/<slug>/SKILL.md`); warning `CORTEX_GENERAL_FALLBACK` |
| Spec 010 §3.2 | Flags `--consult`, `--coordinator-rung`, `--coordinator-effort`, `--away`, and `--heavier-approved` |
| Spec 010 §3.3 | Under profile shift: `--consult` with `max-quality` allows effort `max` (lifting the normal `high` cap on `silent`/`startsStrong`); T5 uses one ladder step up (Spec 010 §6.1) |
| Spec 010 §3.4 | `harnesses.<h>.launch` adds optional `readOnly` and `budget` declarations copied from Spec 020 §3.2.2 |
| Spec 010 §3.5 | Filter step removes candidates heavier than `--coordinator-rung` with `CORTEX_HEAVIER_SKIPPED` when `--consult --away` is set without `--heavier-approved`; order key `CROSS_PROVIDER` after approval level, only with `--consult` |
| Spec 010 §3.6 | Preset rows `cortex.budget.tokens` and the expected nudge band (§3.7, §3.8) |
| Spec 010 §3.8, §3.9 | Decision field `consult`; ledger line types `cortex.open` (with `account`), `cortex.approval` (with `caller`), `cortex.close` |
| Spec 010 §5.1 | `parallelLive` counts live Cortex |
| Spec 010 §4.4 | One line: a Cortex is a worker; coordinators stay unrouted and `strongest` by default; `multimodel` makes `CROSS_PROVIDER` look for a third provider |
| Spec 012 §1.1, §1.2 | `cortex.*` keys and layers; tighten: `caps.*` lower, `budget.tokens` lower, `approval` only `ask-first` from workspace |
| Spec 012 §4.3 | `cortex.approval: leader-choice` and higher Cortex caps raise permissiveness or spend: human yes |
| Spec 012 §7.1 | `policy.json` / config schema adds `cortex.*` keys with `x-layers`, `x-risk`, and hard bounds (`cortex.caps.perLeader <= 3`, `cortex.caps.perManager <= 10`) |
| Spec 012 §7.2 | `term.cortex` en/pt and the Cortex codes of this spec |
| Spec 014 §5 | List `agents/cortex.md`, the Cortex context line and persona bodies under the existing caps |
| Spec 015 §3.1, §3.4 | `cortex/<id>/` (ignored), `personas.cortex.yaml`, `personas/<repo>/<slug>/`, and `personas/_general/<slug>/` (committed); ignore list adds `cortex/` |
| Spec 016 §3.2 | `cortex` object: `approval`, `caps.perLeader`, `caps.perManager`, `budget.tokens`, `budget.cost` |
| Spec 017 §3.2 | `ledger` adapter sums `cortex.close` usage with `outcome` lines |
| Spec 018 §3.1 | Section 4 of the handoff document lists kind `cortex` |
| Spec 019 §3.2 | Row "Cortex": session on a subtask, label `aipex:cortex`, manager approval by message, handback |
| Spec 020 §3.2.2 | Launch declares `readOnly.how` and `budget.how` |
| Spec 022 §3.3 | New slice 11 (Cortex), gate after slices 5, 7 and 8 |
| `specs/PHASE2-CODE-CHANGES.md` §1 | Update slice 11 gate to after slices 5, 7 and 8; update `role.mjs` (`--consult-id`/`consultId`), `route-core.mjs` (`--away`/`--heavier-approved`, `CORTEX_HEAVIER_SKIPPED`), and `aipex cortex` (`open --id`, `pending.json`, `account` on `cortex.open`, `caller` on `cortex.approval`) |
| `method/leadership.md` §2, §5 | Cortex row in the §2 roles table (on demand, read-only, coordinators call); §5 check-in/status messages include `aipex cortex status` |
| `method/dispatch.md` §2 | One line: a hard decision before a brief is a Cortex consult, not a writer dispatch; triggers in Spec 023 §3.2 |
| `skills/leadership/SKILL.md` | Pointer to the triggers and to `aipex cortex open`, within the 120-line cap |
| `README.md` | "What's inside" mentions the Cortex role; the with/without Agentistics table gains a Cortex row |

Left out on purpose: automatic consults, a Cortex that writes code, multi-question sessions, a separate Cortex ledger file, and learning the bands automatically.
