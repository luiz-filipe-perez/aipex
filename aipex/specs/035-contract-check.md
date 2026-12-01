# 035: contract check against the AIPe tree

Status: implemented (`scripts/contract-check.mjs`, `tests/contract.test.mjs`). Related: [029](029-fork-of-aipe.md) §3.2, §5.4, §5.6 item 3, §10 A6, [015](015-state-paths-migration.md) §3.3, [026](026-sync-upstream.md), [036](036-first-sync.md). Paths are relative to `aipex/` unless they start with `/` (the repository root, which holds the AIPe tree).

## 1. Problem

The fork keeps AIPe at the root, unchanged, and AIPEx under `aipex/`. A merge from an AIPe tag can be clean for Git and still break AIPEx: AIPe renames the `aipe` binary, drops a hook, or adds a skill folder named like an AIPEx skill. Today `UPSTREAM.md` says "contract check not yet automated" and 029 §5.6 item 3 is only a sentence. Without a test, a sync PR proves nothing about these assumptions (029 R1).

## 2. What AIPEx reads from AIPe

Only these facts. Each row is an assumption AIPEx code or docs depend on; the check asserts it against the tree at `/` (or a tree given by `AIPE_TREE`).

| # | Fact | Source in the AIPe tree | AIPEx dependency |
|---|---|---|---|
| C1 | No AIPEx skill folder name (`aipex/skills/*`) equals an AIPe skill folder name (`/skills/*`) | directory listing | 029 §3.2; coexistence (029 §6) |
| C2 | The plugin name is `aipe` and differs from AIPEx's plugin name | `/.claude-plugin/plugin.json` `name` | 029 §6, marketplace entry |
| C3 | The binary `bin/aipe` exists | `/bin/aipe` | installer and docs name it; 029 §5.4 |
| C4 | Hooks `session-start` and `session-end` exist and `/hooks/hooks.json` registers them under `SessionStart` and `SessionEnd` | `/hooks/` | AIPEx adds a hook next to them, never replaces (029 §6 item 4, 007) |
| C5 | The `.aipe/` files AIPEx reads keep their names: `brain.yaml`, `personas.yaml`, `personas/`, `model-policy.yaml`, `execution-policy.yaml` | `/skills/make-workspace/` and `/src/` (templates or schema that create them) are searched for each name | 015 §3.3, 005, 026 |
| C6 | Licence and notice files exist: `/LICENSE` present, `aipex/LICENSE` present, `/NOTICE` present, and `NOTICE` and `aipex/LICENSE` name both copyright holders (holders are data in `contract.json`) | file existence and content | 029 A7 |
| C7 | The only upstream files that differ from the synced tag are the 029 §3.3 edits listed in `UPSTREAM.md` | `git diff <last-synced-tag> -- . ':!aipex' ':!NOTICE' ':!UPSTREAM.md' ':!.github/README.md' ':!.github/workflows/aipex-*'` | 029 A2 |

C5 is a search for a name in text, not a schema parse: AIPEx never parses AIPe's templates. If AIPe stops mentioning a file name, the check fails and a human decides whether AIPEx's reader should change.

## 3. Rules

- **R1 One script, one test.** `scripts/contract-check.mjs` exports `checkContract(treeRoot, opts)` returning `{ ok, failures: [{id, fact, expected, found, aipexSide}] }` and has a thin CLI (`node scripts/contract-check.mjs [--tree <dir>] [--tag <tag>] [--json]`); `tests/contract.test.mjs` runs it. The result uses the Spec 012 envelope with `--json`. No dependency, Node built-ins only, like the rest of the package.
- **R2 Read only.** The check opens files under the tree for reading; it writes nothing. It does not run `git` for C1 to C6. `--tag` is the C7 base: `UPSTREAM.md`'s last synced tag in `npm test`, the **new** tag (after the merge) in the 036 sync PR. C7 is the only git use and is skipped (reported as `skipped`, not `ok`) when no tag is given or the repository has no history.
- **R3 The expected list is data.** The facts of section 2 live in one table in `scripts/data/contract.json` (names only: skill folders of AIPEx are read from `aipex/skills/`, never copied). Adding a dependency to AIPEx means adding a row and a spec line here. No AIPe skill name is hard-coded in the script (029 §3.2: the test lists AIPe's folders at the synced commit).
- **R4 A failure names both sides.** Each failure says which AIPe change broke which AIPEx assumption, for example `C1: AIPe skill folder "dispatch" collides with aipex/skills/dispatch`. The text is for a PR reviewer; English only, like the other scripts' machine messages.
- **R5 Exit codes.** 0 all facts hold (skips allowed), 4 at least one fact failed, 3 the tree is unreadable (no `/skills`, no `plugin.json`), 2 usage error. Same numbers as the Spec 012 envelope where they exist.
- **R6 Where it runs.** In `npm test` (so `aipex-ci.yml` runs it, Node 18 and current) against the real tree at `/`, and again in the sync PR flow of 036 with `--tag <new-tag>`. It runs on the merged result, never on a bare `upstream` checkout, so a collision with AIPEx files is visible.
- **R7 Not a gate for AIPe's own tests.** AIPe's `ci.yml` (bun) is untouched. The contract check is AIPEx's gate only (029 §5.6 item 2 and 3).

## 4. Tests

Acceptance criterion A6 of 029 made concrete. Fixtures are built in a temp folder by the test, from a minimal fake tree (`/skills/<names>`, `/.claude-plugin/plugin.json`, `/bin/aipe`, `/hooks/*`, a file mentioning each `.aipe/` name); no network, no real HOME.

| # | Test |
|---|---|
| T1 | The real tree at `/` passes (C1 to C6). Prerequisite: the root `/NOTICE` (029 §3, new file) is created before this test lands, or T1 is red from day one. This is also the "passes at the synced commit" half of A6. |
| T2 | **A6** A synthetic upstream that adds a skill folder named `dispatch` fails C1 and the message names `dispatch`. |
| T3 | Plugin renamed to `aipex` fails C2. |
| T4 | Missing `bin/aipe` fails C3; a renamed hook file fails C4; a `hooks.json` without `SessionEnd` fails C4. |
| T5 | A tree where `personas.yaml` is no longer mentioned anywhere fails C5 and names `personas.yaml`. |
| T6 | Several failures in one tree are all reported (no stop at the first). |
| T7 | C7 with a throwaway git repo: an edit to an upstream file not listed in `UPSTREAM.md` fails; the listed three (`release.yml`, `dependabot.yml`, `bunfig.toml`) pass; with no tag it is `skipped`. |
| T8 | Unreadable tree exits 3; `--json` prints one envelope; nothing is written (the test snapshots the tree before and after). |
| T9 | `contract.json` and the table in section 2 list the same ids (a test reads this spec's table, so the two cannot drift). |

## 5. What it does not cover

- AIPe behavior. A skill with the same name and a changed meaning, or a changed hook payload, passes this check; only AIPe's own tests and a human reading `CHANGELOG.md` catch it.
- Running AIPe's gate (`bun test`, typecheck, build). That is 029 §5.6 item 1 and stays in AIPe's `ci.yml`.
- Installing AIPEx beside AIPe (029 A8, §6.3). A separate test.
- A `dev` branch or an untagged commit as target: the check works on any tree, but the flow of 036 syncs tags only.
- Windows paths (the `win32` gate is deferred, [RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md)).

## 6. Decisions (formerly open questions)

1. **C5 depth.** Name search in text, as proposed.
2. **C7 baseline.** The tag and the list of allowed edits are both parsed from `UPSTREAM.md` (tag cell, backticked files in the edits table); no copy in `contract.json`. A tag that does not exist locally fails C7, except in a shallow or history-less clone, where C7 is `skipped` (CI `checkout` fetches no tags). The CLI only uses `--tag`; `tests/contract.test.mjs` T1 passes the tag from `UPSTREAM.md`.
3. **Unknown new AIPe skills.** Only a collision fails; no `info` list (without a baseline there is no "new" to show).
4. **Growth of the list.** As proposed: a spec that makes AIPEx read a new AIPe path adds a row here and in `contract.json` in the same change (T9 keeps the ids in step).
5. **`aipex-ci.yml`** checks out with `fetch-depth: 0` and fetches the synced tag from `blpsoares/aipe` (read from `UPSTREAM.md`), so C7 runs in CI; T1 fails in CI (`CI` set) if C7 was skipped and prints a diagnostic locally. The 036 sync flow rewrites `UPSTREAM.md` before gate 2, so `npm test` already uses the new tag, and runs `node scripts/contract-check.mjs --tag <new-tag>` as the evidence line.
6. **T1 prerequisite.** Root `NOTICE` created (copy of `aipex/NOTICE`; 029 §3 lists it as a new root file).
