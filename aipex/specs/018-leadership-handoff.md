# Spec 018: Leadership handoff (document and method in the core, step engine in the Agentistics adapter)

Status: implemented (core and adapter; native `session.adopt` waits on Agentistics); audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: how a coordinator session (leader or manager) passes its role to a successor, with or without Agentistics. Resolves review findings C5, C6 and C8. No code in this spec.
**Owner decision 2026-11-24 (D10):** the automated handoff (role, link, group, adopt, notify, retire) is an Agentistics feature. Its step engine lives only in the Agentistics adapter (Spec 019) and runs only when Agentistics is present. Without Agentistics, AIPEx offers the handoff document and the method, and `inherit` stays minimal: it changes the local role records and nothing else.
Related: [Spec 004](004-role-registry.md) (role registry, current `inherit`), [Spec 012](012-config-management.md) (JSON envelope, exit-code meanings), [Spec 014](014-token-budget.md) (context budget), Spec 015 (AIPEx state tree; every path below is relative to the workspace state directory it defines), Spec 019 (Agentistics adapter; implements the operations in section 3.5).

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

A coordinator's context fills and a new session must take over at any moment. Today three things are missing:

| Finding | Current state | Effect |
|---|---|---|
| C5. Wrong document | `aipex/method/handoff-template.md:1-12,16-64` is a screen handoff for a developer. It has no leader, superior, task or workers, which `aipex/method/leadership.md §8` requires | The successor has no single place that tells it who it is, who it answers to and who is still working |
| C6. Script promises less than the method | `aipex/scripts/role.mjs:173-187` copies the record, sets `replaced_by` and re-points `superior`. It prints nothing, lists no workers, and has no notion of an adapter. `aipex/skills/leadership/SKILL.md` ("Hand-off and adoption") says it "adopts the workers" | The successor believes workers were adopted when only a local field changed; in Agentistics their parent is still the old id |
| C8. Native order not written down | The measured working order (role, then task link, then group, adopt and notices, then role with retire) is in no method file; `aipex/method/leadership.md §7, §8` and `aipex/skills/leadership/SKILL.md` ("Hand-off and adoption") are silent on it and on the cross-repository case | Linking before the role is refused, retiring before the link is refused, and workers fall to "no leader" |

## 2. Principles

1. **One document everywhere; the step engine only with Agentistics (owner decision 2026-11-24).** The handoff document (3.1) and the method (`aipex/method/leadership-handoff.md`) work with and without Agentistics. The automated sequence and its step engine (plan, order, `--status`, `--ack`, resume) belong to the Agentistics adapter and exist only when Agentistics is present (3.5). Without Agentistics the successor reads the document and the method and takes over; nothing records or orders its steps, and nothing breaks.
2. **The native handoff goes through Agentistics, so nothing runs over it (owner decision 2026-11-24).** With Agentistics present, the sequence runs only through the adapter; AIPEx core never runs a parallel one. AIPEx is ready to receive a handoff Agentistics performed on its own: the adapter reconciles the role registry and each step already done answers `already`.
3. **The script never talks to the adapter.** `role.mjs` changes local files and prints what it changed. Whoever holds the adapter tools (the model through the skill, or the Spec 019 runner) executes adapter steps and reports each result back to the adapter's engine. No network from `role.mjs`. The only adapter binary it may start is the read-only liveness probe `agentop session ls --json` of Spec 019 §3.2, when no user `liveSessionsCommand` is set and `agentistics.mode` is not `off`; never a command that changes adapter state.
4. **Source of truth per fact.** The AIPEx registry owns `role` (including `manager`), `superior`, `front`, `product`. The adapter owns liveness, real parent, task link and group. A divergence is reported, never silently corrected.
5. **With the adapter, order is enforced, not advised.** A step result cannot be recorded before its predecessors are done (C8).
6. **Idempotent and resumable.** Running `inherit` again never duplicates a local change. With the adapter, rerunning its engine never duplicates a message or an adapter call that already succeeded, and a reboot in the middle resumes at the first open step.
7. **Nobody orphaned, nobody closed early.** The predecessor closes only after the successor announced itself and every live subordinate was adopted (with Agentistics) or notified. Without Agentistics this is a rule of the method, followed by the sessions, not a check of the script.

## 3. Contract

### 3.1 The handoff document (`aipex/method/leadership-handoff.md`)

A new method file. It holds the rules below and a fill-in skeleton. One instance per front (and one for the management in arrangement B), committed, at `handoffs/<product>-<front>.md` (management: `<product>-management.md`) in the workspace state directory (Spec 015 §3.1). Its workspace-relative path is stored in the role record as `handoffDoc` (section 3.2).

| Section | Content | Who writes, when |
|---|---|---|
| Header | product, front, arrangement (`A` or `B`), role of the holder, current holder session id, superior (session id, or `PE`), task id (or `none`), group (or `none`), updated at (ISO 8601), pointer to `aipex/method/leadership.md` §8 | holder, at every change |
| 1. State | at most 3 lines: done, in progress, blocked | holder, at every change |
| 2. Next step | one line | holder |
| 3. What bites first | up to 5 lines: the traps the successor would hit in its first hour | holder |
| 4. Live subordinates | table: session id, kind (worker, leader or `cortex`, [Spec 023](023-cortex.md) §3.10), harness and model, unit or subtask, folder or worktree, where it writes its report | holder, at every dispatch, handback and close |
| 5. Queue | units waiting, in order (dispatch queue, QA queue, merge order) | holder |
| 6. Decisions in force | owner decisions, one line each, with date and source (message or file) | holder |
| 7. Subagents and background tasks | `none live` for both subagents and Monitors/background tasks, or the list still running inside the holder's harness | holder, before it stops working |
| 8. Pending adapter steps | with Agentistics only: step ids left open by an unavailable adapter (section 3.7) | successor, only when needed |

Rules the method file states:
- Keep it current after every state change and commit it then; the swap can arrive mid-task (`aipex/method/leadership.md §8`).
- At most 80 lines. No secrets, no customer data, no transcript, no copied rule text: point to the method file instead.
- Section 4 mirrors the registry: dispatching a long-lived worker includes `aipex-role set --session <worker> --role worker --superior <me>` so `inherit` can find it. The document is for people; the registry is what the script reads. Section 4 and the registry must agree; `inherit` lists registry subordinates and the successor reconciles any difference by hand.
- Worker handoff is not this contract: an overrun worker is reopened by its leader with the same brief plus a done-list (`aipex/method/leadership.md §8`).

`aipex/method/handoff-template.md` keeps only the screen handoff (section 8).

### 3.2 Role record additions

Two optional fields, set with `set` and copied by `inherit`. One field written only by `inherit` and the adapter engine.

| Field | Set by | Format | Purpose |
|---|---|---|---|
| `task` | `set --task <id>` | opaque, `[A-Za-z0-9_.:-]{1,128}` | adapter task the coordinator leads; `link` step argument |
| `handoffDoc` | `set --handoff <path>` | workspace-relative, no `..`, no absolute path, must resolve inside the workspace | the instance of section 3.1 |
| `inherited` | core `inherit` writes `{ from, at }`; only the adapter engine (3.5) adds `transport: "agentistics"` and `steps: { <stepId>: { status, code, attempts, at } }` (owner decision 2026-11-24) | records the handoff; with the adapter, its progress, which makes reruns idempotent |

Existing fields and validation stay as in Spec 004. A record without the new fields is valid; `link` then uses `{ ledBy: <old> }` (section 3.5).

### 3.3 `role.mjs inherit` (core, minimal)

```
aipex-role inherit --session NEW --from OLD
```

The core command has no step engine (owner decision 2026-11-24): no plan of steps, no `--transport`, no `--status`, no `--ack`. `--status` and `--ack` exist only on the adapter command of 3.5, and no command picks a transport; passed to the core command these flags exit 2 with `ADAPTER_ONLY` and a pointer to `aipex/method/leadership-handoff.md`. **First run** applies the local state changes and prints what it changed. **Rerun** reapplies nothing already applied and prints the same result.

Local state changes (applied by the script before printing):

| Change | Rule | Current code |
|---|---|---|
| `record.create` | successor gets `role`, `product`, `front`, `task`, `handoffDoc` of OLD; `superior` of OLD unless it equals NEW; `since` kept on rerun | `role.mjs:180-181` (without `task`, `handoffDoc`, and `since` is rewritten on rerun) |
| `record.replacedBy` | OLD gets `replaced_by: NEW` | `role.mjs:182-183` |
| `subordinate.superior` | every record whose `superior` is OLD now has NEW | `role.mjs:184-186` |

Refusals, with nothing written:

| Case | Exit | `errors[].id` |
|---|---|---|
| OLD has no record | 4 | `PREDECESSOR_MISSING` (as today, `role.mjs:178`; kept for phase-1 compatibility, see the note in 012 §2.2) |
| NEW equals OLD | 2 | `SAME_SESSION` (as today, `role.mjs:176`) |
| OLD is already `replaced_by` a session other than NEW | 5 | `ALREADY_INHERITED`; `needsApproval` set: the PE decides who holds the role |
| NEW already has a record not created by an `inherit` from OLD | 5 | `SUCCESSOR_HAS_ROLE`; `needsApproval` set |
| `--transport`, `--status` or `--ack` on the core command | 2 | `ADAPTER_ONLY` |

Exit 5 reuses the Spec 012 meaning "needs human approval, nothing applied" (`Spec 012 §2.2`).

### 3.4 Output: one JSON document, Spec 012 envelope

Both the core `inherit` and the adapter command of 3.5 always print one JSON document on stdout using the envelope of `Spec 012 §2.1`; human text goes to stderr. Today `inherit` prints nothing (`role.mjs:173-187`), so no caller breaks.

Core `inherit` (with or without Agentistics): `handoff`, `local[]` and `subordinates[]` only, no steps (owner decision 2026-11-24):

```json
{
  "ok": true, "command": "role.inherit", "schemaVersion": 1,
  "data": {
    "handoff": { "from": "lead-a1", "to": "lead-b2", "role": "leader", "product": "Demo", "front": "Billing",
                 "superior": "mgr-01", "task": "T-42", "handoffDoc": "<path per Spec 015>" },
    "local": [ { "change": "record.create", "id": "lead-b2", "status": "applied" } ],
    "subordinates": [ { "id": "wrk-7", "role": "worker", "live": true } ],
    "method": "method/leadership-handoff.md"
  },
  "warnings": [], "errors": [], "needsApproval": null
}
```

Adapter command `aipex agentistics handoff` (Agentistics only, 3.5): the same fields plus `steps[]`, `next`, `complete`, `closeAllowed`:

```json
{
  "ok": true, "command": "agentistics.handoff", "schemaVersion": 1,
  "data": {
    "handoff": { "from": "lead-a1", "to": "lead-b2", "role": "leader", "product": "Demo", "front": "Billing",
                 "superior": "mgr-01", "task": "T-42", "handoffDoc": "<path per Spec 015>", "transport": "agentistics" },
    "local": [
      { "change": "record.create", "id": "lead-b2", "status": "applied" },
      { "change": "record.replacedBy", "id": "lead-a1", "status": "unchanged" },
      { "change": "subordinate.superior", "id": "wrk-7", "from": "lead-a1", "to": "lead-b2", "status": "applied" }
    ],
    "subordinates": [ { "id": "wrk-7", "role": "worker", "live": true } ],
    "steps": [
      { "id": "announce", "kind": "message", "after": [], "status": "done" },
      { "id": "role", "kind": "adapter", "op": "session.setRole", "args": { "session": "lead-b2", "role": "leader" },
        "after": ["announce"], "tolerate": ["already"], "status": "pending", "attempts": 0 }
    ],
    "next": "role",
    "complete": false,
    "closeAllowed": false
  },
  "warnings": [], "errors": [], "needsApproval": null
}
```

- `local[]` are changes the script made; `status` is `applied` or `unchanged`. They are never adapter actions.
- `steps[]`, `next`, `complete` and `closeAllowed` appear only in the adapter command's output. `steps[]` are actions someone else performs. `kind` is `message` (a one-line message by any channel), `check` (the successor confirms a fact), `adapter` (a Spec 019 operation) or `close`.
- `subordinates[].live` is `true`, `false` or `null` (liveness unknown, `role.mjs:107-116`). A subordinate with `live: false` gets its adopt and notify steps as `skipped`.
- `status` is one of `pending`, `done`, `tolerated` (failed with a code in `tolerate`), `skipped`, `failed`.
- `next` is the first step whose `after` steps are all `done`, `tolerated` or `skipped`.
- `complete` is true when no step is `pending` or `failed`.

### 3.5 Steps and order

Spec [033](033-role-declare-verify.md) §3: the engine refuses to resolve `role` without a verified read-back (`--readback`, §3.6); the `agentistics` skill only has to fetch and pass it.

**Without Agentistics: the method, not an engine (owner decision 2026-11-24).** The successor runs the core `inherit`, reads the handoff document and follows `aipex/method/leadership-handoff.md` in this order. Nothing records, orders or checks these steps; they are the sessions' own acts:

| # | Act | Who does it |
|---|---|---|
| 1 | announce | successor: `HANDOFF <old> to <new>: state, next step, live workers, what bites first` to its superior, or to the PE in arrangement A |
| 2 | subagents and background tasks clear | successor: section 7 of the handoff document says `none live` for both subagents and Monitors/background tasks (the predecessor stops them before handing off), or the predecessor is not live. An undeclared background-task field renders as `unknown`, never `none live` |
| 3 | notify each live subordinate | successor: "the leader is now `<new>`; hand back to me" (from `subordinates[]` of the core output and section 4 of the document) |
| 4 | close | predecessor ends its session after the notices; ~10 min later the successor checks liveness and, if the predecessor is still live and idle, notifies its superior or the PE (without Agentistics, AIPEx never kills a session; in arrangement A the PE may also close it) |

**With Agentistics: the adapter's step engine.** Command `aipex agentistics handoff --session NEW --from OLD [--status | --ack <stepId> --result ok|failed [--code <code>] [--readback '<json>'] | --retry <stepId>]`, shipped in the adapter (Spec 019 §3.3) and present only when Agentistics is detected. It first runs the core `inherit` (idempotent), then prints the plan. **Rerun** prints the same plan with current statuses. **`--status`** is read-only and is what the predecessor runs to learn whether it may close. **`--ack`** records one step result and prints the updated plan. When Agentistics is not detected it applies only the core changes, lists no steps, exits 0 and warns `AGENTISTICS_ABSENT` with a pointer to the method: it degrades, never breaks.

If Agentistics performed the handoff itself, each adapter step answers `already` and the plan completes without any second change: AIPEx never runs a parallel sequence over a native one (owner decision 2026-11-24).

Steps 3 to 8 are the measured order of decision D5 (`retire` last, measured 2026-11-24: Agentistics `retirePredecessor` ends the old leader session after its current turn, within 10 minutes); the rest are the method's acts, recorded as steps:

| # | Step id | Kind | Abstract operation (Spec 019) | After | Tolerated codes |
|---|---|---|---|---|---|
| 1 | `announce` | message | none | none | |
| 2 | `clear` | check | none; a documentary check acked by the successor, the engine does not parse section 7 (section 7 declares `none live` for both subagents and Monitors/background tasks; predecessor stops them first) | `announce` | |
| 3 | `role` | adapter | `session.setRole(session=NEW, role)` | `announce` | `already` |
| 4 | `link` | adapter | `task.linkSession(task, session=NEW)`, task-level, never a subtask | `role` | `already` |
| 5 | `group` | adapter | `group.join(session=NEW, like=OLD)` | `link` | `already`, `no_group` |
| 6 | `adopt:<id>` | adapter | `session.adopt(child=<id>, parent=NEW)`, one per live subordinate | `group` | `already`, `not_live`, `unsupported` |
| 7 | `notify:<id>` | message | none | `adopt:<id>` | |
| 8 | `retire` | adapter | `session.setRole(session=NEW, role, retirePredecessor=OLD)`: moves the leader role off OLD and ends OLD's session after its current turn, within 10 minutes (measured 2026-11-24) | `link`, `clear`, every `notify:<id>` | `already`, `not_live` |
| 9 | `close` | close | ~10 min after `retire`, the successor checks (`agentistics_sessions` / `agentop session ls`) that OLD is no longer live; `--ack close --result ok` requires `--readback` proving OLD is not live, or if OLD stayed live and idle the successor closes it (`agentop session kill <OLD>`) and acks `--result failed --code killed` (`tolerated`); also `tolerated` (`not_live`) when `retire` was `not_live` | `retire` | `killed` |

Unknown step on `--ack`, or a step whose predecessors are not done: exit 2 with `UNKNOWN_STEP` or `OUT_OF_ORDER`. `--ack role --result ok` (or a tolerated `already`) needs `--readback '<agentistics_session_role JSON>'` that passes `role assert` ([033](033-role-declare-verify.md) §3); otherwise the step becomes `failed` and the command exits 3 with warning `ROLE_MISMATCH` or `ROLE_UNVERIFIED` (`--retry role` once). `--ack close --result ok` (or `already`) needs `--readback '<sessions or status JSON>'` confirming OLD is no longer live; otherwise `close` becomes `failed` and the command exits 3 with warning `CLOSE_UNVERIFIED` or `PREDECESSOR_ALIVE` (`--retry close` once; `--result failed --code killed` is `tolerated`). Exit 3 also means `NO_WORKSPACE`: read `warnings[].id`, not the number. Misuse (`--result ok` with a bad `--code`) exits 2 `USAGE` before the role/close check and costs no attempt. `--readback` on another step is ignored; without `--ack` it is `USAGE`.

Details fixed with the slice 3 code (2026-11-24): an `--ack` on a step that is not `pending`, or a `--retry` on one that is not `failed`, records nothing and warns `STEP_NOT_PENDING` or `STEP_NOT_FAILED`; a second `--retry` of the same step exits 5 with `HANDOFF_STUCK`; `--status` writes nothing and needs an earlier run on the pair, otherwise exit 4 `HANDOFF_NOT_STARTED`; `--result ok` takes `--code ok` or `already` only. Every invocation except `--status` first runs the core `inherit`.

`role` is the AIPEx role. How the adapter represents `manager` is Spec 019's choice. `task` is the record's `task`, or `{ ledBy: OLD }` when it is absent, and Spec 019 resolves it.

Operations Spec 019 must implement, with a normalized result vocabulary:

| Operation | Must be idempotent | Result codes it may return |
|---|---|---|
| `session.setRole` | yes | `ok`, `already`, `no_task` (retire before link), `not_live` (predecessor gone), `denied`, `unavailable`, `error` |
| `task.linkSession` | yes | `ok`, `already`, `leader_only` (role not applied yet), `no_such_task`, `denied`, `unavailable`, `error` |
| `group.join` | yes | `ok`, `already`, `no_group`, `unavailable`, `error` |
| `session.adopt` | yes | `ok`, `already`, `not_live`, `unsupported` (adapter cannot change a parent), `unavailable`, `error` |
| `session.listChildren` | read-only | list of `{ id, live }`, or `unavailable` |

### 3.6 Known frictions, as rules (adapter engine)

| # | Friction (measured) | Rule |
|---|---|---|
| F1 | Linking to the task is refused (`leader_only`) until the session holds the leader role | `link` comes after `role`. A `leader_only` ack on `link` resets `role` to `pending`; the runner re-executes `role`, then `link` |
| F2 | Retire fails with `no_task` while the successor is not linked | `retire` comes after `link` and repeats the role call with `retirePredecessor`. A `no_task` ack on `retire` resets `link` to `pending` |
| F3 | The successor was opened without a task because the task lives in another repository (opening with the task is refused when folders differ) | The plan never assumes the spawn linked the task: `link` is always emitted and `already` counts as success. Workers are linked to subtasks, never through this step |
| F4 | The predecessor is already dead (reboot, crash) | The successor acks `clear` as done (a dead predecessor runs no subagent, act 2 of §3.5); `retire` returns `not_live`: tolerated, and `close` becomes `tolerated`. Subagents of a dead predecessor are lost; their work is recovered from commits and from section 4 report paths |
| F5 | A worker's adapter parent stays the old id unless adopted, so its handback goes nowhere | `adopt:<id>` for each live subordinate. `unsupported` is tolerated with warning `WORKER_PARENT_STALE`, and its `notify:<id>` tells the worker to address handbacks to `<new>` explicitly |
| F6 | In-harness subagents, Monitors and background tasks cannot be transferred | `clear` gates `retire` and `close`: the predecessor stops its subagents, Monitors and background tasks before handing off, and `retire` comes last so its end never cuts the notices |
| F7 | A child exists in the adapter but was never registered locally | Before the adapter command, the runner calls `session.listChildren(OLD)` and registers each missing live child with `set --role worker --superior OLD`, except a child labelled `aipex:cortex`, which is registered as `cortex` (`set --role cortex --superior OLD --consult-id <id>`, [Spec 023](023-cortex.md) §3.10); then it reruns `aipex agentistics handoff`, which adds the steps (idempotent) |

### 3.7 Failure in the middle, and rerun (adapter engine)

| Failure | State left | What happens next |
|---|---|---|
| Any adapter step returns `unavailable` | Core changes applied; adapter step stays `pending` with `attempts` + 1; warning `ADAPTER_PENDING` | The successor goes on by the method, writes the open step ids into section 8 of the document, and reruns `aipex agentistics handoff` when the adapter answers. `closeAllowed` falls back to the method's rule (`announce`, `clear`, every `notify:<id>` done) |
| Non-tolerated code (`denied`, `no_such_task`, `error`) | Step `failed` | `--retry <stepId>` turns `failed` into `pending` once; a plain rerun changes nothing (A5). A second failure of the same step sets `needsApproval: { id: "HANDOFF_STUCK", summary }` and the successor sends `BLOCKED handoff: <step> <code> | tried: 2 | need: <decision>` (the two-try limit of `aipex/method/dispatch.md:41`) |
| Session crash or reboot mid-sequence | `inherited.steps` holds every recorded result | The new holder (the same successor reopened, or a further successor) runs `aipex agentistics handoff` again and continues at `next`. A further successor inherits from NEW, not from OLD |
| Result was executed but never acked | Step `pending` | The runner re-executes it; the operation is idempotent and returns `already`, which is tolerated |

`closeAllowed` is true when `announce` and `clear` are done and every live subordinate has `adopt:<id>` done or tolerated and `notify:<id>` done. This is the normal rule; while any adapter step answers `unavailable`, the fallback in the `unavailable` row above applies instead (`announce`, `clear`, every `notify:<id>` done). While that fallback applies, `message` and `check` steps do not wait for pending adapter steps, so `notify:<id>` can be acked before its `adopt:<id>` (slice 3). `retire` never relaxes: it waits for every `adopt:<id>` done, tolerated or skipped, in the degraded mode too, so no worker is left without a leader (leader decision 2026-11-24).

Agentistics arriving after a core-only handoff: running `aipex agentistics handoff` on the same pair reports the core changes as `unchanged`, sets `inherited.transport`, and appends the adapter steps as `pending`; steps never disappear once recorded.

### 3.8 SessionStart context

Only with Agentistics: when the session's own record has `inherited.steps` written by the adapter engine and not complete, `role.mjs context` adds one factual line: `Handoff from <old> is incomplete: <n> steps open, next "<step>".` Without Agentistics there are no steps and no line (owner decision 2026-11-24). The line counts inside the 1,200-character total of Spec 014 (never measured apart from it); together with every other notice it stays within that ceiling (worst case tested per Spec 021 §3.2) and adds nothing when the handoff is complete or absent.

### 3.9 Durable handoff packet and limit-driven swaps

When a session swaps due to a usage limit, context cap, account switch, harness/model change, or manual handover, `aipex handoff` persists a structured packet (`aipex/handoff-packet/1`) at `<ws>/.aipex/handoffs/<id>.json` (built via `wsPath(ws, 'handoffs')`, Spec 015 §3.1) and optionally renders `<id>.md` (<= 80 lines, matching `aipex/method/leadership-handoff.md`).

- **Packet schema (`aipex/handoff-packet/1`):**
  - `id` (`^[A-Za-z0-9._-]{1,80}$`), `kind` (`manager|leader|worker|solo`), `reason` (`limit|context|account|harness|model|manual`), `status` (`open|claimed|resumed`), `createdAt`, `updatedAt`.
  - `from` and `to` runtime snapshots: `{ session, harness, model, accountRef }` (plus `claimedAt` / `resumedAt` on `to`). `accountRef` MUST be opaque or hashed; email addresses (`@`) and secret-like tokens are rejected with exit 2 (`INVALID_ACCOUNT_REF`).
  - `limit`: `{ window, usedPct, resetAt, blocked, returnTo, note }`.
  - `git`: `{ branch, head, worktree, dirty }` (captured via `git`, or `null` outside a git repo).
  - `work`: `{ product, front, task, subtask, summary, done[], inProgress[], next, blockers[], traps[], decisions[], verification[] }`.
  - `governance`: `{ autonomous, until, authorizations[], deferred[] }`.
  - `subordinates[]` (auto-read from `wsPath(ws, 'roles')` for `leader`/`manager`) and `agentistics` (`{ group, leads[], switchMode }`).
- **CLI (`aipex handoff save|show|check|claim|resume`, Spec 012 JSON envelope with `--json`):**
  - `save`: creates or updates a packet from flags or `--input <file|->`, captures git state and subordinates, and optionally writes `<id>.md` (`--render-md`, including `## 7. Subagents & background tasks` declaring `none live` or live entries for both).
  - `show`: reads `<id>.json` (`--id <slug> [--json]`).
  - `check`: inspects open/claimed packets (`[--id <slug>] [--product <p>] [--front <f>] [--role <r>] [--json]`) to report `claimable` and any active holder/claim for that scope (preventing duplicate failover).
  - `claim` / `resume`: acquires the lockfile `<id>.lock` around packet updates (`aipex/scripts/handoff.mjs:100-109`) with the shared protocol of Spec 015 §4.3.1: exclusive create; a lock is stale only when its holder cannot be running: its pid is dead, or alive but with another start time or boot id than recorded (a reused pid); a live holder with the recorded start is never broken, however old; with no comparable start a live pid is stale after 10 minutes; another host or unreadable content falls back to 30 s, and a stale one is broken only under a guard tied to the exact instance observed, never by pathname; still held after 50 tries 40 ms apart exits 9 `CLAIM_LOCKED`. Claiming an unclaimed packet sets `to` and `status: 'claimed'`. Re-claiming by the same `target.session` is idempotent (exit 0). A distinct rival session exits 5 with `ALREADY_CLAIMED` and `needsApproval` set, leaving files untouched.
- **Resumption (`resume`):**
  - Claims atomically, checks git drift (`GIT_BRANCH_CHANGED`, `GIT_HEAD_MOVED`, `GIT_DIRTY`), and sets `status: 'resumed'`.
  - For `leader`/`manager` (unless `--no-inherit` or the predecessor is not in `roles/`): without Agentistics, runs core `role.mjs inherit --session <new> --from <from.session>`; with Agentistics, delegates to `aipex agentistics handoff --session <new> --from <from.session>` so the native step engine runs without duplication, preserves `task`/`subtask`/`group`/`leads`, and recommends `session.switchAccount` on limit swaps.
  - Emits a compact structured resume brief (`buildResumeBrief`) avoiding rework.

### 3.10 Automatic handoff (`aipex handoff auto`)

Command: `aipex handoff auto [options] [--queue <text|file>...] [--state <text|file>] [--json]`. Subcommand `auto` fits the existing verb-based `aipex handoff <save|show|check|claim|resume>` CLI and `handoff.<subcommand>` Spec 012 envelope without overloading `save`.

In a single call, `auto` composes `save` and produces everything needed for a leader or manager handover:
- **(a) Durable packet:** writes `<ws>/.aipex/handoffs/<id>.json` (and `<id>.md` with `--render-md`) using the same `save` contract and validations as §3.9. If `--id` is omitted, generates a valid slug `auto-<epochMs>` (honoring `AIPEX_NOW`).
- **(b) Live workers:** populates `liveWorkers[]` from the workspace role registry (`roles/`, active subordinates of `from.session` with `live: null` when liveness is unknown) and, when the Spec 019 adapter is active (`agentistics.mode !== 'off'` and the read-only probe `agentop session ls --json` answers), filters registry subordinates by running status and merges any other running worker sessions reported by `agentop session ls --json` (`live: true`). With `agentistics.mode: off`, `agentop` is never invoked.
- **(c) Queue and state:** accepts `--queue <text|file>` (repeatable) and `--state <text|file>` in addition to `save` work flags (`--summary`, `--in-progress`, `--next`, `--done`, `--input`). When an argument resolves to an existing path on disk, it is treated as a file path and must be a regular file inside the workspace of at most 1 MiB (`1048576` bytes, checked via `fstatSync` before reading); directories, symlinks, paths escaping the workspace, and files exceeding 1 MiB are refused (exit 2 `INVALID_INPUT`) without writing, while non-existent paths are treated as inline text. Persists `queue[]` in `packet.work.queue` when non-empty.
- **(d) Successor line:** outputs `successorCommand` (`aipex handoff resume --id <id> --session <NEW>`) and `successorLine` (`aipex handoff resume --id <id> --session <NEW> (packet: <path>)`). In human mode (without `--json`), stdout prints `successorLine`.
- **No session lifecycle changes:** `auto` NEVER closes, opens, or adopts sessions; session lifecycle stays with the human or the Spec 019 adapter.
- **Output:** Spec 012 JSON envelope (`command: "handoff.auto"`, `schemaVersion: 1`) with `--json`, containing `packet`, `path`, `mdPath` (when `--render-md`), `liveWorkers`, `queue`, `state`, `successorCommand`, `successorLine`, and `agentistics: { active, cli }`.

Acceptance criteria (§3.10):
1. `aipex handoff auto --json` writes `<ws>/.aipex/handoffs/<id>.json` (via `save`), returns exit 0 with Spec 012 envelope `command: "handoff.auto"`, and prints `successorLine` in non-JSON mode.
2. Without Agentistics (or with `agentistics.mode: off`), `auto` never starts `agentop` and populates `liveWorkers[]` from `roles/` with `live: null`.
3. With Agentistics (`agentop session ls --json` stub on `PATH` and `mode !== 'off'`), `auto` runs only `agentop session ls --json` (no session open/close/adopt), filters/merges running workers with `live: true`, and includes them in `liveWorkers[]` and `packet.subordinates`.
4. `--queue <text|file>` and `--state <text|file>` accept both inline text (including non-existent paths) and workspace-contained regular files up to 1 MiB; existing paths escaping the workspace, symlinks, directories, and files exceeding 1 MiB are refused (exit 2) without writing.
5. Nothing is written outside `<workspace>` / `AIPEX_HOME`, and no real session command is ever invoked.

## 4. Limits

- `role.mjs` runs no state-changing adapter command and opens no network connection. The only processes it may start are the user-level `liveSessionsCommand` (`role.mjs:107-116`) or, when that is unset and `agentistics.mode` is not `off`, the read-only probe `agentop session ls --json` (Spec 019 §3.2; no shell, 5 s).
- The core `inherit` has no step engine: no plan, no `--status`, no `--ack` (owner decision 2026-11-24).
- At most 64 subordinates per plan; beyond that, exit 11 (a hard cap, Spec 012 §2.2) with `errors[].id = TOO_MANY_SUBORDINATES`, and nothing is written.
- Handoff document at most 80 lines; `inherit` never reads its content, only checks that `handoffDoc` exists (warning `HANDOFF_DOC_MISSING`).
- The adapter's plan JSON is for the runner and the model; it is never injected into context. Only the one line of section 3.8 is.
- Manager and leader only. Worker continuation is out of scope (section 3.1).
- Every write uses the atomic write of `aipex/scripts/lib/common-workspace.mjs:52-62`.

## 5. Acceptance criteria

- A1. `aipex/method/leadership-handoff.md` exists with sections 1 to 8 of 3.1 and the rules; `aipex/method/handoff-template.md` says, in its first lines, that it covers screens only.
- A2. Core `inherit` prints one JSON document in the Spec 012 envelope with `handoff`, `local[]` and `subordinates[]` and no `steps`; the adapter command adds `steps[]` kept separate from `local[]`; stdout is valid JSON on every exit code.
- A3. Without Agentistics (owner decision 2026-11-24): core `inherit` applies the local changes of 3.3, lists every subordinate with its `live` flag, writes `inherited` as `{ from, at }` only, and `--transport`, `--status` or `--ack` exit 2 with `ADAPTER_ONLY`; `aipex agentistics handoff` exits 0 with `AGENTISTICS_ABSENT`, the core changes only and no steps.
- A4. With Agentistics: the adapter steps appear exactly in the order `role`, `link`, `group`, `adopt:<id>`, `notify:<id>`, `retire`; `--ack` out of that order exits 2 with `OUT_OF_ORDER`.
- A5. A rerun of core `inherit`, or of the adapter command with no new ack, changes no file (byte-identical records) and prints the same output.
- A6. `leader_only` on `link` resets `role`; `no_task` on `retire` resets `link`; `not_live` on `retire` is tolerated and makes `close` tolerated.
- A7. `unsupported` on `adopt:<id>` is tolerated, emits `WORKER_PARENT_STALE`, and `closeAllowed` still requires `notify:<id>`.
- A8. `unavailable` leaves the step `pending`, emits `ADAPTER_PENDING`, and `closeAllowed` follows the method's rule.
- A9. A second failure of the same step sets `needsApproval.id = HANDOFF_STUCK`.
- A10. Inheriting from a session already replaced by someone else, or into a session that already holds an unrelated role, exits 5 and writes nothing.
- A11. Core `inherit` first, then `aipex agentistics handoff` on the same pair once Agentistics is present, reports the core changes `unchanged` and appends the adapter steps as `pending`; a later run without Agentistics never removes them.
- A12. During `inherit`, `role.mjs` starts no process other than the user `liveSessionsCommand` or, when that is unset and `agentistics.mode` is not `off`, `agentop session ls --json`; with `agentistics.mode: off` it starts no adapter binary.
- A12b. (Spec 048) The separate command `aipex agentistics terminals` may also start `agentop session attach <id>` and read-only `tmux` calls; `role.mjs` and `handoff` never do.
- A13. The SessionStart line of 3.8 appears only while an adapter handoff is incomplete, never without Agentistics.
- A14. Existing tests `aipex/tests/role.test.mjs:46-60,152-161` still pass unchanged.
- A15. A handoff Agentistics already performed natively completes with every adapter step `already` and no state-changing call (owner decision 2026-11-24).

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit, core (`aipex/tests/role.test.mjs`, temp workspace as today; slice 2) | record fields and validation of `task` and `handoffDoc`; refusals and exits of 3.3 including `ADAPTER_ONLY`; JSON shape without steps; idempotent rerun (A5); `since` kept on rerun; 64-subordinate cap |
| Integration, adapter (`aipex/tests/handoff.test.mjs`; slice 3) | a fake adapter in `aipex/tests/fixtures/` implements the five operations of 3.5 with scripted results, and a test driver loops: run `aipex agentistics handoff`, execute `next`, `--ack` the result, until `complete` or `needsApproval`; order guard, resets of F1 and F2, late Agentistics (A11) |
| Context | `context` fixture with complete, incomplete and absent adapter steps, and with core-only `inherited` (A13), under the Spec 014 ceiling |
| Isolation | `inherit` with a `PATH` that contains a trap binary named like the adapter CLI; assert it never ran with `agentistics.mode: off`, and otherwise ran only with the arguments `session ls --json` (A12) |

Integration scenarios:

| # | Scenario | Expected |
|---|---|---|
| S1 | Without Agentistics, two live workers, one dead (core only) | both re-pointed and listed with `live` flags, no steps; the adapter command returns `AGENTISTICS_ABSENT` |
| S2 | Agentistics, happy path, two workers | all steps done in the D5 order; fake adapter records calls in that order and each exactly once |
| S3 | Driver calls `link` before `role` (bypassing `next`) | fake returns `leader_only`; ack resets `role`; second loop completes (F1) |
| S4 | Fake returns `no_task` on `retire` | `link` reset, rerun completes (F2) |
| S5 | Successor record has no `task`; fake resolves `{ledBy}`; also returns `already` on `link` | completes; no warning (F3) |
| S6 | Predecessor dead after reboot | `retire` `not_live` tolerated, `close` tolerated, workers adopted (F4) |
| S7 | Fake cannot adopt | `WORKER_PARENT_STALE` per worker, notify still required (F5) |
| S8 | Child present only in the fake adapter | runner registers it, rerun adds `adopt` and `notify` for it (F7) |
| S9 | Adapter goes `unavailable` at `group` | the method's close rule applies; rerun after recovery finishes `group`, `adopt`, `notify` and `retire` without repeating `role`, `link` |
| S10 | Driver crashes after executing `retire` and before acking | rerun re-executes `retire`, fake returns `already`, completes |
| S11 | `denied` twice on `link` | `HANDOFF_STUCK` |
| S12 | Two successors inherit from the same predecessor | second exits 5, nothing written |
| S13 | Manager handoff with three leaders under it | `subordinate.superior` re-points the leaders; adopt and notify per leader |
| S14 | Agentistics already performed the handoff natively | every adapter step returns `already`; complete with no state-changing call (A15) |

## 7. Open questions

All decided by author; owner may override, except 5 and 8 (owner decisions 2026-11-24).

1. Where does handoff progress live? In the successor's role record (`inherited.steps`), not a new file: one record already identifies the handoff, and Spec 015 needs no new entry for it.
2. Does `announce` precede the adapter steps? Yes. `aipex/method/leadership.md §8` says the successor announces at once, and the message needs no adapter.
3. How does `inherit` learn workers known only to the adapter? The runner registers them first (F7). The script stays adapter-free.
4. JSON always, or only with `--json`? Always. `inherit` had no output, its callers are the model and the runner, and the Spec 012 envelope keeps one shape across AIPEx.
5. Does the core keep a local step engine? No (owner decision 2026-11-24): steps, order and acks exist only in the adapter command, present only with Agentistics. Without it the method is the procedure and the core `inherit` only changes role records.
6. Does the same contract cover managers? Yes, with subordinates that are leaders (S13). Workers continue by reopening, not by `inherit`.
7. Should the agent close the predecessor itself without Agentistics? No. `close` is the predecessor's own act after the notices; ~10 minutes later the successor checks liveness and, if the predecessor stayed live and idle, notifies its superior or the PE (without Agentistics, AIPEx never kills a session; in arrangement A the PE may also close it). With Agentistics, `retire` ends OLD after its current turn within 10 minutes once `--status` shows `closeAllowed: true` (measured 2026-11-24), and the successor verifies ~10 minutes later that OLD is gone (or closes it with `agentop session kill <OLD>` and acks `killed` if a Monitor/background task held it open).
8. Who drives the native handoff? Agentistics, through the adapter only, so nothing runs over it; AIPEx receives a handoff Agentistics performed and never breaks without Agentistics (owner decision 2026-11-24).

## 8. Changes required elsewhere

Consolidated on 2026-11-24: document rows below are applied; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md), which also lists the conflicts decided by the consolidator. Rows marked D10 were rewritten by the owner decision 2026-11-24: the step engine moved to the adapter.

| File and line | Change |
|---|---|
| `aipex/method/handoff-template.md:1-4` | After line 2 insert: `**Scope:** screens only. Passing a leader or manager role to a successor is `leadership-handoff.md`.` |
| `aipex/method/leadership-handoff.md` (new) | Write it from section 3.1: rules, then the 8-section skeleton, at most 80 lines of skeleton |
| `aipex/method/README.md:13` | Add row after it: `leadership-handoff.md` / What a leader or manager hands to its successor, and the order of the swap / When context fills or a role changes hands. Change row 13 "What it answers" to "What a screen handoff to the developer looks like (screens only)" |
| `aipex/method/leadership.md §8` (D10) | Under the §8 title add: `The document and the step order live in `leadership-handoff.md`; `aipex-role inherit` only changes the role records; with Agentistics the adapter prints the plan and records each step.` Replace item 6 (line 85) "it takes over as their parent" with "it runs the adopt step for each (Agentistics) or notifies each through the handoff document (without Agentistics); a worker still pointing at the old parent is not adopted". Add item 9: `With Agentistics the order is: role leader, link to the task (no subtask), role leader with retire of the predecessor, group, adopt workers. A dead predecessor is normal (retire answers "not live").` |
| `aipex/method/leadership.md §4` | "Write the hand-off of the front" becomes "Write the hand-off (`leadership-handoff.md`) of the front" |
| `aipex/method/dispatch.md:45` | Append: `Leader or manager handoff: `leadership-handoff.md`.` |
| `aipex/skills/leadership/SKILL.md` ("Hand-off and adoption") (D10) | Comment stays `# take over a role: copies it, re-points local subordinates`. Items 3-4: without Agentistics follow the method (announce, notify each live worker, predecessor closes after); with Agentistics the sequence goes through Agentistics only. The adapter command (`aipex agentistics handoff`, `--status`, `--ack`) is documented in `aipex/skills/agentistics/SKILL.md` when slice 3 ships, not here. Keep the body under the 120-line cap of Spec 014 |
| `aipex/skills/dispatch/SKILL.md` (handoff checklist, ~line 40) | Add: `- [ ] long-lived worker registered: aipex-role set --session <worker> --role worker --superior <me>` |
| `aipex/scripts/role.mjs:13` (D10) | `KNOWN` gains `task`, `handoff`; `--transport`, `--status`, `--ack` on `inherit` exit 2 `ADAPTER_ONLY` |
| `aipex/scripts/role.mjs:158-165` | `set` accepts `--task` and `--handoff` with the validation of 3.2 |
| `aipex/scripts/role.mjs:173-187` (D10) | core `inherit` implements 3.3 only: refusals, idempotent local changes keeping `since`, `inherited: { from, at }`, JSON envelope with `local[]` and `subordinates[]`; no step engine |
| adapter command `aipex agentistics handoff` (D10, Spec 019, slice 3) | 3.5 to 3.7: plan, `--status`, `--ack`, order guard, resets of F1 and F2, two-try stuck rule, `inherited.steps`, late-Agentistics upgrade, `AGENTISTICS_ABSENT` |
| `aipex/scripts/role.mjs:206-223` (D10, slice 3) | `buildContext` adds the line of 3.8, only from adapter steps |
| `Spec 004 §2` | `inherit` row points to this spec; exit codes add 5. Its line citations are stale against the current file (for example `inherit` is `role.mjs:173-187`, not `184-196`) and should be refreshed in the same edit |
| `specs/001-method.md:30` | Add a row for `aipex/method/leadership-handoff.md` (leader/manager handoff and swap order; read when handing over); mark `handoff-template.md` as screens only |
| Spec 015 | List the committed handoff documents directory (proposed `handoffs/<product>-<front>.md` under the workspace state directory). No entry is needed for progress, which lives in role records |
| Spec 019 (D10) | Implement the five operations and result vocabulary of 3.5, the step engine command `aipex agentistics handoff` behind the 019 detector, and the F7 reconcile before it |
| `specs/README.md` | Add the row for 018 (leader applies) |

Left out on purpose: automatic predecessor shutdown, a handoff-document parser, and worker-level handoff; none is needed to stop orphaned workers or a wrong order.
