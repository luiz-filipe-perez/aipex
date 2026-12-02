# Spec 014: Token and credit budget

Status: implemented (`aipex doctor --budget`; the adjustments item stays at zero by design: spec 013 is implemented but its rules are per project, so the fixed baseline has none); audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: fixed context cost, demand-loaded documentation, and measurable economical behaviour. The aim is better work at lower total cost, not a cheap but ineffective plugin.

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Baseline measurement](#3-baseline-measurement)
4. [Contract](#4-contract)
5. [Limits](#5-limits)
6. [Acceptance criteria](#6-acceptance-criteria)
7. [Test plan](#7-test-plan)
8. [Open questions](#8-open-questions)

## 1. Problem

Every always-loaded instruction consumes tokens in every session and subagent. AIPEx must make a net improvement: fewer mistakes, reruns, and coordination rounds must outweigh the fixed context it adds.

## 2. Principles

1. Every fixed context item has a written character cap and a failing test.
2. Counts use Unicode JavaScript string length. Estimated tokens are `ceil(characters / 4)`; estimates are labelled as estimates.
3. The fixed hook stays small; detailed method documents are read only when relevant.
4. Ceremony is proportional to risk. See `aipex/method/proportional-ceremony.md:1`; this spec points to it instead of duplicating it.
5. A subagent is used only for independent work whose expected benefit exceeds its fixed context cost. Choose the least costly capable model; future routing may automate this but is not required here.
6. Read the required section, not an entire document; never paste into context text that a file already supplies.

## 3. Baseline measurement

Measured on 2026-11-23 from the repository root. Commands: `node aipex/scripts/role.mjs context`; the same command from a temporary directory with no discoverable `.aipe/`; and a Node `fs.readFileSync` measurement. The hook measurement counts `hookSpecificOutput.additionalContext`, not its JSON wrapper.

| Fixed item | Characters | Estimated tokens |
|---|---:|---:|
| SessionStart where an AIPe workspace is discoverable | 152 | 38 |
| SessionStart outside a discoverable `.aipe/` workspace | 0 | 0 |
| Installer `aipex/templates/AGENTS.fragment.md` block | 1,427 | 357 |

| Always-loaded description | Characters |
|---|---:|
| `aipex/skills/dispatch/SKILL.md` | 257 |
| `aipex/skills/leadership/SKILL.md` | 289 |
| `aipex/skills/operate-laws/SKILL.md` | 285 |
| `aipex/skills/proportional-checks/SKILL.md` | 285 |
| `aipex/agents/interface-behavior.md` | 211 |
| `aipex/agents/mirror-and-docs.md` | 167 |
| `aipex/agents/sweep.md` | 141 |
| `aipex/agents/visual-polish.md` | 222 |

| Demand-loaded body | Characters | Lines |
|---|---:|---:|
| `aipex/skills/dispatch/SKILL.md` | 2,970 | 67 |
| `aipex/skills/leadership/SKILL.md` | 3,320 | 77 |
| `aipex/skills/operate-laws/SKILL.md` | 4,599 | 90 |
| `aipex/skills/proportional-checks/SKILL.md` | 2,557 | 58 |
| `aipex/method/README.md` | 1,482 | 18 |
| `aipex/method/closing-a-front.md` | 2,480 | 36 |
| `aipex/method/dispatch.md` | 4,421 | 66 |
| `aipex/method/handoff-template.md` | 2,842 | 75 |
| `aipex/method/leadership.md` | 6,918 | 91 |
| `aipex/method/one-source-per-rule.md` | 2,001 | 37 |
| `aipex/method/proportional-ceremony.md` | 3,415 | 60 |
| `aipex/method/proportional-verification.md` | 1,980 | 28 |
| `aipex/method/prototype-mode.md` | 4,831 | 83 |

The present hook baseline is comfortably below its ceiling, while the installer block is intentionally read once by the harness rather than copied into every task prompt.

## 4. Contract

### 4.1 Budget test

The next implementation slice adds `aipex/tests/budget.test.mjs`, using only `node:` modules, and wires it into `npm test`. It measures the paths in section 3 and fails with the item, actual count, ceiling, and excess. This specification adds no test code.

The test parses front matter and measures the `description` value separately from the Markdown body. It discovers `aipex/skills/*/SKILL.md`, `aipex/agents/*.md`, and `aipex/method/*.md` rather than maintaining a fragile hand-written list. A fixture covers both a workspace with `.aipe/` and a plain folder.

### 4.2 SessionStart and adjustments

`node aipex/scripts/role.mjs context` has a 1,200-character `additionalContext` ceiling, including active adjustments from Spec 013. The hook must emit valid, complete context or a clear over-budget result; it must never silently drop a rule. Over-budget result: the hook still prints valid JSON and exits 0, so the session starts; it keeps the base role context and replaces the adjustments with one line, `Adjustments not injected: <n> of <cap> characters. Run aipex adjust list --effective.` (only that line when the base context alone is over the ceiling), and writes the diagnostic to stderr; `aipex/tests/budget.test.mjs` fails on any shipped fixture that reaches it. The adjustment capacity is `min(1,000, 1,200 minus the emitted hook envelope)`, calculated after the envelope is built. No `.aipex/` directory adds zero adjustment characters.

### 4.3 Economical skill behaviour

Skills must point to method files instead of reproducing them, request only the relevant section, and keep handbacks short. A dispatcher records why parallel independent work outweighs subagent overhead; coupled work remains in one session. The model selection rule is capability first, then lower cost among capable choices. These are reviewable behaviour rules, not a claim that every task needs a subagent or router.

### 4.4 Budget visibility

`aipex doctor --budget [--json]` (implemented; the measurement lives in `aipex/scripts/lib/budget-core.mjs`, shared with `aipex/tests/budget.test.mjs`). It reports fixed per-session cost item by item: SessionStart, injected adjustments, every skill/agent description, and the installer fragment, in characters and estimated tokens. It also reports each cap, status, measurement date, and the formula `ceil(chars / 4)`. It reads local files only and transmits no telemetry. Exit 4 when an item is over its cap. Injected adjustments (Spec 013) are listed at zero until that code ships.

## 5. Limits

| Item | Ceiling | Enforcement |
|---|---:|---|
| SessionStart `additionalContext`, including adjustments | 1,200 characters | budget test and hook guard |
| One skill or agent `description` | 300 characters | budget test |
| All skill and agent descriptions combined (`descriptionsCombined`) | 3,000 characters | budget test and `doctor --budget` |
| One skill body | 120 lines | budget test; overflow moves to `aipex/method/` |
| Managed `AGENTS.md` or `GEMINI.md` block | 40 lines | budget test |
| Active adjustment rule | 160 characters | Spec 013 validation |
| All injected active adjustments | 1,000 characters | Spec 013 validation and hook guard |

Cortex ([Spec 023](023-cortex.md) §4): `aipex/agents/cortex.md` and every Cortex persona body stay under the same description and body caps, and the Cortex SessionStart line counts inside the 1,200 characters. It is injected only in a Cortex session.

Method documents deliberately have no body-line cap: they are demand-loaded. The 120-line cap covers only skills, whose bodies are liable to enter context often.

## 6. Acceptance criteria

- A1. `npm test` runs `aipex/tests/budget.test.mjs` using only Node built-ins.
- A2. A description over 300 characters fails with path, actual, limit, and excess.
- A3. A skill body over 120 lines fails with the same clear diagnostic; a method body of that length does not.
- A4. A managed installer block over 40 lines fails; the test checks both rendered `AGENTS.md` and `GEMINI.md` output.
- A5. A workspace SessionStart payload over 1,200 characters, including adjustments, fails without omitting any rule.
- A6. A plain folder has no workspace-specific injected context.
- A7. `doctor --budget` reports every fixed item and its estimated tokens using `ceil(chars / 4)`.
- A8. Documentation review confirms that proportional ceremony is linked, not copied, and that handoffs do not repeat source files wholesale.
- A9. A set of descriptions over 3,000 characters in total fails with the per-item breakdown.

## 7. Test plan

| Layer | Proof |
|---|---|
| Unit | front-matter parser, body-line counter, rendered fragment, Unicode boundary counts, character-to-token rounding |
| Fixture | workspace and plain-folder SessionStart; zero, fitting, and overflowing adjustments |
| Regression | mutate each protected item one character or one line past its cap and assert the diagnostic names it |
| CLI | `aipex doctor --budget --json` reports the same counts as the budget test |
| Review | one sample independent task and one coupled task demonstrate the documented subagent decision |

## 8. Open questions

1. How do we prove net value without external telemetry? Proposed answer: a voluntary local before/after ledger per completed task with task class, elapsed active time, rerun count, QA-found defects, and number of handoff rounds. Compare medians by task class over at least ten tasks; show `insufficient sample` before then and never upload the ledger.
2. Should descriptions have a combined session cap in addition to the per-item 300-character cap? Closed (approved by the lead under the owner's delegation, 2026-11-25): 3,000 characters (`descriptionsCombined`) across all shipped skill and agent descriptions, excluding Portuguese variants and the installer block; see §5 and §8.1.

### 8.1 Measured baseline and combined cap for Q2 (approved by the lead under the owner's delegation, 2026-11-25)

Measured on 2026-11-25 from the repository root at commit ccd7e1f, with `node aipex/install.mjs doctor --budget --json` (`aipex/budget/1`, formula `ceil(chars / 4)`, estimated). Exit 0, every item `ok`. In the repository the command is `node aipex/install.mjs doctor`; `node aipex/scripts/doctor.mjs --budget --json` has no entry point, exits 0 and prints nothing. Only the numbers below come from that run; the sums are arithmetic on them.

| Fixed item | Characters | Estimated tokens | Cap |
|---|---:|---:|---:|
| SessionStart, English, worst case | 650 | 163 | 1,200 |
| SessionStart, Portuguese, worst case | 635 | 159 | 1,200 |
| Injected adjustments | 0 | 0 | 1,000 |
| Installer block (23 of 40 lines) | 1,558 | 390 | 40 lines |
| Skill description `agentistics` | 255 | 64 | 300 |
| Skill description `dispatch` | 257 | 65 | 300 |
| Skill description `leadership` | 289 | 73 | 300 |
| Skill description `operate-laws` | 285 | 72 | 300 |
| Skill description `proportional-checks` | 285 | 72 | 300 |
| Agent description `cortex` | 218 | 55 | 300 |
| Agent description `interface-behavior` | 211 | 53 | 300 |
| Agent description `mirror-and-docs` | 167 | 42 | 300 |
| Agent description `sweep` | 141 | 36 | 300 |
| Agent description `visual-polish` | 222 | 56 | 300 |

Derived: skill descriptions 1,371 characters (five items), agent descriptions 959 characters (five items), all ten descriptions together **2,330 characters, 583 estimated tokens** (the per-item token estimates sum to 588 because each rounds up). The largest single description is 289 of 300. The per-item cap leaves 670 characters of room in the total if all ten sat at 300 (3,000). Compared with section 3's 2026-11-23 baseline, descriptions grew from 1,857 characters (eight items) to 2,330 (ten items) as `agentistics` and `cortex` joined.

What this run does not measure: which harness actually loads which item. The tool measures the repository's fixed items; it does not launch a harness. The split below is therefore a statement of what to measure next, not a measurement: a per-harness baseline (Claude, Codex, Gemini, and each Tier 2 harness of Spec 020) needs one recorded session per harness, counting what that harness reports as injected, before the cap is made harness-specific.

**Combined cap (approved, D4).** All skill and agent descriptions together: **3,000 characters** (750 estimated tokens), enforced by `aipex/tests/budget.test.mjs` and reported by `doctor --budget` as one extra item `descriptions (combined)`; exit 4 above it, like any other item. The item's `group` is `descriptionsCombined`: it must not match `/Description$/`, or the parity test (`aipex/tests/budget.test.mjs:197-200`) would read it as a description file. Its tokens are the ceil of the combined characters, `ceil(2,330 / 4) = 583`, not the sum of the per-item estimates (588). It sits in addition to the 300-character per-item cap.

Headroom reasoning:
1. 3,000 is exactly ten items at the per-item cap, so it equals the ceiling the existing rule already allows for today's ten descriptions; it adds no stricter limit on what exists and does not make any current description fail.
2. The measured total is 2,330, which leaves 670 characters (22% of the cap): room for two more descriptions at the 300-character cap (2,930) before a third would exceed it.
3. The cap bites on item count, not on wording. An 11th description at 300 characters passes both caps (2,630), and so does a 12th (2,930); a 13th at full length (3,230) does not. That is the intended pressure: new roles must justify their always-loaded text, or shorten another.
4. Tighter (for example 2,500) leaves 170 characters over today's 2,330, so the very next description longer than 170 characters fails and the owner would be pushed to raise it at once; looser (for example 4,000) is a number nothing measured supports (principle 1).

**Approved decision (2026-11-25, lead under owner delegation):** the 3,000-character combined cap (`descriptionsCombined`, without counting Portuguese variants or the installer block) is approved and enforced in `aipex/scripts/lib/budget-core.mjs:11` (`CAP.descriptionsCombined = 3000`) and `aipex/tests/budget.test.mjs:49-61` (A9). Per-harness figures stay open until each harness has a recorded baseline.

Questions resolved by this decision:
1. **Count Portuguese variants?** Approved (D4): no; descriptions are English in the repository, and SessionStart is already measured in both languages (worst case).
2. **Count the installer block in the combined cap?** Approved (D4): no; it is read once from `AGENTS.md`/`GEMINI.md`, not copied per task (section 3), and has its own 40-line cap.
3. **Should the cap move when a harness loads only part of the set?** Approved (D4): no. One number for the repository; per-harness effective cost is reported by the baseline above, not capped separately, until a harness measurement shows a harness loads more than this set.
