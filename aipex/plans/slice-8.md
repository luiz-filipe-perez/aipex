# Plan: phase 2, slice 8 (router F3: escalation and QA on another model)

Specs: 010 §6 (all), §9 A25-A26, §10 (property: QA never on the author's model); 016 `QA_SAME_MODEL` (already enforced since
slice 3, `config-core.mjs`); `skills/dispatch/SKILL.md` section 6 (two attempts, then deliver as is and the owner decides).
Everything in 010 §3 and §5 stays; F3 wraps the section 3 + F2 route. F4 learning (§7) is deferred: nothing is built for it.

## Rows (PHASE2-CODE-CHANGES.md, tag slice 8)

1. Line 51, router escalation: ladder (§6.1), `qa.suggested` (§6.2), task fields `attempt`, `lastFailure`, `previous`.
2. Line 79 (compat, decision 8): method and skill text states what works today plus a phase-2 pointer. Sweep `method/` and
   `skills/` for flags, commands or skills that do not exist after slices 3-7, fix each line.
3. Rows tagged 8-9 (`install.mjs` adapter table, adapter `usage`, `LEGACY_PATH_PRESENT`): not in this brief; left for slice 9.

## Design (pure core, shell reads the ledger)

- `route` stays pure. The section 3 + F2 body becomes an internal `routeBase`; `route` adds F3 around it. Internal task fields
  (`_pair`, `_exclude`, `_effortDown`) route one exact (rung, effort), or exclude one harness; every filter, brake and gate of
  `routeBase` still runs on them, so a step never lands on a `stop` account and never skips a gate.
- Ladder key of a pair: (class, capability, effort). The ladder of a harness: its usable rungs with a model, each with its efforts
  (one pair per rung for `effort.how: none`). `stepFrom(P)`: on a harness, the first pair with a key above `P` and a class at least
  the task's class that `routeBase` can route (exit 0 or 10). A pair removed by a filter (exit 13) is passed over; a gated pair
  (exit 10) is taken, never passed over; a brake (exit 11) or the billing question (12) is returned as is.
- Events (`lastFailure`): `qa-reject`, `self-report-stuck`, no event with `attempt >= afterFailures + 1` -> one step up;
  `tests-red-after-fix` -> the task gains `silent`, then one step up; `wrong-scope` -> the same pair, `REWRITE_BRIEF`
  (for `mechanical` and `sweep` the corrected brief goes back to the kind's floor, `BACK_TO_FLOOR`); `rate-limited` -> the same
  class and effort (effort never up) on another harness (`RATE_LIMITED` skip), step unchanged; no event below the threshold -> the
  same pair again.
- `previous` (from `--prev <id>`): `{ id, kind, rung, harness, class, effort, step, attempt }` read by the shell from the decision
  line. Without `previous` the start is the section 3 pick at step 0.
- With `escalation.preferCrossHarness`, before the same-harness step, the preferred harnesses (`policy.harnesses.prefer[group]`,
  group from the kind and the previous class) are tried in order; the first whose step candidate has band `clear` is taken
  (`CROSS_HARNESS_STEP`).
- `step` counts steps above the floor across the chain. An up event at `step >= maxStepsUp`, or with no pair above: exit 10
  `ESCALATION_EXHAUSTED`; the decision's pick is the proposed step (at least `ask`, so `route approve` makes it dispatchable once),
  `next` names it, and the reason carries the method's rule. No pair above: pick fields `null`, `next: null`, approval `null`.
- `next` on every exit 0/10 decision: the step an up event would take (same rules), or `null` at the top or when exhausted.
- QA (§6.2): step 6 stays; `qa.preferDifferentHarness` adds an order key after approval (gates still win) that puts the author's
  harness last; a `qa`/`review` route left without candidates only because of `SAME_MODEL` exits 13 `QA_NO_OTHER_MODEL`.
  A writing decision with `qa.required` fills `qa.suggested` with the `qa` route for its own model as author
  (`{ exit, harness, rung, model, class, effort, approval }`, or `{ exit: 13, code: 'QA_NO_OTHER_MODEL' }`).
- Shell: `--attempt <n>`, `--last-failure <event>`, `--prev <id>`. `--prev` needs the workspace ledger; an unknown id exits 2
  `ROUTE_UNKNOWN_ID`, a decision that dispatched nothing exits 2 `PREV_NOT_DISPATCHED`. Defaults from the previous line: kind and
  signals when neither `--kind` nor `--signals` is given, `attempt = previous.attempt + 1`, and an `outcome` with `qa: reject`
  becomes `lastFailure: qa-reject` (§6.2 "outcome --qa reject feeds 6.1"). The decision line adds `signals`, and with F3 input
  `attempt`, `lastFailure`, `prev`, `step`.

## Steps (test first in each)

1. Plan (this file).
2. Safety tests first (pure route, `tests/router-f3.test.mjs`): A25 (`qa-reject` steps up once; `wrong-scope` does not step and
   says `REWRITE_BRIEF`; the step after `maxStepsUp` exits 10 `ESCALATION_EXHAUSTED`), A26 (QA never the author's model or family;
   none left exits 13 `QA_NO_OTHER_MODEL`). Properties over a generated space with a fixed seed: QA never on the author's model or
   family; every up step is monotone up, `rate-limited` never up; no step passes over a gated or available pair; the ladder always
   terminates. Then the code.
3. The other ladder rows: `tests-red-after-fix`, attempts threshold, `rate-limited`, corrected brief back to floor,
   `CROSS_HARNESS_STEP`, brakes on a step, `next`, `qa.preferDifferentHarness`, `qa.suggested` under each `qa.depth`.
4. Shell: flags, `--prev` defaults and refusals, outcome `qa: reject` feeding the ladder, ledger line fields; CLI tests.
5. Compat row 79: method and skill sweep.
6. Docs (README en/pt, AGENTS.md, llms.txt where behavior changed); suite on Node 24 and Node 18.

## Out of scope

- F4 learning (§7); rows tagged 8-9 and 9 (adapter table, `usage` declaration, harness contract suite, legacy doctor findings).
