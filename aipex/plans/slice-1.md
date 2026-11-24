# Phase 2 · Slice 1 plan: the 012 library and the 016 effective object

Row: the one slice-1 row of `specs/PHASE2-CODE-CHANGES.md` §1 ("new 012 library"). Owner specs:
016 §3.1-3.6 and §6; 012 §1.1-1.3, §2.1-2.2, §4.3, §5, §7.1-7.2; 017 §3.7 (brake shape and `atPct`);
010 §3.6 (presets) and §4.1 (`plans.json` `capacityUnits`). No slice-1 row is wrong; the table is unchanged.

## Decisions (leader may review)

1. One library `scripts/lib/config-core.mjs`; one key table in it drives validation, allowed layers,
   tighten-only comparators, env names and union arrays. No layer JSON Schema files yet (they come with
   the write commands); the shipped schema of this slice is `schemas/effective.schema.json`, checked by a
   small built-in subset validator (`scripts/lib/json-schema.mjs`, 012 §7.1).
2. File shapes: `policy.json` holds the `policy.*` subkeys at its top level (plus `preset`);
   `config.json` holds `limits`, `agentistics`, `hints` at the top level; `accounts.json` holds
   `accounts[]` and `approvers`. Every file may carry `schema` and `version`; a newer version fails
   with `SCHEMA_NEWER`. Personal fields (`identifier`, contacts) never enter the object.
3. `policy.harnesses.disabled` merges as a union, like `neverUse` (016 §3.4 calls it tighten-only).
4. Session values (env `AIPEX_*`, overrides) never loosen a value the workspace set, unless the override
   carries `approvedBy: human`. A key the session layer may not hold fails the load with `LAYER_FORBIDDEN`.
5. An override "raises" when it carries `allow`, or a `set` value looser than the value it replaces
   (same comparators as tighten-only). Raising without `approvedBy: human` fails with `OVERRIDE_UNAPPROVED`.
6. `aipex config show --effective [--json]` is dispatched in `install.mjs` like `aipex migrate`.

## Steps (TDD; commit at each green step)

1. **Normalize and merge.** Test first `tests/config-core.test.mjs`: presets of 010 §3.6 flow into
   `policy`; scalar permissiveness becomes the per-billing map; `atPct` becomes `reserveUnits`
   (`(100 - p) / 100`), both at once is an error; merge order default < user < workspace < session;
   `null` falls through; union arrays; brakes merged by `(window, action)`; workspace tighten-only per
   key of 012 §1.2 (`WORKSPACE_LOOSENS`), user-only keys ignored from the workspace; provenance.
2. **Accounts and capacity.** Test first: `billing` copied only with `answeredBy: human`
   (`BILLING_NOT_HUMAN`, `BILLING_UNKNOWN`); `capacity` from `plan` + `plans.json` `capacityUnits`,
   `spendCap`/`credit` from `hardLimit`, else `{1, none}` + `CAPACITY_UNKNOWN` on a subscription;
   `POOL_BILLING`, `ACCOUNT_DUPLICATE`; workspace accounts or commands fail (`LAYER_FORBIDDEN`,
   `EXEC_FORBIDDEN`); `AIPEX_ACCOUNTS_0_BILLING` fails (A7); contacts and identifiers absent.
3. **Session layer, overrides, checks.** Test first: env wins and is shown as `session (env)`; expired
   override absent at `expiresAt + 1 s`, file untouched; raising override without human approval fails;
   freezes and allowances reach `overrides.freeze` / `approvals.allowances`; `GATE_SYNTAX`, `MIX_SUM`,
   `QA_SAME_MODEL`, `LEADERSHIP_EMPTY`, `UNKNOWN_KEY`; same inputs give the same `fingerprint`,
   any routing value changes it; the object is deep-frozen. `pruneExpiredOverrides` (journal, then file)
   for the next write command.
4. **CLI and schema.** Test first: `aipex config show --effective --json` returns the 012 envelope with
   the object as `data`, valid against `schemas/effective.schema.json`, identical to the library result;
   validation failure exits 3 with en/pt messages; golden objects for the three presets and for one
   account of each billing kind.
5. **Approval tokens.** Test first: `issueApproval` writes the token only to the terminal (through
   `safe-fs`), stores only its hash with change id, 15-minute expiry and `used`, in `state/approvals.json`;
   with no terminal it stores nothing; `consumeApproval` is single-use and refuses expired or wrong
   tokens; no token or hash ever appears in `config show --json` output.
6. **Docs.** README en/pt, AGENTS.md, llms.txt: the new command only.

## Out of scope (later slices)

`config get/set/unset/edit`, journal-writing commands, `explain`, `validate`, `doctor` findings
(slice 4 and later); `BELOW_BILLING_FLOOR` and `GATE_TARGET_UNKNOWN` (need the 010 floors and catalog,
slice 5); project `preferences` stay `[]` until a 013 parser exists; `cortex.*` keys (016 §3.2 does not
list them yet, 023 §8 is not applied); file and line in provenance (`line: null`); layer migrations
(every schema is still version 1).
