# Spec 028: net-value ledger, a voluntary local before/after record

Status: implemented (D9: `kind` grouping, `minSample: 10`, UTC `day`, `value.enabled` opt-in). Lead decision (D9): approved `kind` grouping, `minSample: 10`, UTC `day`, and `value.enabled` opt-in; all 6 open questions in §7 are answered by these reversible defaults. Scope: `aipex value`, an opt-in record of finished tasks (task kind, active minutes, reruns, QA rejections, handoff rounds, and whether AIPEx was used), and a comparison of medians per kind. It answers the question left open in [014](014-token-budget.md) §8 Q1 and does not edit 014. Nothing leaves the machine. No code in this spec.
Related: [010](010-router.md) §3.3, §3.9 (kinds, ledger lines `decision` and `outcome`), [011](011-economics.md) (cost view; this spec holds no money), [012](012-config-management.md) §1.1, §2.1, §2.2, §7.2 (layers, envelope, exits, messages), [014](014-token-budget.md) §8 Q1, [015](015-state-paths-migration.md) §3.2 (state paths), [018](018-leadership-handoff.md) (handoff packets), [023](023-cortex.md) (no new class).

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [Open questions](#7-open-questions)
8. [Changes required elsewhere](#8-changes-required-elsewhere)

## 1. Problem

AIPEx claims it saves time and rework. Nothing in the repository can show it without sending data somewhere. 014 §8 Q1 proposes a voluntary local ledger; this spec makes it concrete.

What exists today, and what it cannot answer:

- The router ledger holds one `decision` line per route and one `outcome` line per dispatched piece of work with `result`, `qa`, `tokens`, `minutes`, `cost`, `estimated` (010 §3.9; written at `aipex/scripts/route.mjs:218`). It covers only work routed in this workspace, and it has no line for a task done without AIPEx (the `LEDGER_BLIND_SPOT` of `aipex/scripts/lib/ledger-core.mjs:113`).
- `outcome.result` can be `retry` and `qa` can be `reject` (`aipex/scripts/route.mjs:210`), so reruns and QA rejections are already recorded per piece. Nobody sums them per task.
- There is no "before": no record of a task done by the old way, so there is nothing to compare against.
- Handoff rounds live in handoff packets (018), not in the ledger.

A comparison needs two groups of tasks of the same kind, with the same few numbers, and a refusal to speak when the sample is small. This spec defines both, and nothing more.

## 2. Principles

1. **Opt-in, explicit.** Nothing is recorded until the person turns it on (`value.enabled`, user layer only). A fresh install records nothing and shows nothing.
2. **One person's choice to record, every time.** Each entry is written by `aipex value record`, run by the person or by a skill after the person's yes. No hook, no session start, no background job writes an entry (same rule as 017 §4).
3. **Never leaves the machine.** No upload, no export to a service, no network call. The only way out is the person copying a printed report by hand.
4. **Numbers, not content.** An entry holds a kind, a date, five small numbers and a group tag. No prompt, task title, file name, path, repository, workspace id, branch, account, person or client name.
5. **One reading per fact.** What the router ledger already knows is read from it once, at record time (3.4). The value ledger never re-reads the router ledger later and never keeps a second copy of spend (011 owns money).
6. **Small samples say nothing.** Fewer than ten entries in a group and kind: `insufficient sample`, with the count. No median, no arrow, no percentage.
7. **A comparison is not a proof.** The report states its limits (3.7) every time. It never says "AIPEx saved X". It says "median of group `after` is X, of group `before` is Y, n = N and M".
8. **No new authority.** The ledger changes no routing, cap, band or default. The router and Cortex never read it.

## 3. Contract

### 3.1 Switch

`value.enabled` (boolean, default `false`). User layer only: the workspace layer travels by git and must not decide that a person's work is measured (012 §1.1). Setting it to `true` needs the human yes of 012 §4.3 (it starts keeping personal facts). Setting it to `false` stops recording and leaves the file; `aipex value purge` deletes it (3.6).

`value.minSample` (integer, default 10): may be raised, never lowered below 10 (a lower value is a validation error, exit 3).

### 3.2 Where it lives

`~/.aipex/state/value.jsonl`, a new user-tree row `value` in `USER_ROWS` (`aipex/scripts/lib/paths.mjs:20-25`), owner spec 028, listed in the 015 §3.2 table. Built only through `userPath(env, 'value')`; written only after `assertWritable` (`paths.mjs:113`).

Why the user tree and not the workspace ledger:

| Choice | Result |
|---|---|
| `<ws>/.aipex/router/ledger.jsonl` | rejected: per workspace (a median needs entries across workspaces), shares a file and lock with the router, and the router must stay the only writer of its lines (010 §3.9) |
| a workspace file | rejected: tied to one repository, easy to commit by mistake despite the ignore list (015 §3.4) |
| **user tree, `state/`** | chosen: one person, all workspaces, never shared by git, already the place for personal state (`limits.json`, `hints.json`, `approvals.json`) |

Append-only JSON lines, at most 512 bytes each, one `fsync` per append, an exclusive lock `~/.aipex/state/value.lock` around read-then-append (atomic create, stale after 30 s, as 023 §3.7 does for its ledger). A line that is not valid JSON or not this schema is skipped on read and counted in `invalid`; it is never repaired in place.

### 3.3 Entry: `aipex/value-entry/1`

```json
{"schema":"aipex/value-entry/1","id":"v-3fa91c20","day":"2026-11-25","group":"after","kind":"spec-impl","activeMinutes":95,"reruns":1,"qaRejects":2,"handoffRounds":0,"source":{"activeMinutes":"ledger","reruns":"ledger","qaRejects":"ledger","handoffRounds":"typed"}}
```

| Field | Rule |
|---|---|
| `schema` | exactly `aipex/value-entry/1`; a reader ignores any other value |
| `id` | `v-` and 8 lowercase hex from a random source; unique within the file; a duplicate is skipped on read |
| `day` | UTC date `YYYY-MM-DD` of the record, never a time (less to fingerprint) |
| `group` | `after` (AIPEx used) or `before` (the old way). The person states it; it is never inferred from the environment |
| `kind` | one of the 010 §3.3 kinds except `lead`: `hard-bug`, `design`, `merge`, `spec-impl`, `polish`, `mechanical`, `docs`, `sweep`, `probe`, `qa`, `review`. The task class is the router's kind, so there is no second vocabulary (023 adds none) |
| `activeMinutes` | integer 0 to 10080: minutes of active work, not wall clock; the person's number or the sum from the ledger (3.4) |
| `reruns` | integer 0 to 99: times the same work was run again after a failed or rejected attempt |
| `qaRejects` | integer 0 to 99: QA rejection events in this task, one per `qa: reject` outcome. The same defect rejected in two attempts counts twice: the ledger holds no defect id and this spec adds none (no content), so this is a count of rejections, never of distinct defects |
| `handoffRounds` | integer 0 to 99: leadership or worker handoffs the task went through (018) |
| `source` | per field `ledger` (derived at record time) or `typed` (the person's number); informative, so a reader can tell how sure a number is |

No other key is accepted: a write with an unknown key is refused (exit 3). Strings come only from the closed lists above, so no free text can reach the file.

### 3.4 Recording

`aipex value record --group before|after --kind <kind> [--minutes N] [--reruns N] [--rejects N] [--handoffs N] [--decision <id>...] [--approval <token>] [--json]`

1. Refuse with `VL_OFF` (exit 2) while `value.enabled` is false. Nothing is written.
2. Show the entry exactly as it will be stored and ask "Record this entry?" on the terminal. There is no `--yes`: a flag proves nothing about who answered. A skill that already asked the person passes the one-use terminal approval token of 012 §4.3 in the environment variable `AIPEX_HUMAN_APPROVAL` (never a flag: a flag stays in `ps` and in the shell history). The token is issued by `aipex value record ... --dry-run`, which shows the entry and calls `issueApproval` (`aipex/scripts/lib/approvals.mjs:31-43`) with `changeId = value:` plus the sha256 of the canonical entry **without its `id`** (the `id` is random, so it cannot be part of what the person approves; the day stays in). Without `--dry-run`, `record` reads `AIPEX_HUMAN_APPROVAL`, checks it with `checkApproval` before the write and spends it with `consumeApproval` after the append. No terminal and no valid token: exit 5 `VL_APPROVAL_MISSING`, nothing written.
3. `--group after` with `--decision <id>...` (decision ids of this workspace's router ledger) fills three fields from the router ledger, read once: `activeMinutes` is the sum of `outcome.minutes`, `reruns` the number of rerun links in the chain, `qaRejects` the number of chain `outcome` lines with `qa: reject`. The chain is the set of `decision` ids reached from the `--decision` ids by the router's own link, `decision.prev` (the `--prev` flag of 010 §6, written at `aipex/scripts/route.mjs:112`; `journey` is an opaque id and is never used to link): from each given id follow `prev` backwards to the first decision, and forwards to every `decision` whose `prev` is in the set, until no new id appears. Ids are deduplicated in a set; a `prev` that points to an id the ledger does not hold ends that branch and, because the history is then incomplete, makes `reruns` and `qaRejects` `typed`-required. An `outcome` joins its decision by `outcome.id == decision.id` (010 §3.9; a duplicate outcome for one id counts once, as `usageOf` does). One rerun link is a `decision` in the chain whose `prev` is in the chain and whose previous decision has an `outcome` with `result` `retry` or `failed`, or `qa: reject`. A decision with no `outcome`, a null `minutes`, or an id the ledger does not hold makes that field `typed`-required: the command asks for it and never writes a guess.
4. An explicit flag always wins over a derived number, and marks that field `typed`.
5. `handoffRounds` is `typed` in this version. The handoff packets (018) are not parsed here; 7 Q3 asks whether they should be.
6. `--group before` has nothing to derive from, so every field is `typed`. Typing a number the person does not know is not allowed to default: an omitted field in a `before` entry is refused (`VL_FIELD_REQUIRED`).
6b. `--group after` is held to the same rule per metric: each of `activeMinutes`, `reruns`, `qaRejects`, `handoffRounds` needs an explicit flag or a valid derivation (3 above). With a terminal, the command asks for the missing field first; `VL_FIELD_REQUIRED` (exit 3, naming the field) is raised only without a terminal or without an answer, always before the lock is taken and before any byte is written. `--group after` without `--decision` is therefore all-typed, like `before`. No default and no zero fill ever reaches the file.
7. Append once; echo `{ id, day, group, kind }`. A second run never edits the entry. A wrong entry is removed with `aipex value delete --id <id>` (the only line edit, 3.6).

Who writes: only this command, from the person's shell or from a skill the person told to record. The router, Cortex, `status`, `doctor`, `limits` and the handoff command never write the file.

### 3.5 Reading and comparing

`aipex value list [--kind K] [--group G] [--json]` prints entries newest first (default 20), with `invalid` and `total` counts.

`aipex value compare [--kind K] [--json]` prints, for each kind that has entries, and for each metric (`activeMinutes`, `reruns`, `qaRejects`, `handoffRounds`):

| Cell | Rule |
|---|---|
| `n` per group | count of valid entries of that kind and group |
| `median` per group | the median of the metric over those entries; with an even count, the mean of the two middle values rounded to one decimal; computed only when `n >= value.minSample` |
| `insufficient sample` | printed in place of the median when `n < value.minSample`, with `n` and the minimum (for example `5 of 10`). No number is printed for that group |
| `delta` | `after - before`, printed only when both groups reach the minimum; absolute, in the metric's unit; no percentage, no verdict word |

With `--derived-only` (default off, which includes `ledger` and `typed` entries) every metric cell is computed on the filtered set: only entries whose `source.<metric>` is `ledger`. `n`, the minimum test, `median`, `delta` and `state` all use that filtered set, and the output carries `derivedOnly: true` and a caveat saying so. In this version `handoffRounds` is always `typed`, so its filtered `n` is 0: the cell prints `insufficient sample` with `0 of 10` (state `insufficient sample`, `median` and `delta` `null`), never a median and never the unfiltered count.

Pure function `compare(entries, { minSample })` in `aipex/scripts/lib/value-core.mjs`: no fs, env or clock. The shell reads the file and passes the entries. Output is a 012 §2.1 envelope with `command: "value"`, `data.rows[]` of `{ kind, metric, before: { n, median|null }, after: { n, median|null }, delta|null, state: "ok"|"insufficient sample" }`.

### 3.6 Other subcommands

| Command | Effect | Exit |
|---|---|---|
| `aipex value on` / `off` | sets `value.enabled` through `aipex/scripts/lib/config-write.mjs` (journal first, 012 §3); `on` shows what is kept and asks for the yes of 012 §4.3 | 0; 5 when approval is missing |
| `aipex value delete --id <id>` | rewrites the file without that line, atomically (temp file, rename), under the lock; the one rewrite the ledger allows | 0; 2 unknown id |
| `aipex value purge` | deletes the file after a typed confirmation `purge`; works while `value.enabled` is false; removes the file with `removeGuarded(userPath(env, 'value'), [userDir(env)])` (`aipex/scripts/lib/safe-fs.mjs:40`; allowed root: the `~/.aipex/` user tree only; `removeTreeGuarded` is for folders and is not used), then the lock file the same way if it is stale or absent of a holder | 0; 2 not confirmed |
| `aipex value status` | `{ enabled, entries, invalid, perGroup, perKind }` only counts; no entry content | 0 |

`aipex doctor` adds two read-only checks: `VALUE_FILE_INVALID` (more than 10% of lines unreadable) and `VALUE_ON_NO_ENTRIES` (info: enabled for 30 days with no entry). The activation date has one source, the config journal (`state/journal.jsonl`, 012 §3): the `at` of the latest line with `key: "value.enabled"` and `to: true` that no later line with `to: false` follows, ignoring every line whose `change` was reverted by a line with `revertOf` (as `lastJournaled` does, `aipex/scripts/lib/config-write.mjs:37-44`; a rolled back `value on` never happened). The doctor reuses that reader, which owns the journal, and does not parse it a second time. No other field or file holds it, and `value.jsonl` gains no activation line. The check compares that `at` with `AIPEX_NOW` (or the clock when unset) and the entry count from `value status`; no journal line for the key (set by hand, or the journal rotated away) means the check says nothing. Neither changes the exit code unless the existing `--strict` rule does (012 §8).

### 3.7 What the report always says

Every `compare` output, human and JSON (`data.caveats[]`), carries these caveats, in the language of 009:

1. "Groups are not randomized; tasks of one kind can differ in size." (`VL_NOT_RANDOMIZED`)
2. "`before` numbers are typed from memory unless marked `ledger`." (`VL_TYPED_BEFORE`)
3. "A median is not a saving. Cost is in `aipex spend`, not here." (`VL_NO_CAUSE`)
4. "Entries come from one machine and one person." (`VL_ONE_PERSON`)

The text exists in en and pt in the 012 §7.2 catalog. A test checks that no message contains the word "saved" or a percentage.

## 4. Limits

| Limit | Rule |
|---|---|
| Size | 512 bytes per line; at most 5,000 lines. At the limit a record fails with `VL_FULL` and says to `delete` or `purge`; the file is never trimmed on its own |
| Speed | `compare` over 5,000 lines under 100 ms (measured in the test plan, not promised) |
| Privacy | no path, no name, no text, no workspace id, no account, no time of day, no network. The file is mode `0600` where the platform supports it |
| Network | none |
| Not covered | cost and spend (011); per-model quality; learned floors (010 §7, F4); anyone but the one person; causes |
| Fixed context | adds 0 characters to any injected context (014) |

## 5. Acceptance criteria

1. **V1.** With `value.enabled` unset or false, `record` exits 2 `VL_OFF` and creates no file, no lock and no folder.
2. **V2.** `value.enabled` in the workspace layer is refused (exit 7); a `minSample` below 10 is refused (exit 3).
3. **V3.** An entry holds exactly the keys of 3.3; a write with another key, a kind outside the list, a negative or over-range number, or a string for a number is refused (exit 3) before any byte is written.
4. **V4.** No entry, command output, error or journal line contains a path, a workspace id, an account id, a task title, a user name or any text that came from the person beyond the closed lists (a test feeds hostile flag values and greps the file and the output).
5. **V5.** `record --group after --decision <id>` derives `activeMinutes`, `reruns` and `qaRejects` from a fixture router ledger once, marks them `ledger`, and does not read the ledger again in `compare` (the test removes the ledger before `compare`).
6. **V6.** A decision with no outcome, a null `minutes` or an unknown id never yields a derived number: the command asks for the field, or refuses with `VL_FIELD_REQUIRED` when run without a terminal.
7. **V7.** `--group before` with an omitted field is refused; there is no default.
8. **V8.** `compare` prints `insufficient sample` with `n` and the minimum for any group below the minimum, no median and no delta for it; at exactly 10 entries it prints the median.
9. **V9.** Medians are correct for odd counts, even counts (one decimal), ties and a single repeated value; `delta` appears only when both groups reach the minimum.
10. **V10.** `compare` output always carries the four caveats of 3.7 in en and pt; no message contains "saved" or `%`.
11. **V11.** `value.jsonl` is only ever written by `record`, `delete` and `purge` (a test greps `aipex/scripts/` for the path row); the router, Cortex, handoff, status and limits never open it.
12. **V12.** No network: the commands run with the socket module stubbed to throw.
13. **V13.** The 5,001st line is refused with `VL_FULL` and the file is unchanged; two concurrent `record` runs leave two valid lines (lock test).
14. **V14.** `delete --id` removes exactly one line and keeps the others byte for byte; `purge` removes only `value.jsonl` through `removeGuarded` (never a folder) and only after the typed confirmation.
15. **V15.** `aipex/scripts/lib/value-core.mjs` is pure (a test stubs `fs`, `process.env` and `Date` to throw); the path is built with `paths.mjs` and `aipex/tests/paths.test.mjs` still passes.
16. **V16.** With `--json`, stdout is one 012 §2.1 envelope for every exit code; human text goes to stderr.
17. **V17.** The doctor checks of 3.6 render in both languages and never print entry content.
18. **V18.** `aipex/tests/budget.test.mjs` passes unchanged: nothing new is injected.
19. **V19.** `record` with no terminal and no valid one-use token exits 5 `VL_APPROVAL_MISSING` and writes nothing; a token for another entry, or already spent, is refused; `--dry-run` issues the token for the entry without its `id`, and the same entry with a new random `id` still accepts it; `--yes` is an unknown flag (exit 3).
20. **V20.** A fixture ledger with the chain d1 (`outcome` retry) <- d2 (`prev: d1`, `outcome` qa reject) <- d3 (`prev: d2`, `outcome` ok), given `--decision d3` or `d1`, yields the same entry: `reruns` 2, `qaRejects` 1; a duplicate id in `--decision`, a duplicate outcome and a dangling `prev` do not inflate it, and the dangling case makes both fields `typed`-required.
21. **V21.** `record --group after` (with or without `--decision`) that leaves any metric without a flag or valid derivation exits 3 `VL_FIELD_REQUIRED` naming the field, before any write; the file and lock are untouched.
22. **V22.** `compare --derived-only` with ten `typed` `handoffRounds` entries prints `insufficient sample`, `0 of 10`, no median and no delta for that metric.
23. **V23.** `VALUE_ON_NO_ENTRIES` fires only when the config journal holds the activation `at` 30 or more days before `AIPEX_NOW` and `value status` shows 0 entries; with no journal line it stays silent.

## 6. Test plan

New `aipex/tests/value.test.mjs` and `aipex/tests/fixtures/value/`:

- Fixture router ledgers (invented harnesses and models, as in `aipex/tests/fixtures/router/`): one with outcomes `ok`, `retry` then `ok`, `qa: reject`; one with null `minutes`; one with a duplicate outcome (counts once, as in `usageOf`).
- Generated entry sets with fixed seeds: sizes 0, 1, 9, 10, 11, 5,000, 5,001; odd, even, constant, skewed. A property: the median lies between min and max and equals the sorted middle.
- Hostile inputs (V4): paths, newlines, control characters, very long strings, JSON fragments, emoji, `__proto__` as a kind. All refused before writing.
- Chain fixtures (V20): d1<-d2<-d3 with retry and qa reject, a duplicate outcome, a dangling `prev`, and an unrelated `journey` id shared by two unlinked decisions (must not link).
- Isolation: `HOME`, `AIPEX_HOME` and the workspace are temp folders (`aipex/tests/config-fixture.mjs`); the clock is pinned with `AIPEX_NOW`; the prompt is an injected `input` list; the approval token comes from an injected `terminal` (as in `aipex/tests/onboard-fixture.mjs`).
- Concurrency: two child processes record at once (V13); a stale lock (older than 30 s) is taken over.
- Privacy grep (V4, V11): the suite lists every file under `aipex/scripts/` that mentions the `value` row and expects exactly the command and its core.
- i18n: every `VL_*` id exists in en and pt and no placeholder is left unfilled.
- No test reaches the real Agentistics or the real home.

## 7. Open questions

1. **Group by kind only, or kind and class?** The router's model class (`fast` to `frontier`) changes with routing; proposed: kind only, because the question is about the task, not the model.
2. **Should `before` entries be allowed at all after AIPEx is the default?** Proposed: yes; the person may keep typing a few from memory or from older notes, and the report already marks them `typed`.
3. **Count handoff rounds from packets?** Proposed: not in this version. Counting packets in `handoffs/` needs 018 to say which file is one round; revisit with the first real data.
4. **Is ten enough?** It is the number 014 §8 Q1 gives, and a floor here. A median of ten says little; the caveats say so. Raise the default only by owner decision.
5. **Entry day or week?** `day` is proposed (UTC date). A week would hide more; it costs the ability to age entries out. Owner may prefer week.
6. **Who asks to record?** Proposed: a skill may offer once when a task closes, never twice, and never when `value.enabled` is false. Does the owner want the offer at all, or only the command?

## 8. Changes required elsewhere

| Spec or file | Change |
|---|---|
| [015](015-state-paths-migration.md) §3.2 | add row `state/value.jsonl` (owner 028) and `state/value.lock`; add `value` and `valueLock` to `USER_ROWS` (`aipex/scripts/lib/paths.mjs:20-25`) |
| [012](012-config-management.md) §1.1, §7.1, §7.2 | add keys `value.enabled`, `value.minSample` (user only); add the `VL_*` messages in en and pt; `value on` and `value record` use the 4.3 approval (`record` through `AIPEX_HUMAN_APPROVAL`, bound to the entry hash without `id`) |
| [012](012-config-management.md) §8 | add the two doctor checks of 3.6 |
| [014](014-token-budget.md) §8 Q1 | status note only, by the owner (the §8.1 amendment is pending; this branch does not touch 014) |
| [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md) | a slice row after owner approval: `aipex/scripts/value.mjs`, `aipex/scripts/lib/value-core.mjs`, `aipex/tests/value.test.mjs`, `bin` entry `aipex value` |
| [ROADMAP.md](ROADMAP.md) §2 | the row points at this spec (done in this branch) |
| [AGENTS.md](../AGENTS.md) | a Rules line after the code lands: the path row, purity of `value-core.mjs`, writers |
