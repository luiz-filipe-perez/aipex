# Plan: phase 2, slice 12 (finishing: contract gaps, Cortex hardening and housekeeping)

Specs: 020 §3.3 (items 3 and 5), 023 §3.3, §3.6, §3.7, §3.11, A19-A22.

## Rows

| Item | This slice |
|---|---|
| 020 §3.3 item 3 | the scan also covers what install writes under `AIPEX_HOME` |
| 020 §3.3 item 5 | simulate no skills and no model fields, not only no subagents and hooks |
| QA note 3 | `approve` refuses when the approving session is the pending caller (`CORTEX_SELF_APPROVE`), trust model sentence in 023 §3.3 |
| QA note 5 | 023 §3.7 states what `perDayTokens` 0 does today; the bound stays (owner decision) |
| Drafts | `close` refuses more than 3 files in `drafts/` on `adopted`/`partial`; `aipex cortex adopt` copies one draft to its real place (never overwrites, never commits) |
| Prune | `aipex cortex prune --older-than <days>`: closed consults only, through `safe-fs` |

## Design

- Self approval: `approve` reads the approver session like `open` does (`--session`, env). When it is present and equals the pending
  caller (or its successor along `replaced_by`), exit 2 `CORTEX_SELF_APPROVE`, nothing written. No session (a person at a
  terminal) is allowed: a local CLI cannot authenticate; Agentistics or the human is the trust source.
- Drafts limit: counted as files under `drafts/` at `close`. `adopted` and `partial` exit 3 `CORTEX_DRAFTS_LIMIT` (nothing
  closed, the coordinator removes the extras); `discarded` and `aborted` close with a warning of the same id, so a dead consult
  never stays live.
- `adopt --id <id> --draft <name> --to <path>`: the consult must be closed `adopted` or `partial`; `<name>` is a plain file name
  in `drafts/`; `<path>` is relative, inside the workspace, never under `.aipe/` or `.aipex/`, and must not exist. Exit 2
  otherwise, writes nothing. The coordinator commits.
- `prune`: under the ledger lock, only folders `cortex/<id>/` whose id has a `cortex.close` older than N days. A folder with
  `cortex.open` and no close (live), pending (no open), unknown to the ledger, or with a non-id name is kept. `--dry-run`
  lists. Removal is `removeTreeGuarded` in `safe-fs.mjs` (root `cortex/`, no symlink followed, never the folder itself).
- Contract scan asserts it found files before it asserts they are clean.

## Steps (test first)

1. This plan, spec lines, code-change rows (one commit).
2. Contract suite gaps (020 §3.3 items 3, 5).
3. `approve` self approval.
4. `close` drafts limit, `adopt`.
5. `prune`.
6. Docs (README en/pt, AGENTS.md, llms.txt); suite on Node 24 and 18.
