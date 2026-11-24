# Spec 018: Leadership handoff over two transports

Status: draft. Scope: how a coordinator session (leader or manager) passes its role to a successor, with or without Agentistics. Resolves review findings C5, C6 and C8. No code in this spec.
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
| C5. Wrong document | `method/handoff-template.md:1-12,16-64` is a screen handoff for a developer. It has no leader, superior, task or workers, which `method/leadership.md §8` requires | The successor has no single place that tells it who it is, who it answers to and who is still working |
| C6. Script promises less than the method | `scripts/role.mjs:173-187` copies the record, sets `replaced_by` and re-points `superior`. It prints nothing, lists no workers, and has no notion of an adapter. `skills/leadership/SKILL.md` ("Hand-off and adoption") says it "adopts the workers" | The successor believes workers were adopted when only a local field changed; in Agentistics their parent is still the old id |
| C8. Native order not written down | The measured working order (role, then task link, then role with retire) is in no method file; `method/leadership.md §7, §8` and `skills/leadership/SKILL.md` ("Hand-off and adoption") are silent on it and on the cross-repository case | Linking before the role is refused, retiring before the link is refused, and workers fall to "no leader" |

## 2. Principles

1. **One contract, two transports.** The same handoff document, the same `inherit` plan and the same step ids work alone (local transport) and with the adapter (Agentistics transport). The local transport is complete on its own; the adapter only adds steps.
2. **The script never talks to the adapter.** `role.mjs` changes local files and prints a plan. Whoever holds the adapter tools (the model through the skill, or the Spec 019 runner) executes adapter steps and reports each result back. No network, no `exec` of adapter binaries from `role.mjs`.
3. **Source of truth per fact.** The AIPEx registry owns `role` (including `manager`), `superior`, `front`, `product`. The adapter owns liveness, real parent, task link and group. A divergence is reported, never silently corrected.
4. **Order is enforced, not advised.** A step result cannot be recorded before its predecessors are done (C8).
5. **Idempotent and resumable.** Running `inherit` again never duplicates a change, a message or an adapter call that already succeeded. A reboot in the middle resumes at the first open step.
6. **Nobody orphaned, nobody closed early.** The predecessor closes only after the successor announced itself and every live subordinate was adopted or notified.

## 3. Contract

### 3.1 The handoff document (`method/leadership-handoff.md`)

A new method file. It holds the rules below and a fill-in skeleton. One instance per front (and one for the management in arrangement B), committed, at `handoffs/<product>-<front>.md` (management: `<product>-management.md`) in the workspace state directory (Spec 015 §3.1). Its workspace-relative path is stored in the role record as `handoffDoc` (section 3.2).

| Section | Content | Who writes, when |
|---|---|---|
| Header | product, front, arrangement (`A` or `B`), role of the holder, current holder session id, superior (session id, or `PE`), task id (or `none`), group (or `none`), updated at (ISO 8601), pointer to `method/leadership.md` §8 | holder, at every change |
| 1. State | at most 3 lines: done, in progress, blocked | holder, at every change |
| 2. Next step | one line | holder |
| 3. What bites first | up to 5 lines: the traps the successor would hit in its first hour | holder |
| 4. Live subordinates | table: session id, kind (worker or leader), harness and model, unit or subtask, folder or worktree, where it writes its report | holder, at every dispatch, handback and close |
| 5. Queue | units waiting, in order (dispatch queue, QA queue, merge order) | holder |
| 6. Decisions in force | owner decisions, one line each, with date and source (message or file) | holder |
| 7. Subagents | `none live` or the list still running inside the holder's harness | holder, before it stops working |
| 8. Pending adapter steps | step ids left open by an unavailable adapter (section 3.6) | successor, only when needed |

Rules the method file states:
- Keep it current after every state change and commit it then; the swap can arrive mid-task (`method/leadership.md §8`).
- At most 80 lines. No secrets, no customer data, no transcript, no copied rule text: point to the method file instead.
- Section 4 mirrors the registry: dispatching a long-lived worker includes `aipex-role set --session <worker> --role worker --superior <me>` so `inherit` can find it. The document is for people; the registry is what the script reads. Section 4 and the registry must agree; `inherit` lists registry subordinates and the successor reconciles any difference by hand.
- Worker handoff is not this contract: an overrun worker is reopened by its leader with the same brief plus a done-list (`method/leadership.md §8`).

`method/handoff-template.md` keeps only the screen handoff (section 8).

### 3.2 Role record additions

Two optional fields, set with `set` and copied by `inherit`. One field written only by `inherit`.

| Field | Set by | Format | Purpose |
|---|---|---|---|
| `task` | `set --task <id>` | opaque, `[A-Za-z0-9_.:-]{1,128}` | adapter task the coordinator leads; `link` step argument |
| `handoffDoc` | `set --handoff <path>` | workspace-relative, no `..`, no absolute path, must resolve inside the workspace | the instance of section 3.1 |
| `inherited` | `inherit` only | `{ from, at, transport, steps: { <stepId>: { status, code, attempts, at } } }` | progress of this handoff; makes reruns idempotent |

Existing fields and validation stay as in Spec 004. A record without the new fields is valid; `link` then uses `{ ledBy: <old> }` (section 3.5).

### 3.3 `role.mjs inherit`

```
aipex-role inherit --session NEW --from OLD [--transport auto|local|agentistics]
aipex-role inherit --session NEW --from OLD --status
aipex-role inherit --session NEW --from OLD --ack <stepId> --result ok|failed [--code <code>]
```

`--transport auto` (default) takes the Spec 019 detection result; until Spec 019 is implemented, `auto` means `local` (decided by author; owner may override). The transport is fixed at the first run and stored in `inherited.transport`; a later run may upgrade `local` to `agentistics` (adapter came back), which appends the adapter steps as `pending` and never downgrades.

**First run** applies the local state changes, then prints the plan. **Rerun** reapplies nothing already applied and prints the same plan with current statuses. **`--status`** is read-only and is what the predecessor runs to learn whether it may close. **`--ack`** records one step result and prints the updated plan.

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
| `--ack` on an unknown step, or before its predecessors are done | 2 | `UNKNOWN_STEP` or `OUT_OF_ORDER` |

Exit 5 reuses the Spec 012 meaning "needs human approval, nothing applied" (`Spec 012 §2.2`).

### 3.4 Output: one JSON document, Spec 012 envelope

`inherit` always prints one JSON document on stdout using the envelope of `Spec 012 §2.1`; human text goes to stderr. Today it prints nothing (`role.mjs:173-187`), so no caller breaks.

```json
{
  "ok": true, "command": "role.inherit", "schemaVersion": 1,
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
- `steps[]` are actions someone else performs. `kind` is `message` (a one-line message by any channel), `check` (the successor confirms a fact), `adapter` (a Spec 019 operation) or `close`.
- `subordinates[].live` is `true`, `false` or `null` (liveness unknown, `role.mjs:107-116`). A subordinate with `live: false` gets its adopt and notify steps as `skipped`.
- `status` is one of `pending`, `done`, `tolerated` (failed with a code in `tolerate`), `skipped`, `failed`.
- `next` is the first step whose `after` steps are all `done`, `tolerated` or `skipped`.
- `complete` is true when no step is `pending` or `failed`.

### 3.5 Steps and order

Local transport (no adapter):

| # | Step id | Kind | Who does it | After |
|---|---|---|---|---|
| 1 | `announce` | message | successor: `HANDOFF <old> to <new>: state, next step, live workers, what bites first` to its superior, or to the PE in arrangement A | none |
| 2 | `clear` | check | successor: section 7 of the handoff document says `none live`, or the predecessor is not live | `announce` |
| 3 | `notify:<id>` | message | successor, one per live subordinate: "the leader is now `<new>`; hand back to me" | `announce` |
| 4 | `close` | close | predecessor ends its session | `clear`, every `notify:<id>` |

Agentistics transport. Steps 3 to 7 are the measured order of decision D5; the rest is the local transport around them:

| # | Step id | Kind | Abstract operation (Spec 019) | After | Tolerated codes |
|---|---|---|---|---|---|
| 1 | `announce` | message | none | none | |
| 2 | `clear` | check | none | `announce` | |
| 3 | `role` | adapter | `session.setRole(session=NEW, role)` | `announce` | `already` |
| 4 | `link` | adapter | `task.linkSession(task, session=NEW)`, task-level, never a subtask | `role` | `already` |
| 5 | `retire` | adapter | `session.setRole(session=NEW, role, retirePredecessor=OLD)` | `link`, `clear` | `already`, `not_live` |
| 6 | `group` | adapter | `group.join(session=NEW, like=OLD)` | `retire` | `already`, `no_group` |
| 7 | `adopt:<id>` | adapter | `session.adopt(child=<id>, parent=NEW)`, one per live subordinate | `group` | `already`, `not_live`, `unsupported` |
| 8 | `notify:<id>` | message | none | `adopt:<id>` | |
| 9 | `close` | close | performed by `retire`: marked `done` when `retire` is `done`, `tolerated` when `retire` was `not_live` | `retire`, every `notify:<id>` | |

`role` is the AIPEx role. How the adapter represents `manager` is Spec 019's choice. `task` is the record's `task`, or `{ ledBy: OLD }` when it is absent, and Spec 019 resolves it.

Operations Spec 019 must implement, with a normalized result vocabulary:

| Operation | Must be idempotent | Result codes it may return |
|---|---|---|
| `session.setRole` | yes | `ok`, `already`, `no_task` (retire before link), `not_live` (predecessor gone), `denied`, `unavailable`, `error` |
| `task.linkSession` | yes | `ok`, `already`, `leader_only` (role not applied yet), `no_such_task`, `denied`, `unavailable`, `error` |
| `group.join` | yes | `ok`, `already`, `no_group`, `unavailable`, `error` |
| `session.adopt` | yes | `ok`, `already`, `not_live`, `unsupported` (adapter cannot change a parent), `unavailable`, `error` |
| `session.listChildren` | read-only | list of `{ id, live }`, or `unavailable` |

### 3.6 Known frictions, as rules

| # | Friction (measured) | Rule |
|---|---|---|
| F1 | Linking to the task is refused (`leader_only`) until the session holds the leader role | `link` comes after `role`. A `leader_only` ack on `link` resets `role` to `pending`; the runner re-executes `role`, then `link` |
| F2 | Retire fails with `no_task` while the successor is not linked | `retire` comes after `link` and repeats the role call with `retirePredecessor`. A `no_task` ack on `retire` resets `link` to `pending` |
| F3 | The successor was opened without a task because the task lives in another repository (opening with the task is refused when folders differ) | The plan never assumes the spawn linked the task: `link` is always emitted and `already` counts as success. Workers are linked to subtasks, never through this step |
| F4 | The predecessor is already dead (reboot, crash) | `retire` returns `not_live`: tolerated, `close` becomes `tolerated`, `clear` is satisfied. Subagents of a dead predecessor are lost; their work is recovered from commits and from section 4 report paths |
| F5 | A worker's adapter parent stays the old id unless adopted, so its handback goes nowhere | `adopt:<id>` for each live subordinate. `unsupported` is tolerated with warning `WORKER_PARENT_STALE`, and its `notify:<id>` tells the worker to address handbacks to `<new>` explicitly |
| F6 | In-harness subagents cannot be transferred | `clear` gates `retire` and `close`: the predecessor stops only when none of its subagents is running |
| F7 | A child exists in the adapter but was never registered locally | Before `inherit`, the runner calls `session.listChildren(OLD)` and registers each missing live child with `set --role worker --superior OLD`; then it reruns `inherit`, which adds the steps (idempotent) |

### 3.7 Failure in the middle, and rerun

| Failure | State left | What happens next |
|---|---|---|
| Any adapter step returns `unavailable` | Local transport complete; adapter step stays `pending` with `attempts` + 1; warning `ADAPTER_PENDING` | The successor works on locally, writes the open step ids into section 8 of the document, and reruns `inherit` when the adapter answers. `closeAllowed` falls back to the local rule (`announce`, `clear`, every `notify:<id>` done) |
| Non-tolerated code (`denied`, `no_such_task`, `error`) | Step `failed` | Rerun turns `failed` into `pending` once. A second failure of the same step sets `needsApproval: { id: "HANDOFF_STUCK", summary }` and the successor sends `BLOCKED handoff: <step> <code> | tried: 2 | need: <decision>` (the two-try limit of `method/dispatch.md:41`) |
| Session crash or reboot mid-sequence | `inherited.steps` holds every recorded result | The new holder (the same successor reopened, or a further successor) runs `inherit` again and continues at `next`. A further successor inherits from NEW, not from OLD |
| Result was executed but never acked | Step `pending` | The runner re-executes it; the operation is idempotent and returns `already`, which is tolerated |

`closeAllowed` is true when `announce` and `clear` are done and every live subordinate has `adopt:<id>` done or tolerated and `notify:<id>` done (local transport: `notify:<id>` done).

### 3.8 SessionStart context

When the session's own record has `inherited` with `complete: false`, `role.mjs context` adds one factual line: `Handoff from <old> is incomplete: <n> steps open, next "<step>".` The line counts inside the 1,200-character total of Spec 014 (never measured apart from it); together with every other notice it stays within that ceiling (worst case tested per Spec 021 §3.2) and adds nothing when the handoff is complete or absent.

## 4. Limits

- `role.mjs` runs no adapter command and opens no network connection. The only process it may start is still the user-level `liveSessionsCommand` (`role.mjs:107-116`).
- At most 64 subordinates per plan; beyond that, `errors[].id = TOO_MANY_SUBORDINATES` and nothing is written.
- Handoff document at most 80 lines; `inherit` never reads its content, only checks that `handoffDoc` exists (warning `HANDOFF_DOC_MISSING`).
- The plan JSON is for the runner and the model; it is never injected into context. Only the one line of section 3.8 is.
- Manager and leader only. Worker continuation is out of scope (section 3.1).
- Every write uses the atomic write of `scripts/lib/common-workspace.mjs:52-62`.

## 5. Acceptance criteria

- A1. `method/leadership-handoff.md` exists with sections 1 to 8 of 3.1 and the rules; `method/handoff-template.md` says, in its first lines, that it covers screens only.
- A2. `inherit` prints one JSON document in the Spec 012 envelope, with `local[]` and `steps[]` separate; stdout is valid JSON on every exit code.
- A3. Local transport: plan is `announce`, `clear`, `notify:<id>` per live subordinate, `close`; dead subordinates get `skipped`.
- A4. Agentistics transport: the adapter steps appear exactly in the order `role`, `link`, `retire`, `group`, `adopt:<id>`; `--ack` out of that order exits 2 with `OUT_OF_ORDER`.
- A5. A rerun with no new ack changes no file (byte-identical records) and prints the same plan.
- A6. `leader_only` on `link` resets `role`; `no_task` on `retire` resets `link`; `not_live` on `retire` is tolerated and makes `close` tolerated.
- A7. `unsupported` on `adopt:<id>` is tolerated, emits `WORKER_PARENT_STALE`, and `closeAllowed` still requires `notify:<id>`.
- A8. `unavailable` leaves the step `pending`, emits `ADAPTER_PENDING`, and `closeAllowed` follows the local rule.
- A9. A second failure of the same step sets `needsApproval.id = HANDOFF_STUCK`.
- A10. Inheriting from a session already replaced by someone else, or into a session that already holds an unrelated role, exits 5 and writes nothing.
- A11. `--transport local` on a first run, then `agentistics` on a rerun, appends the adapter steps as `pending`; the reverse never removes them.
- A12. `role.mjs` starts no process other than the user `liveSessionsCommand` during `inherit`.
- A13. The SessionStart line of 3.8 appears only while the handoff is incomplete.
- A14. Existing tests `tests/role.test.mjs:46-60,152-161` still pass unchanged.

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit (`tests/role.test.mjs`, temp workspace as today) | record fields and validation of `task` and `handoffDoc`; refusals and exits of 3.3; JSON shape; idempotent rerun (A5); `since` kept on rerun; order guard; resets of F1 and F2; transport upgrade; 64-subordinate cap |
| Integration (`tests/handoff.test.mjs`) | a fake adapter in `tests/fixtures/` implements the five operations of 3.5 with scripted results, and a test driver loops: run `inherit`, execute `next`, `--ack` the result, until `complete` or `needsApproval` |
| Context | `context` fixture with complete, incomplete and absent `inherited` (A13), under the Spec 014 ceiling |
| Isolation | `inherit` with a `PATH` that contains a trap binary named like the adapter CLI; assert it never ran (A12) |

Integration scenarios:

| # | Scenario | Expected |
|---|---|---|
| S1 | Local, two live workers, one dead | 5 steps done, dead worker skipped, `closeAllowed` true |
| S2 | Agentistics, happy path, two workers | all steps done in the D5 order; fake adapter records calls in that order and each exactly once |
| S3 | Driver calls `link` before `role` (bypassing `next`) | fake returns `leader_only`; ack resets `role`; second loop completes (F1) |
| S4 | Fake returns `no_task` on `retire` | `link` reset, rerun completes (F2) |
| S5 | Successor record has no `task`; fake resolves `{ledBy}`; also returns `already` on `link` | completes; no warning (F3) |
| S6 | Predecessor dead after reboot | `retire` `not_live` tolerated, `close` tolerated, workers adopted (F4) |
| S7 | Fake cannot adopt | `WORKER_PARENT_STALE` per worker, notify still required (F5) |
| S8 | Child present only in the fake adapter | runner registers it, rerun adds `adopt` and `notify` for it (F7) |
| S9 | Adapter goes `unavailable` at `group` | local close rule applies; rerun after recovery finishes `group` and `adopt` without repeating `role`, `link`, `retire` |
| S10 | Driver crashes after executing `retire` and before acking | rerun re-executes `retire`, fake returns `already`, completes |
| S11 | `denied` twice on `link` | `HANDOFF_STUCK` |
| S12 | Two successors inherit from the same predecessor | second exits 5, nothing written |
| S13 | Manager handoff with three leaders under it | `subordinate.superior` re-points the leaders; adopt and notify per leader |

## 7. Open questions

All decided by author; owner may override.

1. Where does handoff progress live? In the successor's role record (`inherited.steps`), not a new file: one record already identifies the handoff, and Spec 015 needs no new entry for it.
2. Does `announce` precede the adapter steps? Yes. `method/leadership.md §8` says the successor announces at once, and the message needs no adapter.
3. How does `inherit` learn workers known only to the adapter? The runner registers them first (F7). The script stays adapter-free.
4. JSON always, or only with `--json`? Always. `inherit` had no output, its callers are the model and the runner, and the Spec 012 envelope keeps one shape across AIPEx.
5. `auto` before Spec 019 exists? `local`. Adapter steps appear only when a detector says the adapter is present.
6. Does the same contract cover managers? Yes, with subordinates that are leaders (S13). Workers continue by reopening, not by `inherit`.
7. Should the agent close the predecessor itself in the local transport? No. `close` is the predecessor's own act after `--status` shows `closeAllowed: true`; in arrangement A the PE may also close it.

## 8. Changes required elsewhere

Consolidated on 2026-11-24: document rows below are applied; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md), which also lists the conflicts decided by the consolidator.

| File and line | Change |
|---|---|
| `method/handoff-template.md:1-4` | After line 2 insert: `**Scope:** screens only. Passing a leader or manager role to a successor is `leadership-handoff.md`.` |
| `method/leadership-handoff.md` (new) | Write it from section 3.1: rules, then the 8-section skeleton, at most 80 lines of skeleton |
| `method/README.md:13` | Add row after it: `leadership-handoff.md` / What a leader or manager hands to its successor, and the order of the swap / When context fills or a role changes hands. Change row 13 "What it answers" to "What a screen handoff to the developer looks like (screens only)" |
| `method/leadership.md §8` | Under the §8 title add: `The document and the step order live in `leadership-handoff.md`; `aipex-role inherit` prints the plan and records each step.` Replace item 6 (line 85) "it takes over as their parent" with "it runs the adopt step for each (Agentistics) or notifies each (local); a worker still pointing at the old parent is not adopted". Add item 9: `With Agentistics the order is: role leader, link to the task (no subtask), role leader with retire of the predecessor, group, adopt workers. A dead predecessor is normal (retire answers "not live").` |
| `method/leadership.md §4` | "Write the hand-off of the front" becomes "Write the hand-off (`leadership-handoff.md`) of the front" |
| `method/dispatch.md:45` | Append: `Leader or manager handoff: `leadership-handoff.md`.` |
| `skills/leadership/SKILL.md` ("Hand-off and adoption") | Comment becomes `# take over a role: prints the handoff plan (JSON); then --ack each step`. Add line: `aipex-role inherit --session <me> --from <prev> --status   # predecessor: may I close?` |
| `skills/leadership/SKILL.md` ("Hand-off and adoption") | Replace items 3-4 with: `3. Run inherit, then do each step in "next" order: announce, (with Agentistics) role, link, retire, group, adopt each worker, then notify each worker. Ack each result with --ack <step> --result ok|failed --code <code>. 4. The predecessor closes only when --status shows closeAllowed. A dead predecessor is fine.` Keep the body under the 120-line cap of Spec 014 |
| `skills/dispatch/SKILL.md` (handoff checklist, ~line 40) | Add: `- [ ] long-lived worker registered: aipex-role set --session <worker> --role worker --superior <me>` |
| `scripts/role.mjs:13` | `KNOWN` gains `task`, `handoff`, `transport`, `status`, `ack`, `result`, `code`; `FLAGS` gains `status` |
| `scripts/role.mjs:158-165` | `set` accepts `--task` and `--handoff` with the validation of 3.2 |
| `scripts/role.mjs:173-187` | `inherit` implements 3.3 to 3.7: refusals, idempotent local changes keeping `since`, plan, `--status`, `--ack`, resets of F1 and F2, two-try stuck rule, JSON envelope on stdout |
| `scripts/role.mjs:206-223` | `buildContext` adds the line of 3.8 |
| `Spec 004 §2` | `inherit` row points to this spec; exit codes add 5. Its line citations are stale against the current file (for example `inherit` is `role.mjs:173-187`, not `184-196`) and should be refreshed in the same edit |
| `specs/001-method.md:30` | Add a row for `method/leadership-handoff.md` (leader/manager handoff and swap order; read when handing over); mark `handoff-template.md` as screens only |
| Spec 015 | List the committed handoff documents directory (proposed `handoffs/<product>-<front>.md` under the workspace state directory). No entry is needed for progress, which lives in role records |
| Spec 019 | Implement the five operations and result vocabulary of 3.5, the `auto` detector of 3.3, and the F7 reconcile before `inherit` |
| `specs/README.md` | Add the row for 018 (leader applies) |

Left out on purpose: automatic predecessor shutdown, a handoff-document parser, and worker-level handoff; none is needed to stop orphaned workers or a wrong order.
