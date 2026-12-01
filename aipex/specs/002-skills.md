# Spec 002: Working skills

Status: implemented (retroactive)

## Index

1. Problem
2. Contract
3. Limits
4. Acceptance criteria
5. Gaps
6. Context cost

## 1. Problem

Four Markdown skills overlay the base harness flow with local laws. Their front
matter makes them discoverable, while their bodies point to method documents
that remain authoritative.

## 2. Contract

| Skill | Trigger and command | Governing method |
|---|---|---|
| `aipex/skills/operate-laws/SKILL.md:1-94` | `/operate`, coordination, dispatch, ledger or close | prototype, ceremony, closing |
| `aipex/skills/leadership/SKILL.md:1-89` | opening, handoff, role/reporting or split fronts | `aipex/method/leadership.md` |
| `aipex/skills/dispatch/SKILL.md:1-72` | before any subagent, worker or QA dispatch | `aipex/method/dispatch.md`, handoff template |
| `aipex/skills/proportional-checks/SKILL.md:1-62` | before any change or uncertain verification | ceremony, verification, prototype |

`operate-laws` announces itself, declares mode, keeps the coordinator from
editing, applies the small-change carve-out, and requires evidence for
`delivered` and `verified` (`operate-laws/SKILL.md:1-94`). `leadership` gives
the A/B chain, worker reporting and adoption sequence (`leadership/SKILL.md:11-89`).

`dispatch` classifies roles as interface-behavior, visual-polish,
mirror-and-docs or sweep, then requires an exclusive scope, sources, proof,
report cap and prohibitions (`dispatch/SKILL.md:9-47`). `proportional-checks`
asks whether anything outside the edited file consumes the symbol, then whether
the PE can judge it by looking (`proportional-checks/SKILL.md:12-38`).

The skills use `node ${CLAUDE_PLUGIN_ROOT}/scripts/...` or the `aipex-role`
shim for role and specialist lookup; they do not implement those commands.

## 3. Limits

- The PE instruction outranks both the skill and the base flow.
- Skills point to method files rather than duplicate their full rules.
- Dispatch has two attempts; reports are at most 15 lines, or 10/8 for role skills.
- No worker may create a subagent, commit, push, publish or open a PR.
- QA is mandatory for silent behavior/data/access failures and uses a different model.
- A visual-only small change stops at `delivered`, not `verified`.

## 4. Acceptance criteria

- Each skill has its trigger and method pointer in front matter or body.
- A new session can identify the role, ceremony and verification order from these files.
- The skills distinguish a worker from a coordinator and preserve file ownership.
- Prose stays within the token budget caps in `specs/014-token-budget.md:57-68`.
- Existing method documents remain the source of truth when wording differs.

## 5. Gaps

- The repository does not ship the base `/operate` skill or a runtime trigger evaluator.
- Skill instructions are not machine-validated against method files.
- The model names for role agents live in `aipex/agents/*.md`; a skill cannot enforce harness behavior.

## 6. Context cost

Front-matter descriptions are fixed context. `specs/014-token-budget.md:26-36`
records 257 to 285 characters per skill description. Bodies are demand-loaded;
the measured bodies are 58 to 94 lines, below the 120-line cap in
`specs/014-token-budget.md:57-63`. A skill should point to a relevant method
section instead of reproducing it.
