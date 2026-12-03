# Leadership handoff

**In one sentence:** what a leader or manager hands to its successor, and the order of the swap.
**Contract:** `specs/018-leadership-handoff.md`. Screens handed to a developer use `handoff-template.md` instead.

## Rules

1. One document per front, plus one for the management in arrangement B. It lives at
   `.aipex/handoffs/<product>-<front>.md` (management: `<product>-management.md`) and is committed
   (`specs/015-state-paths-migration.md` §3.1).
2. Keep it current after every state change and commit it then; the swap can arrive mid-task.
3. At most 80 lines. No secrets, no customer data, no transcript, no copied rule text: point to the method file.
4. Section 4 mirrors the role registry. Dispatching a long-lived worker includes
   `aipex-role set --session <worker> --role worker --superior <me>`, so `inherit` can find it.
   The document is for people; the registry is what the script reads. When they differ, the successor fixes it by hand.
5. Worker handoff is not this contract: an overrun worker is reopened by its leader with the same brief plus a done-list (`leadership.md` §8).

## Order of the swap

The automated sequence is an Agentistics feature (owner decision 2026-11-24). Without Agentistics there is no step
engine: the successor reads this document and follows the left column itself. With Agentistics the
sequence goes through Agentistics only, never by a second, parallel route.

| # | Without Agentistics (the method) | With Agentistics |
|---|---|---|
| 1 | announce: the successor sends `HANDOFF <old> to <new>: state, next step, live workers, what bites first` | same |
| 2 | subagents & background tasks clear: section 7 says `none live` for subagents and Monitors/background tasks, or the predecessor is not live | same |
| 3 | notify: each live subordinate hears "the leader is now `<new>`; hand back to me" | `role`: set the successor's role to leader |
| 4 | close: the predecessor ends its session after the notices; ~10 min later the successor checks liveness and, if still live and idle, notifies its superior/PE (without Agentistics, AIPEx never kills a session) | `link`: link the successor to the task, never to a subtask |
| 5 | | `group`: join the predecessor's group |
| 6 | | `adopt:<id>` for each live subordinate, then `notify:<id>` |
| 7 | | `retire`: set the role again, retiring the predecessor (a dead predecessor is fine); Agentistics ends the old session after its current turn, within 10 minutes |
| 8 | | `close`: ~10 min after `retire`, check `agentistics_sessions` / `agentop session ls`; `--ack close --result ok --readback '<json>'` confirming OLD is gone, or if still live and idle, run `agentop session kill <OLD>` and ack `--result failed --code killed` |

The `role` act only counts after you read the role back and it passes `aipex role assert` (spec 033); the engine's `--ack role` takes that read-back as `--readback`.

Linking before the role is refused, and retiring before the link is refused. Retire comes last because it ends the old session. A worker whose parent
could not be changed is told to address its handbacks to `<new>` explicitly. The predecessor closes
only after every live subordinate was adopted or notified.

`aipex-role inherit` changes local records only (role copy, `replaced_by`, `superior` of
subordinates), with or without Agentistics. It also prints what it changed and the
subordinates to notify; the plan that records each step exists only in the Agentistics adapter
(`specs/018-leadership-handoff.md` §3.5).

## Durable packets and limit swaps (`aipex handoff`)

For limit, context, account, harness, or model swaps (all roles), save a durable packet at
`.aipex/handoffs/<id>.json` (`specs/018-leadership-handoff.md` §3.9) preserving `work`, `git`,
`limit`, and `governance` (`autonomous`, `authorizations`, `deferred`):

- `aipex handoff save --id <slug> --reason limit --render-md ...` — saves packet + optional `<=80`-line `.md`.
- `aipex handoff check [--product <p> --front <f>] --json` — single-election check before claiming.
- `aipex handoff claim|resume --id <slug> --session <new> [--harness <h> --model <m> --account <ref>]` — atomic lock; rival session exits 5 (`ALREADY_CLAIMED`); `resume` checks git drift and delegates `leader`/`manager` inheritance to `role.mjs inherit` (or `aipex agentistics handoff` when Agentistics is present), recommending `session.switchAccount` on limit swaps.

## Skeleton

```md
# Handoff · <product> / <front>

Product: <name> · Front: <name> · Arrangement: A|B · Role: leader|manager
Holder: <session id> · Superior: <session id or PE> · Task: <id or none> · Group: <name or none>
Updated: <ISO 8601> · Rules: method/leadership.md §8

## 1. State
<at most 3 lines: done, in progress, blocked>

## 2. Next step
<one line>

## 3. What bites first
<up to 5 lines: traps the successor would hit in its first hour>

## 4. Live subordinates
| Session | Kind | Harness and model | Unit or subtask | Folder or worktree | Report goes to |
|---|---|---|---|---|---|

## 5. Queue
<units waiting, in order: dispatch, QA, merge>

## 6. Decisions in force
- <date> · <decision in one line> · <source: message or file>

## 7. Subagents and background tasks
none live | <subagents, Monitors or background tasks still running in the holder's harness>

## 8. Pending adapter steps
<step ids left open by an unavailable adapter; filled by the successor only when needed>
```
