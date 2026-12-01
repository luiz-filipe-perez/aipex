# 034: problem reports (bugs, flow defects, friction)

Status: draft, first and second slice implemented (2026-12-01). Related: [033](033-role-declare-verify.md), [019](019-agentistics-adapter.md), [016](016-effective-config.md). Paths are relative to `aipex/`.

## 1. Problem

When AIPEx fails, or its flow does the wrong thing, the finding dies in a terminal or a chat. The maintainer never sees it.

## 2. Classes

| Class | Meaning | Example |
|---|---|---|
| `hard` | an AIPEx command, hook or skill failed | exit code, `HANDOFF_STUCK`, `CATALOG_GAP` |
| `flow` | nothing crashed, the outcome is wrong | a leader session that started as a worker (033), a handoff that left a stale parent |
| `friction` | works, but is bad to use | the same instruction repeated, a rule nobody follows |

Confidence is `certain`, `likely` or `suspected`.

## 3. Rules

- **R1 Triggers.** Known codes (`ROLE_MISMATCH`, `ROLE_UNVERIFIED`, `HANDOFF_STUCK`, `WORKER_PARENT_STALE`, `CATALOG_GAP`, doctor warnings), a step that failed twice, the user correcting something the method already covers, the agent noticing it bypassed a rule, or the user saying "this is an AIPEx problem". Errors of the user's project or of the harness do not count.
- **R2 Draft only.** A report is written locally to `.aipex/reports/<id>.md` and `.json`. Nothing leaves the machine.
- **R3 Redaction before anything is shown.** Home paths, user names, e-mails, tokens and keys, repository and company names, and anything under a workspace path are replaced by placeholders. The user always sees the final text.
- **R4 Send only with the user's yes**, one report at a time: to the owner directly when the install knows the owner (Agentistics notice), otherwise as a GitHub issue (`gh issue create`, label `bug`; a prefilled link when `gh` is absent). Never automatic, never in away mode.
- **R5 Low noise.** One report per distinct problem (fingerprint of class, code and command); `friction` and `suspected` stay drafts; the question is asked once, at the end of a delivery or a check-in, never in the middle of a task.
- **R6 Off switch.** `reports.enabled` (default `true` for drafting, sending always asks).
- **R7 Improvements** (label `enhancement`) reuse the same path later.

## 4. First slice

`scripts/lib/report-core.mjs`: `redact(text)`, `fingerprint(r)`, `makeReport(input)`, with tests. No sending, no CLI yet.

## 5. Second slice: CLI, skill, key

- `scripts/report.mjs`: `aipex report draft|list|show|send`. `draft` writes `.aipex/reports/<id>.md` and `.json` (row in 015 §3.1, ignored by git) through `makeReport`; a repeated fingerprint is reported as a duplicate and not rewritten; exit 4 when `reports.enabled` is `false`. `show` and `send` redact again on output. `send` only prints the final text and the suggested `gh issue create --label bug --body-file ...`; it never runs it and never calls the network.
- `skills/report/SKILL.md`: the R1 triggers by class and the rule to ask once, at the end of a delivery or at a check-in.
- `reports.enabled` in 016 (any layer, default `true`).

## 6. Not covered yet

The Agentistics notice, the prefilled link when `gh` is absent, and improvements (R7).
