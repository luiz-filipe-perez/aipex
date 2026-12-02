# Release gates for v0.2.0 (hidden prerelease)

Records the [022 §3.4](022-verification-release.md) criteria for AIPEx `v0.2.0`, run on 2026-11-25 on branch
`phase3/release-gates` (based on `phase3/doctor-budget`). Only what actually ran is marked `passing`
(022 §2 principle 3). Counts and file:line are listed; matched values never are.

| # | Item | Status | Command | Date | Note |
|---:|---|---|---|---|---|
| 1 | Automated suite, Node 18 and current | passing | `agentop run --rm -- node --test` and `agentop run --rm -- <node 18.20.8>/bin/node --test` | 2026-11-25 | 505 tests, 505 pass, 0 fail on Node 24.16.0 and on Node 18.20.8; after merging slice 12 (leader, same day): 514 tests, 514 pass, 0 fail on both, E2E 6/6 again |
| 2 | E2E disposable run | passing | `agentop run --rm -- node aipex/tests/e2e-disposable.mjs` (`npm run e2e`) | 2026-11-25 | install, second run byte-identical, `doctor --budget --json`, phase 1 fixture migration (twice), `--uninstall` keeping user text: 6/6; temp root only |
| 3 | Windows `win32` execution | deferred | none | 2026-11-25 | Deferred to a subsequent release (such as v0.2.1) by lead decision under owner delegation (2026-11-25): v0.2.0 was tested only on Linux (`win32` Node not reachable from WSL) and is declared not tested on Windows in `README.md` and `README.pt-BR.md`. Gate 3 now has a CI job (`windows` in `aipex-ci.yml`, informative, `continue-on-error`); the owner's approval is still required |
| 4 | Plugin manifest | passing | `claude plugin validate .` | 2026-11-25 | "Validation passed", nothing to report (icon `M14` gates nothing) |
| 5 | Hygiene and privacy | failing | see below | 2026-11-25 | `git diff --check` clean and pair-guard pass; history holds 1 local user path (specs/015, added in `e5982b4`, removed in `86b56d8`) |
| 6 | Independent QA | passing | Antigravity Gemini 4 Neon independent read-only QA of `main` at `fd8a9c8` (round C; `REPORT-QA-RELEASE-GATE6C.md`, outside the repo) | 2026-11-25 | APPROVED WITH NOTES. Round A (Codex, `d27c9ad`) blocked on a symlink followed by the migration and a stale-lock race, fixed in `ae69d42`; round B (Neon, `f5bf56d`) approved both fixes with mutations and blocked on `aipex cortex` never dispatched, fixed in `3687789`; round C (Neon, `fd8a9c8`, which also brings the approval-token hardening `c9ec8a5`) approved, the dispatch and the tokens confirmed by mutation. QA and leader each on `fd8a9c8`: Node 24 587/587, Node 18 587/587, E2E 6/6; doctor `--budget` ok, pair-guard 11/11, `claude plugin validate` passed, `git diff --check` clean. Notes (not blocking): `catalog.json` read twice between the token bind and the write (`aipex/scripts/catalog.mjs:112,128`); 012 cites `approvals.mjs` without lines; `--json` usage errors in `cortex`, `catalog`, `init`, `account` print plain text |

## Item 5 detail

| Check | Result |
|---|---|
| `git diff --check` | clean (exit 0) |
| Pair-guard: `node --test aipex/tests/pair-guard.test.mjs` | 11 tests, 11 pass |
| Tree (`git grep`), local user paths (`/home/<user>`, `C:\Users`, `/Users/`) | 2 hits, `aipex/tests/paths.test.mjs:113`, `:114`: invented `C:\Users\u` win32 fixture, not a real path |
| Tree, e-mails that are not noreply | 4 hits, `aipex/tests/fixtures/cortex/fixture.mjs:60`, `aipex/tests/onboard.test.mjs:289`, `:620`, `aipex/tests/pair-guard.test.mjs:20`: reserved test domains (`.invalid`, `.test`, `.example`) |
| Tree, credentials (key prefixes, private-key headers, `key/secret/token = <16+ chars>`) | 0 |
| `git log -p --all` (182 commits), credentials | 0 |
| `git log -p --all`, e-mails | 0 real; 1 reserved-domain hit (`aipex/tests/onboard.test.mjs:620`) |
| `git log -p --all`, local user paths | **1 real hit**: `specs/015-state-paths-migration.md`, line added by `e5982b4`, removed by `86b56d8`; absent from HEAD, still in history |
| Commit author/committer e-mails | 0 non-noreply |
| Company names, client data | checked by the leader on 2026-11-25 with a private list kept outside the repo: tree 0 real hits, `git log -p --all` 0 real hits; 1 invented persona name in tests/cortex.test.mjs matched the list and is renamed in slice 12 |

Item 5 stays `failing` until the history hit is dealt with (rewrite of the three branches that contain it, or an explicit
owner waiver) and the company-name list is run. Neither was done here: rewriting history is not this session's call.

## Decisions

- The E2E script lives in `aipex/tests/` (not `aipex/scripts/`): specs 022/020 do not name a place, and two guards scan `aipex/scripts/`
  (`aipex/tests/paths.test.mjs` P2 forbids `.aipex` literals and raw `fs` writes there; `aipex/tests/harness-contract.test.mjs`
  pins the runtime file list). It has no `.test.mjs` suffix, so `node --test` does not run it.
- The E2E uses the `codex` harness: it writes only an `AGENTS.md` block, so nothing touches `claude plugin` or the real HOME.

## Decision

v0.2.0 is not tagged yet: item 3 (`win32`) is `deferred` to a subsequent release (declared not tested on Windows in `README.md` and `README.pt-BR.md`, lead decision 2026-11-25), and item 5 (one local path in history) remains open for the owner's call (a waiver or a history rewrite). Tagging and release remain with the owner.
