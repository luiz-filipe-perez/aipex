---
name: dispatch
description: Use before dispatching any subagent, worker or QA session. Covers picking the role agent, the model class, the handoff checklist, the parallelism ceiling and keeping QA on a different model from the dev. Trigger it every time you are about to delegate work.
---

# dispatch

The full method is `${CLAUDE_PLUGIN_ROOT}/method/dispatch.md`. The brief template is
`${CLAUDE_PLUGIN_ROOT}/method/handoff-template.md`. This skill is the checklist.

## 1. Pick the role, not the default

Before any dispatch run `aipex route --kind <k>` and use only its JSON: 0 dispatch with `launch`; 10 ask in one line, then `route approve`; 11 wait: keep the unit queued and route it again when a front frees or at `brake.until`; 14 the owner stopped it (pause or spend cap): say so, open nothing; with `decelerate`, say its line and go on; 12 ask the billing question; 13 fix the catalog, never the harness default.

A subagent without a role inherits the session's model, which is usually the most
expensive. Not choosing is choosing the costliest. Pick one:

| Role agent | Use for | Model class | Effort |
|---|---|---|---|
| `interface-behavior` | screen behaviour where defects fail silently: measured layout, focus, scroll lock, events, numbers and text on screen, unknown cause | top | high |
| `visual-polish` | applying a decided value: colour, spacing, alignment, font, radius, short copy | mid | medium |
| `mirror-and-docs` | following a model: mirror a screen, record a decided rule, write or update docs, test tooling, apply a list of text swaps | mid | medium |
| `sweep` | find, count, list, compare. Read only | small | low |

The model of each role is set in the `model:` line of its file in `agents/`. Change it
there, not in the brief.
Who serves a repo is answered only by
`node ${CLAUDE_PLUGIN_ROOT}/scripts/resolve-specialist.mjs --repo <r> --role dev|qa`.

## 2. Decide the ceremony first

Ask the two questions in the `proportional-checks` skill. The answer sets how long the
brief is and whether QA is needed.

## 3. Handoff checklist

Every brief carries, in this order:

- [ ] the goal in one sentence, and the effect on the user's experience
- [ ] the files the role may touch, and the ones it may not (one specialist per file)
- [ ] the sources to read, by path
- [ ] the decided values (before and after), or the decision to ask about
- [ ] what proof to bring (number, command, screenshot path)
- [ ] the report length cap and format
- [ ] the hard rules: no commit, no push, no PR, no subagents inside a subagent
- [ ] confidential data stays local
- [ ] long-lived worker registered: `aipex-role set --session <worker> --role worker --superior <me>`

The brief lives in a file next to the work, never in a temporary folder that gets
cleaned. Point the role to that path.

## 4. Parallelism

- Group work by file: two roles on the same file collide, so one file means one
  dispatch. Different files run in parallel.
- Writes are serialized in the coordinator: roles edit, the coordinator commits,
  publishes and merges.
- Respect the ceiling in `method/dispatch.md`. Near the plan limit, run fewer fronts
  with a cheaper class or another harness: decelerate, never stop, unless the owner says so.
- Read-only roles may run wide. Writing roles run narrow.

## 5. QA on a different model

- QA is never the same model as the dev. It runs the suites itself and never copies the
  dev's numbers.
- Use `resolve-specialist.mjs --repo <r> --role qa` to name the QA persona. Route it with the
  decision's `qa.suggested`, or `aipex route --kind qa --author-model <m> --author-harness <h>`;
  13 `QA_NO_OTHER_MODEL` means no other model is set up, never a QA on the same one.
- Whoever opens QA is the one who decides if it is mandatory. Silent-failure risk means
  yes. Visual-only means the PE's look, and the unit stops at `delivered`
  (see `operate-laws`).

## 6. Two attempts

A role gets two tries per problem. After that it reports what is left and who must
decide. It does not loop.
After a failed try, route the retry with `aipex route --prev <id> --last-failure <event>`: it climbs
one step at most; 10 `ESCALATION_EXHAUSTED` is the stop, and the owner decides.
