# Phase 2 · Slice 2 plan: role registry, core handoff, Cortex role

Rows (all tagged slice 2 in `specs/PHASE2-CODE-CHANGES.md` §1): `role.mjs` `KNOWN` + `ADAPTER_ONLY`;
`set --task/--handoff`; minimal core `inherit`; `tests/role.test.mjs` scenarios; `set --role cortex` + Cortex
SessionStart line; `resolve-core.mjs` role `cortex`, overlay registry, general Cortex, `CORTEX_GENERAL_FALLBACK`.
Owner specs: 018 §3.2-3.4, §6; 023 §3.9; 004, 005.

## Spec edits (first commit, so code and spec agree)

- 004 §2: `set` row (`task`, `handoff`, `cortex`, `consult-id`), `context` row (Cortex line).
- 005 §2: role `cortex`, overlay registry, general Cortex, `warnings[]` in the JSON.
- 015 §3.1: rows `personas.cortex.yaml` and `personas/...` (needed: the P1 test equates `WS_ROWS` with that table).
  Not in the brief's literal list; it is the path half of the 023 §8 row "Spec 015 §3.1", and slice 2 writes no
  file there but reads both. `cortex/` (ignored state) is left to slice 11.

## Steps (TDD, commit per green step)

1. **Record fields.** Test first: `set --task` (regex `[A-Za-z0-9_.:-]{1,128}`), `set --handoff` (relative, no `..`,
   no absolute/drive, inside the workspace after realpath); `KNOWN` gains `task`, `handoff`, `consult-id`,
   `transport`, `status`, `ack`; the last three on `inherit` exit 2 `ADAPTER_ONLY` (envelope on stdout).
2. **Core `inherit`.** Test first: S1 (two live workers, one dead, `live` flags, no steps), envelope JSON, `since`
   and `inherited.at` kept on rerun and records byte-identical (A5), refusals 4/2/5/5 with nothing written and JSON on
   stdout, 64-subordinate cap exit 11, `HANDOFF_DOC_MISSING` warning, `task`/`handoffDoc` copied. Existing inherit tests
   stay unchanged (A14).
3. **Cortex role.** Test first: `set --role cortex` needs a leader/manager superior and `--consult-id`; `consultId`
   stored; `--consult-id` refused for other roles; context line; worst-case context stays within 1,200.
4. **Resolver.** Test first: overlay `personas.cortex.yaml`, repo Cortex, general fallback with
   `CORTEX_GENERAL_FALLBACK`, `--role cortex` without `--repo` returns the general one, byte-equal reference copy,
   `warnings: []` on every result; phase-1 output otherwise unchanged.
5. **Docs.** README en/pt, AGENTS.md, llms.txt: only the new role flags and `inherit` JSON.

## Out of scope

Adapter `aipex agentistics handoff`, `buildContext` handoff line, `AGENTOP_MANAGED_ID`, `agentop session ls`
fallback, `ROLE_MISMATCH` (slice 3); nay roster (10); `aipex cortex`, `cortex/` state dir, `agents/cortex.md`,
router flags (5, 11); `term.cortex` labels (slice 11).
