# Spec 020: Harness contract and degradation

Status: implemented (Tier 1 and Tier 2 adapters at `usage: none`; live readers and `win32` pending); audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: per-harness integration paths, capability matrix, graceful degradation when native features are absent, and common contract tests. State paths follow [Spec 015](015-state-paths-migration.md); budget ceilings follow [Spec 014](014-token-budget.md).

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [Open questions](#7-open-questions)
8. [Changes required elsewhere](#8-changes-required-elsewhere)

## 1. Problem

AIPEx targets multiple AI coding harnesses, each with different locations and formats for instructions, skills, roles/subagents, hooks, model selection, and reasoning effort. Today `aipex/install.mjs:241-246` only dispatches `claude`, `codex`, and `gemini`, while `specs/007-plugin-and-hooks.md:41` and `specs/008-installer.md:16-30` treat non-Claude harnesses as Markdown-only without a shared degradation contract or cross-harness test suite.

## 2. Principles

1. **Neutral core:** `aipex/method/`, `aipex/skills/<name>/SKILL.md`, and `roles/*.yaml` (or equivalent role definitions) stay harness-agnostic; harness adapters are generated or mapped at install time.
2. **Marked ownership:** the installer writes only inside `<!-- aipex:begin -->` / `<!-- aipex:end -->` or `# aipex:begin` / `# aipex:end` markers (`aipex/install.mjs:10-13`) or `aipex-*`-prefixed files, never overwriting user content.
3. **Never alter trust settings:** if a harness disables hooks by default or marks them untrusted, AIPEx prints the manual trust step and does not modify trust/security configuration.
4. **Graceful degradation:** every core capability (context injection, pair guard, roles, skills, model/effort guidance) has an explicit fallback when a harness lacks native support.
5. **Single state boundary:** workspace state lives in `.aipex/` and user state in `~/.aipex/` (Spec 015); `.aipe/` is read-only.

## 3. Contract

### 3.1 Supported harness matrix

Tier 1 harnesses are actively supported by `aipex/install.mjs` (`claude`, `codex`, `gemini`) or targeted for immediate Phase 2 adapters (`antigravity`, `opencode`, `cursor`, `copilot`). Tier 2 harnesses (`kimi`, `windsurf`, `aider`, `zed`) are documented targets whose unverified fields require live verification before adapter generation.

| Harness | Instructions | Skills (`SKILL.md`) | Role / Subagent | Hooks | Model & effort |
|---|---|---|---|---|---|
| **Claude Code** | `CLAUDE.md` (via plugin/workspace) | `.claude/skills/`, `.agents/skills/` | `.claude/agents/*.md` (`model`, `tools`) | `aipex/hooks/hooks.json` (`SessionStart`, `PreToolUse`) | Frontmatter `model` alias; effort via harness/router |
| **Codex CLI** | `AGENTS.md` (root→cwd, 32 KiB); `~/.codex/AGENTS.override.md` | `.agents/skills/`, `~/.agents/skills/` | `.codex/agents/*.toml` (`developer_instructions`, `model`, `model_reasoning_effort`) | `.codex/hooks.json` (trusted): `SessionStart`, `PreToolUse` (exit 2) | `model` + `model_reasoning_effort` in TOML |
| **Gemini CLI** | `GEMINI.md` (`context.fileName` may include `AGENTS.md`) | `.gemini/skills/`, `.agents/skills/` | `.gemini/agents/*.md` (`name`, `description`, `model`, `tools`; no effort) | `settings.json`: `SessionStart`, `BeforeTool` | `model` in agent MD; effort in prompt |
| **Antigravity** | `AGENTS.md` / `GEMINI.md` (ws+parents); `.agents/rules/*.md` (`trigger:`, 24 KB/file) | `.agents/skills/`, `~/.gemini/config/skills/` | `.agents/agents/<name>.md` (`model: inherit\|flash\|pro`) | `.agents/hooks.json`: `SessionStart`, `PreToolUse`, `PostToolUse`, `Stop` | `model` in agent MD; effort in prompt |
| **Cursor** | `.cursor/rules/*.mdc`, `AGENTS.md` | `.agents/skills/`, `.cursor/skills/`, `.claude/skills/` | `.cursor/agents/*.md` (reads `.claude`/`.codex` agents) | `.cursor/hooks.json`: `sessionStart`, `preToolUse`, `beforeShellExecution` | `model` (may carry `[effort=high]`) |
| **Copilot** | `.github/copilot-instructions.md`, `AGENTS.md`, root `CLAUDE.md`/`GEMINI.md` | `.github/skills/`, `.claude/skills/`, `.agents/skills/` | `.github/agents/*.agent.md` (`name`, `description`, `model`, `tools`) | `.github/hooks/*.json`: `sessionStart`, `preToolUse` | `model` in `.agent.md`; effort in prompt |
| **OpenCode** | `AGENTS.md` (falls back to `CLAUDE.md`), `opencode.jsonc` | `.opencode/skills/`, `.claude/skills/`, `.agents/skills/` | `.opencode/agents/*.md` | JS/TS plugins (hook names unverified) | `model: provider/model#variant` |
| **Kimi CLI** | `AGENTS.md` (root→cwd), `.kimi/AGENTS.md` | `.kimi/` / `.claude/` / `.codex/` / `.agents/skills/` | YAML agent file (no model field) | `~/.kimi/config.toml` `[[hooks]]` (beta): `SessionStart`, `PreToolUse` | Inherit; effort in prompt |
| **Windsurf / Devin** | `AGENTS.md`, `.windsurf/rules`, `.devin/rules` | `.devin/skills/`, `.agents/skills/` | Format undocumented | `.devin/hooks.v1.json`: `PreToolUse` | Inherit; effort in prompt |
| **Aider** | `CONVENTIONS.md` via `read:` in `.aider.conf.yml` | None | None | Git hooks only | CLI/config model; effort in prompt |
| **Zed** | `.rules` | Unclear | None (ACP external) | None | Inherit; effort in prompt |

*Amendment (Spec 046, 2026-12-10):* the Codex and Gemini cells above are claims until [Spec 046](046-harness-parity.md) records a proof for each field (`scripts/data/harness-verification.json`, block `parity`). Proven so far: Codex project `.codex/hooks.json` (hooks need project trust and a per-hook trust), `.agents/skills/` at repo scope, no plugin hooks in 0.155; Gemini project `settings.json` hooks (disabled in an untrusted folder), `.gemini/skills/` and `.agents/skills/`, `.gemini/agents/*.md` with `model` and no effort. Codex role-file `model` and `model_reasoning_effort`, and `PreToolUse` exit code 2, are `unknown`.

*Note:* `.agents/skills/` is the cross-harness shared skills path (Agent Skills standard: `name` lowercase-hyphen ≤64 chars matching folder, `description` ≤1024 chars; AIPEx caps `description` at ≤300 chars per `specs/014-token-budget.md:93`).

### 3.2 Degradation paths

When a harness lacks a native capability, the adapter MUST apply the corresponding fallback rather than failing installation or dropping the rule:

| Missing capability | Required fallback |
|---|---|
| **No `SessionStart` hook** | Inject role-check and workspace-digest instructions into the managed `AGENTS.md` / `GEMINI.md` / instruction block (`aipex/templates/AGENTS.fragment.md:1-22`). |
| **No `PreToolUse` hook** | Install the git `pre-commit` guard calling `pair-guard.mjs` (`aipex/install.mjs:148-183`), respecting repository-local `core.hooksPath` and refusing external hook paths. |
| **Hooks untrusted by default** | Write the hook config only if owned, and print the exact manual trust/enable command for the user; never edit trust settings automatically. |
| **No native skills directory** | Inline a compact skill index (name + 1-line trigger + `aipex/method/` file path) inside the managed instruction block within the 40-line cap (`specs/014-token-budget.md:95`). |
| **No native subagents / roles** | Emit role definitions (`manager`, `leader`, `worker`) as a skill or instruction section pointing to `role.mjs get --session <id>`. |
| **No explicit `model` or `effort` field** | Role files omit `model` and never set `inherit` as a routing choice. Without a model argument the harness is not routable by Spec 010: its catalog rungs carry `model: null`, so a route to it exits 13 (Spec 010 §2 principle 2). Effort alone missing: the role or handoff prompt text states the effort tier. |
| **No pre-tool hook for the Spec 010 guard** | One line in the managed instruction block, within the 40-line cap: every dispatch names its model, taken from `aipex route` (Spec 010 §3.10). |

#### 3.2.3 Native adapter ownership (F2)

`scripts/lib/harness-adapters.mjs` derives Codex and Gemini native-path descriptors from the dated `parity.adapters` records in `scripts/data/harness-verification.json`. Each descriptor names a project-relative native path, its format, the AIPEx ownership mode (whole `aipex-*` file or one marked JSON array item), and manual trust text in `en`, `pt`, and `es`. A descriptor whose proof is not `native` is omitted; the Markdown fallback remains authoritative.

`scripts/lib/adapter-files.mjs` owns a whole `aipex-*` file or one item of a JSON array inside a shared file, never a fragment inside a user file. It confines every path to the workspace through `safe-fs` and refuses `..`, absolute paths, `.git` and any symlink component, a JSON file it cannot rewrite byte for byte, and any file or item it did not install or that was edited since. An ownership manifest in the workspace state folder records what was created; uninstall removes only that and returns the exact prior bytes. `--dry-run` computes the result but writes no byte. F2 keeps all native hook, role, and skill descriptors inert: enabling any of them is F3/F4 work.

### 3.2.1 Usage reader (for Spec 017)

Each adapter declares `usage: reported | counted | none` and, when not `none`, the reader: a status command whose output gives percent or remaining (`reported`), or the local session files it counts tokens from (`counted`). Every harness starts at `none`; a value changes only after live verification (section 4). The `cli` origin of Spec 017 §3.2 runs only a declared reader or the user's own `limits.cli.<harness>.command`. The reader's declaration shape, run rules and contract test are in [Spec 027](027-usage-readers.md). Decided by consolidator; owner may override.

### 3.2.2 Launch template (for Spec 010)

Each adapter declares `launch.command`, the model argument, `effort.how` (`arg`, `suffix`, `frontmatter` or `none`) and whether it has a pre-tool hook for the Spec 010 guard. A launch may also declare `readOnly.how` (how the harness runs read-only) and `budget.how` (how a run's token budget is capped); both are optional and used by a Cortex consult ([Spec 023](023-cortex.md) §3.4, §3.7). The shipped catalog copies these declarations.

### 3.3 Common contract tests

Every Tier 1 harness adapter MUST pass a shared contract suite (`aipex/tests/harness-contract.test.mjs`, to be added in Phase 2) parameterized over the harness list:

1. **Install & idempotency:** running install twice in a temporary workspace produces identical files and exit code 0.
2. **Ownership & uninstall:** `--uninstall` removes only AIPEx-marked blocks and `aipex-*` files, preserves all user text, and deletes files only when empty.
3. **Clone-path isolation:** no generated instruction block, hook config, or role file contains an absolute path to the source repository clone, and neither does any file the install writes under the user tree (`AIPEX_HOME`, the `~/.aipex` equivalent); the scan asserts it found files before it asserts they are clean; runtime references use `${AIPEX_HOME:-$HOME/.aipex}` or `${CLAUDE_PLUGIN_ROOT}` (`specs/007-plugin-and-hooks.md:43`).
4. **Hook / fallback parity:** harnesses with `SessionStart` emit valid JSON within the Spec 014 1,200-character `additionalContext` cap (and `{}` outside `.aipe/`); harnesses without `SessionStart` include the equivalent command pointers in their managed instruction block within 40 lines.
5. **Degradation verification:** simulating absence of skills, subagents, hooks, and model fields produces valid fallback output without throwing. Per harness the suite simulates: no hooks (no git hooks directory and an outside `core.hooksPath`: the install still exits 0 and the managed block carries the pointers); no skills and no subagents (a workspace with no `.claude/`, `.agents/` or persona registry: `aipex-resolve` exits 3 or 4 with a message, never a stack trace, and the instruction block stays within 40 lines); no model field (a catalog whose rungs for that harness carry `model: null`: `aipex route` exits 13 `CATALOG_GAP` with valid JSON, writes no decision line and never invents a model). Each case checks the output is valid and nothing throws.

## 4. Limits

- A native field is shipped by an adapter only when [Spec 046](046-harness-parity.md) R3 holds for it (version, date, probe, fixture); otherwise the adapter keeps the Markdown fallback of §3.2. This extends the rule below for unverified fields to Codex and Gemini.

- Native adapter writes are project-local and use whole-file or array-item ownership. They MUST NOT follow a symlink, consume an absolute source path, alter a global hook or trust store, or overwrite malformed/ambiguous user configuration. A dry run is byte-clean.

- Managed instruction blocks MUST remain ≤40 lines (`specs/014-token-budget.md:95`).
- Skill and agent `description` fields MUST remain ≤300 characters (`specs/014-token-budget.md:93`).
- `aipex/install.mjs` MUST NOT touch global git hooks (`aipex/install.mjs:130-140`), trust stores, or files outside the target workspace and `~/.aipex/` (`AIPEX_HOME`).
- Unverified harness fields (OpenCode hook names, Windsurf subagent/SessionStart format, Zed rules/skills, Kimi/Aider MCP) MUST NOT be shipped in an enabled adapter until verified against a live harness doc or binary.

## 5. Acceptance criteria

- A1. Every Tier 1 harness has documented paths for instructions, skills, roles, hooks, model, and effort in section 3.1.
- A2. Every missing capability has a deterministic fallback in section 3.2 that requires no manual code edits.
- A3. Common contract tests verify idempotency, marker-only uninstall, clone-path isolation, and fallback parity across all enabled harnesses.
- A4. Tier 2 / unverified harnesses remain behind explicit verification before adapter activation.

## 6. Test plan

| Layer | Proof |
|---|---|
| Matrix lint | Automated check verifies Tier 1 harnesses have all 6 columns and valid degradation mappings. |
| Adapter E2E | Temp workspace per Tier 1 harness: install, re-install (idempotent), `--dry-run`, `--uninstall`, user-text preservation. |
| Hook / fallback | `role.mjs context --stdin` returns valid JSON ≤1,200 chars in workspace and `{}` outside; fallback block ≤40 lines. |
| Degradation | Toggle flags simulating no hooks, no skills, no subagents, no model field; assert valid output and exit 0. |

## 7. Open questions

1. Should `aipex/install.mjs --harness` accept `all` or auto-detect installed harnesses by default?
   *Proposed answer (decided by author; owner may override):* Keep explicit `--harness` (default `claude`) for backward compatibility, and allow `--harness auto` to detect existing harness markers/CLIs in Phase 2 without breaking Phase 1 scripts. *Implemented:* markers are listed in Spec 008 §2; zero detected is exit 2, never a silent `claude`.
2. Should `.agents/skills/` be the primary generated skills target for non-Claude harnesses?
   *Proposed answer (decided by author; owner may override):* Yes; `.agents/skills/` is shared by Codex, Gemini, Antigravity, Cursor, Copilot, OpenCode, and Kimi, minimizing duplicate copies.

## 8. Changes required elsewhere

Consolidated on 2026-11-24: document rows below are applied; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md), which also lists the conflicts decided by the consolidator.

- `specs/007-plugin-and-hooks.md:41`: update "The hook is Claude-specific; Codex and Gemini receive installer Markdown blocks" to reference [Spec 020](020-harness-contract.md) for the multi-harness hook and degradation matrix.
- `specs/008-installer.md:16-30`: add a note referencing [Spec 020](020-harness-contract.md) for Tier 1/Tier 2 harness adapters beyond `claude`, `codex`, and `gemini`.
- `aipex/install.mjs:241-246`: when Phase 2 adapters are implemented, dispatch via a harness adapter table instead of hardcoded `if/else` branches.

*Out of scope (ponytail):* Native plugin marketplace packaging for Cursor, Copilot, and Gemini extensions, and live verification of Tier 2 unverified fields are deferred until Tier 1 contract tests pass.
