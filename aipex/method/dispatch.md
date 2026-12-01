# Dispatch

**In one sentence:** dispatch only when the work is bigger than writing the brief and reading the report, and always choose the model on purpose.
**Not choosing is choosing the most expensive one, because a specialist inherits the session's model.**

How much to verify is another document: `proportional-verification.md`. The size of the change is `proportional-ceremony.md`.

## 1. When not to dispatch

Dispatch costs double: the time to write the brief and the time to read the report back.
Do it yourself when the task is one or two commands (read a file, grep, count), when you will read the file anyway, or when the decision is the PE's.

## 2. Model class per task

| Class | When | Examples |
|---|---|---|
| **Strongest** | An error would pass unnoticed. Measuring layout, changing behavior (focus, scroll lock, observers, events), deciding a number or on-screen text, investigating a defect of unknown cause, audits | Measure the real height of a screen; fix keyboard focus in a tooltip; find why a chart breaks after Escape |
| **Mid** | A model exists to follow. Mirroring one screen onto another, applying an already decided measure, writing a document, recording a rule, editing a test tool, visual finish with the value written in the brief | Mirror the desktop screen onto mobile; apply "2 px thinner"; update a measuring script |
| **Light** | Simple sweeps | Find which file contains a term; count how often a class repeats; check a text exists |

With the router installed the class comes from `aipex route` (Spec 010); this table is the reasoning behind it.
A hard decision before a brief is a Cortex consult, not a writer dispatch; the triggers are in Spec 023 §3.2.
A failed try climbs one step with `aipex route --prev <id> --last-failure <event>`, never past the owner (Spec 010 §6). Near a usage ceiling the router decelerates (one front, a cheaper class, another harness) and never stops on its own; only the owner pauses (Spec 010 §5.2, owner decision 2026-11-25).

Effort follows the same line: high only where the error is costly and silent. Set model and effort per role in a role file (for example `agents/<role>.md`), so a dispatch never falls back to the session default.
Other harnesses (Codex, Gemini-style CLIs): always pass the model explicitly. Without it they use the default of the moment. Keep the model names in your own configuration, not in this method.
The most expensive tiers need the PE's yes.

Suggested roles:

| Role | Class | Effort |
|---|---|---|
| Interface design | strongest | high |
| Mirror and document | mid | medium |
| Sweep and count | light | low |
| Ruler and tooling | mid | medium |

## 3. What every handoff carries

- **Goal in one sentence.**
- **Exclusive file scope**, and what NOT to touch, including who else is editing right now.
- **What is already known or discarded:** earlier numbers, causes already measured, decisions already taken. Never ask to re-measure what has a number.
- **Where the rules are:** point to the project's brief and to `proportional-verification.md`. Do not paste them.
- **How to verify and how much:** proportional to risk.
- **Try limit:** two. Then deliver as is and let the PE decide.
- **Report size:** 8 to 15 lines.
- **Fixed prohibitions:** no commit, no publishing, no push, no PR, no subagent inside a subagent, one browser at a time, close processes by PID, never someone else's process.

Fuller template for screens: `handoff-template.md`. Leader or manager handoff: `leadership-handoff.md`.

## 4. Parallelism and coordination

| Rule | Why |
|---|---|
| **One specialist per file, never two** | Two on the same file overwrite each other |
| Different files run in parallel | Nothing to collide on |
| Work of different nature inside one file is a sequence | Never parallel |
| **Writes are serialized in the coordinator** | The specialist edits and delivers; committing, seeding and publishing is the coordinator's |
| **QA is always a different model from the author,** and runs the suites itself | The same model shares the author's blind spots; a copied number proves nothing |
| Cap on parallel specialists with a browser open | Set it by your machine's memory and cores; more risks freezing it |
| Pass the earlier count in the brief | So nobody runs the "before" check for nothing |
| Resume an agent by message instead of opening a new one | A new one loses the context already built |

## 5. Mistakes worth not repeating

- Dispatching visual finish to the strongest model at high effort when the work was mirroring a decided value.
- A specialist running the full ruler before and after every change instead of one probe.
- An agent waiting for its own run in the background and returning an empty report. Run in foreground with a timeout, or collect the result yourself.
- A brief that did not say who else was editing, leaving two specialists on nearly the same file.
- An audit run on a simplified engine that missed two defects only the real engine showed.
