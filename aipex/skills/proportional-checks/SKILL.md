---
name: proportional-checks
description: Use before starting any change, to decide how much ceremony it deserves (spec, QA gate, measurement, documents) and which verification applies. Trigger it when the PE asks for an adjustment, a fix, a feature or a prototype, and whenever you are unsure whether the heavy path is needed.
---

# proportional-checks

Sources: `${CLAUDE_PLUGIN_ROOT}/method/proportional-ceremony.md` (how much process),
`${CLAUDE_PLUGIN_ROOT}/method/proportional-verification.md` (which check) and
`${CLAUDE_PLUGIN_ROOT}/method/prototype-mode.md` (the mode). Read them; this page only
decides the size.

## The two questions, in this order

Answer both before any dispatch. The first one decides.

1. **Does anyone outside the file I am about to edit consume this?**
   A symbol is a CSS class, variable, token, key, id, selector or text label. Run the
   search (`grep -rFn "<symbol>" src/`), do not trust the eye. Any hit outside the
   edited file (import, `querySelector`, deep selector, test, `calc()`, dark-theme
   counterpart, another screen, shared stylesheet) makes the change **big**.
2. **Only if question 1 found nothing: does the PE judge it by looking at the screen
   in one pass?** Yes: **small**. No: **big**.

| Size | What it gets |
|---|---|
| small | dispatch, commit, one ledger line. No spec, no QA gate, no document. The PE's look is the check; the unit stops at `delivered` |
| big | full gate: spec, independent QA, evidence, own document |

Behaviour, data, contract, access and removed information are always big.

## Rules of thumb

- Small is measured by risk, not by diff size. One line on a shared element is large.
- In doubt, ask the PE in one line: "quick fix, or the full gate?" Never assume the
  heavy path, and never assume the light one.
- Never light, whatever the diff: layout shift, a class missing from generated CSS, a
  test that stays green while proving nothing.

## Which verification applies

| Change | Check |
|---|---|
| Applied visual value | one point probe in the browser, before and after. No full ruler |
| Behaviour or measured layout | measure on the real build, with numbers, at the sizes in the brief |
| Mirror or text swap | diff against the model, count of replaced items |
| Document | read once, facts match the source |
| Data or contract | independent QA runs the suite itself |

Visual testing belongs to the PE, who judges it on screen. Do not spend rounds of
measurement chasing pixels the PE will see in one look.

## Prototype mode

If the journey was declared a prototype, the cut line and the evidence rules are in
`method/prototype-mode.md`. The gate does not disappear in that mode; it changes target.
The mode is declared by the PE, never inferred.

## Then

Tell the dispatcher the size in the brief header: `Ceremony: small | medium | large`.
Use the `dispatch` skill to pick the role.
