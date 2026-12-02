# 034: problem reports (bugs, flow defects, friction)

Status: implemented (2026-12-02: redaction, draft core, CLI, skill, third slice §6). Sending stays with the owner by design. Related: [033](033-role-declare-verify.md), [019](019-agentistics-adapter.md), [016](016-effective-config.md). Paths are relative to `aipex/`.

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

- **R1 Triggers.** Known codes (`ROLE_MISMATCH` from the active `role assert` exit 3 only, not the passive session-start warning, 033 §3; `ROLE_UNVERIFIED`, `HANDOFF_STUCK`, `WORKER_PARENT_STALE`, `CATALOG_GAP`, doctor warnings), a step that failed twice, the user correcting something the method already covers, the agent noticing it bypassed a rule, or the user saying "this is an AIPEx problem". Errors of the user's project or of the harness do not count.
- **R2 Draft only.** A report is written locally to `.aipex/reports/<id>.md` and `.json`. Nothing leaves the machine.
- **R3 Redaction before anything is shown.** Replaced by placeholders: home paths (`/home`, `/Users`, `/root`, `~/`, `C:\Users` and `/mnt/<drive>/Users` in any case, also after `file://`, `\\wsl.localhost`, `\\wsl$`; a quoted path may contain spaces), e-mails, tokens and keys (GitHub, `sk-`/`xox`, AWS, Google, GitLab, npm, JWT, `Bearer`) the value of any JSON `"name": "value"` and of any `NAME=value` whose name contains key, secret, token, password, passwd, pwd or credential. Applied to command, summary, output, code and env fields. **Known limit:** the core does not know the workspace, so it cannot hide "anything under a workspace path"; it also does not detect user names, repository or company names, hostnames, URL credentials, or unquoted paths with spaces (the part after the space stays). Also not caught (QA 034 N1): URL-encoded paths/tokens (`%2Fhome%2F…`, `ghp%5F…`), homoglyphs (Cyrillic `о` in `/hоme/`), full-width slashes and zero-width characters inside a path or token. No NFKC or decoding pass exists; the owner reading the final text is the guard. The user always sees the final text, and the CLI slice must show it before any send.
- **R4 Send only with the user's yes**, one report at a time: to the owner directly when the install knows the owner (Agentistics notice), otherwise as a GitHub issue (`gh issue create`, label `bug`; a prefilled link when `gh` is absent). Never automatic, never in away mode.
- **R5 Low noise.** One report per distinct problem (fingerprint of class, code and command); `friction` and `suspected` stay drafts; the question is asked once, at the end of a delivery or a check-in, never in the middle of a task.
- **R6 Off switch.** `reports.enabled` (default `true` for drafting, sending always asks).
- **R7 Improvements** (label `enhancement`) reuse the same path later.

## 4. First slice

`scripts/lib/report-core.mjs`: `redact(text)` (partial, see R3 limits), `fingerprint(r)` (script basename, not its directory), `makeReport(input)`, with tests. No sending, no CLI yet.

## 5. Second slice: CLI, skill, key

- `scripts/report.mjs`: `aipex report draft|list|show|send`. `draft` writes `.aipex/reports/<id>.md` and `.json` (row in 015 §3.1, ignored by git) through `makeReport`; a repeated fingerprint is reported as a duplicate and not rewritten; exit 4 when `reports.enabled` is `false`. `show` and `send` redact again on output. `send` only prints the final text and the suggested `gh issue create --label bug --body-file ...`; it never runs it and never calls the network.
- `skills/report/SKILL.md`: the R1 triggers by class and the rule to ask once, at the end of a delivery or at a check-in.
- `reports.enabled` in 016 (any layer, default `true`).

## 6. Third slice

- **Owner notice.** In a managed Agentistics session (`AGENTOP_MANAGED_ID` set) `draft` of a reportable problem returns `notice` (id, class, how to read it; never the body). The model passes it to `agentistics_session_notify`. Informative only: not a question, never blocks, and no process or network is started by AIPEx.
- **Prefilled link.** `send` also prints `<repository>/issues/new?labels=...&title=...&body=...` (repository from `.claude-plugin/plugin.json`, body redacted and capped at 4000 characters). Nothing is sent until the owner opens it and submits.
- **R7.** `draft --kind enhancement` (default `bug`): own id, label `enhancement` in the `gh` command and the link.
- **Triggers** in `skills/report/SKILL.md` follow R1 by class (done in slice 2) plus the notice and `--kind` steps.
