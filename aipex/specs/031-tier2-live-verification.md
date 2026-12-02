# Spec 031: live verification of the level 2 harnesses (Cursor, Copilot, Kimi)

Status: (Cursor, Copilot, Kimi: alpha, owner cannot test them, 2026-12-02) partial (adapters at `usage: none`, gate test and matrix implemented; live meters not run, they need the owner's accounts; audited 2026-12-02). Scope: how Cursor, Copilot and Kimi go from `usage: none` to `reported` or `counted` with a real meter, which contract tests prove it, the verification matrix, and what only the owner's real accounts and tools can supply. Amends [020](020-harness-contract.md) §3.1, §3.2.1, §4 and its out-of-scope note (the "live verification of Tier 2 fields" line) and fills the harness table of [027](027-usage-readers.md) §7, and amends its §3.7 items 3 and 5. No code in this spec and no harness-specific command, flag or file path: those are written only after a live check (027 §4). Paths below are the current ones; the fork rewrite adds the `aipex/` prefix ([029](029-fork-of-aipe.md) §12 item 5).
Related: [017](017-usage-limits.md) §3.2 (`cli` origin), [027](027-usage-readers.md) §3.1, §3.7, §5 (X1 to X15), [022](022-verification-release.md) (matrix), [ROADMAP.md](ROADMAP.md) §1.2 (this spec; it was a §2 row before it had a spec).

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [What needs the owner's real accounts or tools](#7-what-needs-the-owners-real-accounts-or-tools)
8. [Open questions](#8-open-questions)
9. [Changes required elsewhere](#9-changes-required-elsewhere)

## 1. Problem

The ROADMAP (§2, before this spec existed) called this item "out of scope until Tier 1 contract tests passed (they do)". Three facts frame it:

- `ADAPTERS` has only `claude`, `codex` and `gemini`, all `usage: 'none'`, `reader: null` (`aipex/scripts/lib/harness-adapters.mjs:11-31`). Cursor, Copilot and Kimi have **no adapter record at all**, so there is nothing to flip from `none`; the first step is creating the record.
- 020 §3.1 lists Cursor and Copilot as Tier 1 *targets* ("immediate Phase 2 adapters") and Kimi as Tier 2, while the ROADMAP groups all three as Tier 2. This spec treats all three as **not yet shipped**: the matrix columns for them in 020 §3.1 are documentation, not verified fields (020 §4 bars shipping unverified fields in an enabled adapter).
- 020 §3.1 also names `antigravity` and `opencode` as Tier 1 targets, and they have no adapter record either (`harness-adapters.mjs:11-31`). **Scope decision:** this spec covers Cursor, Copilot and Kimi only, because those are the three the ROADMAP row names. Antigravity and OpenCode are not in limbo: they stay "target, no adapter" in 020 §3.1 and need their own slice (open question 7); the tier rewording of question 1 applies to them the same way.
- The reader contract (027) is finished and every cell of its §7 table is `unverified`. No harness has passed the live check of 027 §3.7 item 1, so no reader has ever run. This spec does not change that contract; it applies it to three harnesses and says who does what.

## 2. Principles

1. **027 is the law.** Local only, strict parse, never guess, fall back on failure, no credential read (027 §2). Nothing here loosens it.
2. **Adapter first, usage second.** A harness gets an adapter at `usage: none` in one slice (install, launch template, `detect`, contract suite rows), and a reader in a later, separate slice. A failed live check never blocks the first slice.
3. **A live check is a person on a real installation**, dated, recorded in the 027 §7 row. An agent may prepare the fixtures folder and the parser but cannot sign the row.
4. **No reader is the default answer.** If the harness has no local, offline, credential-free meter, it stays `none` and its limits come from `manual` (017). That is a valid, recorded outcome ("verified: no usable meter"), not a failure of this spec.
5. **No spec names a harness command.** The matrix below holds questions and results; values appear only after the check, with a date (027 §4).

## 3. Contract

### 3.1 Promotion path per harness

Each harness moves through the same four states; only the last two touch `usage`.

| State | Meaning | Gate |
|---|---|---|
| `absent` | no adapter record (today, all three) | none |
| `adapter` | record exists with `usage: none`, `reader: null`; install, `detect`, launch template and role files pass the existing contract suite (020 §3.3) | 020 §3.3 rows 1 to 5 and `catalog.test.mjs` equality; fields only from the live doc or binary (020 §4) |
| `probed` | a live check was done and recorded in 027 §7, with either a meter found (kind, parser id) or "no usable meter" | person's dated check on a real installation (027 §3.7 item 1) |
| `reader` | `usage` is `reported` or `counted`, fixtures recorded, shared reader suite passes | all five items of 027 §3.7 in one commit |

`probed` with "no usable meter" ends the path: the harness stays `adapter`, `usage: none`, and the row says so with the date and `cliVersionSeen`.

### 3.2 What the live check must establish (questions, not answers)

For each harness the person answers, in the 027 §7 row, for the real installed version:

1. Does the harness expose a **meter** at all (a percent or remaining count, or per-session token records), or only a dashboard on the web? A web-only meter means `none` (027 §2 principle 1: no scraping, no browser).
2. Is it reachable **offline and without AIPEx supplying a credential** (`networkByCli` true or false, 027 §3.6)? A reader that needs AIPEx to pass a token stays `none` (027 §3.6).
3. For a status program: what is the output shape (structured or text), is it stable across two runs, does it state an identity, a reset time, an update time? These decide `windows[]`, `accountRef` and `observedAt` (027 §3.3 to §3.5).
4. For session files: are they under the harness's own home folder, are they append-only, does the last line get written live (027 §3.3 rule 6), do they record tokens per turn or only text, and does the harness itself state a cap? Without a manual cap the result is `derived` with `NO_CAP` (027 §3.4).
5. Does the meter distinguish **plan allowance from per-request billing**? If it reports only spend, it is not a usage window and is not recorded as one (017 principle 5; readers never set `billing` or `capacity`).
6. What does it say with **two accounts** or none logged in (027 §3.4, X11)?

### 3.3 Verification matrix

One row per harness and per proof. `owner` marks items needing the owner's real account or tool (section 7); the rest an agent can do from this repository. Every cell starts `unverified`.

| Proof | Cursor | Copilot | Kimi | Who |
|---|---|---|---|---|
| P1 adapter record: install, `detect`, launch template match the live doc or binary | unverified | unverified | unverified | agent from docs, then owner confirms on a real install |
| P2 contract suite rows 1 to 5 of 020 §3.3 include the harness | unverified | unverified | unverified | agent |
| P3 meter exists (3.2 q1) | unverified | unverified | unverified | owner |
| P4 offline and credential-free (3.2 q2) | unverified | unverified | unverified | owner |
| P5 output shape and stability (3.2 q3, q4) | unverified | unverified | unverified | owner records, agent writes parser |
| P6 fixtures `ok`, `no-meter`, `changed`, `truncated`, `empty` (027 §3.7 item 2) | unverified | unverified | unverified | owner records `ok`, agent derives the rest and anonymizes |
| P7 shared reader suite X1 to X15 passes for the harness | unverified | unverified | unverified | agent |
| P8 second-model review of the live check (027 §3.7 item 5): the owner runs the command and the reviewer reads the raw output; a reviewer's own re-run needs the owner's explicit yes for that run | unverified | unverified | unverified | owner runs, reviewer reads |
| P9 `aipex limits` end to end shows `origin: cli`, `measured` or `derived`, right account, right reset | unverified | unverified | unverified | owner |
| P10 withdrawal: setting `usage` back to `none` returns the harness to `manual` with the suite green | unverified | unverified | unverified | agent |

A harness is "done" when P1, P2 and P10 hold (adapter), and "reader" only when P1 to P10 hold (027 §3.7).

### 3.4 Contract tests (additions to 020 §3.3 and 027 §6)

1. **Adapter rows.** The three harnesses join the table that `aipex/tests/harness-contract.test.mjs` iterates, so install idempotency, marker-only uninstall, clone-path isolation, hook/fallback parity and degradation (020 §3.3 items 1 to 5) run on them. The catalog rung of each carries `model: null` (020 §3.2) until the live check shows a model argument, and the adapter's `launch.model` (the argument template, which lives in `harness-adapters.mjs`, not in the catalog) is absent until then. A rung with `model: null` is skipped by the router (`aipex/scripts/lib/route-core.mjs:401-403`); `CATALOG_GAP` (exit 13) appears only when no enabled harness has a usable rung of the class, which the degradation test already asserts.
2. **Tier 2 gate test.** A static test asserts that no adapter with `usage` other than `none` lacks a 027 §7 row with a date, and that no `none` adapter carries a `reader`. (`validateAdapter` already enforces the second half, `harness-adapters.mjs:51-52` requiring `reader.verifiedAt`; the new half is "the 027 §7 row exists and is dated", which ties the doc to the code.)
3. **Reader suite.** `aipex/tests/usage-readers.test.mjs` (027 §6, added with the first reader) is parameterized over the harnesses with `usage` not `none`. Adding Cursor, Copilot or Kimi adds one parameter each plus its `aipex/tests/fixtures/usage/<harness>/`.
4. **Fixture hygiene.** A test scans every fixture for invented-only identities: no email-shaped string, no token-shaped string, no absolute home path (extends 020 §3.3 item 3). Fixtures hold structure from a real output with every sensitive value replaced.
5. **Shared suite range.** 027 §3.7 item 3 says the shared suite asserts X1 to X12; this spec parameterizes X1 to X15 (X13 is the global none-behavior check, X15 the fixtures folder). Aligned in the 2026-12-02 coherence pass (027 now says X1 to X15). Original text: align by amending 027 §3.7 item 3 to X1 to X15 (listed in section 9), not by narrowing this spec.
6. **Drift check.** Each fixture folder's `README.md` carries the `cliVersionSeen` and date. `aipex doctor` already warns `LIMITS_READER_FORMAT` when a recorded reader's parse fails (027 §3.6); no new check is added.

### 3.5 Order

Adapters first, together or one by one (no ordering between them); readers in the order the owner's tools allow. The first reader that passes P1 to P10 also unblocks 027's shared suite and 027 §7 question 1, and is the end-to-end proof the ROADMAP §3 item 5 waits on.

## 4. Limits

- No change to 027's limits: 5 s, 1 MiB, 64 MiB, no network of AIPEx's own, no credential, no browser, no scraping.
- No adapter field is written that was not seen in the live doc or on a real installation (020 §4).
- An agent never logs in, starts a paid session, or runs a harness against the owner's account to "probe". Probing is the owner's act (section 7). This includes the second-model reviewer of P8: it reads the output the owner produced, and runs a command itself only when the owner explicitly authorizes that run. 027 §3.7 item 5 is amended to say so (section 9).
- Fixtures contain no real identity, token, path under a real home, or account label.
- AIPe-owned files are untouched; all adapter and fixture files are AIPEx-owned, so they do not conflict with the fork's sync ([029](029-fork-of-aipe.md) §5).

## 5. Acceptance criteria

- V1. After the adapter slice, `ADAPTERS` has `cursor`, `copilot` and `kimi` at `usage: none`, `reader: null`, and `aipex/tests/harness-contract.test.mjs` and `aipex/tests/catalog.test.mjs` pass with them.
- V2. With only one of the three enabled (or the harness forced), a route with no verified model argument exits 13 `CATALOG_GAP` and writes no decision line. With another harness (claude, codex) enabled and a usable rung of the class, the `model: null` rung is skipped, never chosen, and the route goes elsewhere. Both cases are tested.
- V3. No harness is `reported` or `counted` without a dated 027 §7 row, fixtures and the shared reader suite (027 §3.7).
- V4. A harness verified as "no usable meter" is recorded with date and version, stays `none`, and `aipex limits` keeps using `manual` for it.
- V5. Withdrawing a reader (`usage` back to `none`) leaves every test green and changes no other harness.
- V6. The matrix in 3.3 has no cell that says verified without a date and a named installation version.
- V7. With all three at `none`, behavior is identical to today (027 X13, compat row 9).
- V8. No spec, test name or adapter comment contains a **usage-reader** command, flag or file path for a harness before its live check (027 §4 is about the reader). Adapter install, role and rules paths that 020 §3.1 already lists (Cursor `.cursor/rules/*.mdc`, Copilot `.github/agents/*.agent.md`, Kimi `~/.kimi/config.toml`) are not covered by it. Testable as a scan: `harness-adapters.mjs` holds no `reader` command or `files` value for a harness without a dated 027 §7 row, and no test name contains a reader command.

## 6. Test plan

| Layer | Proof |
|---|---|
| Adapter | the three records join the 020 §3.3 suite; catalog equality; `--harness auto` detection per `detect` (V1, V2) |
| Static | gate test of 3.4 item 2; credential-pattern scan of any declared `command` or `files` (027 X7); fixture hygiene scan (V3, V8) |
| Reader | shared suite parameterized per harness once a reader exists (027 X1 to X15) |
| Mutation (scratch copy) | mark a harness `reported` with no row: gate test fails; leave a real-looking email in a fixture: hygiene scan fails; drop the fixtures folder: `validateAdapter` fails (027 X15) |
| Live | P3 to P6, P8, P9 by the owner, dated, recorded in 027 §7; not automatable |
| Compat | everything at `none`: existing `aipex/tests/limits-*.test.mjs` unchanged (V7) |

Node 24 and 18, with the rest of `aipex/tests/`.

## 7. What needs the owner's real accounts or tools

Listed, not executed. Nothing here is run by an agent.

| Item | Why only the owner can do it | For |
|---|---|---|
| Install each harness CLI or app on a machine the owner controls and log in | the meter exists only for a real, logged-in account; an agent must not log in to the owner's accounts | all |
| Confirm which Cursor, Copilot and Kimi plans the owner actually has | the meter and its units differ by plan; a free or enterprise plan may show none | all |
| Run the candidate status program or inspect the session folder once, offline, and record the output (P3 to P5) | needs the real account state and version; the output is the source of the `ok` fixture | all |
| Check the same output with the network disabled (P4) | decides `networkByCli` | all |
| Provide a second account, or confirm none exists, to test the multi-account rule (X11, P9) | needs a second real login | all, if the owner has one |
| Decide whether a reader that uses the harness's own network is acceptable for each (027 §7 q2 consent) | policy and cost call; cannot be proven by a stub | any harness that needs it |
| Run the live check again in front of the reviewer, or paste its raw output for the reviewer to read (P8); a reviewer never runs it unprompted (section 4) | the reviewer is an agent and must not run a harness against the owner's account | all |
| Confirm that no corporate or work account is used for any of this | the owner keeps work and personal accounts apart; checks use the personal ones only | all |
| For Copilot: confirm whether its usage is exposed by a local CLI at all, or only by GitHub's web account page | web-only means `none` | Copilot |
| For Cursor: confirm whether usage is local or only on its dashboard | web-only means `none` | Cursor |
| For Kimi: confirm whether the CLI prints quota or only keeps session logs | decides `reported` against `counted` | Kimi |

Result expected from the owner per harness: one of `reported`, `counted`, `no usable meter`, each with date and version. A "no usable meter" is a complete answer.

## 8. Open questions

1. **Is Cursor and Copilot Tier 1 or Tier 2?** 020 §3.1 says Tier 1 target; the ROADMAP says Tier 2. *Proposed answer (decided by author; owner may override):* treat all three as the same group for this spec and fix the wording in 020 §3.1 to "target adapters, unverified" for Cursor and Copilot, so the tier names stop meaning two things.
2. **Adapter and reader together or apart?** *Proposed:* apart (principle 2), so installing the harness's role and instruction files never waits on a meter that may not exist.
3. **One harness first, or all three?** *Proposed:* the one whose meter the owner can check soonest, to prove 027 end to end once; the others follow independently.
4. **Is a `none` result with a recorded date enough to close a harness?** *Proposed:* yes (principle 4); re-check only when the owner reports a new CLI version with a meter.
5. **Who pays the cost of probing?** Probing may use a few tokens of the owner's allowance. *Proposed:* one minimal read-only command per harness, owner-run; no loop, no benchmark.
6. **Should a `counted` reader require a manual cap before it may ship?** *Proposed:* no; `NO_CAP` is a known state (027 §3.4, line 84), so the reader ships and `usedPct` stays `null` until the person sets a cap.
7. **Antigravity and OpenCode.** 020 §3.1 lists them as Tier 1 targets with no adapter record. *Proposed (decided by author; owner may override):* a separate slice after this one with the same four states of 3.1; nothing here blocks it.

## 9. Changes required elsewhere

Document half (this spec's commit):

| File | Change |
|---|---|
| `specs/README.md` | add the row for 031 (`draft, awaiting owner approval`) |

Document half (once approved):

| File | Change |
|---|---|
| `specs/020-harness-contract.md` §3.1, §3.2.1, out-of-scope note | Cursor and Copilot wording per question 1; one line pointing to 031 for Tier 2 live verification |
| `specs/027-usage-readers.md` §7, §3.7 | add `cursor`, `copilot`, `kimi` rows, all `unverified`; §3.7 item 3 "X1 to X12" becomes "X1 to X15"; §3.7 item 5 says the reviewer reads the owner's raw output instead of re-running the check (P8) |
| `specs/ROADMAP.md` §2 | move the "Tier 2 harness live verification" row to §1 with this spec |

Code half (a later slice, after approval):

| File | Change |
|---|---|
| `aipex/scripts/lib/harness-adapters.mjs` | `cursor`, `copilot`, `kimi` records at `usage: none`, only with fields from a live doc or binary |
| `aipex/scripts/data/catalog.json` | rungs for the three with `model: null` until verified |
| `aipex/tests/harness-contract.test.mjs` | the three join the parameterized suite; gate test of 3.4 item 2; fixture hygiene scan |
| `aipex/tests/fixtures/usage/<harness>/` | created only per harness, only after its live check |

*Out of scope:* marketplace packaging for Cursor, Copilot and Gemini extensions (spec [032](032-marketplace-packaging.md); [ROADMAP](ROADMAP.md) §1.2), and any reader for Windsurf, Aider or Zed.
