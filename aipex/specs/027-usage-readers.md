# Spec 027: real usage readers per harness

Status: implemented (D8: contract, `mapPlanLimits` parser, `networkByCli` opt-in, doctor findings; harnesses stay `none` until live check). Lead decision (D8): approved contract and `mapPlanLimits` parser first; `networkByCli` requires opt-in; harnesses remain `none` until live check. Scope: how a harness adapter may declare a usage reader, how a reading becomes an observation (`measured`, `derived` or `declared`), freshness, failure modes and the contract test a reader must pass before its harness is marked `reported` or `counted`. No code in this spec, and no harness-specific command or file format: those are filled in per harness after a live check (section 7).
Related: [017](017-usage-limits.md) §3.1 to §3.5, §3.10 (record, adapters, precedence, freshness, `aipex limits`), [020](020-harness-contract.md) §3.2.1, §3.3, §4 (usage declaration, contract tests, unverified fields), [012](012-config-management.md) §1.1, §2.1, §2.2, §8 (layers, envelope, exits, doctor), [019](019-agentistics-adapter.md) §3.4 (the plan-limits mapping this spec reuses), [022](022-verification-release.md) (matrix).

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

Spec 020 §3.2.1 says every harness starts at `usage: none` and changes only after a live check, and Spec 017 §3.2 reserves a `cli` origin for a reader declared by the adapter. Today that door is shut from both sides:

- Every adapter ships `usage: 'none'` and `reader: null` (`aipex/scripts/lib/harness-adapters.mjs:19-30`, test `aipex/tests/harness-contract.test.mjs:83-88`).
- `validateAdapter` checks only that a reader has a `command` or `files` list and a `verifiedAt` date (`harness-adapters.mjs:38-50`); it says nothing about the output, the parser, failure handling or fixtures.
- `aipex limits` does not read the adapter's reader at all: its probe runs only a command the person put at `limits.cli.<harness>.command` in the user config (`aipex/scripts/limits.mjs:165-169`, `171-194`) and expects the JSON shape of the plan-limits tool (`limits.mjs:187-191`, mapper `aipex/scripts/lib/agentistics-core.mjs:93-113`).
- That probe reports a missing program as `SOURCE_ABSENT` and every other failure as `SOURCE_ERROR` (`limits.mjs:186`, fixed on 2026-11-25 to match 017 §3.1).

So a harness without the plan-limits tool has only `manual` readings (017 §3.2), and nobody can say what a correct reader is. A reader written in a hurry would guess: scrape a status page, count a file whose format changed, or report 38% from a number it half-understood. A wrong "plenty left" loosens the brakes (017 principle 4 forbids that), so the contract has to make a bad reader fail loudly and fall back, not approximate.

## 2. Principles

1. **Local only.** A reader runs a program installed on this machine or reads files on this machine. AIPEx makes no network call of its own (017 §4), scrapes no web page, opens no browser, and reads no credential, token, cookie or key file.
2. **The harness's own output.** A reader consumes what the harness's own CLI prints for the person, or the session files that harness itself writes. It never reads another program's data to infer usage.
3. **Measured, derived or declared, never guessed.** What the source states is `measured`. A count divided by a cap the person declared is `derived`. What a person typed is `declared`. Anything else is not an observation.
4. **Strict parse, all or nothing per window.** A parser accepts a format it has seen, field by field. An unknown shape, a missing field or a number out of range is a failure, not a best effort.
5. **Failure is information, and it falls back.** A failed reader leaves a failure entry (017 §3.1 codes) and the normal precedence picks the next source (`manual`, then `ledger`). It never produces a record with invented windows.
6. **Nothing ships before a live check.** A harness is marked `reported` or `counted` only after a dated live check, recorded fixtures and a passing contract test (3.7). Until then it stays `none` (020 §4).
7. **No new authority.** A reader never sets `billing` or `capacity` (017 principles 5 and 9, A9, A15), never writes config, and never ranks sources.

## 3. Contract

### 3.1 The declaration

The adapter record already carries `usage` and `reader` (020 §3.2.1). This spec fixes the shape of `reader`; every field below is required unless marked optional. `validateAdapter` checks it (section 8).

| Field | Applies to | Meaning |
|---|---|---|
| `command` | `reported` | argv array, no shell, no placeholder from the workspace or the person; the harness's own status or usage output |
| `files` | `counted` | list of path patterns under the harness's own data folder in the user's home; read-only |
| `parse` | both | the id of a pure parser in `aipex/scripts/lib/usage-readers/` (3.3); one parser per harness and format |
| `verifiedAt` | both | `YYYY-MM-DD` of the live check |
| `cliVersionSeen` | both | the harness version string the fixtures were recorded with; informative, never compared at run time |
| `networkByCli` | `reported` | `false` when the live check showed the command works offline; `true` when the program itself contacts its provider (then see 3.6) |
| `fixtures` | both | folder of recorded outputs under `aipex/tests/fixtures/usage/<harness>/` (3.7) |

A user-layer `limits.cli.<harness>.command` still overrides the shipped `command` for that harness (017 §3.7, user only; it executes). The shipped reader is what runs when the user declares nothing.

### 3.2 What runs, and how

`aipex limits` runs each declared reader before it computes records (017 §3.10), unless `--no-probe`. Nothing else runs a reader: no hook, no background job, no session start (017 §4).

`reported`: execute `command` as an argument vector, `shell: false`, standard input closed, standard error discarded, timeout 5 s with a hard kill, output capped at 1 MiB, working directory a neutral folder, never the workspace. The environment is an allowlist: `PATH`, `HOME` (or `USERPROFILE`), `LANG`, `LC_ALL`, `TMPDIR`, `SystemRoot`. No variable named like a key, token, secret, password or credential is passed, and neither is anything under `AIPEX_*` except the home override that tests need (`AIPEX_HOME`).

`counted`: open each file read-only, never follow a link that leaves the declared folder, read at most 64 MiB in total, and consider only files whose modification time falls inside the longest window being counted (so old files are never opened). A file is read once, in one pass.

### 3.3 Parsers

A parser is a pure function `(text, { now, account, manualCaps }) → { windows[], blocked, updatedAt, caveats[] } | { failure: { code } }`. `account` is the selected `{ id, harness }` only (never its label, identity or billing); `manualCaps` is only that account's `{ [windowId]: positiveTokenCap }` map. The runner passes them explicitly for both reader kinds; a `reported` parser may return the source identity for the later mapping step, but does not choose an account itself. It reads no file, no environment and no clock other than `now`. Rules:

1. It accepts only the formats its fixtures contain. Unknown keys are ignored. A malformed outer document, no recognizable meter container, an invalid source identity, or no valid candidate window is whole-read `PARSE_ERROR`. Once a recognized meter container has candidate windows, a missing field, wrong type or value outside range (a percent outside 0 to 100, a negative count, a reset time that is not a time) rejects that candidate window only.
2. It emits a window only when it has everything 017 §3.1 needs for that window: `id`, `kind`, `span`, `unit`, `used`, `cap` or `usedPct`, and `resetAt` when the source states one. It does not fill a missing field from a default, a previous reading or the ledger.
3. For a `reported` reader, if at least one candidate window parses and another candidate is rejected, emit the parsed windows with caveat `READER_PARTIAL`; the rejected window is absent and never estimated. If no candidate parses, return whole-read `PARSE_ERROR`. For a `counted` reader, an invalid non-final record makes the whole read `PARSE_ERROR` under rule 6; it never yields a partial total.
4. A source that says nothing about this harness's meter (the command ran, the output is well formed, there is no usage block) is `NO_READING`, not `PARSE_ERROR`.
5. `blocked` is `true` only when the source states a refusal state; otherwise `null` (017 §3.1), never `false` by default.
6. For `counted`, a line or record that cannot be parsed makes the whole read `PARSE_ERROR`, with one exception: the last line of a file may be incomplete (the harness may be writing it) and is skipped. Counting stops at the declared windows; the sum is tokens, and `usedPct` is `counted / manualCaps[window]` or `null` with caveat `NO_CAP` (017 §3.2). A missing manual cap is a known unscored window, not malformed input and not `READER_PARTIAL`.

Parsers never contain a model name, a price or a plan label; a plan label found in the output is discarded (017 §3.2, row `agentistics`).

### 3.4 From a reading to an observation

The result becomes an observation with the 017 §3.2 shape `{origin: "cli", harness, accountRef, observedAt, windows[], blocked, confidence}`:

| Reader | `confidence` | `usedPct` |
|---|---|---|
| `reported` | `measured` | what the source states |
| `counted` | `derived` | `counted / cap`, or `null` with `NO_CAP` |

`declared` is not produced by a reader: it is the confidence of a `manual` observation (`aipex limits set`). It is named here because it is where a failed reader lands: with no valid `cli` observation, 017 §3.3 selects the `manual` one if it is fresh, else the stale one, else the ledger. A reader that fails never removes a good observation: the store keeps the last good `cli` entry and adds the failure (the "keep good" rule at `aipex/scripts/limits.mjs:51`).

**Account.** The observation's `accountRef` is `sha256(harness + ":" + identity)` (017 §3.4). A parser returns an identity only when the source states one; the raw identity is hashed at once and discarded. When the source states none: if exactly one declared account exists for that harness, the reading maps to it; with several, it is `ACCOUNT_UNMAPPED` and not used (the reader never picks one).

**Windows.** `id`, `kind`, `span`, `unit`, `pace`, `resetAt` follow 017 §3.1 and §3.6. A source that states `resetAt` is trusted; one that does not leaves `resetAt: null` and `pace: "unknown"`, which only tightens (017 principle 4).

### 3.5 Freshness

`observedAt` is the time of the read. If the source states its own update time (`updatedAt`), `observedAt` is the earlier of that and the time of the read, never later than `now`. The usual TTL applies: 15 minutes for `cli` (017 §3.7), so an old source timestamp makes the reading stale even when the command ran a second ago. A source flag saying "stale" is kept as `sourceStale`, and no TTL turns it fresh (the rule at `aipex/scripts/lib/agentistics-core.mjs:112`). A window whose `resetAt` has passed is dropped with `EXPIRED` (017 §3.5). For `counted`, windows are computed over `now`: the read is the observation, so it is fresh at the moment of reading.

### 3.6 Failure modes

One reader run gives one outcome. All are data, stored as failure entries and shown by `aipex limits` as `fallbackFrom` (017 §3.1); none stops the command and none exits non-zero by itself.

| Situation | Code | Then |
|---|---|---|
| program not found or file folder missing | `SOURCE_ABSENT` | fall back; `doctor` info if the harness is detected as installed (`LIMITS_READER_ABSENT`) |
| program exits non-zero, times out, writes too much, or a file cannot be opened | `SOURCE_ERROR` | fall back |
| output is not in a known format, a field is missing or out of range | `PARSE_ERROR` | fall back; no window is invented; `doctor` warns `LIMITS_READER_FORMAT` naming the harness, the `cliVersionSeen` and the date, because the likely cause is a changed output format |
| well formed, no meter for this harness | `NO_READING` | fall back |
| account cannot be mapped | `ACCOUNT_UNMAPPED` | fall back |
| the reader needs the network by itself (`networkByCli: true`) and the person has not enabled it | not run | `NOT_CONFIGURED`; see below |

**A reader whose program contacts its provider.** AIPEx cannot stop a harness CLI from using its own network, but it can refuse to be the cause. A reader with `networkByCli: true` is shipped disabled and runs only after the person sets `limits.readers.<harness>.enabled: true` at the user layer (user only; workspace may not turn it on, 012 §1.1). `aipex limits` then says in its human output that the program may use the network. The default for every reader that works offline is on.

The reader reads no credential: the program does whatever it does with its own login, and AIPEx passes none and reads none. If a live check shows that a status program cannot work without AIPEx supplying a token, that harness stays `none`.

### 3.7 The contract test

A harness may be marked `reported` or `counted` only when all of the following hold in the same commit. Until then its row in section 7 stays `unverified`.

1. **Live check, recorded.** A person ran the command or inspected the files on a real installation, on a date, and wrote the row of section 7 (command or file patterns, parser id, `cliVersionSeen`, `networkByCli`, `verifiedAt`). A row without a date is not a check.
2. **Fixtures, recorded.** `aipex/tests/fixtures/usage/<harness>/` holds at least: `ok` (a real output with sensitive values replaced by invented ones, keeping its structure), `no-meter` (well formed, no usage), `changed` (the same output with a field renamed or a type changed), `truncated` (cut in the middle) and `empty`. A `README.md` in the folder gives the harness version and the date they were recorded. For `counted`, the fixture is a small set of files, including one whose last line is incomplete and one with a bad middle line.
3. **Shared suite.** `aipex/tests/usage-readers.test.mjs`, parameterized over the harnesses whose `usage` is not `none` (same pattern as `aipex/tests/harness-contract.test.mjs`), passes. It asserts, per harness, the rows of section 5 (X1 to X15).
4. **`validateAdapter` passes** with the fields of 3.1, and the declared `fixtures` folder exists.
5. **Review by another model**, as for any Tier 1 change (020 §3.3), who reads the raw output of the person's live check on the row; a reviewer's own re-run needs the owner's explicit yes for that run (031 P8).

Marking `usage` back to `none` is always allowed and needs none of this: a reader that breaks in the field is withdrawn by one line and the harness returns to `manual`.

## 4. Limits

- No network call of AIPEx's own, no scraping, no browser, no web page, no credential, token, cookie or key file read, directly or through a parser (017 §4; principle 1).
- A reader runs only on `aipex limits` without `--no-probe`; never from a hook, a session start or a timer.
- 5 s timeout, 1 MiB of command output, 64 MiB of files, one pass; a reader that needs more is not a reader.
- A reader never reads or writes `.aipe/` or the workspace, and writes nothing except the observation store of 017 §3.9.
- No harness-specific command, flag, file path or file format is written in any spec. The harness table (section 7) is filled from live checks; a value that was not seen on a real installation is not written.
- Readers do not fill `billing`, `capacity`, `plan`, or an account label.

## 5. Acceptance criteria

- X1. For each harness with `usage` other than `none`, the `ok` fixture produces an observation that validates against the 017 shape, with `origin: "cli"`, `confidence` `measured` (`reported`) or `derived` (`counted`), no `billing` and no `capacity` field.
- X2. A missing program gives `SOURCE_ABSENT`; the record for that account falls back to the `manual` observation when there is one, and `fallbackFrom` lists `{origin: "cli", code: "SOURCE_ABSENT"}`.
- X3. The `changed` fixture whose outer document or only candidate window is invalid gives `PARSE_ERROR`, no windows, and the previous good `cli` observation in the store is kept.
- X4. The `no-meter` fixture gives `NO_READING`; `truncated` and `empty` give `PARSE_ERROR`.
- X5. A command that exits non-zero, or runs past 5 s, gives `SOURCE_ERROR` within 5 s plus a bounded delay, and the process is killed.
- X6. The spawned process gets only the allowlisted environment; a test sets variables named like a token and a key and asserts neither reaches the program (a stub that prints its environment).
- X7. The declared `files` and `command` match none of the credential patterns (names containing `auth`, `token`, `credential`, `secret`, `cookie`, `keychain`, `password`), and every `files` pattern is under the harness's own folder in the home; a static check over the adapter table.
- X8. A source timestamp older than the TTL makes the reading stale although the command ran now; a timestamp in the future is clamped to `now`.
- X9. A `counted` reader skips an incomplete last line, fails on a bad middle line, and never opens a file older than the longest window or beyond the 64 MiB total.
- X10. A reported fixture with a recognized meter container, one valid candidate window and one invalid candidate gives the valid window and `READER_PARTIAL`; the missing window does not appear in any form. A malformed outer document, no valid candidate, or an invalid non-final counted record gives whole-read `PARSE_ERROR`.
- X11. With two declared accounts for the harness and a source that names none, the reading is `ACCOUNT_UNMAPPED` and is not used; with one account it maps.
- X12. A reader with `networkByCli: true` does not run until `limits.readers.<harness>.enabled` is set at the user layer; a workspace value is ignored with `WORKSPACE_LOOSENS`.
- X13. With every harness at `none` the whole suite and `aipex limits` behave exactly as today (compat row 9 keeps holding), and `aipex limits --no-probe` runs no reader.
- X14. A user `limits.cli.<harness>.command` replaces the shipped reader for that harness and goes through the same parser rules, environment and limits.
- X15. `validateAdapter` refuses a usage claim missing any field of 3.1, a `fixtures` folder that does not exist, or a `reader` on `usage: none`.

## 6. Test plan

| Layer | Proof |
|---|---|
| Parser units | each parser receives explicit `{ now, account, manualCaps }`, is pure and uses a fake clock; fixtures prove reported partial versus whole-read failures and counted whole-read failures (X1, X3, X4, X8, X10), with invented identities and values only |
| Runner | stub programs in a temporary `PATH` for success, failure, timeout, oversize, and an environment dump (X2, X5, X6, X12, X14); stub files for `counted` (X9) |
| Selection | `selectLimit` with a failed `cli` plus `manual` and `ledger` observations (X2, X3, X11); the fallback chain is 017's, not re-implemented |
| Static | adapter table scan for credential names, home-folder patterns, and the absence of harness commands in specs (X7); `validateAdapter` table (X15) |
| Compat | the existing `aipex/tests/harness-contract.test.mjs` row 9 and `aipex/tests/limits-*.test.mjs` unchanged while every harness is `none` (X13) |

The shared suite is added with the first reader, not before: while every harness is `none` it has nothing to run. Mutation checks, in a scratch copy: passing the full environment fails X6; defaulting a missing field fails X3 and X10; treating a bad middle line as skippable fails X9; letting a reader set `capacity` fails X1. Node 24 and 18, with the rest of `aipex/tests/`.

## 7. Open questions

The harness table. Every value is filled only from a live check on a real installation, with the date; a cell stays `unverified` until then. No command or file format appears here that this repository has not seen.

| Harness | `usage` today | Kind | Command or file patterns | Parser | `verifiedAt` | `cliVersionSeen` | `networkByCli` | Fixtures |
|---|---|---|---|---|---|---|---|---|
| `claude` | `none` | unverified | unverified | unverified | unverified | unverified | unverified | none |
| `codex` | `none` | unverified | unverified | unverified | unverified | unverified | unverified | none |
| `gemini` | `none` | unverified | unverified | unverified | unverified | unverified | unverified | none |
| `cursor` | `none` | unverified | unverified | unverified | unverified | unverified | unverified | none |
| `copilot` | `none` | unverified | unverified | unverified | unverified | unverified | unverified | none |
| `kimi` | `none` | unverified | unverified | unverified | unverified | unverified | unverified | none |
| other Tier 1 harnesses of 020 §3.1, once they have an adapter | `none` | unverified | unverified | unverified | unverified | unverified | unverified | none |

Questions:

1. **Which parser format first?** Proposed: the plan-limits JSON that `mapPlanLimits` already reads (`agentistics-core.mjs:93`) is the one shape in this repository, so a reader whose program can print it needs no new parser, only the `reported` declaration. Every other format needs its own parser and fixtures. Owner may prefer to ship no reader until one harness has been live-checked end to end.
2. **Is a reader that uses the network by itself acceptable at all?** Proposed: yes, but only after explicit per-reader consent at the user layer: `limits.readers.<harness>.enabled: true` for that reader (3.6). Workspace, session and a broad global switch cannot enable it. The alternative is to forbid it, which probably leaves `reported` empty for most harnesses and leaves `counted` and `manual`.
3. **Count from session files, or only run a status command?** Proposed: allow both, but `counted` last: it needs a manual cap (017 §3.2) and its file format changes with the harness, so its parser needs the strictest fixtures. Cheap to drop.
4. **Several accounts and a source with no identity?** Proposed: unmapped (3.4), so the person is asked (`aipex limits set`) rather than the reader picking. Alternative: map to the account the person marked as default; costs one more declared field.
5. **Should `doctor` warn on `LIMITS_READER_FORMAT`?** Proposed: yes, as a warning that names the harness and `cliVersionSeen`, because a silent fallback to `manual` is exactly the stale-signal state 017 tightens on. It also tells the maintainer a fixture is out of date.
6. **Read the same output as `aipex limits ingest`?** Proposed: yes, the reader's result goes through the same validation as `ingest --origin cli` (017 §3.10), so there is one path into the store.

## 8. Changes required elsewhere

Document half (this spec's own commit):

| File | Change |
|---|---|
| `specs/README.md` | add the row for 027 (`draft, awaiting owner approval`) |
| `specs/020-harness-contract.md` §3.2.1 | one line: the reader's shape, run rules and contract test are in [027](027-usage-readers.md) |
| `specs/017-usage-limits.md` §3.2 | one line in the `cli` rows: readers follow [027](027-usage-readers.md) |
| `specs/017-usage-limits.md` §3.1 | `READER_PARTIAL` joins the code list as a **caveat**, not a failure code: the reading is used, with the rejected windows absent |

Code half (to add to `PHASE2-CODE-CHANGES.md` as a later slice once approved; not before):

| File | Change |
|---|---|
| `aipex/scripts/lib/harness-adapters.mjs` | `validateAdapter` checks the 3.1 fields and the fixtures folder; no harness changes from `none` in this slice |
| `aipex/scripts/limits.mjs` | the probe also runs the shipped adapter reader when the user declares no command, with the allowlisted environment, size limits and the failure codes of 3.6 (`SOURCE_ABSENT` for a missing program, as `limits.mjs:186` already does) |
| new `aipex/scripts/lib/usage-readers/` | one pure parser per verified format |
| `aipex/scripts/lib/limits-i18n.mjs` | messages for `READER_PARTIAL`, `LIMITS_READER_ABSENT`, `LIMITS_READER_FORMAT` in en and pt |
| `aipex/scripts/doctor.mjs` | the two `doctor` findings of 3.6 |
| `specs/012-config-management.md` §1.1, §8 | key `limits.readers.<harness>.enabled` (user only); the two doctor rows |
| new `aipex/tests/usage-readers.test.mjs`, `aipex/tests/fixtures/usage/<harness>/` | X1 to X15, added with the first reader |
