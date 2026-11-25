# Plan: phase 2, slice 9 (harness contract: adapter table, install dispatch, contract suite, path findings)

Specs: 020 (all; §3.1-3.3, §5, §6, §8), 015 §4.5, compat row 9 (every harness starts at `usage: none`).

## Rows (PHASE2-CODE-CHANGES.md, tags 9, 8-9, 0+9)

1. `install.mjs` dispatch `if/else` -> adapter table (020 §8).
2. Adapters declare `usage: reported | counted | none` and the reader (020 §3.2.1). All ship `none`.
3. New `tests/harness-contract.test.mjs` (020 §3.3).
4. `aipex doctor`: `LEGACY_PATH_PRESENT` (info), `STRAY_USER_ROLES` (015 §4.5).
5. `node --test` picks up the new suite (no `package.json` edit).

## Design

- One table: `scripts/lib/harness-adapters.mjs` (slice 5 already put `launch` and `preToolHook` there and in the catalog).
  Each record gains `install` (what `install.mjs` does: `{ kind: 'plugin' }` for claude, `{ kind: 'markdown', file }` for
  codex and gemini), `usage: 'none'` and `reader: null`. The catalog copies `launch`, `preToolHook` only; the slice 5 test
  compares exactly those. No second table.
- `validateAdapter(name, record)`: `usage` in the three values; a value other than `none` needs a reader with a
  `verifiedAt` date, `reported` a `command` array, `counted` a `files` list. Nothing ships non-`none`.
- Tier 1 of 020 §3.1 is claude, codex, gemini (installed) plus antigravity, opencode, cursor, copilot (Phase 2 targets). The
  four targets have unverified fields (020 §4), so they are not in the table: a test pins that, and a harness added to the
  table must pass the contract suite (the suite iterates the table).
- `install.mjs`: `for h of harness: INSTALLERS[adapter.install.kind](...)`. Unknown harness keeps its message.

## Steps (test first for each)

1. This plan (first commit).
2. Safety net, written before any refactor: golden snapshot of install output per harness (files written, sha256, volatile
   fields normalised) taken on the unmodified code; `usage: none` test; adapter validator test (red: no `usage` yet).
3. Contract suite (020 §3.3 items 1-5) over every table harness, invented HOME and workspace, PATH without a real `claude`.
4. Adapter table fields + dispatch; golden and all existing install tests stay byte-identical.
5. Doctor findings: tests first (legacy folders after a migration, stray `~/.aipex/roles/`), then code, en and pt text.
6. Docs only where behavior changed (README en/pt, AGENTS.md, llms.txt); `node --test` on Node 24 and 18.

## Out of scope

Nay roster (10), Cortex (11), icon fields, Tier 1 targets without verified fields, any live verification of `usage`,
`aipex migrate --remove-legacy` (015 §4.6, not in this slice's rows).
