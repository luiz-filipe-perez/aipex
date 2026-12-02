# Spec 003: Subagent roles

Status: implemented (retroactive)

## Index

1. Problem
2. Contract
3. Limits
4. Acceptance criteria
5. Gaps
6. Context cost

## 1. Problem

Dispatch needs a deliberate role and model class. Four role files describe the
work boundary, tools, effort and model. The dispatcher chooses by risk and task
shape, not by the current session default.

## 2. Contract

| Role file | Use | Model/effort | Source |
|---|---|---|---|
| `aipex/agents/interface-behavior.md:1-18` | silent interface behavior, measurements, focus, events, unknown defects | `opus`, high | strongest |
| `aipex/agents/visual-polish.md:1-16` | apply a decided color, spacing, alignment, font, radius or short copy | `sonnet`, medium | mid |
| `aipex/agents/mirror-and-docs.md:1-16` | mirror a model, write docs, test tooling, listed text changes | `sonnet`, medium | mid |
| `aipex/agents/sweep.md:1-15` | search, count, list and compare without writing | `haiku`, low | light |
| `aipex/agents/cortex.md` | read-only advisor for one hard question; writes only inside `cortex/<id>/`; launched only through `aipex cortex open` ([Spec 023](023-cortex.md) §3.10) | no fixed `model:` (the launch passes the route's model) | router |

The role is selected by `aipex/skills/dispatch/SKILL.md:9-29` and classes are defined
in `aipex/method/dispatch.md:13-32`. Interface behavior is strongest because an error
can pass unnoticed. Visual polish, mirror/docs and ruler/tooling are mid.
Sweeps are light. If no role is appropriate, the coordinator must not invent one.

Each role declares allowed tools in front matter. All four prohibit commit,
publishing, push, PR and nested subagents. Interface and visual roles limit
themselves to one browser and close only their own PID; docs and sweep roles
have shorter report caps (`aipex/agents/*.md`).

## 3. Limits

- One specialist owns one file; parallel work must have disjoint files.
- The brief supplies the before/after value or the already-decided rule.
- A role may try twice, then reports the remaining issue for the PE.
- `sweep` is read-only and must not conclude beyond its measured list/number.
- Model names are configuration in role files, not a universal method constant.

## 4. Acceptance criteria

- A dispatch maps the examples in `aipex/method/dispatch.md:15-32` to one role file.
- Role boundaries state what a worker does and what it must not do.
- A docs task uses `mirror-and-docs`, a pure inventory uses `sweep`, and silent UI behavior uses `interface-behavior`.
- The role file's `model:` and `effort:` values are visible to the dispatcher.
- Report length and no-commit rules are explicit in every file.

## 5. Gaps

- No runtime script reads `aipex/agents/*.md` or enforces the declared model and effort.
- Role files use Claude model labels, while the method only says other harnesses need an explicit model.
- The workspace persona resolver is separate from these four local role files.
- `aipex/agents/cortex.md` is a fifth agent file, owned by [Spec 023](023-cortex.md); it is not one of these four and has no fixed model.

## 6. Context cost

`specs/014-token-budget.md:26-36` records role descriptions from 141 to 222
characters. Role bodies are 15 to 18 lines, well under the 120-line skill/agent
cap. Dispatch should load one role file, not all four, for independent work.
