# 040: approval gates explain themselves and work from scripts

Status: partial (2026-12-02): R1 for `config`, R2 for `adjust` implemented; R3 partly (§5). QA by another model pending. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md) F11, F12. Code: `scripts/config-cmd.mjs` (`gate`), `scripts/adjust.mjs` (`yes`). Tests: `tests/ux-037-041.test.mjs`.

## 1. Problem

A gated `config ... --dry-run` with no terminal printed a vague line and exited 0, so a script believed the change was ready. `NEEDS_YES` of `adjust` did not say which rule asked for the yes.

## 2. Decision

**Messages and exit codes only; no gate opens, closes or moves.** Who needs a yes (012 §4.3, 013) and how a token is issued and spent are exactly as before.

- **R1** A gated `config set/unset/profile ... --dry-run`: with a terminal, the summary and the token note, exit 0 (as before). Without one: the summary plus `Approval needs a terminal: ... no token was issued. Run this dry run in a terminal of your own.`, exit **5** (was 0), `tokenIssued: false`.
- **R2** `adjust` `NEEDS_YES` ends with `Reason: <why>.`: `it touches the team file`, `the rule is free text` / `git, verification or other people`, or `it is someone else's item or an approval`. `NOT_CONFIRMED` is unchanged.

## 3. Output and codes

Exit 5 is the existing "needs approval" code of 012. JSON: `needsApproval` already carried the change id; `errors[0].message_*` carry the reason.

## 4. Acceptance criteria

- **A1** `config set policy.permissiveness 3 --dry-run` with no terminal: exit 5, output contains `Approval needs a terminal`, no token stored.
- **A2** With a terminal the same command still exits 0 and issues a token (existing test `the token from a dry run is single use...`).
- **A3** `adjust add "<free text>"` without terminal or answers: exit 5, error ends `Reason: the rule is free text.`

## 5. Deferred

- **R3** one wording for `config`, `adjust`, `pause`, `init`, `catalog`, `account`: `init`, `catalog` and `account` already exit 5 with `NO_TERMINAL`; unifying the text is a rename of tested error ids, left for the QA round.
- Open question (013): whether a closed `--kind` with a templated rule may skip the yes. Unchanged: it already may; nothing new is allowed.

## 6. Out of scope

Issuing a token without a terminal, any new way to approve, changing who needs a yes.
