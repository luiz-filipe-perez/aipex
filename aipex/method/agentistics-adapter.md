# Agentistics adapter

**In one sentence:** how AIPEx maps its roles, handoff steps and limits onto Agentistics, and how it stays out of the way when Agentistics is absent.
Contract: `specs/019-agentistics-adapter.md` (adapter) and `specs/018-leadership-handoff.md` (handoff). Short working version: skill `agentistics`.

## 1. When it is active

| Signal | How it is seen | Enables |
|---|---|---|
| S1 | `AGENTOP_MANAGED_ID` is set | session id, the handoff engine |
| S2 | `agentop session ls --json` exits 0 within 5 s (no shell, read-only) | liveness, the handoff engine, `ROLE_MISMATCH` |
| S3 | `agentistics_*` tools are in the session | mirroring done by the model through the skill |

`agentistics.mode` (user layer; the workspace may only set `off`): `auto` uses any signal; `on` warns `AGENTISTICS_UNAVAILABLE` when none is found and runs without; `off` starts no adapter binary at all. Nay has no switch: she exists exactly when the adapter is active.

Scripts never speak MCP. The model calls the tools and feeds each result back to a script.

## 2. Roles, tasks, groups, handbacks

| AIPEx | Agentistics | Rule |
|---|---|---|
| session id | `AGENTOP_MANAGED_ID` | `aipex-role`'s last fallback, after `AIPEX_SESSION_ID`, `sessionIdEnv` and the hook's `session_id` |
| liveness | `agentop session ls --json` | used when no `liveSessionsCommand` is set; `status: "running"` is live |
| leader, worker | `agentistics_session_role` | mirror after `aipex-role set`; check for a live leader on the same task first |
| manager | `agentistics_session_role(role="leader")` + `agentistics_session_leads(add=[...])` | Agentistics has no manager role; file it on a `Management` task |
| front | `agentistics_task_create`, `agentistics_task_session` without `subtaskId` | one task per front; only leaders are filed on the task itself |
| unit | `agentistics_task_subtask`, `agentistics_task_session` with `subtaskId` | a worker always goes on a subtask (or the group id, never a group member) |
| cross-repo worker | spawn without `--task`, then `agentistics_task_session` | F3 |
| sidebar group | `agentistics_session_groups` first, then `..._group_create` or `..._group_edit` | name `<Product>/<Front>` (`<Product>/Management` in B) |
| handback | `agentistics_session_message(kind=handback\|block\|question)` | `awaiting` keeps a worker open; only the owner marks `done` |
| label | `label` of the session in the probe | a leader or manager without `[ LEADER ]` / `[ LÍDER ]` gets one `ROLE_MISMATCH` line at session start; nothing is changed |

## 3. Handoff operations (`aipex agentistics handoff`)

The engine prints the plan; the model executes `next` with the tool below and records it with `--ack <step> --result ok|failed --code <code>`. Order: `announce`, `clear`, `role`, `link`, `group`, `adopt:<id>`, `notify:<id>`, `retire`, `close`.

| Step | Tool call | Result -> code |
|---|---|---|
| `role` | `agentistics_session_role(ref=NEW, role="leader")` | changed -> `ok`; already leader -> `already`; refusal -> `denied`; tool missing or timeout -> `unavailable` |
| `link` | `agentistics_task_session(ref=task, sessionId=NEW)`, no `subtaskId`; `{ ledBy: OLD }` = the task OLD is filed on; manager also `agentistics_session_leads` | linked -> `ok`; same task -> `already`; 422 `leader_only` (resets `role`); 422 `no_such_task`; `denied`; `unavailable` |
| `group` | `agentistics_session_groups`, then `agentistics_session_group_edit(addSessions=[NEW])` on OLD's group | `ok`; `already`; OLD had no group -> `no_group` |
| `adopt:<id>` | native reparent when one exists; never edit Agentistics files | `ok`; `already`; dead child -> `not_live`; no reparent API -> `unsupported` (warning `WORKER_PARENT_STALE`) |
| `session.switchAccount` | `agentistics_session_switch_account` / `agentop session switch-account` on limit swaps | `ok`; `already`; `not_live`; `no_account`; `denied`; `unsupported`; `unavailable` |
| `notify:<id>` | `agentistics_session_message` to the worker: "the leader is now NEW; hand back to me" | ack `ok` |
| `retire` | `agentistics_session_role(ref=NEW, role="leader", retirePredecessor=OLD)`; OLD ends after its turn, within 10 minutes | `ok` (also when held); `already`; `no_task` (resets `link`); OLD not live -> `not_live` (then `close` is tolerated) |
| `close` | ~10 min after `retire`, check `agentistics_sessions` / `agentop session ls --json` | OLD gone -> `--ack close --result ok --readback '<json>'`; OLD still live and idle -> `agentop session kill <OLD>` then `--ack close --result failed --code killed` (tolerated) |
| list children (F7) | `agentop session ls --json` or `agentistics_sessions` (limit 65 or more), `startedBy.id == OLD` | register each missing live child with `aipex-role set --role worker --superior OLD`, then rerun |

`unavailable` keeps the step pending (`ADAPTER_PENDING`): follow `leadership-handoff.md` by hand; the method's acts (announce, clear, notify) can be acked meanwhile; `retire` still waits for every `adopt:<id>`. A failed step takes `--retry` once; failing again sets `HANDOFF_STUCK`. `--status` is read-only: the predecessor reads `closeAllowed`.

## 4. Usage limits

The skill calls `agentistics_plan_limits` and pipes it to `aipex limits ingest --origin agentistics -` (Spec 017). `aipex limits` then picks one source per account in the fixed order agentistics, cli, manual, ledger; the router reads the result, never the file.

| Tool field | Observation field |
|---|---|
| `budgets[].harness`, `.account` | `harness`, `accountRef = sha256(harness + ":" + account)`; no declared account -> `ACCOUNT_UNMAPPED` |
| `fiveHourPct`, `fiveHourResetAt` | window `5h` (rolling, `PT5H`, pct); absent -> `NO_READING` |
| `weekPct`, `weekResetsAt` | window `week` (fixed, `P7D`, pct) |
| `paceStatus` | `windows[].pace` |
| `status: "hold"` | `blocked: true` |
| `updatedAt`, `stale` | `observedAt`; `stale: true` is kept as `sourceStale`, which no TTL makes fresh |
| `plan`, `accountLabel`, `note`, `recommendation`, `suggestedParallel` | discarded: billing and capacity are declared, advice is not a limit |

## 5. Nay and the hint

Nay reads summaries only (`.aipex/nay/roster.json`, board rollups, session states, handoff documents, limits); she talks to the manager before front leaders, never changes a role, and opens a manager only after the user's yes for that opening. `role set` and `inherit` write the roster file only while the adapter is active. The occasional terminal hint (end of `aipex limits` and `aipex doctor`, on a terminal, never with `--json`; `aipex hints off`) is on by default, at most once per `hints.periodDays`.
