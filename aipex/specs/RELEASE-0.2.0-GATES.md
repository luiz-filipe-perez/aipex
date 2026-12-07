# Release gates for v0.2.0 (hidden prerelease)

Re-recorded on 2026-12-02 on branch `w/last-items` (HEAD before this commit: `5a4e321`), replacing the 2026-11-25 record (which
ran on the pre-fork repository). Only what ran is marked `passing` (022 §2 principle 3); nothing here depends on the owner's
decision except where a row says so. The automatic gates are one command:
`agentop run --rm -- node aipex/scripts/release-check.mjs` (add `--suite` to run G1). It never tags, releases or publishes.

| # | Item | Status | Command | Date | Note |
|---:|---|---|---|---|---|
| 1 | Automated suite, Node 18 and current | passing | `agentop run --rm -- npm test` in `aipex/` (Node 24.16.0) and the same with Node 18.20.8 first on `PATH` | 2026-12-02 | 1024 tests, 1024 pass, 0 fail on Node 24.16.0; exit 0 on Node 18.20.8 |
| 2 | E2E disposable run | passing | `release-check` G2 (`aipex/tests/e2e-disposable.mjs`) | 2026-12-02 | PASS in the release-check run |
| 3 | Windows `win32` execution | owner | CI job `windows` in `.github/workflows/aipex-ci.yml` (informative, `continue-on-error`) | 2026-12-02 | Not run here (no win32 Node from WSL). The job gives a signal only; the README declares v0.2.0 not tested on Windows. Whether that is enough, or whether a real run is required, is the owner's call |
| 4 | Plugin manifest | not re-run | `claude plugin validate .` | 2026-12-02 | `release-check` G4 was SKIPPED here (`claude` not on the sandbox `PATH`). The 2026-11-25 record (passing) is the last real result; re-run it where `claude` exists |
| 5 | Hygiene and privacy | passing (current tree and fork history); company names not re-run | `release-check` G5a to G5e, plus the history scan below | 2026-12-02 | G5a contract, G5b fork sync, G5c golden install, G5d `git diff --check`, G5e tracked-file privacy: PASS. G5f (versions agree) is WARN: README names v0.2.0, `package.json` says 0.1.0, which belongs to the version and tag step, not done here. The history scan is below |
| 6 | Independent QA and owner approval | owner | none | 2026-12-02 | `release-check` G6 stays OWNER. Independent QA of the later work exists in `qa-reports/` (outside the repo); the approval and the tag name are the owner's |

## Item 5 detail: history of the fork

The fork's history holds 50 commits (`git log --all`); the 2026-11-25 hit (a local path added by `e5982b4`, removed by `86b56d8`) is
not in it, because the fork import (029 §12.2) started a new history. Counts only; matched values are never listed.

| Check | Result |
|---|---|
| `git log -p --all`, added lines with a local user path (`/home/<user>/`, `C:\Users\<name>`, `/Users/<name>/`) | 0 |
| `git log -p --all`, added lines with credential shapes (key prefixes, private-key headers) | 0 |
| Commit author and committer e-mails | 1 distinct, a `noreply` address |
| Tree, reserved-domain e-mails and the invented `C:\Users\u` fixture | known test fixtures, as in the 2026-11-25 record |
| Company names and client data | **not re-run**: the private list is kept outside the repo and the owner decides when it is run |

## Decision

`v0.2.0` was not tagged when this was recorded; the tag `aipex-v0.2.0` exists since (pre-release, "tested on Linux only"; noted 2026-12-07). What remains is not automatic: G3 (Windows: the CI job is informative only), G4 (re-run where `claude`
exists), G5f (version and tag text) and the company-name list, and G6 (independent QA and approval). Tagging and release stay with the owner.
