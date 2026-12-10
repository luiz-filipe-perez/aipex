# PARITY-F1: contract and live proofs for Codex and Gemini

Date: 2026-12-10. Branch `w/parity-f1` (from `main` a9dd7cb). Spec: [046](../specs/046-harness-parity.md), amendment to [020](../specs/020-harness-contract.md).

Verdict: ready for review. Full suite green on Node 24.16 and Node 18.20 (1340 tests, 0 failed, 0 skipped), also with a release tag on HEAD. No adapter changed behaviour.

## What was delivered

- `specs/046-harness-parity.md` (rules R1 to R8, what F1 proved, acceptance), amendment in 020 (§3.1 note, §4 limit), row in the specs index.
- `scripts/data/harness-verification.json`, new block `parity` (the Spec 031 `harnesses` block is untouched): for `codex` (0.155.0-alpha.16.3) and `gemini` (0.65.0), each field is `unknown` or `{status, cliVersion, verifiedAt, evidence, probe, fixture, value}`.
- Fixtures under `tests/fixtures/harness/codex/` and `gemini/`, with the probe scripts that recorded them. All probes ran in `agentop run --rm` with a throwaway HOME, no login and no model call (one earlier try of `codex exec` made a network call that returned 401; it is not part of the fixtures and was not repeated).
- `tests/harness-parity.test.mjs` (8 tests).
- Fix of the slice-9 golden and of two other tests that read state outside the test (below).

## Proofs recorded

| Field | Codex 0.155 | Gemini 0.65 |
|---|---|---|
| hooks file and shape | native, live (app server `hooks/list`) | native, live (CLI message) |
| hook events | PreToolUse, SessionStart (live) | BeforeTool, SessionStart (shipped docs) |
| hook input / deny / session context | native, schemas embedded in the binary | native, shipped docs |
| trust | native, live: untrusted project lists no hook; trusted project still `trustStatus: untrusted` per hook | native, live: hooks, agents and MCP disabled in an untrusted folder |
| exit code 2 blocks | **unknown** | native (shipped docs) |
| agent file | native for `name` and `developer_instructions` (binary strings) | native (shipped docs): `.gemini/agents/*.md` |
| agent model | **unknown** | native (frontmatter `model`) |
| agent effort | **unknown** | unsupported (no field) |
| skills root | native, live: `.agents/skills` at repo scope | native, live: `.gemini/skills` and `.agents/skills` |
| plugin / extension | CLI native; plugin hooks **unsupported** (feature removed) | `extensions validate` native, live |
| MCP | CLI native | native, live (`mcp list`) |

Open facts left `unknown` on purpose (needed before F3/F4): Codex role-file `model` and `model_reasoning_effort`, Codex hook exit code 2, and a Gemini hook run under a trusted folder with a real model. Both need a model call.

## The slice-9 golden failure (cause and fix)

Cause: `install.mjs` pins the Claude marketplace to a tag when `gitOrigin(MOD_DIR)` finds an `aipex-v*` tag on HEAD. The golden in `harness-contract.test.mjs` runs the installer in-process against the real checkout, so its output depended on where the checkout was made: a HEAD with `aipex-v0.3.0` prints `...aipex#aipex-v0.3.0`, an untagged one prints the plain command. It does not read the real HOME for that case.

Reproduced: a local clone of the branch with `git tag aipex-v0.3.0` on HEAD failed with exactly the analyst's diff (39 pass, 1 fail). Fix: the test's `git` on PATH is a wrapper that answers "no tag" to `tag --points-at` only and passes everything else to the real git, so the golden pins an untagged checkout whatever the clone. The same tagged clone now passes the whole suite. A new test builds a repository tagged `aipex-v9.9.9` and shows the real git reports `tag` while the golden's git reports a plain checkout.

Two more failures found on the way, present on `main` a9dd7cb in this environment (4 `golden effective object` cases in `config-cli.test.mjs` and `G11` in `runtime-gc.test.mjs`): the tests spawn `install.mjs` without a working folder, workspace discovery walks up from it, and the checkout lives under a home that has its own `.aipex/`, so a real `policy.leadership` leaked into the output. `tests/_isolate-home.mjs` now changes the test process into the throwaway home, and `isolate-home.test.mjs` proves no `.aipex`/`.aipe` exists above it. This is why the analyst's run and the isolated run could differ. Note: in this sandbox `agentop run` reported network and file isolation as degraded (no slirp4netns/nft), so the real home stayed visible by path.

## Verification

| Check | Result |
|---|---|
| `nice -n 15 taskset -c 0-2 agentop run --rm -- npm test`, Node 24.16.0 | 1340 pass, 0 fail, 0 skipped |
| Same under Node 18.20.8 | 1340 pass, 0 fail, 0 skipped |
| Same in a clone with `aipex-v0.3.0` on HEAD (Node 24) | 1340 pass, 0 fail |
| Mutation 1: codex `hooks.file` fixture renamed to a missing file | parity test fails ("the parity block is sound"); undone |
| Mutation 2: `codex.preToolHook` flipped to `true` | parity test fails ("changes no adapter behaviour"); undone |
| Golden failure reproduced before the fix (tagged clone) | 39 pass, 1 fail; after: all pass |

## Not done / limits

- Three-language message IDs are not asserted: F1 adds no human-facing message (Spec 046 R8); F5 adds them.
- `docs` (not a CLI run) is the evidence for most Gemini hook and agent fields; recorded as `shipped-docs`, not as live.
- CLI drift: proofs are pinned to the versions above; the stale-proof check in `doctor` is slice F5.
