# PARITY-F8: packaging, release gate and live proof

Specs amended: [022](../specs/022-verification-release.md) §3.5, [032](../specs/032-marketplace-packaging.md) §3.9, [044](../specs/044-safe-updates.md) §5a. Branch `w/parity-f8`, no push, no tag, no version change.

## What shipped

- **Release gate G5h** (`scripts/release-check.mjs`, pure logic in `scripts/lib/parity-gate.mjs`): a native capability declared supported (a `preToolHook` or `sessionStart` flag that is not the boolean `false`, or any native entry) with no sound proof recorded on the CLI version of the harness record fails the release (exit 4). "Version observed" means the version recorded in the proof: the gate runs no CLI. The message is in en/pt/es, names the harness, the capability and the missing field, and carries no path. It reuses the F4 rule (a true flag needs a native schema proof AND a real fired-hook record with evidence `live`) and adds two checks: the proof's `cliVersion` must equal the harness row's, and its fixture must be a sound file of that harness (rules in 022 §3.5).
- **Packaging.** Gemini already had `--check` and `--smoke`; a test now runs them together. New Codex channel `aipex package codex`, **off by default** (`--feature-codex` or `AIPEX_FEATURE_CODEX_PACKAGE=1`; off: exit 2 with the way to turn it on, and `all` leaves it out). On: builds `dist/codex/` (`.codex-plugin/plugin.json`, `AGENTS.md`, filtered agents, skills, method, schemas, scripts, bin), same checks as the other channels, reproducible, no private path. Its smoke is `skipped` (the offline `codex plugin` install is not verified), never `passed`.
- **Install, reinstall, uninstall** of claude, codex and gemini through the real `install.mjs` in a throwaway HOME and workspace (`tests/package.test.mjs`): reinstall keeps every byte, uninstall gives the original bytes back (a user file beside them untouched). Claude's install writes only the state folder plus plugin commands, so the test checks that nothing outside `.aipex/` changes.
- **Live proof** `tests/live-harness.test.mjs`, run by `npm run test:live` (`tests/live-harness-run.mjs` sets `AIPEX_LIVE_HARNESS=1`). Without the variable the file registers no test: `npm test` keeps 0 skipped. With it, in a throwaway HOME and CODEX_HOME with a closed proxy (no login, no model request): the CLI version equals the recorded one (so a CLI update fails loudly instead of leaving a stale promise), `codex plugin list` and `codex mcp list` load, the packaged Gemini extension validates and installs. Codex's launcher on this machine finds the binary through `$HOME`, so the test accepts `AIPEX_LIVE_CODEX_BIN`; a CLI that cannot start in a throwaway HOME is skipped, with the reason, only in live mode.
- **CHANGELOG** `[Unreleased]`: adopt, parity F1 to F8 and the cleanup. Version stays 0.3.0.

## Mutation (shown, then undone)

Real tree, `preToolHook: false` -> `true` on `codex` in `scripts/lib/harness-adapters.mjs`:

```
FAIL    G5h  native capabilities have a recorded proof (parity, 046) (codex: native capability "preToolHook" is declared supported but no real fired-hook record "hooks.fire.preTool" (evidence live) exists.)
not ready: 2 gate(s) failed        # G5h and G5c (the golden install output also changes), exit 4
```

Reverted with `git checkout`; G5h passes again. The same mutation is a test (`parity gate MUTATION`), with the pt and es texts.

## Golden (`tests/fixtures/harness-golden.json`): decision

The plan's mismatch was a test that depended on the checkout: with `aipex-v0.3.0` on HEAD the installer printed the tagged marketplace command, the golden pinned the untagged one. It was **corrected in its own change in F1** (the test's `git` answers "no tag" to `tag --points-at`; PARITY-F1 has the cause and the reproduction). F8 re-checked it on a local clone with the tag on HEAD: `harness-contract.test.mjs` 46 of 46 pass. So it is not a baseline exception. The only golden change in F8 is one added runtime line (`scripts/lib/parity-gate.mjs`), regenerated with `AIPEX_UPDATE_GOLDEN=1` through the test.

## Live run on this machine (not part of `npm test`)

`npm run test:live` with Codex 0.155.0-alpha.16.3 and Gemini 0.65.0 (the recorded versions): 4 tests, 4 pass, 0 fail, 0 skipped (Codex through `AIPEX_LIVE_CODEX_BIN`). Without that variable the two Codex tests skip with the reason, because the launcher cannot start in a throwaway HOME.

## What stays for the owner to validate

- No slice is "done" until the owner validates it; this report only says ready for review.
- The Codex package layout (`.codex-plugin/plugin.json`) is a candidate: no offline install of it was run. Keep the flag off until a real `codex plugin` install of `dist/codex` is verified.
- `preToolHook` stays false for Codex and Gemini (no real fired PreToolUse/BeforeTool record without a logged-in turn); G5h will refuse turning it on without one.
- Gemini smoke needs the `gemini` CLI; on a machine without it the gate for it is `skipped`, which the release report shows as not verified.
- The version, the tag and the release are the leader's, after everything is on main.

## Suite

`cd aipex && nice -n 15 taskset -c 0-5 agentop run --rm -- npm test`: Node 24: tests 1498, pass 1498, fail 0, cancelled 0, skipped 0 (exit 0). Node 18.20.8: tests 1498, pass 1498, fail 0, cancelled 0, skipped 0 (exit 0). `git diff --check` clean.

Rebase: at the end `git fetch origin` found nothing new and local `main` has no commit beyond the base (F5 and F7 were not on main yet), so there was nothing to rebase onto. The leader rebases or merges after F5 and F7 land; a conflict in the golden is resolved by regenerating it (`AIPEX_UPDATE_GOLDEN=1`).

Verdict: ready for review.

## Round 2 (after independent QA: 2 must-fix, 7 optional)

The sections above are round 1; where they differ, this one holds.

**Must-fix 1, G5h reached only harnesses with a parity row.** It now walks every adapter (`claude` exempt by name) and also reads the native entries declared in `parity.adapters`, so deleting the `gemini` row from the data file is refused by G5h itself, not only by the golden gate. Tests: `cursor` with `preToolHook: true`, deleted `gemini` row, empty parity block.

**Must-fix 2, the Gemini smoke reached the network.** The rebuilt environment keeps the closed proxy, the throwaway HOME gets `privacy.usageStatisticsEnabled: false`, and the CLI does not relaunch itself (so the timeout reaches it). Finding: Gemini 0.65.0 `extensions install` does not read that setting and still tries its usage telemetry; the closed proxy is what stops it. A listener on the proxy port that accepts and drops makes the CLI retry without end, so the port must have no listener. Probe with a logging DNS in a namespace with no network, `gemini` on the PATH: `npm test` 0 queries, `npm run test:live` 0 queries (the logger's self-test query was seen). npm's own update check was turned off in that probe. `package gemini --smoke` and `tests/package.test.mjs` alone: 0 queries.

**Optional, done:** a flag that is not the boolean `false` counts as on; a `null` entry is a refusal, not a TypeError; the proof file must be of that harness, inside the fixtures folder, not blank, valid JSON when `.json`, with a recorded version; "version observed" documented as the recorded version; the claude install assertion now compares every file outside `.aipex/`; the CHANGELOG no longer lists F5, which is not on main.

**Left as is:** without the variable the live file still counts as 1 empty pass in `node --test` (0 skipped holds). An unknown new flag or a nested `native.x.y` has no defined format and is not checked. Deleting the whole parity block still ends `release-check` with a load error from the adapter table (exit 1, fails closed), not with a G5h line.

**QA probe re-run:** 29 cases, 27 as expected; the 2 others are the undefined formats above.

**Rebase:** onto `origin/main` f17fb15 (F7), no conflict; golden regenerated with `AIPEX_UPDATE_GOLDEN=1`, no change.

**Suite after the rebase:** Node 24: tests 1538, pass 1538, fail 0, cancelled 0, skipped 0. Node 18.20.8: tests 1538, pass 1538, fail 0, cancelled 0, skipped 0.

Verdict: ready for review.
