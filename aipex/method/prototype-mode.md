# Prototype mode

**In one sentence:** we deliver what only the designer decides, and we declare what only the backend can answer.
**The plumbing between the two belongs to the developer on the other side.**

## 1. Two modes, and the PE chooses

| Prototype mode | Full mode |
|---|---|
| New screen or redesign, with a developer on the other side to wire the data | The product rule is the heart of the work |
| The value is in navigation, state, behavior, microcopy | Nobody on the other side to connect the data |

The mode is declared by the PE at the start of the journey. **It is never inferred.**
When unsure, ask in one line: "Does this journey run in prototype mode or full mode?" Do not assume the big one. Do not assume the small one either.
Write the chosen mode at the top of the spec. It changes two things only: the shape of the spec and the target of the QA gate. It does not change dispatch, the ledger, or the closing rules.

## 2. The cut line

| We deliver | We declare, without implementing | We do not deliver |
|---|---|---|
| The screen: markup, style, layout | The shape of the data the screen expects | The data-fetching layer |
| The four states: loading, empty, error, full | Where each action points | Session proxies |
| Interface behavior: search, filter, sort, focus, tooltip, keyboard | What the backend must start sending | Field-by-field normalization |
| The microcopy of every state | | Server-rendered routes |
| Product rules that carry a decision | | Production fixtures |
| Invariants, locked by tests | | |

Quick test: if the right answer depends on a product decision, it is ours. If it depends only on the format the backend returns, it is the developer's.
"Product rule" means logic a designer decides and a developer could not guess. Example: an error handler that does not blank the list, because blanking would show "all clear" while lying.

## 3. What the delivery looks like

A screen that runs, with injected data, on a bench: a link that opens the screen in the four states, three widths, two themes.
Data comes by injection, never by import. Components go to the product; fake data stays on the bench.
The bench is evidence, so it must really start and must serve any screen. It is local and never goes to production.

## 4. The gate: different target, not a smaller gate

Prototype mode does not mean "no QA". The gate exists in both modes; the target changes.

| QA checks | QA does not check |
|---|---|
| The four states exist and are not confused | Field adapters |
| Invariants: **error never becomes empty, absence never becomes zero** | Normalization |
| Navigation and focus: keyboard reaches everything, order makes sense | Proxies |
| Accessibility: accessible name, announcements, measured contrast | The backend response shape |
| State microcopy is written, not developer text | |

Accepted evidence: the bench running (link and what to look at) plus the reduced test suite.
The ledger does not loosen: delivered and verified still need evidence. Only what counts as evidence changes.

## 5. Mode and change size are different axes

The mode says which gate. The size says whether there is a gate.

| | Small change | Delivery |
|---|---|---|
| Prototype mode | No gate, the PE judges on screen | Gate of section 4 |
| Full mode | No gate, the PE judges on screen | Full gate |

Small is still measured by risk. See `proportional-ceremony.md`.

## 6. Spec in prototype mode is shorter

No data contract to map, so do not demand one. Per unit the spec fixes:
the screen and where it lives, the four states, the navigation, the written microcopy, and the table of data the screen expects (field, type, what the screen does without it).
Write the spec in the same order as the handoff (`handoff-template.md`) and the handoff comes out ready.

## 7. Tests, with a lighter target

Aim for about half the usual volume. Drop adapter, normalization and proxy tests. Keep product invariants and measured design decisions (position, contrast, what must not regress).

## 8. Ask before building from scratch

If a catalog of ready parts exists (full-page table, sortable header, tooltip, skeleton, the four states), the coordinator asks the PE in one line whether to inherit or start clean. The obligation is the question, not the answer. Record the answer so it is not asked twice.

## 9. If the mode fails, tighten toward design

If this mode does not work, the next step goes further toward design (screens with no product rule, loose components, a prototype outside the product repo). It does not go back to full mode. So the cut line is a table: moving an item between columns is the whole change.

## 10. Process, in both modes

See `closing-a-front.md`: no issues, open items in the PR body, a review window declared before merge, draft PR to the integration branch.
