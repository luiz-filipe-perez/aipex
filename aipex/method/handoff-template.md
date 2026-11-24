# Handoff template (prototype mode)

**In one sentence:** the page a screen's author writes for the developer who will wire it to real data.
**Copy it into the screen's package as `README.md` and fill it in. Target: about 400 lines.**
**Scope:** screens only. Passing a leader or manager role to a successor is `leadership-handoff.md`.

Why short: in past deliveries most of each handoff went unused, while the part the developer actually read, the data table, was a small fraction of it. This template flips that ratio.

## Three rules

1. **The data table comes first.** It is the only section evidence shows being used.
2. **A section over 40 lines is in the wrong place.** Move it to its own document and point to it.
3. **Do not write "where it differs from its sibling screens".** It grew into a large share of one handoff and the developer deleted a column whose justification filled a whole section. It was our prose, not their information.

---

# `<Screen name>` handoff

**What it is, in two lines.** What the person does here, and why the screen exists.
**Lives in:** `<path>` . **Mounted at:** `<file>:<line>` . **Bench:** `<link, no trailing slash>`

## 1. The data the screen expects

This table is a declaration, not an implementation. The screen runs on injected data; wiring is the developer's.

| Field | Type | Required | What the screen does without it |
|---|---|---|---|
| `example` | text | yes | Shows the empty state, never a dash |
| `other` | number or null | no | Writes "No measurement". Never `0` |

The rule that never breaks: **absence never becomes zero, and error never becomes empty.** If a field is missing, the screen says so; it does not invent a value.

## 2. Where to plug in, in order

| # | Where | What to swap | What happens today without the swap |
|---|---|---|---|
| 1 | `<file>:<line>` | | |

## 3. Expected state that is not a defect

| What you see | Why |
|---|---|
| | |

Write this before anyone opens the screen and files a bug about the design.

## 4. What the backend must send

A short list, with the effect of each absence. No API specification here. Past 40 lines, move it to a `CONTRACT-API.md` next to this file and leave a pointer.

## 5. Product decisions that live in the code

Only the ones a developer could not guess.

| Decision | Where | Why |
|---|---|---|
| | | |

## 6. How to check it stands

```
<test command> ; echo "exit=$?"
```

Check the exit code, not the green list: a whole suite once printed green and exited 1.

---

## What this template leaves out, on purpose

| Left out | Why |
|---|---|
| "Where it differs from sibling screens" | A large share of an earlier document; no evidence anyone used it |
| Adapter, normalization, proxy | We no longer deliver them; the developer rewrote about half each time |
| Field-by-field API specification | Goes in its own file, if it exists |
| History of rounds and adjustments | Goes in the journey's closing note |
