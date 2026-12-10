# Spec 046: Harness parity (Claude, Codex, Gemini)

Status: slice F1 implemented (contract, live proofs, test); slices F2 to F5 (native adapter, roles/skills/model routing, hooks, status and doctor) are planned in [HARNESS-PARITY-PLAN](../plans/HARNESS-PARITY-PLAN.md). Origin: the owner asked that AIPEx work with Codex and Gemini at the level it works with Claude (role context when a session opens, the explicit-model guard, skills, agents with a model), and that Git be handled better (Spec 047, later).

## 1. Summary

A harness reaches parity on a capability only after the capability was seen working on the installed CLI, with a version, a date, the command that proved it and a recorded fixture. Until then the adapter keeps its Markdown fallback ([020](020-harness-contract.md) §3.2) and the field is `unknown` in `scripts/data/harness-verification.json`, block `parity`. Slice F1 writes the contract and the proofs for Codex and Gemini and changes no adapter behaviour.

## 2. Rules

- **R1** Capabilities, per harness: role context at session start (`hooks.sessionContext`), explicit-model guard (`hooks.deny`, `hooks.trust`), skills (`skills.roots`), agents with a model (`agents.file`, `agents.model`, `agents.effort`), install and ownership, status and doctor, plugin or extension and MCP (`plugin.*`, `extension.validate`, `mcp.cli`), three languages. The data fields are the ones listed in `tests/harness-parity.test.mjs`; adding a field needs a proof in the same change.
- **R2** Three states for a field: `native` (seen working), `unsupported` (seen absent or disabled on this CLI version), `unknown` (not proven). A fourth, "documented only", does not exist: documentation without a probe is `unknown`, except documentation shipped inside the installed CLI itself, which is evidence of kind `shipped-docs` and is recorded with that label.
- **R3** A `native` or `unsupported` field carries: `cliVersion` (the version the proof saw, equal to the harness `cliVersion` of its block), `verifiedAt` (date), `evidence` (`live`, `binary-schema`, `binary-strings` or `shipped-docs`), `probe` (the command or action that makes the proof again), `fixture` (a file under `tests/fixtures/harness/<harness>/` that exists and is not empty) and `value` (the fact, one sentence). A field without all of these is a test failure.
- **R4** Probes run in a throwaway HOME (`agentop run --rm -- ...`), with no login, no credential and no model call. A fixture holds no absolute machine path, e-mail or token; paths are written `<tmp>` or `<bundle>`. The real `~/.codex`, `~/.gemini` and `~/.claude*` are never read or written.
- **R5** An adapter changes only after its proof. `preToolHook: true` needs `hooks.deny` and `hooks.trust` native for that harness; `sessionStart: true` needs `hooks.sessionContext` native. F1 changes neither flag: Codex and Gemini stay `false`, `install.kind` stays `markdown`.
- **R6** Degradation: without a proof, a failed probe or a CLI version different from the one recorded, the adapter writes the Markdown block and the one-line model-guard instruction ([020](020-harness-contract.md) §3.2), never a native file. A version change makes the proof stale (a later slice adds the check to `doctor`); the test fails closed and the owner re-runs the probe.
- **R7** Trust is never granted by AIPEx ([020](020-harness-contract.md) §2.3). The proofs show why it matters: see §3.
- **R8** Messages a person reads (status, doctor, install notes) that later slices add come in `en`, `pt` and `es` (Spec 043); F1 adds none.

## 3. What F1 proved (2026-12-10, `codex-cli 0.155.0-alpha.16.3`, `gemini 0.65.0`)

Codex: project `.codex/hooks.json` takes the Claude-shaped `{hooks:{Event:[{matcher,hooks:[{type:"command",command,timeout}]}]}}`; `hooks/list` of the app server shows `preToolUse` and `sessionStart` with `source: "project"`. In a project that is not trusted no project hook is listed at all; in a trusted project each hook still reports `trustStatus: "untrusted"` until the user trusts its hash, so even a written hook does not run by itself. Input and output JSON Schemas of `PreToolUse` and `SessionStart` are embedded in the binary (stdin: `session_id`, `cwd`, `hook_event_name`, `model`, `tool_name`, `tool_input`, `tool_use_id`, `turn_id`...; stdout: `hookSpecificOutput.permissionDecision` `allow|deny|ask` plus `permissionDecisionReason`, or `decision` `approve|block`; SessionStart `hookSpecificOutput.additionalContext`). Skills: `<project>/.agents/skills/<name>/SKILL.md` is listed with scope `repo`. Plugin hooks: the feature `plugin_hooks` is `removed`, so a plugin cannot carry hooks in this build. Agents: the role-file loader requires `name` and `developer_instructions` (binary strings); `model` and `model_reasoning_effort` inside a role file, and exit code 2 as a block, were not proven offline and stay `unknown`.

Gemini: project `.gemini/settings.json` `hooks` (same group shape, `timeout` in milliseconds); an untrusted folder prints "Project hooks disabled because the folder is not trusted", skips project agents and disables project MCP servers; `~/.gemini/trustedFolders.json` is the trust store. Documentation shipped in the bundle gives `BeforeTool` and `SessionStart`, `decision: "deny"|"block"` or exit code 2 (stderr is the reason, the turn continues), `hookSpecificOutput.additionalContext`, and agent files `.gemini/agents/*.md` with frontmatter `name`, `description`, `kind`, `tools`, `model`, `temperature`, `max_turns` and no effort field (`unsupported`). Skills are discovered in `.gemini/skills/` and `.agents/skills/`. `gemini extensions validate <dir>` and `gemini mcp list` work offline.

## 4. Acceptance criteria

- **A1** `parity` block valid: both harnesses, every required field present, `unknown` or fully proven, fixtures exist and say what the field claims.
- **A2** Mutations are caught: a missing fixture, a missing probe, a bad date, a native field with no record, a version mismatch, a missing field, a wrong schema.
- **A3** Fixtures pass the hygiene scan of Spec 031 §3.4 item 4.
- **A4** Codex and Gemini adapters are unchanged (R5); a hook flag flipped without its proof is refused by the gate.

Tests: `aipex/tests/harness-parity.test.mjs`. Probes: `aipex/tests/fixtures/harness/codex/probe-appserver.mjs`, `probe-binary-schemas.mjs`, `aipex/tests/fixtures/harness/gemini/probe-cli.sh`. Report: [PARITY-F1](../qa-reports/PARITY-F1.md).

## 5. Left for later slices

Native hook, agent and skill generation (F3/F4), `doctor --integration` (F5), Git (Spec 047, F6, F7), release gate on stale proofs (F8). Open facts to prove before F3 and F4: Codex role-file `model` and `model_reasoning_effort`, Codex hook exit code 2, Gemini hook run under a trusted folder with a real model.

### Native adapters (F2 implemented)

F2 adds `scripts/lib/adapter-files.mjs`, a fail-closed ownership layer for native fragments: JSON writes are limited to declared AIPEx groups, TOML writes to AIPEx-marked tables, and Markdown writes to AIPEx marker blocks. It preserves surrounding user bytes, is idempotent, removes only owned fragments, rejects symlinks, absolute sources, malformed/ambiguous files, and makes `--dry-run` byte-clean. Its messages have `en`, `pt`, and `es` forms.

`harness-adapters.mjs` reads the `parity.adapters` records in `harness-verification.json`. The records state native project paths, ownership, manual trust steps, and Markdown fallback. Only records backed by a `native` F1 proof appear in the registry; `unknown` fields remain fallback-only. F2 intentionally does not enable a native hook, role, or skill, and never touches trust stores or global Git hooks. `install.mjs` routes its existing Markdown ownership through this layer with the same rendered output; the sole golden update is the new runtime helper file.
