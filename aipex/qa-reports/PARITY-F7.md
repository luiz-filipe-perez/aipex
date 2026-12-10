# PARITY-F7: pre-push policy and metadata trailers

Verdict: round 3 done (the 3 MUST of QA r2 and PODE a, b, c, d, e fixed or documented; the other PODE recorded), awaiting QA by a different model. Spec: [047](../specs/047-git-integration.md) §5. Branch `w/parity-f7` on main `6489348` (F4 part 2 already in), no push.

## What shipped
- Pre-push scan of the outgoing commits (added lines only): secret rules (the `redact` table, reused, now with ids) plus deny terms. Opt-in by `pushPolicy.enabled` in `.aipex/git-policy.json`.
- Remote classification by declaration only (`public`/`private`; undeclared = unknown, treated as public). Private remotes are not scanned.
- Deny terms live in the git dir (`aipex-push-policy.json`, 0600), managed by `aipex git push terms add|clear|status`; a list in the tracked policy file blocks.
- Output: short commit, file, line, rule id, fingerprint; never the value; en/pt/es. Allowlist by path glob and by fingerprint.
- Bypass `AIPEX_GIT_PUSH_ANY=1`: one push; local record (time, remote refs, rule ids, count) in the git dir.
- Trailers (`AIPEx-Task|Harness|Model|Session`), off by default, via a new checked `commit-msg` hook; held back for public/unknown remotes unless `allowPublic`; values validated and redacted; session hashed.
- New: `scripts/lib/git-push.mjs`, `scripts/lib/git-trailer.mjs`, tests `git-policy`, `git-trailer`, `_git-world.mjs`. Changed: `git-policy.mjs`, `git.mjs`, `git-i18n.mjs`, `git-hooks.mjs` (one word: `commit-msg` is checked), `report-core.mjs` (rule ids, `RULES` exported; `redact` unchanged).

## Decisions (autonomous)
- Unknown remote is scanned (conservative) but only proven findings block; private is skipped.
- `key=value` rules ignore values shorter than 8 chars and placeholders (`<...>`, `$...`, `{...}`) to cut false positives; the `email` and `path` redaction rules are not detection rules.
- Unreadable deny-term list, a `denyTerms` key in the tracked file, and a scan that cannot read git: the first two block (policy cannot be trusted), the last warns and passes.
- Trailer remote: upstream remote, else `remote.pushDefault`, else `origin`. A clone enabled before F7 must run `enable --local` again to get the `commit-msg` hook.
- Trailer files were put in `scripts/lib/` (the plan listed `scripts/`).

## Evidence
- Mutation: making the finding carry the matched value instead of the fingerprint failed 4 tests (the "never prints the value" ones); reverted.
- Suite results below.
- Golden `tests/fixtures/harness-golden.json`: two runtime files added (`git-push.mjs`, `git-trailer.mjs`).
- Round 1 `npm test` (base `cce16a6`): 1483 tests, all pass on Node 24 and 18.

## Round 2 (QA found 6 MUST, 8 SHOULD)
Fixed, each with a test in `tests/git-policy-r2.test.mjs` (D1, D3, D4 end to end):
- D1 a file name never carries the value: same rules and terms, matched part replaced by `<rule>` (`leak-<github-token>.txt`, `<deny-term>/notes.md`).
- D2 no fingerprint for a deny-term hit; `allow.fingerprints` is never matched against one; the hint offers only the path glob, removing the term or fixing the commit.
- D3 more than 5000 outgoing commits block with their own line (en/pt/es) and the existing bypass. The cap can be lowered for tests with `AIPEX_PUSH_MAX_COMMITS`.
- D4 pre-push on a remote that is not private blocks `AIPEx-*` trailers in outgoing messages (with `pushPolicy` or `trailers` on, unless `allowPublic`), same bypass, no value printed.
- D5 `hooks status` reports a CHECKED hook missing from the record (and `unrecorded` in `--json`); with `trailers.enabled` and no `commit-msg`, the pre-commit warns in one line.
- D6 R18 is true: `-M` instead of `--no-renames` (a pure rename adds nothing), merges count only lines new against every parent; evil merge still blocks.
- P2 NFC for terms and text. P3 a scan error keeps what was proven and blocks (only a scan that proved nothing is skipped; an unreadable ref no longer hides the others). P4 `terms status` on an unreadable list says so. P8 a bad `pushPolicy`/`trailers` section is named.
Documented limits (spec 047, no code): P1 binary-file content and annotated tag messages are not scanned; P7 the remote class follows the name or `url`, not `pushurl`; P5 the session hash is unsalted, a short session id is guessable; P6 `terms add` takes the term on the command line (shell history, process list).
QA probes `p1-leaks`, `p2-flow` rerun on this branch (round 2): what still read "FAIL" in `p1` were limits (file name, commit message, binary and tag-message scanning) and probe artifacts (a regex matching the word "failed" in git's own push error, a hex-sha containing "b1"). QA r2 found that this missed D6 (a ref already on the remote) and D4 with `trailers.enabled` off: fixed in round 3.
Suite after round 2, `npm test` via `agentop run --rm`: Node 24.16.0 1516 tests, 1516 pass, 0 fail, 0 cancelled, 0 skipped; Node 18.20.8 1516 tests, 1516 pass, 0 fail, 0 cancelled, 0 skipped. Base main `6489348`; rebased onto origin/main `6489348` (4 hook fixes), no conflicts; suites rerun after the rebase.

## Round 3 (QA r2 found 3 MUST, 7 SHOULD)
Fixed, each with a test in `tests/git-policy-r3.test.mjs`:
- D6-r2 (`git-push.mjs`): a ref that already exists on the remote is judged over `local --not <remote sha> --remotes=<remote name>`, so a commit the remote has through any other ref is not blamed (R18 is now true). Tests: a feature branch that merges the public `main`, one that fast-forwards to it (both pass), and a new secret only on the feature branch (blocks, only that commit named). A push by bare url has no remote name: only `remote..local` is excluded (documented in R18).
- D4-r2 (`git.mjs`): the `AIPEx-*` search runs with `pushPolicy.enabled` OR `trailers.enabled` (unless `allowPublic`). Test: trailers committed, then turned off, push to a public remote blocks.
- DOC-r2: R20 says file names are not scanned again; R21 says a path is only masked when a finding is printed. This file: header base and counts now agree with the code (round 2 fixed P2, P3, P4, P8 in code; P1, P5, P6, P7 are documented limits).
- P-a: git's C-quoting of a path with `"` or `\` is undone (`unquotePath`), so `allow.paths` matches it and a finding prints it. P-b: the bypass record also keeps the block reason ids (`PUSH_TOO_MANY`, `PUSH_TRAILERS`), never a value. P-c: `AIPEX_PUSH_MAX_COMMITS` documented in R18 (raising it scans more, lowering it blocks sooner, nothing releases a push). P-d: only the trailer block is read (`%(trailers:only,unfold)`), key case ignored; prose `AIPEx-Task: ...` in the middle of the body passes, `aipex-task:` in the block blocks. A lone one-line paragraph is a trailer block to git, so it blocks. P-e: with only the trailer search on the cap does not apply, and the messages come from one `git log` per ref (no `git show` per commit).
- Not changed, recorded: P-f (this file, fixed above); P-g (`PUSH_ALLOW_TERM` hint says `terms clear`, which wipes the whole list; a `terms remove` is a later feature); a copy (not rename) of a public file is blamed, conservative on purpose.
QA probes rerun on this branch (`r2-probe`, `p1-leaks`, `p2-flow`, `r2-extra`), via `agentop run --rm`: `r2-probe` 33 PASS and 0 FAIL, including D6 merge and fast-forward into an existing `feat`, D4 with `trailers.enabled` false, and the C-quote case; `p2-flow` 25 PASS, 0 FAIL; `r2-extra` ok. `p1-leaks` 21 PASS and 6 FAIL, all documented limits or probe artifacts: file name, commit message, binary and tag message not scanned, the "paren term" and "several refs" regexes matching git's own "failed" word and a hex sha containing `b1` (the remote has no `b1`/`b2` ref and the push exits 1).
Suite after round 3, `npm test` via `agentop run --rm`: Node 24.16.0 1523 tests, 1523 pass, 0 fail, 0 cancelled, 0 skipped; Node 18.20.8 1523 tests, 1523 pass, 0 fail, 0 cancelled, 0 skipped. origin/main is still `6489348` (the branch base), so no rebase was needed. Nothing outside `aipex/` changed; `catalog.json` untouched.
