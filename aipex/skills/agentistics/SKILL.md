---
name: agentistics
description: Use only when AGENTOP_MANAGED_ID is set or agentistics_* tools exist. Covers mirroring roles, tasks and groups to Agentistics, leader or manager handoff with aipex agentistics handoff (--status, --ack, --retry), and feeding plan limits to AIPEx.
---

# agentistics

Full tables: `${CLAUDE_PLUGIN_ROOT}/method/agentistics-adapter.md`. Handoff rules:
`${CLAUDE_PLUGIN_ROOT}/method/leadership-handoff.md`. If they differ from this skill, the method wins.

Scripts never call MCP tools; you do, and you hand each result back to the script.
Without Agentistics none of this applies and nothing breaks.

## Roles, tasks, groups

- After `aipex-role set --role leader|worker`, mirror it with `agentistics_session_role`.
  Before claiming leader, check `agentistics_sessions` for a live leader on the same task.
- Declare, then verify (spec 033). Opening or handing over a session with a role: call
  `agentistics_session_role(ref=<session>, role=...)`, then read it back with
  `agentistics_session_role(ref=<session>)` and pipe the answer to
  `aipex role assert --want leader|manager|worker` (exit 2 is a usage error: fix the call, it is not a pass). Exit 3 (`ROLE_MISMATCH` or
  `ROLE_UNVERIFIED`) means stop and report it; retry the setter once. The words in the
  opening prompt are never proof of the role.
- Manager: role `leader` in Agentistics plus `agentistics_session_leads(add=[front tasks])`.
- Leaders are filed on the task itself; workers always on a subtask (`subtaskId`).
  A worker in another repository: open it without `--task`, then `agentistics_task_session`.
- Groups: call `agentistics_session_groups` first and reuse `<Product>/<Front>`.
- Never mark `done`; only the owner does.
- A `ROLE_MISMATCH` line at session start means the label lacks `[ LEADER ]`: change nothing, and do not file a report: only `aipex role assert` exit 3 is a reportable role failure.

## Leader or manager handoff

The successor runs the engine; never run a second sequence by hand beside it.

1. Reconcile (F7): list OLD's live children (`agentop session ls --json` or `agentistics_sessions`,
   limit 65 or more); register each one missing locally:
   `aipex-role set --session <child> --role worker --superior OLD`.
2. Plan: `aipex agentistics handoff --session NEW --from OLD`. It applies the core `inherit`
   and prints JSON with `steps[]`, `next`, `complete`, `closeAllowed`.
3. Loop until `complete` or `needsApproval`:
   - execute `next` (table in the method doc, section 3);
   - after the `role` step, read the role back (`agentistics_session_role(ref=NEW)`) and ack with
     `--readback '<that JSON>'`; without a verified one the step fails (`ROLE_MISMATCH`/`ROLE_UNVERIFIED`, exit 3);
   - record it: `aipex agentistics handoff --session NEW --from OLD --ack <step> --result ok|failed --code <code>`;
   - codes: `ok`, `already` with `--result ok`; anything else with `--result failed`.
4. `announce` and `notify:<id>` are messages you send; `clear` is your check that the predecessor
   runs no subagent, Monitor or background task (section 7 says `none live` for both, or OLD is dead);
   `close` is acked ~10 min after `retire` with `--readback` confirming OLD is gone (or `agentop session kill <OLD>` and `--result failed --code killed`).
5. `unavailable` keeps the step pending (`ADAPTER_PENDING`): go on by the method, write the open
   steps in section 8 of the handoff document, and rerun when Agentistics answers. You may send
   the notices meanwhile, but `retire` waits until every `adopt:<id>` is done or tolerated.
6. A `failed` step: `--retry <step>` once. `HANDOFF_STUCK` means stop and send
   `BLOCKED handoff: <step> <code> | tried: 2 | need: <decision>` to your superior or the PE.
7. The predecessor runs `--status` (read-only) and stops when `closeAllowed` is true;
   `retire` ends it after its current turn anyway.

`WORKER_PARENT_STALE` means a worker kept its old parent: its notify must tell it to hand
back to NEW explicitly (`to=NEW`). Without Agentistics the command prints `AGENTISTICS_ABSENT`,
applies only the core `inherit` and lists no steps: follow the method.
For limit/account swaps, use `aipex handoff save|check|resume` and `session.switchAccount` (`agentistics_session_switch_account`).

## Limits

Call `agentistics_plan_limits` and pipe its JSON to `aipex limits ingest --origin agentistics -`
(`aipex limits ingest` stores it; bad input exits 3 and stores nothing). Plan names and the recommendation are not limits.

## Nay

Nay exists only with Agentistics. She is parallel to the manager, talks to the manager before
front leaders, never changes a session's role, and opens a manager only after the user says yes
to that opening.
