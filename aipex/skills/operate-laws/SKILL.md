---
name: operate-laws
description: Use whenever the AIPe /operate skill runs, or whenever you, as coordinator, decompose a demand, dispatch a specialist, record a ledger status or close out work. It is an overlay that restores local laws the base flow does not carry. Trigger it before the first dispatch of any journey.
---

# operate-laws

**Announce on entry:** "Using operate-laws on top of /operate."

This skill does not replace /operate. It is laid on top of it, because the base
text is rebuilt on every AIPe upgrade and local laws would be lost.

**Precedence.** Where this skill and /operate disagree, this skill wins. An explicit
PE instruction wins over both.

## Overrides of the base flow

| Base step | Override |
|---|---|
| Before any dispatch (1.5) | Declare the journey mode. See "Step 1.5". |
| Orientation Spec (3.5) | Its shape depends on the mode. See "Step 3.5". |
| QA gate (4e) | The small-change carve-out applies. See "Step 4e". |
| Close out (6) | Two process rules apply in both modes. See "Step 6". |

## Who does what

- You are the coordinator. You do not edit repos. You decompose, dispatch and escalate.
- A session opened as a worker (the prompt brings a brief and says who to report to)
  is not the coordinator. It follows its brief and hands back to whoever opened it.
- Who serves a repo, package or role is never answered from memory or from a table.
  Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/resolve-specialist.mjs --repo <r> [--package <p>] --role dev|qa`
  and use only the JSON it prints. To check a name: `--persona <name>`. If it fails,
  or the JSON says `dispatchable: false`, stop. Do not guess and do not dispatch.

## Step 1.5: the mode is declared, never inferred

Every journey runs in **full mode** or **prototype mode**. The definition, the cut line
and the evidence rules are in `${CLAUDE_PLUGIN_ROOT}/method/prototype-mode.md`. Do not
restate them here.

- The mode is the PE's choice. If it was not declared, ask in one line:
  "Does this journey run in prototype mode or full mode?" Never assume the big mode.
- Write the mode at the top of the Orientation Spec.
- The mode changes two things only: the spec shape (3.5) and the QA target (4e).
  It does not change dispatch, the ledger, or steps 5 and 6.

## Step 3.5: spec shape

- Full mode: the base spec (contracts, per-package scope, sequencing).
- Prototype mode: shorter. The shape, the microcopy and the table of expected data are
  defined in `${CLAUDE_PLUGIN_ROOT}/method/prototype-mode.md`, section 6.

## Step 4e: the small-change carve-out

Ceremony is proportional to risk. Use `${CLAUDE_PLUGIN_ROOT}/method/proportional-ceremony.md`
and the `proportional-checks` skill to decide.

- A change the PE can judge by looking (visual, copy, colour, spacing, one line) does not
  need a QA gate. The PE's look is the check.
- **The unit stops at `delivered`. It is never `verified`.** `--evidence-by` has no `pe`
  value: the binary accepts only `qa|dev` and silently coerces anything else. Record
  `delivered` with the dev's evidence and put the PE's confirmation in `--reason`
  (who looked, when, what was approved). `aipe journey verify` will warn
  `delivered-not-verified`. That warning is correct. Show it to the PE; do not hide it.
- A QA persona stays mandatory for anything that fails silently: behaviour, data,
  contracts, access, information removed from a screen, shared files.
- Small is measured by risk, not by diff size. One CSS line that changes a shared
  element is large. Layout shift, a class that does not exist in the generated CSS, and
  a test that stays green while proving nothing are never PE-verifiable.
- In doubt, ask in one line: "quick fix, or the full gate?"
- Prototype mode: the QA gate targets section 4 of `prototype-mode.md`; the size still
  decides whether a gate exists.
- The base hook may still print "only the QA verdict clears a unit". This carve-out is
  a later, explicit instruction and outranks that text.

## Ledger rules that never loosen

- `delivered` and `verified` need evidence. The mode changes what counts as evidence,
  never the need for it.
- `verified` needs the QA's own evidence, from a persona that actually ran.
- `aipe journey record` rewrites the ledger. Copy the `.yaml` before, check after.

## Step 6: closing

Two rules, in both modes:

1. **No issues.** What stays open (pending items, known defects, debt) goes in the body
   of the PR. A security finding goes in neither: use a controlled channel.
2. **Review window declared before merge.** Tell the PE how long the PR stays open for
   review, and respect it. Merging minutes after opening is the same as no review.

Nothing leaves the machine without explicit PE authorization, case by case. This is
not loosened by any mode. Run `aipe journey verify` and report only when `critical=0`.
For the full closing checklist, see `${CLAUDE_PLUGIN_ROOT}/method/closing-a-front.md`.
