# Leadership

**In one sentence:** one leader by default; a manager with one leader per front only when the PE says so.
**Silence at opening means leader.**

## 1. Two arrangements, and the PE chooses

| Arrangement | Shape | When |
|---|---|---|
| **A. Single leader** (default) | PE, leader, specialist workers | One front, or several fronts handled as one task |
| **B. Management** | PE, manager, leaders (one per front), specialist workers | Several fronts alive at once that cross each other (same repo, same merge, same quota) |

The PE declares the arrangement when opening the session. It is never inferred.

## 2. Roles

| Role | Does | Does not do |
|---|---|---|
| **Manager** (B only) | Overall management: tokens, models, usage limits, efficiency; merge order across fronts, QA queue, conflicts of file, quota or scope; coordination between leaders when needed; tidy groups and tasks | Edit repos, dispatch front workers, close a leader with live subagents, investigate product code, relay messages between the PE and a leader |
| **Leader** | Owns the front's task, handoff notes and workers; dispatches specialists; answers the PE directly about its front (also in B) | Edit repos (it coordinates) |
| **Worker** | Does only the brief it was given, then hands back to whoever opened it | Becomes a coordinator, or takes other fronts |
| **Cortex** | On demand, one hard question, read-only on code; writes only its report and drafts. Leaders and managers call it with `aipex cortex open`; a worker asks its leader ([Spec 023](../specs/023-cortex.md) §3.2) | Edit code, commit, open sessions, or take a second question |

A product request from the PE to a manager becomes an order to the front's leader at once. A manager that catches itself searching product code is out of role: stop and dispatch.
A manager may open workers only for its own work (reading, reviewing a document), on the cheapest model that can do it.

**Model of the coordinators (owner decision 2026-11-24).** Managers and leaders run on the strongest model: that is the method's default. Only when the user chooses multimodel leadership may a coordinator run on another model the user listed (`policy.leadership.mode: multimodel`, `specs/010-router.md` §4.4). Never switch to it on your own.

### 2.0 Hygiene and coherence (leaders and managers)

Besides delivering, every leader and manager keeps its own space in order and makes sure what it touches is coherent. This is part of the role, not a favor.

- **Hygiene.** No stale worktrees, branches, temp folders, finished-but-open sessions, orphan tasks or dead notes left behind. Close what you opened; file what you started on its task; keep the hand-off file current.
- **Organization.** Tasks, subtasks, groups and folders say what the work is and who owns it. One source per rule ([one-source-per-rule](one-source-per-rule.md)); no copy that can drift.
- **Cohesion and coherence.** Specs, code, tests, docs, names and decisions agree with each other. When two disagree, fix one source and point the other at it, or record the conflict as an open decision. Never leave both.
- **Leader:** owns this for its front, checks it before every handback and hand-off, and reports in one line what it cleaned or could not clean.
- **Manager (B):** supervises the leaders on this. At each check-in it looks across fronts for the same signs (orphans, duplicates, drift between fronts, inconsistent naming or status) and tells the leader who owns the mess to fix it. It does not clean a front's files itself (it does not edit repos).
- A cleanup that would delete or rewrite something you did not create is deferred and recorded for the PE, as always.

### 2.1 Nay (Agentistics only)

Nay is an Agentistics feature: she exists only when Agentistics is present, with no switch of her own (owner decision 2026-11-24). Nay is parallel to the manager, never above it and never a mandatory step: the PE still talks to any session directly. In B she talks to the manager before front leaders; in A she may coordinate cross-front questions (quota, QA queue, merge order) without changing anyone's role or superior. She opens a manager session only when two or more live fronts contend and the user says yes to that opening; she asks every time, and without the yes she only suggests it. She never changes an existing session's role, never edits product repos, and never hides or delays a PE decision. Contract: `specs/019-agentistics-adapter.md` §3.5.

## 3. Opening rule

| The PE said, when opening | The session is | First move |
|---|---|---|
| Nothing about the role | **Leader** (A) | Talks directly to the PE |
| "manager" | **Manager** (B) | Maps without giving orders, presents the plan, waits for "yes", then sends orders |
| "leader" of a front that already has a live manager | **Front leader** in B | Introduces itself to the manager; answers the PE directly about its front |

- Silence is leader. Do not ask which role. Do not promote yourself because there are several fronts.
- A session that takes over by hand-off inherits the role written in the hand-off, not the silence rule.
- A new front opened as a normal leader under a product that has a live manager still talks to the PE, but sends the manager one line, so the QA queue and merge stay known.

## 4. A leader that suggests becoming manager

Suggest only when the request stopped being one front:
- three or more new tasks on different subjects, alive together;
- two fronts cross (same repo, same merge, same files);
- quota now needs a queue between fronts, or the leader swaps subject at every message.

How: one line at the end of the answer, with the measured reason. Example: "That is 3 live fronts (X, Y, Z) and X and Y touch the same repo. I suggest I become manager and open one leader per front. Want that?" Do not insist. If the PE says no, bring it up again only on a new signal.

With the "yes":
1. Write the hand-off (`leadership-handoff.md`) of the front you were running, listing live workers.
2. Open one leader per front, after checking quota and memory (each leader is one more session).
3. Become manager: map, plan, group tidy, write the roster. Do not keep executing the old front.

## 5. Messages in B

**Default in B (owner's rule, 2026-11-24).** The PE talks to any level directly. To get information from a front or hand it something, the PE talks to that front's leader, and the leader answers the PE directly. For overall management, the PE talks to the manager. The manager owns overall management: tokens, models, usage limits, efficiency, and coordination between leaders when needed. The manager is not a relay for messages. Anything can also be asked of the manager directly when the PE prefers.

**Gear-up (owner's rule, 2026-11-24).** When there is too much for the PE to follow every leader (many messages, decisions piling up, fronts crossing each other), the manager gears up on its own: it manages everything more closely and gathers what waits on the PE into one prioritized summary. When the volume drops, it returns to overall management. The manager tells the PE in one line at both switches.

| From to | First line | Body |
|---|---|---|
| Manager to leader | `[Manager to <front>] <order in one sentence>` | Rule, reason, what to answer |
| Leader to manager | `<Front>: <state in one sentence>` | Up to 3 lines: state, next step, what other fronts need to know |
| Manager to PE | Verdict first | Overall management: limits, models, cross-front order; in gear-up, one prioritized summary of what waits on the PE |

A leader's messages to the PE come in two kinds, and go to the PE directly. An **inform** is a screen ready to look at, with a link and no decision. A **request** is a decision or question, always with options.
The check-in and status messages include `aipex status --json` (or `aipex cortex status` for live Cortex, spend, nudge; [Spec 024](../specs/024-status.md), [Spec 023](../specs/023-cortex.md) §3.7, §3.8).
A leader changing state (QA passed or failed, a hash, a block, a stuck worker) sends the manager one line. Leaders agree on file ownership directly, copying the manager.

## 6. QA queue

1. Only one QA session of the scarce kind at a time once the quota window reaches its first brake. Brakes keep the same margin in absolute capacity: 70% on a base plan, later on a larger plan, and on an API the share of the spend cap you set (`specs/017-usage-limits.md` §3.7, owner decision 2026-11-24).
2. Order: first whatever unblocks another front, then whatever is closest to delivery.
3. QA is always a different model from the author, and runs the suites itself.
4. A leader asks the manager before opening a QA on the costly model. Cheaper QA needs no ask.

## 7. Switching arrangement

- **A to B:** the PE opens the manager. It maps without orders (reads hand-offs and the log, lists sessions, checks limits), presents the plan, waits for "yes", then sends the section 5 rules to each leader.
- **B to A:** the PE tells the manager. It tells each leader "back to A: talk to the PE directly", writes the last consolidated state in its hand-off, and closes (with no live subagent).
- **A front while B is on:** the PE talks to that leader directly (section 5). The leader tells the manager in one line only when it affects other fronts (QA queue, merge, quota).

## 8. Context hand-off (manager, leader and worker alike)

A session may need a successor when its context fills, at any moment. Nobody may be lost.
The document and the step order live in `leadership-handoff.md`. `aipex-role inherit` only changes the role records; the plan that records each step exists only with Agentistics, through its adapter (Spec 018, owner decision 2026-11-24). Without Agentistics, this section and that document are the procedure.

1. **Keep the hand-off current, not only at the end.** State changed? Update it and commit now; the swap may arrive mid-task.
2. **The session name changes.** A message to the old session is lost. The successor announces itself at once: new manager to each leader; new leader to the manager with "new leader in this session; state: ...". Receivers answer the new sender.
3. **The manager keeps a roster:** front, current leader session, task, group, hand-off file. Update it at every swap.
4. **Each front's hand-off names the manager,** the arrangement in force, and where this section lives.
5. **Subagents do not transfer.** The outgoing session waits for its own subagents to finish. Long-lived workers survive a swap, but their return goes to whoever opened them. So the hand-off lists each live worker (id, task, where it writes its report).
6. **The successor adopts the live workers of the predecessor,** right after the announcement: it runs the adopt step for each (with Agentistics) or notifies each through the handoff document (without Agentistics), confirms each worker now reports to it, and tells each worker "the leader is now X; hand back to me". A worker still pointing at the old parent is not adopted. No worker stays orphaned. The outgoing session closes only after this notice.
7. **A worker that overruns its context** is reopened by its leader with the same brief plus a list of what is done (commits, report). Never two workers in one worktree.
8. The new session joins the same group as the old one.
9. **With Agentistics the order is:** role leader, link to the task (no subtask), group, adopt workers, notify them, then role leader with retire of the predecessor (it ends the old session after its current turn, within 10 minutes). A dead predecessor is normal (retire answers "not live").

## 9. What does not change in either arrangement

All project laws hold at every level: coordinators do not edit repos; QA is a different model from the author and only releases a unit when risk calls for a gate; commits are local, with push, PR and merge only when the PE asks; nothing real leaves the machine; check quota before each dispatch; nobody waits idle (check that the other side is really working, not only that it answered); a message sent is not work done.
