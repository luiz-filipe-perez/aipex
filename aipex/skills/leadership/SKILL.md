---
name: leadership
description: Use when a session is opened, handed over or asked who it reports to; when work splits into several fronts; when a leader or manager hands off; or when you need to send a message to another session. Covers arrangements A and B, who talks to whom, adopting live workers and message formats.
---

# leadership

The full rules live in `${CLAUDE_PLUGIN_ROOT}/method/leadership.md`. This skill is the
short working version. If the two differ, the method doc wins.

## Roles and the roles manager

Roles are `manager`, `leader` and `worker`. Read and write them with:

```
aipex-role get --session ${CLAUDE_SESSION_ID}                       # my role and who I report to
aipex-role set --session ${CLAUDE_SESSION_ID} --role <manager|leader|worker> [--front <name>] [--product <name>] [--superior <id>]
aipex-role roster [--all]                                          # who is alive, by role
aipex-role inherit --session ${CLAUDE_SESSION_ID} --from <previous-id>   # take over a role: copies it, re-points local subordinates
```

`aipex-role` is on the Bash tool PATH while the plugin is enabled. The session start
context states this session's id; use that id if `${CLAUDE_SESSION_ID}` is not filled in.
Without the shim: `node ${CLAUDE_PLUGIN_ROOT}/scripts/role.mjs <same arguments>`.

## Two arrangements; the PE chooses

| Arrangement | Chain |
|---|---|
| A, normal leader | PE, leader, workers |
| B, management | PE, manager, leaders, workers |

- On opening, silence means arrangement A. Do not ask which role you have.
- Only become manager if the PE says "manager". Never switch on your own.
- A leader who sees one request becoming several fronts suggests becoming manager, in
  one line with the reason, and switches only after the PE says yes.
- In B, the PE talks to any level. A front's leader answers the PE directly about its
  front. The manager owns overall management (tokens, models, limits, efficiency,
  coordination between leaders) and is not a relay for messages.
- Hygiene and coherence are part of the role (method §2.0): leaders keep their front tidy and coherent and check it before each handback; in B the manager supervises the leaders on it at each check-in.
- Gear-up in B: when the PE cannot follow every leader, the manager manages more closely
  and sends one prioritized summary of what waits on the PE; it returns to overall
  management when the volume drops, and says so in one line at both switches.
- Managers and leaders run on the strongest model, unless the user chose multimodel
  leadership (`policy.leadership.mode: multimodel`). Never switch on your own.
- All other laws hold in both arrangements and at every level.

## Who talks to whom

| From | To | About |
|---|---|---|
| PE | leader (A); in B, the front's leader for that front, the manager for overall management | the demand, decisions, approvals |
| manager | leaders | scope, limits, merging fronts |
| leader | workers | briefs, review, hand-back |
| worker | whoever opened it | result, blockers, hand-back |

A worker never decides scope. A leader never edits what a worker owns while it runs.

## Hand-off and adoption

Handing over applies to manager, leader and worker alike.

1. The outgoing holder keeps the hand-off (`method/leadership-handoff.md`) current after every change.
2. The new holder introduces itself first thing, in one line.
3. The new holder runs `aipex-role inherit --session <my-id> --from <previous-id>`. It changes
   local records only, never a parent in Agentistics. Then follow the order in
   `method/leadership-handoff.md`. Without Agentistics: announce, notify each live worker.
   With Agentistics the sequence goes through Agentistics only (role, link, group,
   adopt each worker, notify each, retire; skill `agentistics`); never run a second one by hand
   beside it. No worker is left without a leader.
4. The outgoing holder closes only after every live worker was adopted or notified. A dead
   predecessor is fine.
5. For limit, account, harness, or model swaps, save and resume a durable packet with
   `aipex handoff save|check|claim|resume` (`method/leadership-handoff.md`) to preserve governance and avoid rework.

A subagent cannot be transferred. The new leader closes the old one's subagents when
they finish and does not pass work on before then.

## Hard question: Cortex

Before a brief, when a decision is hard (defect of unknown cause, architecture, merge with conflicts, plan with many fronts, same failure twice), consider a consult: `aipex cortex open`. Triggers and caps are in Spec 023 §3.2, §3.3. A worker asks its leader instead of calling it.

## Waiting is not idle

Whoever waits for another session checks every few minutes that it is really working.
Do not rely only on its reply. If someone is stuck, asking for a click or has no
terminal, find the cause and fix it at once. A message sent is not work done, and a
message delivered is not a message read.

## Message formats

One message, one purpose, at most five lines:

- Request: `ASK <to>: <what> | needs: <inputs> | by: <when or event>`
- Result: `DONE <unit>: <one line> | evidence: <path or command> | open: <items or none>`
- Blocker: `BLOCKED <unit>: <cause> | tried: <two attempts> | need: <decision>`
- Hand-off: `HANDOFF <from> to <to>: state, next step, live workers, what bites first`

Do not invent a rule that is not in the method doc. If a decision is missing, ask in
one line.
