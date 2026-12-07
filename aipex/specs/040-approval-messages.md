# 040: approval gates explain themselves and work from scripts

Status: round 2 (2026-12-02): R1, R2 implemented; **R3 implemented** (one wording, §5); N1 and N6 of the QA closed (§2 R4, R5). QA by another model: approved with notes (Codex, 2026-12-07; `qa-reports/QA-UX-038-041.md` outside the repo), notes N1-N3 closed by tests. Origin: [dogfood 2026-12-02](../docs/DOGFOOD-2026-12-02.md) F11, F12. Code: `scripts/config-cmd.mjs` (`gate`), `scripts/adjust.mjs` (`yes`). Tests: `tests/ux-037-041.test.mjs`.

## 1. Problem

A gated `config ... --dry-run` with no terminal printed a vague line and exited 0, so a script believed the change was ready. `NEEDS_YES` of `adjust` did not say which rule asked for the yes.

## 2. Decision

**Messages and exit codes only; no gate opens, closes or moves.** Who needs a yes (012 §4.3, 013) and how a token is issued and spent are exactly as before.

- **R1** A gated `config set/unset/profile ... --dry-run`: with a terminal, the summary and the token note, exit 0 (as before). Without one: the summary plus `Approval needs a terminal: ... no token was issued. Run this dry run in a terminal of your own.`, exit **5** (was 0), `tokenIssued: false`.
- **R2** `adjust` `NEEDS_YES` ends with `Reason: <why>.`: `it touches the team file`, `the rule is free text` / `git, verification or other people`, or `it is someone else's item or an approval`. `NOT_CONFIRMED` is unchanged.

- **R3 (round 2) One wording.** `config` (dry run), `pause`/`resume`, `init`, `catalog`, `account` and `route` say the same first sentence when there is no terminal: `Approval needs a terminal: this needs your yes, and no terminal is attached, so no token was issued. Run it in a terminal of your own.` (pt equivalent). Error **ids** do not change (`NO_TERMINAL`, `OWNER_ORDER_REQUIRED`), so tests and scripts keep matching; only the text is shared, from two constants (`NO_TERMINAL_EN` and `NO_TERMINAL_PT` in `lib/common-i18n.mjs`). `init` and `account` may add a second sentence about `--answers`. Exit codes stay 5.
- **R4 (QA N1) JSON and skill.** With `--json`, a gated dry run with no terminal puts the reason in `warnings[0]` (`id: NO_TERMINAL`) and keeps `ok:true` (the dry run itself worked), `needsApproval` as before. `skills/config-chat/SKILL.md` says: exit 5 means stop and ask the person; it is not a failure.
- **R5 (QA N6)** `NEEDS_YES` in pt carries the reason in pt (`Motivo: ...`).

## 3. Output and codes

Exit 5 is the existing "needs approval" code of 012. JSON: `needsApproval` already carried the change id; `errors[0].message_*` carry the reason.

## 4. Acceptance criteria

- **A1** `config set policy.permissiveness 3 --dry-run` with no terminal: exit 5, output contains `Approval needs a terminal`, no token stored.
- **A2** With a terminal the same command still exits 0 and issues a token (existing test `the token from a dry run is single use...`).
- **A4** The six commands print the same first sentence (test greps the constant); `config ... --dry-run --json` without a terminal has `warnings[0].id === NO_TERMINAL`; pt `NEEDS_YES` has no English reason; the skill mentions exit 5.
- **A3** `adjust add "<free text>"` without terminal or answers: exit 5, error ends `Reason: the rule is free text.`

## 5. Deferred

- **R3** done in round 2 without renaming ids (see §2).
- `init --dry-run` without a terminal and `init --answers-template`: 038 R2 (round 4), decided by the PE on 2026-12-02 (yes), DECISOES item 4; implemented. A dry run that issues no token is not an approval, so it needs no terminal; a token is still issued only to a terminal, and a real write still needs it.
- Open question (013): whether a closed `--kind` with a templated rule may skip the yes. Unchanged: it already may; nothing new is allowed.

## 6. Out of scope

Issuing a token without a terminal, any new way to approve, changing who needs a yes.
