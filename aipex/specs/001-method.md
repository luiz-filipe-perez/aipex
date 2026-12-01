# Spec 001: Method documents

Status: implemented (retroactive)

## Index

1. Problem
2. Contract
3. Limits
4. Acceptance criteria
5. Gaps
6. Context cost

## 1. Problem

The method directory is the source of working rules for a journey. It keeps
dispatch, leadership, ceremony, verification, prototype delivery and closing
rules in separate documents so a change has one authoritative home.

## 2. Contract

| File | Decides | Read when |
|---|---|---|
| `aipex/method/README.md:6-19` | index, reading order, role vocabulary | a session starts |
| `aipex/method/leadership.md:6-101` | arrangement A or B, roles, reporting and handoff | opening or handing over |
| `aipex/method/proportional-ceremony.md:1-60` | small versus big process | before dispatch |
| `aipex/method/dispatch.md:8-66` | whether to dispatch, model class and parallelism | before every dispatch |
| `aipex/method/proportional-verification.md:1-28` | visual probe versus full check | choosing proof |
| `aipex/method/prototype-mode.md:1-83` | prototype/full cut line and QA target | starting a journey/spec |
| `aipex/method/handoff-template.md:1-76` | screen handoff shape and data table (screens only) | closing prototype delivery |
| `aipex/method/leadership-handoff.md:1-71` | leader or manager handoff document and swap order | handing over a coordinator role |
| `aipex/method/closing-a-front.md:8-36` | draft PR, review window and authorization | ending a front |
| `aipex/method/one-source-per-rule.md:1-37` | rule inventory, pointers and precedence | changing a rule |

The recommended new-session order is leadership, proportional ceremony, then
dispatch (`aipex/method/README.md:18`). `PE`, `coordinator` and `specialist` are the
shared terms (`aipex/method/README.md:19`). The documents point to each other instead
of copying rules, especially around verification and prototype mode.

The method records operational decisions, not executable CLI output. It has no
runtime entry point and no exit codes.

## 3. Limits

- The PE chooses full or prototype mode; the method never infers it.
- Silence at opening means a single leader, not a manager.
- Small is measured by silent risk, not diff size.
- A coordinator does not edit repositories; a worker follows only its brief.
- QA is a different model from the author when QA is required.
- A handoff has a two-try limit and a report of 8 to 15 lines (`dispatch.md:34-43`).
- No issue, force-push, merge, real data or secret is allowed by closing rules.

## 4. Acceptance criteria

- A reader can select the correct method file from the index without the original conversation.
- Dispatch decisions cite ceremony and verification rather than restating them.
- Prototype handoffs put the data table first and move sections over 40 lines out.
- Closing guidance ends at a local commit unless the PE explicitly authorizes publication.
- A rule change has one source and pointers can be audited with the inventory.

## 5. Gaps

- The repository has no executable checker for method cross-links or line-count claims.
- `aipex/method/README.md` names the reading order; it does not enforce that a session reads it.
- The method describes ledger and PE flows implemented by another system, not this package.

## 6. Context cost

Method bodies are demand-loaded. Measured body sizes are recorded in
`specs/014-token-budget.md:37-55`; there is no body-line cap for method files.
The method rule is to request only the relevant section (`specs/014-token-budget.md:23-25`),
so these documents should be linked, not pasted into every handoff.
