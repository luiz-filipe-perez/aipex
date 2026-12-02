# Spec 013: Project adjustments

Status: implemented (2026-12-02): `aipex adjust`, parser and effective view (`scripts/adjust.mjs`, `scripts/lib/adjust-core.mjs`, `adjust-io.mjs`), skill `adjust-chat`, SessionStart injection (`scripts/role.mjs context`), `preferences[]` of Spec 016 §3.4; tests `tests/adjust.test.mjs`. A7 is partial: no `aipex undo` exists yet (Spec 012), so add/pause/resume print the inverse `aipex adjust` command and the others say "pending (Spec 012 undo)". QA-013 fixes: input is normalized (NFKC, accents, zero-width, look-alikes, PT/EN) before classifying, the SessionStart reader re-classifies and drops refuse/config/unapproved lines with a notice, and the injected text sits in a fixed frame. Known limits: the refusal and approval classes are keyword heuristics (the skill judges the rest); free-text contradictions are judged by the agent; `aipex undo` is Spec 012's (the journal entry carries file, `from` and `to` so it can revert); `aipex doctor --budget` still lists the adjustments item at zero (per-project, enforced by the writer and the hook). Scope: short, transparent, project-only behaviour preferences. This is not configuration management. Configuration keys, spending, caps and permissiveness are governed by [Spec 012](012-config-management.md). Model choice belongs to the router (010, reserved), which uses the effective policy and approvals of Spec 012 through the object of [Spec 016](016-effective-config.md). An adjustment may only propose a project preference.

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [Open questions](#7-open-questions)

## 1. Problem

A person needs a project to remember small working preferences without changing AIPEx globally or hiding the reason for a later action. Examples: commit messages are Portuguese, use `pnpm`, keep documentation in `docs/`, or do not open a PR after a local commit.

## 2. Principles

1. An adjustment is a short behaviour rule, not a command, configuration key, or policy exception.
2. The saved text is human-readable and explains who requested it and why.
3. A local preference wins over a team preference for that person; this is announced once per conflict.
4. Every mutation is journaled and undoable through the Spec 012 journal and approval rules. This spec does not redefine either mechanism.
5. The active rule is visible when it affects an action: `following adj-3: use pnpm`.

## 3. Contract

### 3.1 Files and record format

| File | Owner | Git | Purpose |
|---|---|---|---|
| `.aipex/adjustments.local.md` | one person | ignored by the installer | default location for a personal adjustment |
| `.aipex/adjustments.md` | team | committed | shared project adjustments |

Each item is one Markdown line. `id` is stable and is never reused. `rule` is one sentence; `why`, `asked-by`, and `date` make the change auditable but are not injected into a session.

```md
- adj-3 | active | rule: Use pnpm for this project. | why: lockfile is pnpm. | asked-by: project owner | quote: "use pnpm here" | date: 2026-11-23 | until: 2026-12-31
```

Optional `route: preferHarness=<h>[,<h>] [kinds=<k>[,<k>]]` is parsed into Spec 016 `preferences[].route`; it is never injected into a session.

`asked-by` is a short non-secret role or name, and `quote` is the short request quoted back to that person. `until` is optional ISO 8601 date or timestamp. An expired item counts as paused from `until` on, in memory, and `list` reports it as expired. No read rewrites either file: the state change and its `expiry` journal entry are written by the next `adjust` write to that file (a team-file write still needs its human yes). `paused` items remain readable but never affect behaviour. The parser rejects malformed, duplicate, or overlong rules without editing either file.

### 3.2 CLI

`aipex adjust add|list|show|edit|pause|resume|remove|promote` accepts `--json`, `--workspace <dir>`, `--lang en|pt`, `--no-color`, `--quiet`, and the Spec 012 exit-code meanings. `list` returns effective items and their source; `show <id>` returns its complete record.

| Command | Behaviour |
|---|---|
| `add <rule> [--why text] [--until time]` | proposes or saves a local item |
| `edit <id> ...` | changes rule, reason, or expiry while retaining the id |
| `pause|resume <id>` | changes only state |
| `remove <id>` | removes a local item after announcing the exact change; removal from the team file requires a human yes and retains journal history |
| `promote <id>` | copies a local item to the team file only after a human yes; assigns a team id if needed |
| `list [--effective]` | prints all applicable items and conflict notices |

All writes use the atomic write, concurrent-change guard, journal entry, history, and undo behaviour from `Spec 012 §2.2, §3`. Changes to `adjustments.local.md` go to the user journal (`state/journal.jsonl`, with the workspace id), never to the committed workspace journal; changes to `adjustments.md` go to the workspace journal. JSON follows Spec 012's envelope and uses `needsApproval` when a confirmation is required.

### 3.3 Conversation skill

Use a small sibling skill, `adjust-chat`, rather than extend `config-chat`: its intent and safety boundary are different, keeping the configuration skill short. It first runs `aipex adjust list --effective --json`, then classifies the request:

1. A Spec 012 configuration key is handed to `config-chat`; it is not copied as an adjustment.
2. A permitted low-risk behaviour preference is saved and announced in one response: exact line, exact file, adjustment id, and undo command.
3. A request touching verification, git, or files owned by other people shows the exact proposal and waits for a human yes.
4. A forbidden request explains the reason in plain language and offers the nearest permitted alternative.

When an active item changes an action, the skill cites its id in a short phrase. “Which adjustments apply here?” maps to `aipex adjust list --effective`.

### 3.4 Precedence and conflicts

Effective order is `team < local`. A local rule that differs from an active team rule wins for that person and produces one notice for the session. Two applicable rules that contradict each other block the affected action until the person chooses one to pause, edit, or remove; the agent never chooses silently. The CLI detects conflicts only between `route` fields; a contradiction between free-text rules is judged by the agent (`adjust-chat`), which then blocks the action and asks.

### 3.5 Approval and refusal boundary

| Request category | Result |
|---|---|
| wording, package manager, documentation location, local commit/PR preference | allowed; announce after save |
| changes a config key, spending, cap, or permissiveness, or demands a model ("always use X") | route to Spec 012 and its approval flow. A soft harness preference may be saved with a `route` field (Spec 016 §3.4); it never chooses a model |
| bypasses a law on secrets, confidentiality, writing outside the repository, or human approval | refuse |
| executes a command or stores executable shell text | refuse; describe the manual, safe alternative |
| disables a check that can fail silently | refuse; offer a narrower workflow that keeps the check |
| modifies another person's file, git behaviour, or verification | require a human yes before saving the preference |

## 4. Limits

- At most 15 active adjustments; each `rule` is at most 160 Unicode characters.
- A session receives active rules in full because they must be actionable. It receives only `id` and `rule`; metadata stays in the Markdown file.
- The combined SessionStart budget in `specs/014-token-budget.md:92` also applies. The adjustment allocation is `min(1,000, 1,200 minus the emitted hook envelope)` characters. The effective number is therefore the smaller of 15 and the number that fits that aggregate allocation.
- If adding or editing would exceed either cap, nothing is silently removed or truncated. The CLI proposes a consolidation and shows the resulting line before writing.
- No `.aipex/` directory means no adjustment lookup or injection.

## 5. Acceptance criteria

- A1. `add` writes the exact single-line record to `adjustments.local.md`, adds the project ignore entry when absent, journals the write, and prints file, id, and undo command.
- A2. `promote` never writes `adjustments.md` without a specific human yes; its journal records that approval.
- A3. `list --effective --json` returns source, state, expiry, and conflict information without hiding paused items.
- A4. A local rule overrides a team rule once per session; two conflicting effective rules block the affected action and ask which rule remains.
- A5. Each refusal category in section 3.5 writes nothing and presents a safe alternative.
- A6. A request matching a Spec 012 key invokes `config-chat` and creates no adjustment.
- A7. Every add, edit, pause, resume, remove, promote, expiry, and undo is journaled and recoverable through Spec 012 undo.
- A8. A full adjustment budget causes a consolidation proposal, not truncation or silent omission.
- A9. The SessionStart payload contains only active id/rule pairs and stays within the Spec 014 cap.

## 6. Test plan

| Layer | Proof |
|---|---|
| Unit | Markdown parser, stable ids, validation, expiry, precedence, conflict detection, character and aggregate budgets |
| CLI integration | temp workspace for every verb, JSON envelope, exits, atomic writes, concurrent writer, journal, and undo |
| Conversation | transcripts for allowed, confirmation-required, rejected, and Spec 012 handoff requests |
| Context | SessionStart fixture with zero, one, 15, expired, and over-budget adjustments; assert no metadata leaks |
| Security | command-like rules, secret-shaped text, unsafe exceptions, and cross-repository paths are refused |

## 7. Open questions

1. Should the installer add only `.aipex/adjustments.local.md` to `.gitignore`, or preserve a user-maintained equivalent pattern without adding the exact line? Answer (Spec 015 §3.4): the installer adds the exact path to the nested `.aipex/.gitignore` managed block, never to the repository `.gitignore`; a user line there survives re-runs.
2. Is a date-only `until` evaluated at local end of day, as temporary overrides are in Spec 012? Answer (implemented): yes, local end of day of the machine's timezone; a timestamp is exact.
