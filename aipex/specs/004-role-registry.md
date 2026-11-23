# Spec 004: Role registry and SessionStart context

Status: implemented (retroactive)

## Index

1. Problem
2. Contract
3. Limits
4. Acceptance criteria
5. Gaps
6. Context cost

## 1. Problem

`role.mjs` records who is manager, leader or worker for an AIPe workspace and
turns that record into factual SessionStart context. It persists roles under
`.aipex/roles/`, never in user config.

## 2. Contract

| Operation | Invocation and behavior |
|---|---|
| `set` | `set --session ID --role manager|leader|worker [--product NAME] [--front NAME] [--superior ID]`; writes a record (`scripts/role.mjs:166-176`) |
| `get` | `get --session ID`; prints the JSON record when present, otherwise stdout is empty (`scripts/role.mjs:178-182`) |
| `inherit` | `inherit --session NEW --from OLD`; copies role/product/front, marks old `replaced_by`, re-points direct subordinates (`scripts/role.mjs:184-196`) |
| `roster` | `roster [--all]`; prints a table, filters dead records unless `--all`, and uses configured liveness (`scripts/role.mjs:198-213`) |
| `context` | `context [--stdin]`; emits one SessionStart JSON object, or `{}` outside a workspace (`scripts/role.mjs:215-237`) |

IDs match `[A-Za-z0-9_-]{1,64}`; names match Unicode letters/numbers plus
space, dot, underscore and hyphen, up to 40 chars (`scripts/role.mjs:12-14,69-79`).
Records contain `id`, `role`, `product`, `front`, `superior`, `since`, and may
gain `replaced_by` (`scripts/role.mjs:166-196`). Writes use atomic JSON from
`scripts/lib/common-workspace.mjs:47-59`.

Session ID precedence is explicit flag, `AIPEX_SESSION_ID`, names from user
config `sessionIdEnv`, then hook stdin `session_id`
(`scripts/role.mjs:121-131`). `context` includes active-law, id, role/front/
product, superior or arrangement A lines. A missing role is factual, not an
order (`scripts/role.mjs:215-237`).

Exit codes: 0 success/context, 2 usage or invalid input, 3 unreadable role,
missing workspace or invalid record, 4 missing predecessor on inherit
(`scripts/role.mjs:57-67,184-196,239-258`).

## 3. Limits

- A workspace is a directory containing `.aipe/`; no state is created by `context`.
- User liveness command must be an argv array and runs without a shell, with a 5-second timeout.
- Workspace `config.json` is never used for liveness (`scripts/role.mjs:104-119`).
- Context is sliced at 10,000 characters (`scripts/role.mjs:12,230-233`).

## 4. Acceptance criteria

Tests cover set/get, validation, worker superior, inheritance, roster filtering,
context JSON, ID precedence, workspace discovery, outside-workspace silence,
factual wording and malformed-role recovery (`tests/role.test.mjs:25-60,62-75,111-175,177-207`).

## 5. Gaps

- There is no schema migration for role records or cleanup of replaced records.
- `get` on a missing role exits 0 with empty output, which callers may overlook.
- The context ceiling is 10,000 here; the later 1,200-character SessionStart budget is documented but not enforced by this code.

## 6. Context cost

Measured workspace context is 152 characters, about 38 estimated tokens, in
`specs/014-token-budget.md:28-36`. A plain folder emits zero. The implementation
must preserve one JSON envelope and never silently omit a required role fact.
