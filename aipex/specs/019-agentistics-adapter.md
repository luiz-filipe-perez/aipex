# Spec 019: Optional Agentistics adapter, Nay and occasional hint

Status: implemented; audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: optional integration between AIPEx and Agentistics (roles, tasks, subtasks, groups, handbacks, leadership handoff actions, usage-limit ingestion), the Nay personal assistant parallel to the manager, and an occasional command-output hint for Agentistics. Everything in AIPEx works without Agentistics. Resolves review findings C6 and C7. No code in this spec.
Related: [Spec 004](004-role-registry.md) (role registry), [Spec 012](012-config-management.md) (configuration layers, journal, approval), [Spec 014](014-token-budget.md) (context budget), [Spec 015](015-state-paths-migration.md) (state paths), [Spec 016](016-effective-config.md) (effective configuration), [Spec 017](017-usage-limits.md) (usage-limit record), [Spec 018](018-leadership-handoff.md) (leadership handoff: document and method in the core, step engine in this adapter), [Spec 022](022-verification-release.md) (verification matrix).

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

AIPEx can run alone or alongside Agentistics (`agentop` CLI and `agentistics_*` MCP tools). Today three gaps prevent a clean, optional boundary:

| Finding | Current state | Effect |
|---|---|---|
| C6. Adapter promises exceed local script | `aipex/scripts/role.mjs:173-187` updates local role files only (`Spec 004 §2`), while `aipex/skills/leadership/SKILL.md` ("Hand-off and adoption") says `inherit` adopts live workers. Spec 018 §3.5 defines five abstract adapter operations, and Spec 017 §3.2 defines an `agentistics` limits origin, both waiting on this concrete mapping | Without a concrete mapping and result vocabulary, a leader swap leaves workers under the old parent in Agentistics and limits readings remain unnormalized |
| C7. Nay and leadership conflict | `aipex/method/leadership.md §1, §3, §4` says the PE chooses arrangement A or B and nobody promotes itself; an unguarded assistant could act as an unapproved manager or override an existing session's role | Who coordinates, who talks to whom, and who may open a manager session become ambiguous |
| Unbounded hint risk | An integration hint placed in `SessionStart` or repeated on every command would burn fixed context (`specs/014-token-budget.md:92`) and nag users who chose not to install Agentistics | Violates the token budget and the zero-cost rule for unused features |

## 2. Principles

1. **Strictly optional and additive.** Every AIPEx command, hook, skill, role transition and limit check works when Agentistics is absent or `"off"`. No command fails because `agentop` or `agentistics_*` is missing.
2. **Scripts never speak MCP.** Node scripts (`aipex/scripts/role.mjs`, `aipex limits`, `aipex config`) read and write local state (`Spec 015`) and emit JSON or accept piped JSON. The model (guided by the `agentistics` skill) or a thin CLI runner invokes MCP tools and feeds results back (`Spec 018 §3.5`, `Spec 017 §3.2`).
3. **One source of truth per fact.** The AIPEx registry (`.aipex/roles/` per `Spec 015 §3.1`) owns `role` (including `manager`), `superior`, `product` and `front`. Agentistics owns live session state, native parent (`startedBy`), task/subtask filing and sidebar group. Divergences are surfaced as warnings, never auto-mutated silently.
4. **Nay is parallel, never a self-appointed boss (D6).** Nay is an Agentistics feature, native in AIPEx: she exists only when Agentistics is present, with no switch of her own (owner decision 2026-11-24). She is a personal assistant parallel to the manager: she reads summaries, talks to the manager before front leaders, and may open a new manager session when multi-front contention requires one, only after the user's yes for that opening, while never changing an existing session's role or hiding the owner's decision.
5. **Zero injected context for hints or absent features.** Without Agentistics (absent or `agentistics.mode: "off"`), Nay adds 0 characters to `SessionStart` and writes no files. The occasional hint is on by default (owner decision 2026-11-24) and still adds 0 characters to any injected context: it appears only in interactive human CLI output, never in `SessionStart`, skill bodies or `--json` stdout, at most once every 7 days, never with the same text twice in a row, and one command turns it off.

## 3. Contract

### 3.1 Configuration and detection

Configuration keys are owned by [Spec 012](012-config-management.md) and stored in `config.json` (`Spec 015 §3.1–3.2`):

| Key | Type & Default | Allowed layers (`Spec 012 §1.1`) | Meaning |
|---|---|---|---|
| `agentistics.mode` | `"auto" \| "on" \| "off"`, default `"auto"` | `user`; `workspace` may only set `"off"` (tighten-only, `Spec 015 §3.5`) | Master switch for the adapter |
| `hints.agentistics` | `boolean`, default `true` (owner decision 2026-11-24) | `user` only | Enables the occasional CLI stdout hint (§3.6); `aipex hints off` sets it to `false` |
| `hints.periodDays` | `integer`, range `7..365`, default `7` (owner decision 2026-11-24) | `user` only | Minimum days between two hints; can only make the hint rarer than once a week |

These three keys are carried by the effective object of Spec 016 §3.2 (`agentistics`, `hints`) and stored and approved per Spec 012 §1.1. `role.mjs` reads them from that object, never from a layer file.

Nay has no key (owner decision 2026-11-24): no `nay.enabled` and no `nay.openManager`. She is present exactly when the adapter is active (detection below) and absent when it is inactive, so `agentistics.mode: "off"` (user, or workspace tightening) also turns her off. Opening a manager session needs the user's yes each time (§3.5).

**Detection (`auto` resolution):**

1. If effective `agentistics.mode === "off"`, the adapter is **inactive**: no handoff step engine (`Spec 018 §3.5`), no Nay, no mirroring.
2. Otherwise, check three signals without network calls:
   - **S1 (session env):** `AGENTOP_MANAGED_ID` is non-empty in `process.env` (also the last fallback of `sessionId()` in `aipex/scripts/role.mjs`, after the hook `session_id`; owner decision 2026-11-24).
   - **S2 (CLI liveness):** `agentop` binary resolves on `PATH` and `agentop session ls --json` exits 0 within 5 seconds (`aipex/scripts/role.mjs:113`). The probe reads the output through a temporary file, because `agentop` cuts its output at 64 KiB when stdout is a pipe. On Windows an `agentop` installed as a `.cmd` shim is started through the shell, with fixed arguments only (`aipex/scripts/lib/win-cmd.mjs`); the same holds for the harness CLI version check (046).
   - **S3 (MCP tools):** `agentistics_*` tools are present in the session's tool declarations (visible to the model/skill).
3. In `"auto"`, any of S1, S2 or S3 activates the corresponding capability (S1/S2 for CLI liveness and the handoff step engine `aipex agentistics handoff` of `Spec 018 §3.5`; S3 for MCP mirroring). In `"on"`, missing signals produce warning `AGENTISTICS_UNAVAILABLE` and fall back to local behavior without crashing.

### 3.2 Core adapter mapping: role, task, subtask, group, handback and liveness

| AIPEx concept | Agentistics primitive | Adapter rule |
|---|---|---|
| **Session ID** | `AGENTOP_MANAGED_ID` or `conversationId` | Recognized automatically by `sessionId()` as its last fallback: after `--session`, `AIPEX_SESSION_ID`, `sessionIdEnv` and the hook `session_id`, so roles registered under the conversation id in phase 1 keep matching (owner decision 2026-11-24) |
| **Liveness (`liveIds`)** | `agentop session ls --json` | When user `liveSessionsCommand` (`aipex/scripts/role.mjs:109-116`) is unset and S2 holds, the adapter filters `sessions[]` where `status === "running"` and returns their `id` set |
| **Role (`leader`, `worker`)** | `agentistics_session_role(role="leader"\|"worker")` | After `aipex-role set`, the skill mirrors `leader` or `worker` to `agentistics_session_role`. Before claiming `leader`, check `agentistics_sessions` for an existing live leader on the same task |
| **Role (`manager`, B)** | `agentistics_session_role(role="leader")` + `agentistics_session_leads` | Agentistics has no native `manager` role. The adapter sets local role `manager`, calls `agentistics_session_role(role="leader")`, files the session on a management task (`label: "aipex:manager"`), and declares led front tasks via `agentistics_session_leads(add=[...])` |
| **Front & Task** | `agentistics_task_create`, `agentistics_task_session` | One Agentask task per front (arrangement B adds one `Management` task). The front leader files directly on the task (`agentistics_task_session(ref=taskId, sessionId=leaderId)` with **no** `subtaskId`) |
| **Unit & Subtask** | `agentistics_task_subtask`, `agentistics_task_session` | One subtask (or subtask group, `isGroup: true`) per work unit. A worker is **always** filed with `subtaskId` (`agentistics_task_session(ref=taskId, sessionId=workerId, subtaskId=unitId)`). Filing a worker on the task root is refused (`leader_only`); filing on a subtask that has `parentGroupId` is refused (`subtask_in_group`—file on the group id instead) |
| **Cortex** | `agentistics_task_subtask`, `agentistics_task_session`, `agentistics_session_message(kind="question"\|"handback")` | A Cortex is a session on a subtask `Cortex: <question>`, label `aipex:cortex`, native role `worker`. Manager approval is a `question` message answered by the manager; the report returns as a `handback`. The skill reads the session's away state and passes `--away` to `aipex cortex open` (scripts do not speak MCP). [Spec 023](023-cortex.md) §3.10 |
| **Cross-repo worker (F3)** | Spawn without `--task`, then `agentistics_task_session` | When a worker runs in a repository different from the task's inherited repo, spawn without `--task` and link afterwards via `agentistics_task_session(ref=taskId, sessionId=workerId, subtaskId=unitId)` (`Spec 018 §3.6 F3`) |
| **Sidebar Group** | `agentistics_session_groups`, `agentistics_session_group_create`, `agentistics_session_group_edit` | Naming convention `<Product>/<Front>` (or `<Product>/Management` in B). Always call `agentistics_session_groups` first and reuse an existing group before creating one |
| **Handback & Status** | `agentistics_session_message(to, kind="handback"\|"block"\|"question", body, awaiting?)`, `agentistics_task_status` | Start unit → `in_progress`; milestone → `agentistics_task_comment` on the `subtaskId`; partial pause → `kind="handback"` with one-line `awaiting` (<=200 chars, keeps worker open and `in_progress`); final worker delivery → `kind="handback"` without `awaiting` (moves subtask to `in_review`). **Never** set `done` from an agent; only the owner marks `done` |
| **Roster & Context** | `role.mjs roster`, `role.mjs context` | When S2 provides task/group metadata, `roster` appends `GROUP` and `TASK` columns (`aipex/scripts/role.mjs:191`). In `SessionStart` (`aipex/scripts/role.mjs:206-223`), if local role is `leader`/`manager` but the native session label lacks `[ LEADER ]` / `[ LÍDER ]`, emit a one-line factual warning (`ROLE_MISMATCH`); never auto-mutate. The native label is the `label` field of the probe answer; `sessionId()` skips `AGENTOP_MANAGED_ID` when `agentistics.mode` is `off` (slice 3) |

### 3.3 Implementing Spec 018 abstract handoff operations (C6, C8, D5)

The `role` ack here comes from `changed: true`; the read-back verification is Spec [033](033-role-declare-verify.md) (skill side).

This section implements the five abstract adapter operations required by [Spec 018 §3.5](018-leadership-handoff.md) in the exact measured order: `role` → `link` → `group` → `adopt:<id>` → `notify:<id>` → `retire`.

The automated handoff is an Agentistics feature (owner decision 2026-11-24): the step engine that sequences these operations (command `aipex agentistics handoff`, with `--status` and `--ack`, `Spec 018 §3.5-3.7`) ships in this adapter, never in AIPEx core, and exists only while the adapter is active. AIPEx core keeps only the handoff document, the method and the minimal `inherit`. When Agentistics already performed a handoff natively, each operation answers `already` and the engine changes nothing, so AIPEx never runs over a native handoff.

| Spec 018 Operation | Agentistics call(s) | Normalized result code mapping (`--ack <step> --result ok\|failed --code <code>`) |
|---|---|---|
| `session.setRole(session=NEW, role)` | `agentistics_session_role(ref=NEW, role="leader")` (both `leader` and `manager` map to `"leader"` natively) | `changed: true` → `ok`; `changed: false` / already leader → `already`; tool missing/timeout → `unavailable`; permission refusal → `denied`; other error → `error`<br>**Spec 033:** `ok`/`already` only count after a read-back (`agentistics_session_role(ref=NEW)`) passes `role assert`; the engine takes it as `--readback` on `--ack role` and fails the step with `ROLE_MISMATCH`/`ROLE_UNVERIFIED` otherwise.
| `task.linkSession(task, session=NEW)` | If `task` is `{ ledBy: OLD }`, resolve `task` from `agentistics_tasks` / `agentistics_sessions` where `OLD` was filed on the task root. Then call `agentistics_task_session(ref=task, sessionId=NEW)` (omit `subtaskId`). If `role === "manager"`, also call `agentistics_session_leads(add=oldLeads)` | Linked (`movedFrom` null or DIFFERENT) → `ok`; already filed on same task → `already`; 422 `leader_only` → `leader_only` (triggers `Spec 018 F1` reset of `role`); 422 `no_such_task` → `no_such_task`; permission refusal → `denied`; tool absent → `unavailable` |
| `session.setRole(session=NEW, role, retirePredecessor=OLD)` | `agentistics_session_role(ref=NEW, role="leader", retirePredecessor=OLD)`, used only to move the leader role off `OLD`; Agentistics ends the `OLD` session after its current turn, within 10 minutes (measured 2026-11-24), so this step runs last (`Spec 018 §3.5`) | Retired or `retire.held` (queued for turn end) → `ok`; already retired → `already`; `no_task` refusal → `no_task` (triggers `Spec 018 F2` reset of `link`); `OLD` not live / not found → `not_live` (tolerated per `Spec 018 F4`); tool absent → `unavailable` |
| `group.join(session=NEW, like=OLD)` | Read `agentistics_session_groups`; find group containing `OLD` (or matching `<product>/<front>`). If found, `agentistics_session_group_edit(id=groupId, addSessions=[NEW])` | Added → `ok`; `NEW` already in group → `already`; `OLD` had no group → `no_group` (tolerated); tool absent → `unavailable` |
| `session.adopt(child=<id>, parent=NEW)` | If a native reparent tool (`agentistics_session_adopt` or `agentop session reparent <id> --to <NEW>`) exists, call it; otherwise do **not** edit Agentistics server files directly—return `unsupported` | Native reparent succeeded → `ok`; `startedBy.id === NEW` already → `already`; child dead/stopped → `not_live` (tolerated); no native reparent API → `unsupported` (tolerated with warning `WORKER_PARENT_STALE` per `Spec 018 F5`, and `notify:<id>` instructs the worker to pass `to=NEW` in `agentistics_session_message`) |
| `session.switchAccount(session=ID, account=REF)` | `agentistics_session_switch_account` / `agentop session switch-account` on limit/account swaps (`Spec 018 §3.9`) | Switched → `ok`; already on target account → `already`; session not live → `not_live`; no target account → `no_account`; permission refusal → `denied`; unsupported → `unsupported`; tool missing/timeout → `unavailable`; other error → `error` |
| `session.listChildren(OLD)` | Read every live session: `agentop session ls --json` when available, else `agentistics_sessions` with a limit of at least 65, so truncation never hides a child under the 64-subordinate cap of `Spec 018 §4`; filter live sessions with `startedBy.id === OLD` | Returns `[{ id, live: true }]` for pre-`inherit` reconciliation (`Spec 018 §3.6 F7`), or `unavailable` |

**Ban on server-file mutation:** The adapter MUST NOT directly edit internal Agentistics server files (such as `managed-sessions.json`, which the server overwrites). Until native reparenting lands in Agentistics, `session.adopt` returns `unsupported` cleanly and relies on `Spec 018`'s mandatory `notify:<id>` step so every live worker hands back to `to=NEW`.

### 3.4 Implementing Spec 017 usage-limit ingestion

When `agentistics` is enabled in `limits.sources` (`Spec 017 §3.7`), the skill calls `agentistics_plan_limits` and pipes the JSON to `aipex limits ingest --origin agentistics -` (`Spec 017 §3.2, §3.10`).

**Field mapping to `aipex/limits-observations/1`:**

| `agentistics_plan_limits` field | Spec 017 observation field | Rule |
|---|---|---|
| Per-harness / per-account entry (`harness`, account id/label) | `harness`, `accountRef = sha256(harness + ":" + sourceAccountId)` | Matched against effective `accounts[].id` (`Spec 017 §3.4`). Unmapped → failure `ACCOUNT_UNMAPPED` |
| Shape measured 2026-11-24 | `{ budgets: [ { harness, account, accountLabel, plan, fiveHourPct, weekPct, weekResetsAt, updatedAt, stale, paceStatus, status, ... } ] }`; times in epoch milliseconds | The mapper accepts `budgets[]` or a bare array, `account` as the source identity, `weekResetsAt` or `weekResetAt`, epoch ms or ISO; `updatedAt` gives `observedAt` |
| `fiveHourPct` (0..100), `fiveHourResetAt` | `windows[]` entry `{ id: "5h", kind: "rolling", span: "PT5H", unit: "pct", used: fiveHourPct, cap: 100, usedPct: fiveHourPct, remainingPct: 100 - fiveHourPct, remaining: 100 - fiveHourPct, resetAt }` | If `fiveHourPct` is null/absent for a harness (`no-reading`), emit failure `NO_READING` for that harness |
| `weekPct` (0..100), `weekResetAt` | `windows[]` entry `{ id: "week", kind: "fixed", span: "P7D", unit: "pct", used: weekPct, cap: 100, usedPct: weekPct, remainingPct: 100 - weekPct, remaining: 100 - weekPct, resetAt }` | Included when present |
| `paceStatus` (`"over" \| "on" \| "under"`) | `windows[].pace` | Mapped directly (`Spec 017 §3.6`) |
| `status === "hold"` | `blocked: true` | Else `blocked: false` (`Spec 017 §3.1`) |
| `stale: true` or timestamp | `observedAt` | `stale: true` is stored as `sourceStale: true` on the observation and `observedAt` is left as reported; `Spec 017 §3.5` classifies it as `stale` whatever the age and whatever `limits.ttlMinutes.agentistics` says |
| Plan names / billing labels | **Discarded** | Billing is never inferred from `plan_limits` (`D7`, `Spec 017 §2.5, §3.2`); nor is plan size: capacity comes only from the plan the person declared (`Spec 017 §3.1`, owner decision 2026-11-24) |
| `recommendation` (`harness`, `model`, `cadence.parallel`) | **Discarded from limits record** | `Spec 017 §3.2`: advice is not a limit. The router (`Spec 010`) decides model and parallelism from effective policy (`Spec 016`) and normalized limits (`Spec 017`); if the router's choice differs from `recommendation`, the router logs `agentisticsDisagreed: true` in its ledger |

### 3.5 Nay: personal assistant parallel to the manager (C7, D6)

Nay is Agentistics's built-in personal assistant (`own-agent` chat and `agentistics_nay_call`). In AIPEx she is governed by an explicit exception in `aipex/method/leadership.md`:

| Situation | Nay's role and behavior |
|---|---|
| **Without Agentistics** (not detected, or `agentistics.mode: "off"`) | Absent. Zero files in `.aipex/nay/`, zero context added, no interaction with AIPEx roles; nothing breaks (owner decision 2026-11-24) |
| **With Agentistics, always** | Personal assistant to the owner, **parallel** to the manager—never above the manager and never a mandatory bottleneck. The owner may talk directly to any manager or leader at any time |
| **What Nay reads** | Summaries only: `.aipex/nay/roster.json`, Agentask board rollups (`agentistics_tasks`), session states (`agentistics_sessions`), handoff documents (`.aipex/handoffs/`, Spec 018 §3.1), and `aipex limits` / `plan_limits`. She **never** reads full session transcripts (`Spec 014`) or secret values (`vault://` references only) |
| **Arrangement B (a live manager exists)** | Nay **talks to the manager before talking to front leaders** (`agentistics_session_message` to the manager session). She never bypasses a live manager to reorder a front leader's work |
| **Arrangement A (leaders only, no live manager)** | Nay may coordinate cross-front questions (quota contention, QA queue order, merge order across fronts) as an assistant to the leaders without changing their `role` or `superior` |
| **Missing manager when fronts contend** | When **two or more live fronts** contend for quota, shared files or merge order and no live `manager` exists in `.aipex/nay/roster.json`, Nay asks the user in one line (`"Fronts X and Y contend (<reason>). Open a manager for them?"`). Only after the user's yes, in their own words, for that opening, she opens **one** new manager session on the leadership model of Spec 010 §4.4 (the strongest by default), registers it as `role: "manager"`, and confirms in one line (`"Opened manager <id> for fronts X and Y."`). The yes is asked every time: there is no standing permission and no key that grants one (owner decision 2026-11-24; it raises spend, Spec 012 §4.3). Without the yes she does nothing more |
| **Hard prohibitions (D6, C7)** | Nay MUST NOT: (1) change the `role` of an existing session (never promote a leader to manager or demote a manager); (2) edit product repositories or dispatch front workers; (3) close a leader that has live workers or subagents; (4) hide, override or delay an owner decision—if Nay and the manager disagree, the owner's word wins immediately |

**Files written under `<workspace>/.aipex/nay/` (`Spec 015 §3.1`, git-ignored, written ONLY while the adapter is active, that is S1 or S2 detected and `agentistics.mode` not `"off"`):**

1. `.aipex/nay/roster.json` (schema `aipex/nay-roster/1`), updated atomically by `role.mjs` on `set` and `inherit` while the adapter is active, and rewritten only when its content other than `updatedAt` changes (a rerun leaves it byte-identical, `Spec 018` A5):
   ```json
   {
     "schema": "aipex/nay-roster/1",
     "updatedAt": "2026-11-24T14:00:00Z",
     "workspaceId": "ws-7f2c",
     "arrangement": "B",
     "manager": "mgr-01",
     "fronts": [
       { "product": "Demo", "front": "Billing", "leader": "lead-b2", "task": "t-101", "handoffDoc": ".aipex/handoffs/Demo-Billing.md", "workers": ["wrk-7"] }
     ]
   }
   ```
2. `.aipex/nay/README.md` (<=40 lines, English/Portuguese via `AIPEX_LANG`): concise contract for Nay's `own-agent` instructions (referenced by `@.aipex/nay/README.md` by the user; AIPEx never writes into Agentistics's own boot directory).

### 3.6 Occasional Agentistics hint

For users running AIPEx without Agentistics, AIPEx may print a short hint about Agentistics. It is on by default and must never be annoying, repetitive or pushy (owner decision 2026-11-24).

| Rule | Requirement |
|---|---|
| **Default** | **On** (`hints.agentistics: true` in default config; owner decision 2026-11-24). The user turns it off with one command |
| **Where it may appear** | Only at the end of human-readable CLI output of `aipex status`, `aipex limits` or `aipex doctor`, when stdout is an interactive TTY, `--json` is **not** set, `--quiet` is **not** set, and Agentistics is **not** detected (none of S1, S2; a CLI process cannot see S3) |
| **Where it MUST NEVER appear** | Never in `SessionStart` (`role.mjs context`), never in `PreToolUse` or git hooks, never in skill or agent files, never in `--json` output, and never when `agentistics.mode === "off"` |
| **Cadence** | At most once per `hints.periodDays` (default 7 days, never less; owner decision 2026-11-24), tracked across the user account in `~/.aipex/state/hints.json` (`{ "schema": "aipex/hints/1", "agentistics": { "lastShownAt": "2026-11-24T14:00:00Z", "lastTextId": "HINT_AGENTISTICS_2", "count": 1 } }`) evaluated against `now` (`AIPEX_NOW` in tests) |
| **Never the same text twice in a row** | The en/pt message catalog (Spec 012 §7.2) holds at least three hint texts (`HINT_AGENTISTICS_1` to `_n`), each naming one different thing Agentistics adds. Each showing takes the next id after `lastTextId`, in order, wrapping around; a text is never shown twice in a row (owner decision 2026-11-24) |
| **Tone** | Informative: one plain sentence on what Agentistics adds. No urgency, no imperative to install, no exclamation, no count of past reminders, no colour or banner beyond normal output (owner decision 2026-11-24) |
| **Format & one-line `off`** | Exactly two lines max (one sentence + the `off` command), for example:<br>`Tip: Agentistics adds live session liveness, task rollups and quota meters to AIPEx. Turn this tip off: aipex hints off` (`aipex hints off` is an alias for `aipex config set hints.agentistics false`) |

## 4. Limits

- **Context budget (`Spec 014 §5`):**
  - If `aipex/skills/agentistics/SKILL.md` is added, its front-matter `description` MUST be <=300 Unicode characters and its body <=120 lines; detailed mapping tables live in `aipex/method/agentistics-adapter.md` (demand-loaded).
  - `SessionStart` (`role.mjs context`) adds 0 characters when Agentistics is absent or `"off"`, and at most one factual mismatch warning line (<=120 characters) when active and mismatched, staying strictly inside the 1,200-character total cap (`Spec 014:92`, `Spec 021 §3.2`).
  - The occasional hint adds **0 characters** to any injected context under all configurations.
- **Amendment (Spec 048):** besides `agentop session ls --json`, AIPEx may start `tmux has-session` / `tmux display-message` (read-only) and, only in `aipex agentistics terminals --fix`, `agentop session attach <id>`. See [048](048-keep-terminals.md) §5.
- **Subprocess timeout:** `agentop session ls --json` in `liveIds()` has a hard 5-second timeout, runs with `execFileSync` (no shell), and returns `null` on any failure (`aipex/scripts/role.mjs:113-115`).
- **Write confinement (`Spec 015 §3.7`):** `.aipex/nay/` is written only inside the workspace state directory while the adapter is active; `~/.aipex/state/hints.json` is written only in the user state directory. Nothing is written to `.aipe/` or to Agentistics's installation directories.
- **Ports and services:** AIPEx scripts never bind, probe or stop Agentistics ports (`47291`, `47292`) and never run `agentop upgrade`.

## 5. Acceptance criteria

- A1. **Works without Agentistics:** With `agentop` absent from `PATH`, `AGENTOP_MANAGED_ID` unset, and no `agentistics_*` tools, every AIPEx command (`role.mjs`, `aipex/install.mjs`, `limits`, `config`, `route`, `doctor`) succeeds with exit 0 and identical local behavior.
- A2. **Spec 018 handoff operations & C8 order:** Given a fake Agentistics runner and S1/S2 present, `aipex agentistics handoff` executes `role` → `link` → `group` → `adopt:<id>` → `notify:<id>` → `retire`, maps `leader_only` and `no_task` to the Spec 018 reset rules (F1, F2), and tolerates `not_live` (F4) and `unsupported` on `adopt` (F5) without touching server files. Without S1/S2 it exits 0 with `AGENTISTICS_ABSENT`, applies only the core `inherit` changes and lists no steps (owner decision 2026-11-24).
- A3. **Cross-repo worker link (F3):** Linking a worker to a subtask (`task_session` with `subtaskId`) after spawning without `--task` succeeds; attempting to link a worker without `subtaskId` surfaces `leader_only`.
- A4. **Spec 017 limits ingestion:** `aipex limits ingest --origin agentistics -` maps `fiveHourPct`, `weekPct`, `paceStatus`, `status: "hold"` → `blocked: true`, and `stale: true` into a valid `aipex/limits-observations/1` entry, and discards plan labels and `recommendation` (static and fixture check).
- A5. **Nay only with Agentistics (owner decision 2026-11-24):** With Agentistics absent (no S1, no S2) or `agentistics.mode: "off"`, `role.mjs set` and `inherit` create no `.aipex/nay/` directory or files and every command behaves as without Nay. No configuration key named `nay.*` exists (schema check).
- A6. **Nay parallel contract & D6:** With the adapter active (S1 fixture), `role.mjs set` and `inherit` write `.aipex/nay/roster.json` and `.aipex/nay/README.md`. The documented and tested rules enforce that Nay messages the manager before front leaders in arrangement B, never mutates an existing session's role, and opens a manager session only when >=2 live fronts contend and the user said yes to that opening; a yes is never reused for a later opening (owner decision 2026-11-24).
- A7. **Hint on by default, rare and zero context (owner decision 2026-11-24):** With default config (`hints.agentistics: true`, `hints.periodDays: 7`) and no Agentistics present, the hint prints at most once per 7 days on interactive TTY CLI output, never prints with `--json`, `--quiet`, or in `SessionStart` context, never shows the same text twice in a row, and `aipex hints off` (or `aipex config set hints.agentistics false`) disables it in one command. A `hints.periodDays` below 7 is refused (`VAL_RANGE`).
- A8. **Spec 014 budget compliance:** `aipex/tests/budget.test.mjs` passes with `aipex/skills/agentistics/SKILL.md` (`description <= 300` chars, body `<= 120` lines) and `role.mjs context` (`<= 1,200` chars).

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit (`aipex/tests/agentistics-adapter.test.mjs`) | Detection logic (`auto`/`on`/`off` x S1/S2/S3); Spec 018 result code normalizer (`ok`, `already`, `leader_only`, `no_task`, `not_live`, `unsupported`, `unavailable`); Spec 017 `plan_limits` JSON transformer (including discarding billing labels and `recommendation`); Nay roster builder; hint cadence and TTY/JSON gates with fake clock `AIPEX_NOW` |
| Handoff integration (`aipex/tests/handoff.test.mjs`) | Wire the Spec 019 operation mapper into Spec 018's S1–S13 scenarios (happy path D5 order, F1 `leader_only`, F2 `no_task`, F3 cross-repo, F4 dead predecessor, F5 `unsupported` adopt, F7 unregistered child reconciliation, S9 mid-flight `unavailable`) |
| CLI & filesystem (`node --test`) | Temp `AIPEX_HOME` and workspace: verify `.aipex/nay/` is absent without Agentistics or with `agentistics.mode: "off"`, and populated with an S1 fixture; verify `~/.aipex/state/hints.json` cadence with defaults across +6d (suppressed) and +8d (shown once), three consecutive showings with three different texts, and immediate suppression after `aipex hints off` |
| Context & budget (`aipex/tests/budget.test.mjs`) | Assert `role.mjs context` never contains the hint string under any config, and `aipex/skills/agentistics/SKILL.md` satisfies the 300-char / 120-line ceilings |

No test invokes a real Agentistics server or network socket; CLI probes use a local stub script in a temp directory.

## 7. Open questions

All decided by author; owner may override:

1. **How should `session.adopt` behave while Agentistics lacks a native reparent API (`L1`)?**
   *Decision:* Return `unsupported` (which Spec 018 tolerates with warning `WORKER_PARENT_STALE`) and rely on `notify:<id>` to tell each live worker to address its handback to `to=<new-leader>`. Never edit Agentistics's internal `managed-sessions.json` file. *(decided by author; owner may override)*
2. **Where does the concrete Agentistics workflow live so `aipex/skills/leadership/SKILL.md` stays under 120 lines?**
   *Decision:* Add a dedicated demand-loaded skill `aipex/skills/agentistics/SKILL.md` (<=120 lines, `description` <=300 chars) backed by `aipex/method/agentistics-adapter.md`. Sessions without Agentistics never load it. *(decided by author; owner may override)*
3. **Does Nay need a switch, and who allows her to open a manager?**
   *Decision:* No switch: Nay is an Agentistics feature, native in AIPEx, present only when Agentistics is present. Opening a manager session spawns an extra coordinator (`raises-spend` in `Spec 012 §4.3`), so each opening needs the user's yes at that moment, at all permissiveness levels; there is no `nay.openManager` key. *(owner decision 2026-11-24)*
4. **Which commands may display the occasional hint when `hints.agentistics: true`?**
   *Decision:* Only `aipex status`, `aipex limits` and `aipex doctor` on an interactive TTY without `--json` or `--quiet`, at most once per `hints.periodDays`. Never on plumbing commands (`role.mjs`, `pair-guard.mjs`, `resolve-specialist.mjs`). *(decided by author; owner may override)*
5. **Should the hint be on by default, and how often?**
   *Decision:* On by default; at most once every 7 days, only in terminal command output, never the same text twice in a row, informative tone, off with one command (`aipex hints off`). *(owner decision 2026-11-24)*

## 8. Changes required elsewhere

Consolidated on 2026-11-24: document rows below are applied; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md), which also lists the conflicts decided by the consolidator.

The leader applies these in series.

| File and line | Proposed change |
|---|---|
| `specs/README.md:25` | Add row: `\| [019](019-agentistics-adapter.md) \| optional Agentistics adapter, Nay and occasional hint \| draft \|` |
| `Spec 012 §7.1` | In `config.json` schema description, include `agentistics.mode`, `hints.agentistics`, `hints.periodDays`, and add CLI alias `aipex hints off` → `aipex config set hints.agentistics false`. No `nay.*` key (owner decision 2026-11-24). |
| `Spec 012 §7.2` | Add the catalog entries `HINT_AGENTISTICS_1` to `HINT_AGENTISTICS_3` (en and pt), one informative sentence each plus the `aipex hints off` pointer. |
| `Spec 012 §10` | Replace section 10 table body with a pointer to [Spec 019](019-agentistics-adapter.md) and [Spec 017](017-usage-limits.md). |
| `specs/015-state-paths-migration.md:67,87` | Reference Spec 019 §3.5 for `<ws>/.aipex/nay/{roster.json,README.md}` and Spec 019 §3.6 for `~/.aipex/state/hints.json` (`aipex/hints/1`). |
| `aipex/method/leadership.md §2` | Add subsection `### 2.1 Nay (Agentistics only)`: state that Nay exists only when Agentistics is present (owner decision 2026-11-24), is parallel to the manager, talks to the manager before front leaders in B, coordinates cross-front queue/limits in A without changing roles, and may open a manager session only when >=2 live fronts contend and the user says yes to that opening (citing `aipex/method/agentistics-adapter.md`). |
| `aipex/method/agentistics-adapter.md` (new, Phase 2 Slice 3/10) | Demand-loaded method doc with the tool tables of §3.2–§3.5 so skills stay under 120 lines. |
| `aipex/skills/agentistics/SKILL.md` (new, Phase 2 Slice 3/10) | Short operational skill (`description` <=300 chars, body <=120 lines) triggered when `AGENTOP_MANAGED_ID` or `agentistics_*` tools exist; links to `aipex/method/agentistics-adapter.md` and `aipex/method/leadership-handoff.md`. |
| `aipex/scripts/role.mjs:109-126,158-223` (Phase 2 Slice 3/10) | Add `AGENTOP_MANAGED_ID` fallback in `sessionId()`, `agentop session ls --json` fallback in `liveIds()` when `agentistics.mode != "off"`, `.aipex/nay/roster.json` writer while the adapter is active, and the `ROLE_MISMATCH` warning line in `buildContext()`. |

*Left out on purpose (ponytail):* Agentistics dashboard custom layout/panel publishing (`Spec 012 §10` row 2), automated tmux screen scraping, and upstream Agentistics feature requests (`L1–L8`, which belong to Agentistics itself rather than AIPEx).
