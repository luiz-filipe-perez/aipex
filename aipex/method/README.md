# Method docs

**In one sentence:** these are the working rules of the mod, one file per rule.
**Each rule lives in one place; every other file only points to it** (see `one-source-per-rule.md`).

| File | What it answers | Open it when |
|---|---|---|
| `proportional-ceremony.md` | How much process does this change deserve? | Before dispatching any change |
| `prototype-mode.md` | Full mode or prototype mode? What do we deliver and what do we only declare? | At the start of a journey, and before writing a spec |
| `proportional-verification.md` | What does the PE judge by looking, and what needs a full check? | Before choosing how to verify |
| `leadership.md` | Who talks to whom: one leader, or a manager with leaders? | When opening a session, adding a front, handing over |
| `dispatch.md` | When to dispatch, which model class, how to parallelize | Before every dispatch |
| `handoff-template.md` | What a screen handoff to the developer looks like (screens only) | When closing a prototype-mode delivery |
| `leadership-handoff.md` | What a leader or manager hands to its successor, and the order of the swap | When context fills or a role changes hands |
| `agentistics-adapter.md` | How roles, handoff steps and limits map onto Agentistics | Only when Agentistics is present |
| `one-source-per-rule.md` | Where does each rule live, and who reads it? | When adding or changing a rule |
| `closing-a-front.md` | How a front ends: PR, open items, review window | When a unit is done and ready to leave the machine |

Reading order for a new session: `leadership.md`, `proportional-ceremony.md`, `dispatch.md`.
Roles used everywhere: **PE** (Product Engineer, the human who decides), **coordinator** (does not edit repos), **specialist** (edits one repo).
