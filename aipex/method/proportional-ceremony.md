# Proportional ceremony

**In one sentence:** the process is sized to the risk of the change, not to the size of the diff.
**A one-line edit the PE can judge by looking needs no QA gate, spec or document; a change that can fail silently gets the full gate.**

## Why

The full process (spec, independent QA, instrumented checks, ledger) was built for work where a human eye cannot see the difference.
Applying all of it to a one-line tweak wastes the scarcest resource: the PE's time.

## Classify before dispatching: two questions, in this order

The first question decides.

**Question 1. Does anyone outside the file I am about to edit consume this?**
A symbol is a CSS class, variable or token, key, id, selector or text label. Run the search, do not trust the eye:

```bash
grep -rFn "<symbol>" src/ --include=*.vue --include=*.js --include=*.ts --include=*.css
```

Any hit outside the edited file makes the change **big**. Counts as a hit: an import, a `querySelector`, a deep selector, a test, a `calc()`, a dark-theme counterpart, another screen, a shared stylesheet.

**Question 2 (only if question 1 found nothing). Does the PE judge this by looking at the screen?**
Yes: **small**. No: **big**.

## Small is measured by risk, not by size

A counter-example, told generically. A batch of "visual tweaks", small by definition, hid four defects. One of them renamed a CSS class. The rename looked like one line the PE could judge by eye. Its effect was invisible by definition: a lookup started returning nothing and a dozen deep selectors became dead rules. Nothing changed on any screen the PE opened.

Rule of thumb: a line that changes behavior, access or removes information is never small, in any mode.

## What each size gets

| | Small change | Big change |
|---|---|---|
| What it is | A visual value that stays inside its file: literal color, text, padding, one line | Any hit in question 1. Always: behavior, data, contract, access, removed information |
| QA gate | No. The PE looking at the bench is the gate | Yes, mandatory |
| Spec | No | Yes |
| Instrumented checks | Only what the eye cannot see | Complete |
| Ledger record | Yes, always. It stops at `delivered` | Yes, up to `verified` |
| Own document | No. A code comment is enough | Yes |
| Dispatch to a specialist | Yes, always | Yes |

## Why a small change stops at `delivered`

There is no "verified by the PE" evidence type. Recording `verified` would put the QA's name on a gate the QA never ran.
Record `delivered` with the author's evidence and write the PE's confirmation in the reason field.
The warning "delivered, not verified" is correct. Show it to the PE; do not make it disappear.

## What is never cut, even for the smallest tweak

- **The dispatch.** A coordinator does not edit repos. This is architecture, not ceremony.
- **The ledger line.** One line; it is what the next session reads.
- **Checks for what fails silently.** They belong to the author and go in the brief. They are not a separate gate. Examples: layout jump, a class that does not exist in a generated stylesheet (it disappears with no error), contrast, a test that stays green but stopped proving anything, the dark-theme counterpart.

## When unsure

Ask the PE in one line. Do not assume the big process.
Visual checks have their own rule: `proportional-verification.md`. A new screen in prototype mode has its own gate: `prototype-mode.md`.
