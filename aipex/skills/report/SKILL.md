---
name: report
description: Use when an AIPEx command, hook or skill failed (hard), its flow gave a wrong outcome (flow), or it is bad to use (friction); and once at the end of a delivery to ask whether to send drafted reports. Drafts a redacted local report with aipex report; never sends it.
---

# report

Spec 034. A report is a local draft until the owner says yes.

## Triggers (R1)

- `hard`: a known code (`ROLE_MISMATCH` only from `aipex role assert` exit 3, never from the passive session-start warning; `ROLE_UNVERIFIED`, `HANDOFF_STUCK`, `WORKER_PARENT_STALE`, `CATALOG_GAP`, a doctor warning) or a step that failed twice.
- `flow`: nothing crashed but the outcome is wrong (a leader that opened as a worker, a stale parent after a handoff), or the owner corrects something the method already covers, or you noticed you bypassed a rule.
- `friction`: it works but is bad to use (the same instruction repeated, a rule nobody follows).
- Also when the owner says "this is an AIPEx problem". Errors of the owner's project or of the harness do not count.

## Do

1. `aipex report draft --class <hard|flow|friction> --confidence <certain|likely|suspected> --code <CODE> --command "<cmd>" --summary "<one line>" --output "<error text>"`. The same problem gives the same id; a repeat is not a new report. `friction` and `suspected` stay drafts. Add `--kind enhancement` when the owner asks for an improvement instead of a defect (own id, `enhancement` label).
   In an Agentistics-managed session the output carries a `notice:` line (`--json`: `notice`). Pass it as-is to `agentistics_session_notify`: it is informative, never a question, and never sent in away or autonomous mode when the owner is unavailable (then just keep the draft). No `notice` means do nothing.
2. Keep working. Do not interrupt the task to talk about the report.
3. Ask **once**, at the end of the delivery or at a check-in: "I drafted N AIPEx problem report(s). Want to see and send them?" Never in away or autonomous mode, and never twice for the same id.
4. On yes: `aipex report show <id>` so the owner reads the final redacted text, then `aipex report send <id>`, which prints the `gh issue create` command. Run it only after the owner confirms that text. No `gh`: give the prefilled link `send` prints (nothing is sent until the owner submits it); if no link is printed, give the text for a manual issue.

5. Optional, only when the owner asks to open it as an issue: `aipex report send <id> --issue`. It prints the exact text and puts a one-time token on the owner's terminal; the owner reads it and re-runs the command with `AIPEX_HUMAN_APPROVAL` set. Never read, guess or pass that token yourself. No terminal (away mode) means exit 5 and nothing is sent; `gh` missing or not signed in means exit 6 (text and manual command printed). Spec 034 §7.

`reports.enabled: false` turns drafting and sending off.
