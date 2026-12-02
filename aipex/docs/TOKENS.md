# Token cost of AIPEx: what it adds, what it avoids

Everything here comes from `node scripts/measure-tokens.mjs`: offline (no network, no API, no telemetry), Node built-ins only, writes only a temporary directory it removes. Numbers below were taken on 2026-12-02 from this repository.

**Honesty rule.** Each number is one of three kinds and never mixed:

| Kind | Meaning |
|---|---|
| **measured** | counted from the files, or from the real `role.mjs context` hook output, in a throwaway workspace: bytes and characters |
| **estimated** | tokens = `ceil(characters / 4)` ([Spec 014](../specs/014-token-budget.md) §2), a rule of thumb and not a tokenizer; plus any counterfactual |
| **not measured** | needs data or a harness this script does not have; reported as such, never filled in |

## What AIPEx puts in the context (measured, tokens estimated)

SessionStart hook, by scenario. The hook runs on `startup|resume|clear|compact`, so it is paid again after each of those. It is silent (0) outside an AIPe workspace.

| Scenario | Bytes | Characters | Tokens (est.) |
|---|---:|---:|---:|
| Minimal install (workspace, nothing configured) | 152 | 152 | 38 |
| With adjustments (5 closed-kind rules, [Spec 013](../specs/013-project-adjustments.md)) | 691 | 691 | 173 |
| With adjustments and overrides (3 active session overrides, [Spec 012](../specs/012-config-management.md) §5) | 948 | 948 | 237 |
| Worst case of the role line alone (max ids and names, English / Portuguese) | | 650 / 635 | 163 / 159 |
| Ceiling ([Spec 014](../specs/014-token-budget.md) §5) | | 1,200 | 300 |

Other fixed text, outside the hook:

| Item | Bytes | Tokens (est.) | When it is paid |
|---|---:|---:|---|
| Installer block in `AGENTS.md` / `GEMINI.md` | 1,558 | 390 | read once per session by harnesses that use that file |
| 13 skill and agent descriptions combined (cap 3,000 characters) | 2,778 | 700 | where the harness lists skills/agents up front |
| `PreToolUse` guard | 0 | 0 | prints nothing when it allows; a one-line refusal only when it blocks |
| Demand-loaded bodies (8 skills, 5 agents, all method files) | 78,890 | 19,722 | only when a skill or method file is actually read, not per session |

Fixed cost of one session, upper bound (hook + installer block + descriptions; it assumes the harness loads everything, which this script cannot confirm): **about 1,128 tokens minimal, 1,263 with adjustments, 1,327 with adjustments and overrides** (estimates). Every item is inside its Spec 014 cap, so the budget test passes and `aipex doctor --budget` exits 0.

## What AIPEx avoids

| Claim | State |
|---|---|
| Cheaper model chosen by the router instead of the session's default | **not measured on this machine**: the router ledger has no routed outcome here. With one, the script reports measured tokens per rung and, only for outcomes that carry separate input and output tokens and a priced rung, an **estimated** saving against the strongest rung of the same harness. That estimate assumes the stronger model would have used the same tokens. |
| Less rework (reruns, QA rejects, handoff rounds, active minutes) | **not measured**: the value ledger ([Spec 028](../specs/028-net-value-ledger.md)) is empty here. The script shows before/after medians only for a kind and metric with at least 10 entries in each group; below that it says `insufficient sample`. |
| Proportional context (read the section, not the file; short handbacks) | **not measured**: nothing records the tokens a session would have read otherwise. |

So today the honest summary is: AIPEx's added fixed context is measured and small (~1.1 to 1.3k estimated tokens per session against a 1,200-character hook cap), and its savings are **not yet shown by data**. They become measurable as the router ledger and the value ledger fill; nothing here claims them in advance.

## Reproduce

```sh
cd aipex
node scripts/measure-tokens.mjs                      # readable table
node scripts/measure-tokens.mjs --json               # same data, schema aipex/measure-tokens/1
node scripts/measure-tokens.mjs --ledger .aipex/router/ledger.jsonl --value ~/.aipex/state/value.jsonl
```

`--ledger` and `--value` default to the current workspace's router ledger and `$AIPEX_HOME/state/value.jsonl`; a missing file counts as empty. They are only read. Exit code 4 when an item is over a Spec 014 cap. The caps themselves are enforced by `tests/budget.test.mjs` and reported by `aipex doctor --budget`; this script adds the per-scenario view and the avoided side. Test: `tests/measure-tokens.test.mjs`.

## Turn the ledgers on and read the week

Two ledgers feed the "what AIPEx avoids" rows above. Reading needs no switch; both start empty.

```sh
# 1. router ledger (workspace): `aipex route` writes the decision, you close the task
aipex route outcome --id <decision> --result ok --tokens 1500 [--input-tokens 1000 --output-tokens 500] [--estimated]
# 2. value ledger (~/.aipex/state/value.jsonl): opt-in, asks for your yes
aipex value on
aipex value record            # at task close
# 3. read it
aipex spend --week [--json]   # one line + by class + by harness, reported vs estimated
aipex status                  # "Ledger: n tasks, value on (...)" and a reminder at 10 per group
aipex value compare           # medians, only with at least 10 entries per group
```

Use `--estimated` whenever the token number is a guess, so the week digest keeps it apart from numbers the harness reported. Spec: [011](../specs/011-economics.md) §3.7.

## Limits of this measurement

- `chars / 4` is the repository's own estimate, not a provider token count; real counts differ by language and content (Portuguese usually costs more per character).
- Which items a given harness loads is not measured: the script does not launch a harness.
- The scenarios are fixtures (5 adjustments, 3 overrides), not a survey of real projects. A role record adds about 100 to 500 characters (see the worst case); the combination of a worst-case role line with five overrides was not measured.
- Frictions found are in [ATRITOS](ATRITOS.md) (A11, A12).
