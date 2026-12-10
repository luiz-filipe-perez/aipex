# PARITY-F7: pre-push policy and metadata trailers

Verdict: implemented, awaiting QA by a different model. Spec: [047](../specs/047-git-integration.md) §5. Branch `w/parity-f7` from main `cce16a6` (F6 round 4), no push.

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
- Full `npm test` via `agentop run --rm` (nice, taskset 0-2): Node 24.16.0 1483 tests, 1483 pass, 0 fail, 0 cancelled, 0 skipped; Node 18.20.8 1483 pass, 0 fail, 0 cancelled, 0 skipped.
