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
`.aipex/roles/`, never in user config. Spec 015 §3.1 owns that path and marks
`roles/` git-ignored (planned, phase 2 slice 0).

## 2. Contract

| Operation | Invocation and behavior |
|---|---|
| `set` | `set --session ID --role manager|leader|worker|cortex [--product NAME] [--front NAME] [--superior ID] [--task ID] [--handoff PATH] [--consult-id ID]`; writes a record (`aipex/scripts/role.mjs:158-165`). `--task` and `--handoff` follow [Spec 018](018-leadership-handoff.md) §3.2. `--role cortex` ([Spec 023](023-cortex.md) §3.9) requires `--superior`, whose record must be `leader` or `manager`, and `--consult-id`, stored as `consultId`; `--consult-id` with any other role is refused (exit 2) |
| `get` | `get --session ID`; prints the JSON record when present, otherwise stdout is empty (`aipex/scripts/role.mjs:167-171`) |
| `inherit` | `inherit --session NEW --from OLD`; copies role/product/front, marks old `replaced_by`, re-points direct subordinates (`aipex/scripts/role.mjs:173-187`). [Spec 018](018-leadership-handoff.md) extends it minimally (JSON of local changes and subordinates, `task`, `handoffDoc`, exit 5; phase 2 slice 2); the step engine (`--status`, `--ack`) is the Agentistics adapter's, slice 3 (owner decision 2026-11-24) |
| `roster` | `roster [--all]`; prints a table, filters dead records unless `--all`, and uses configured liveness (`aipex/scripts/role.mjs:189-204`) |
| `context` | `context [--stdin]`; emits one SessionStart JSON object, or `{}` outside a workspace (`aipex/scripts/role.mjs:206-240`). For a `cortex` record the role lines become `Role: cortex for <superior>. Read-only on code; one question; report at cortex/<consultId>/report.md.`, inside the same 1,200-character total |

IDs match `[A-Za-z0-9_-]{1,64}`; names match Unicode letters/numbers plus
space, dot, underscore and hyphen, up to 40 chars (`aipex/scripts/role.mjs:10-11,73-80`).
Records contain `id`, `role`, `product`, `front`, `superior`, `since`, and may
gain `replaced_by` (`aipex/scripts/role.mjs:158-187`). Writes use atomic JSON from
`aipex/scripts/lib/common-workspace.mjs:52-62`.

Session ID precedence is explicit flag, `AIPEX_SESSION_ID`, names from user
config `sessionIdEnv`, then hook stdin `session_id`
(`aipex/scripts/role.mjs:119-126`). `context` includes active-law, id, role/front/
product, superior or arrangement A lines. A missing role is factual, not an
order (`aipex/scripts/role.mjs:206-223`).

Exit codes: 0 success/context, 2 usage or invalid input, 3 unreadable role,
missing workspace or invalid record, 4 missing predecessor on inherit
(`aipex/scripts/role.mjs:67-69,152-156,173-187,242-256`). Spec 018 adds 5 (needs
approval) in phase 2; 4 stays for compatibility (Spec 012 §2.2 note).

## 3. Limits

- A workspace is a directory containing `.aipe/`; no state is created by `context`.
- User liveness command must be an argv array and runs without a shell, with a 5-second timeout.
- Workspace `config.json` is never used for liveness (`aipex/scripts/role.mjs:109-116`).
- Context is sliced at 10,000 characters (`aipex/scripts/role.mjs:12,238`); Spec 021 §3.2 lowers it to 1,200 without silent truncation (phase 2 slice 0).

## 4. Acceptance criteria

Tests cover set/get, validation, worker superior, inheritance, roster filtering,
context JSON, ID precedence, workspace discovery, outside-workspace silence,
factual wording and malformed-role recovery (`aipex/tests/role.test.mjs:25-60,62-75,111-175,177-207`).

## 5. Gaps

- There is no schema migration for role records or cleanup of replaced records.
- `get` on a missing role exits 0 with empty output, which callers may overlook.
- The context ceiling is 10,000 here; the later 1,200-character SessionStart budget is documented but not enforced by this code.

## 6. Context cost

Measured workspace context is 152 characters, about 38 estimated tokens, in
`specs/014-token-budget.md:28-36`. A plain folder emits zero. The implementation
must preserve one JSON envelope and never silently omit a required role fact.
