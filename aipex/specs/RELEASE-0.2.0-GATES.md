# Release gates for v0.2.0 (hidden prerelease)

Records the [022 §3.4](022-verification-release.md) criteria for AIPEx `v0.2.0`, run on 2026-11-25 on branch
`phase3/release-gates` (based on `phase3/doctor-budget`). Only what actually ran is marked `passing`
(022 §2 principle 3). Counts and file:line are listed; matched values never are.

| # | Item | Status | Command | Date | Note |
|---:|---|---|---|---|---|
| 1 | Automated suite, Node 18 and current | passing | `agentop run --rm -- node --test` and `agentop run --rm -- <node 18.20.8>/bin/node --test` | 2026-11-25 | 505 tests, 505 pass, 0 fail on Node 24.16.0 and on Node 18.20.8; after merging slice 12 (leader, same day): 514 tests, 514 pass, 0 fail on both, E2E 6/6 again |
| 2 | E2E disposable run | passing | `agentop run --rm -- node tests/e2e-disposable.mjs` (`npm run e2e`) | 2026-11-25 | install, second run byte-identical, `doctor --budget --json`, phase 1 fixture migration (twice), `--uninstall` keeping user text: 6/6; temp root only |
| 3 | Windows `win32` execution | pending | none | 2026-11-25 | No Windows Node reachable from this WSL (no `node.exe`); path/EOL unit tests run on Linux only. Needs one real `win32` run before the public release |
| 4 | Plugin manifest | passing | `claude plugin validate .` | 2026-11-25 | "Validation passed", nothing to report (icon `M14` gates nothing) |
| 5 | Hygiene and privacy | failing | see below | 2026-11-25 | `git diff --check` clean and pair-guard pass; history holds 1 local user path (specs/015, added in `e5982b4`, removed in `86b56d8`) |
| 6 | Independent QA | failing | Codex independent QA of `main` at `d27c9ad`, then Antigravity Neon (read-only) round B at `f5bf56d` (`briefings` report, outside the repo) | 2026-11-25 | BLOCKED on two defects: the phase 1 migration follows a symlink below the legacy tree (`scripts/migrate.mjs:77-85`), and stale-lock recovery removes a pathname checked earlier, a check-then-delete race (`scripts/handoff.mjs:100-111`, `scripts/cortex.mjs:194-203`, `scripts/migrate.mjs:245-255`). Node 24 553/553, Node 18 553/553, E2E 6/6, doctor and `claude plugin validate` passed; the owner-pause 14 > wait 11 order was confirmed by mutation. Fixes go in their own slice, then QA again. Both defects fixed and merged in `ae69d42` (`0da8618` migration never follows a link; `eb5f6c4` + `17c4cb7` a lock is broken only when tied to the observed instance, a live holder judged by start time and boot id, 015 §4.3.1); Claude Sonnet QA (read-only) approved with notes, notes applied. Leader on `ae69d42`: Node 24 583/583, Node 18 583/583, E2E 6/6. Round B (2026-11-25, Neon, report `REPORT-QA-RELEASE-GATE6B.md` outside the repo): BLOCKED on one new defect, `install.mjs` imports `cortexCli` but `run()` never dispatches `cortex` (`aipex cortex` exits 2, unknown option); Node 24 583/583, Node 18 583/583, E2E 6/6, doctor and plugin validate passed; symlink, lock, pause and 14 > 11 approved with mutations. Fix in `phase3/cortex-dispatch`, then QA again |

## Item 5 detail

| Check | Result |
|---|---|
| `git diff --check` | clean (exit 0) |
| Pair-guard: `node --test tests/pair-guard.test.mjs` | 11 tests, 11 pass |
| Tree (`git grep`), local user paths (`/home/<user>`, `C:\Users`, `/Users/`) | 2 hits, `tests/paths.test.mjs:113`, `:114`: invented `C:\Users\u` win32 fixture, not a real path |
| Tree, e-mails that are not noreply | 4 hits, `tests/fixtures/cortex/fixture.mjs:60`, `tests/onboard.test.mjs:289`, `:620`, `tests/pair-guard.test.mjs:20`: reserved test domains (`.invalid`, `.test`, `.example`) |
| Tree, credentials (key prefixes, private-key headers, `key/secret/token = <16+ chars>`) | 0 |
| `git log -p --all` (182 commits), credentials | 0 |
| `git log -p --all`, e-mails | 0 real; 1 reserved-domain hit (`tests/onboard.test.mjs:620`) |
| `git log -p --all`, local user paths | **1 real hit**: `specs/015-state-paths-migration.md`, line added by `e5982b4`, removed by `86b56d8`; absent from HEAD, still in history |
| Commit author/committer e-mails | 0 non-noreply |
| Company names, client data | checked by the leader on 2026-11-25 with a private list kept outside the repo: tree 0 real hits, `git log -p --all` 0 real hits; 1 invented persona name in tests/cortex.test.mjs matched the list and is renamed in slice 12 |

Item 5 stays `failing` until the history hit is dealt with (rewrite of the three branches that contain it, or an explicit
owner waiver) and the company-name list is run. Neither was done here: rewriting history is not this session's call.

## Decisions

- The E2E script lives in `tests/` (not `scripts/`): specs 022/020 do not name a place, and two guards scan `scripts/`
  (`tests/paths.test.mjs` P2 forbids `.aipex` literals and raw `fs` writes there; `tests/harness-contract.test.mjs`
  pins the runtime file list). It has no `.test.mjs` suffix, so `node --test` does not run it.
- The E2E uses the `codex` harness: it writes only an `AGENTS.md` block, so nothing touches `claude plugin` or the real HOME.

## Decision

v0.2.0 is not tagged: 022 §3.4 forbids a tag until every item passes, and items 3 (win32) and 5 (one local path in history) are open. Both go to the owner: a waiver or a history rewrite for item 5, a real win32 run for item 3. Branches stay ready to merge.
