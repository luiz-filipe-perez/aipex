# Plan: phase 2, slice 10 (Nay roster writer, occasional hint)

Specs: 019 §3.1, §3.5, §3.6, A5-A7 (owner decisions D12, D13, 2026-11-24).

## Rows (PHASE2-CODE-CHANGES.md, tag 10)

1. `scripts/role.mjs` `set` and `inherit`: write `.aipex/nay/roster.json` and `README.md` only while the adapter is active.
2. `aipex status`, `limits`, `doctor`: occasional hint, `~/.aipex/state/hints.json`, alias `aipex hints off`.

## Design

- Pure parts already exist in `agentistics-core.mjs` (`buildNayRoster`, `hintDecision`, hint catalog). This slice adds the writers.
- Roster: after a successful `set`/`inherit`, `detect({mode, env, probe})`; write only when `cli` (S1 or S2) is true and mode is
  not `off`. Records come from the registry, liveness from the existing cached probe. `updatedAt` changes only when the rest
  changes (rerun is byte-identical). README en/pt (`AIPEX_LANG`), at most 40 lines, rewritten only when its text changes.
  A roster failure never fails `set`/`inherit`. No `nay.*` key. Every write through `safe-fs`, root = workspace.
- Hint: new `scripts/lib/hints-io.mjs`. Gate (`hintDecision`) plus state I/O. Safety rules, each with a test first:
  - state is written BEFORE anything is printed; a failed write prints nothing;
  - missing file: first showing allowed; corrupt file, wrong schema, unparseable or future `lastShownAt`: nothing is shown,
    the state is rewritten with `lastShownAt = now` (the period restarts), so a bad state can never cause a repeat;
  - `--json`, `--quiet`, non-TTY, `agentistics.mode: off`, Agentistics detected (S1/S2): nothing, and `hints.json` untouched;
  - never in `role.mjs` (SessionStart) and never inside JSON.
- `aipex hints off` (new `scripts/hints.mjs`, dispatched in `install.mjs`): sets `hints.agentistics: false` in the user
  `config.json`, keeping every other key; a corrupt `config.json` is refused (exit 3), never overwritten. `aipex config set` does
  not exist in this code, so the alias target is the file write itself.
- `doctor` and `limits` accept `--quiet` (suppresses only the hint).

## Steps (test first for each)

1. This plan (first commit).
2. Roster tests then code: absent without S1/S2, absent with `mode: off` (user and workspace), present with S1 and with a stub
   `agentop` (S2), byte-identical rerun, README en/pt <= 40 lines, `set` still exit 0 on a read-only `.aipex/nay`, schema has no `nay.*`.
3. Hint I/O tests then code (fake clock `AIPEX_NOW`, missing/corrupt/future state, +6d / +8d, three texts in a row, write failure).
4. `hints off` tests then code; wire the hint into `limits` and `doctor`; `--json` and non-TTY byte-identical to before.
5. Docs where behavior changed (README en/pt, AGENTS.md, llms.txt, method/agentistics-adapter.md line); suites on Node 24 and 18.

## Out of scope

`aipex status`: no such command exists in the code (019 mentions it); inventing one is not a row of this slice, so the hint is
wired to `limits` and `doctor` and the leader decides. Cortex (11), Nay behaviour beyond the files, `aipex config set`.
