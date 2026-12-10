# Harness Parity and Git Integration Plan

**Goal:** make AIPEx deliver the same role, method, model-routing, lifecycle, and Git safety contract on Claude, Codex, and Gemini without weakening trust boundaries or user-owned files.

**Architecture:** keep `aipex/method/`, skills, and role intent harness-neutral. Add adapters that render native files only inside owned markers, retain the Markdown fallback, and expose one read-only integration report consumed by `status` and `doctor`. Keep Git integration opt-in and repository-local; never edit global Git hooks or trust stores.

**Tech stack:** Node 18+, JSON/TOML/Markdown, native hook commands, Git hooks, Node test runner, temporary HOME/workspaces.

**Specs:** amend `aipex/specs/020-harness-contract.md`; add `aipex/specs/046-harness-parity.md` and `aipex/specs/047-git-integration.md`.

## Live baseline (2026-12-10)

All probes used `agentop run --rm -- ...`; no real HOME, `.codex`, `.gemini`, `.claude*`, or `~/.config/git` was read or changed.

| Probe | Observed result | Planning consequence |
|---|---|---|
| Codex binary `--version`, `--help`, `features list`, `mcp list`, `plugin list` | `codex-cli 0.155.0-alpha.16.3`; `hooks` and `multi_agent` are stable/enabled; `plugin_hooks` is removed/disabled; MCP and plugin marketplaces are empty in the disposable HOME. Help exposes `--dangerously-bypass-hook-trust`, `codex mcp`, and `codex plugin`. | Native project hooks and TOML agents are viable; plugin hooks cannot be the baseline. Trust remains a user action. |
| Gemini `--version`, `hooks --help`, `extensions --help`, `skills --help`, `mcp --help` | `0.65.0`; native hooks, extensions, skills, and MCP commands exist. `skills list` reports project agents/hooks disabled when the folder is untrusted; empty disposable HOME has no extensions or MCP servers. A no-auth JSON run exits 41 without reading a real credential. | Generate owned native config, but report trust/manual-enable state and preserve the Markdown fallback. |
| `node aipex/install.mjs package gemini --check --smoke --json` | Exit 0; package validation and temporary-HOME extension smoke both passed; no `dist/` write in check mode. | Keep Gemini packaging as the first native channel; add hook/agent parity only behind the same offline checks. |
| `cd aipex && npm test` | 1,303 pass, 1 fail: existing slice-9 golden expects an untagged Claude marketplace command while current release-origin output is tagged `#aipex-v0.3.0`. | Do not hide or alter this baseline failure in parity work; add a focused regression or refresh the golden in its own change. |

## Capability matrix

Each cell is `today → possible; cost; risk`. “Possible” means after a live contract test, not a promise that a harness currently enables it.

| Capability | Claude | Codex | Gemini |
|---|---|---|---|
| Session role/context | Native `SessionStart` runs `role.mjs`; → shared event envelope; S; hook trust and context cap. | Markdown fallback only; → `.codex/hooks.json` `SessionStart` plus fallback; M; hook trust/version drift. | Markdown fallback only; → `settings.json` `SessionStart` plus fallback; M; untrusted projects disable hooks. |
| Explicit-model guard | Native `PreToolUse` guard; → shared guard decision; S; matcher drift. | Instruction line only today; → `PreToolUse` command hook (shell-only behavior must be documented); M; exit-2/deny schema and trust. | Instruction line only today; → `BeforeTool` hook after a deny/allow probe; M; tool-policy semantics and trust. |
| Method skills | Claude plugin and `.claude/skills/`; → one generated index; S; duplicate source risk. | Shared `.agents/skills/` is possible, not installed by current adapter; M; activation and root-discovery drift. | Shared `.agents/skills/`/`.gemini/skills/` is possible, not installed by current adapter; M; activation/trust drift. |
| Agents/subagents | Markdown agents with explicit model frontmatter; → generated common roles; S; model alias churn. | `.codex/agents/*.toml` supports `name`, `description`, `developer_instructions`, `model`, `model_reasoning_effort`; M; model/effort must be refreshed from routing. | `.gemini/agents/*.md` supports model/tools frontmatter but no native effort field; M; prompt-based effort and model availability. |
| Install/uninstall/tag | Plugin plus stable runtime and safe updates; → same ownership report; M; plugin marketplace changes. | `AGENTS.md` plus runtime only; → owned hook/agent/skill files and marker-only uninstall; M; user TOML/config preservation. | `GEMINI.md` plus runtime; existing `package gemini` passes smoke; → extension/native files and marker-only uninstall; M; trust and extension layout drift. |
| Status/doctor | Generic state/doctor, no complete integration report; → native plugin/hook/skill checks; M; false positives when CLI is absent. | Generic catalog/doctor; → version, hooks, agents, skills, trust, MCP inventory; M; no-auth/remote checks must remain read-only. | Generic catalog/doctor; → same report plus trust and extension validation; M; auth must never be required for a health check. |
| Plugin/extension/MCP | Claude plugin and MCP are established; → parity report; S; user-owned registries. | Plugin CLI exists but `plugin_hooks` is removed/disabled in the live build; MCP exists; → package only when feature probe passes; M; false parity if plugin hooks silently disappear. | Extension CLI and MCP exist; Gemini package smoke passes; → ship extension with native hooks only after trust/manifest verification; M; package/schema drift. |
| Three languages | Core en/pt/es parity exists; → adapter diagnostics share message tables; S; new IDs can miss a locale. | New native/trust/doctor messages need en/pt/es JSON fields; S; no free-form hook output. | Same; S; hook diagnostics must not leak model output or paths. |

## Git improvements

All features below are repo-public safe: no organization names, credentials, account identifiers, or global hook edits are shipped. Policies are local/opt-in and matched values are never printed.

| Improvement | Value | Cost / risk | Public-repo rule |
|---|---|---|---|
| Local hook multiplexer | Makes pair guard, model guard, push policy, and future checks coexist with Husky or a user hook. `aipex git hooks enable --local` writes `.githooks/`, sets only local `core.hooksPath`, records the previous path, and chains it when safely readable. | M; chaining can change order or hide a non-shell hook. Refuse ambiguous/nonlocal paths and provide `--dry-run`/restore. | Default off; never touch global `~/.config/git` or an external path automatically. |
| Pre-push public-repository guard | Scans only outgoing commits for secret-shaped values and configurable deny terms, classifies public remotes, and blocks with a remediation command. | M; false positives and remote URL misclassification. Require explicit `public: true` or a conservative host policy; redact matches. | Generic patterns and `.aipex/git-policy.json` only; no baked-in names. |
| Branch/worktree guard | Prevents commits/pushes from detached HEAD, default branch, or a worktree not matching the recorded task/branch unless explicitly overridden. | S; release and maintenance flows need exceptions. Make policy opt-in and show exact branch/worktree facts. | Safe in public repos; no network or service lookup. |
| Session/model/harness trailers | Optional `AIPEx-Session`, `AIPEx-Harness`, and `AIPEx-Model` trailers let the ledger attribute commits and cost without parsing shell history. Validate lengths/characters and allow hashed session IDs. | S; metadata becomes public and can be forged. Off by default for public remotes; never include tokens, prompts, account IDs, or costs claimed by the client. | Opt-in, with `AIPEx-Trailers: private|public` policy and a redaction mode. |
| Git integration doctor | Read-only report for hook path, chain health, branch/worktree, remote classification, trailer policy, and pair-guard ownership. | S; must not rewrite config while diagnosing. | `doctor --integration` never runs push or network calls. |

## Independent implementation slices

Every slice is implemented with Claude Sonnet, tested in `agentop run --rm -- ...`, and reviewed by a different harness/model. Each slice must preserve the existing Markdown fallback and pass en/pt/es contract checks.

### F1 — Freeze the parity contract and live fixtures

**Spec:** amend `aipex/specs/020-harness-contract.md`; create `aipex/specs/046-harness-parity.md`.

**Files:** `aipex/specs/020-harness-contract.md`, `aipex/specs/046-harness-parity.md`, `aipex/scripts/data/harness-verification.json`, `aipex/tests/harness-parity.test.mjs`.

**Tests:** validate the matrix schema; replay the Codex/Gemini CLI probes with disposable HOME; assert hook event/input/output fixtures, trust state, agent model/effort fields, skill roots, extension/MCP commands, and three-language IDs.

**Done:** every claimed native field has a version/date/probe command; unverified fields are explicitly `unknown`; no adapter flips from `none` usage without a dated fixture. **Risk:** CLI drift invalidates fixtures; fail closed and retain fallback.

### F2 — Shared native adapter and ownership layer

**Spec:** `046` §native adapters and `020` §3.2/§4.

**Files:** `aipex/scripts/lib/harness-adapters.mjs`, `aipex/install.mjs`, `aipex/scripts/lib/adapter-files.mjs` (new), `aipex/tests/harness-contract.test.mjs`, `aipex/tests/adapter-files.test.mjs` (new).

**Tests:** install twice, uninstall, user-content preservation, outside `core.hooksPath`, malformed user config, symlink/absolute-source scan, and exact byte diff in a temporary HOME for all three harnesses.

**Done:** adapter records express native paths, trust/manual steps, fallback, and ownership; no global hooks/trust files are touched; `--dry-run` is byte-clean. **Risk:** merging JSON/TOML can clobber user config; use owned keys/groups only and refuse ambiguous shapes.

### F3 — Native roles, skills, and explicit model routing

**Spec:** `046` §roles/skills/model.

**Files:** `aipex/scripts/role.mjs`, `aipex/scripts/lib/role-render.mjs` (new), `aipex/agents/*.md`, generated `.codex/agents/*.toml`, `.gemini/agents/*.md`, `.agents/skills/`, `aipex/tests/role-render.test.mjs`.

**Tests:** route each manager/leader/worker role to an explicit model; assert Codex TOML model plus effort, Gemini model plus no invented effort, shared skill discovery, refresh after catalog change, and uninstall preserving hand-written files.

**Done:** no generated agent inherits a model silently; missing model produces the documented catalog gap and keeps Markdown fallback; role and skill content remains within Spec 014 caps. **Risk:** stale model slugs; record source/version and make refresh idempotent.

### F4 — Native hooks with trust-safe degradation

**Spec:** `046` §hooks; amend `aipex/specs/032-marketplace-packaging.md` for channel boundaries.

**Files:** `aipex/hooks/hooks.json` (Claude unchanged), `aipex/templates/codex-hooks.json` (new), `aipex/templates/gemini-settings.fragment.json` (new), `aipex/scripts/codex-hook.mjs` (new), `aipex/scripts/gemini-hook.mjs` (new), `aipex/tests/native-hooks.test.mjs` (new).

**Tests:** invoke each hook with recorded JSON; assert context caps, explicit deny/block behavior, invalid-input allow/fail-safe policy, matcher behavior, trust-disabled warnings, and marker-only uninstall. Run a no-auth CLI smoke and a trusted disposable workspace smoke when the installed CLI permits it.

**Done:** native hooks are written only under owned markers/files, trust is never auto-enabled, and a disabled/unverified hook always has an equivalent instruction fallback. **Risk:** Codex currently limits some hook behavior to shell tools and Gemini trust gates project hooks; expose those limits in doctor rather than claiming parity.

### F5 — Integration status and doctor

**Spec:** `046` §diagnostics; amend `aipex/specs/024-status.md`.

**Files:** `aipex/scripts/doctor.mjs`, `aipex/scripts/status.mjs`, `aipex/scripts/lib/integration-check.mjs` (new), `aipex/scripts/lib/*-i18n.mjs`, `aipex/tests/integration-check.test.mjs` (new), `aipex/tests/status.test.mjs`.

**Tests:** `doctor --integration --json` and `status --json` on absent, partial, trusted, untrusted, malformed, and fully installed harnesses; assert no auth/network requirement, no secret/path leakage, stable exit codes, and en/pt/es messages.

**Done:** report per harness: version, instruction block, native hooks/trust, skills, agents/model, MCP/plugin inventory, Git hook path, and next remediation command. **Risk:** absent CLI is a warning/skip, never a false failure or a reason to mutate state.

### F6 — Git hook multiplexer and branch/worktree safety

**Spec:** create `aipex/specs/047-git-integration.md` §hooks/branch.

**Files:** `aipex/scripts/git.mjs` (new), `aipex/scripts/lib/git-hooks.mjs` (new), `aipex/scripts/lib/git-policy.mjs` (new), `aipex/install.mjs`, `aipex/tests/git-hooks.test.mjs` (new).

**Tests:** local `core.hooksPath` enable/restore, global/external path refusal, shell/non-shell chain preservation, pair guard ordering, detached/default/wrong-worktree decisions, dry-run byte equality, and no writes under `~/.config/git`.

**Done:** one explicit local command composes checks and restores the prior path; default install behavior remains unchanged. **Risk:** hook ordering is security-sensitive; fail closed on an unreadable chain and print a manual command.

### F7 — Pre-push policy and metadata trailers

**Spec:** `047` §push-policy/trailers; amend `aipex/specs/006-pair-guard.md` only for shared dispatch, not pair semantics.

**Files:** `aipex/scripts/lib/git-policy.mjs`, `aipex/scripts/git.mjs`, `aipex/scripts/git-trailer.mjs` (new), `aipex/scripts/lib/git-i18n.mjs` (new), `aipex/tests/git-policy.test.mjs` (new), `aipex/tests/git-trailer.test.mjs` (new).

**Tests:** public/private remote classification, secret and deny-term redaction, allowlist, outgoing-range scan, trailer validation/redaction, push refusal without mutation, and all three locales.

**Done:** opt-in policy blocks only proven violations, never prints matched values, and trailers are disabled/redacted by default on public remotes. **Risk:** false positives and public metadata leakage; require policy confirmation and offer a safe bypass recorded only locally.

### F8 — Packaging, release, and regression gate

**Spec:** amend `aipex/specs/022-verification-release.md`, `032`, and `044` with parity evidence requirements.

**Files:** `aipex/scripts/package.mjs`, `aipex/tests/package.test.mjs`, `aipex/tests/live-harness.test.mjs` (new), `aipex/tests/harness-golden.json` only after reviewing the existing tagged-release mismatch, `aipex/plans/HARNESS-PARITY-PLAN.md` (this plan).

**Tests:** package/check/smoke for Gemini; feature-gated Codex packaging; install/uninstall/idempotency for all three; `git diff --check`; full `npm test` with the slice-9 golden decision resolved explicitly.

**Done:** release-check refuses an unverified native capability, evidence is attached to the task at the verified commit, and no slice is marked done before owner validation. **Risk:** a changing CLI turns a green smoke into a false promise; pin the observed version and make unsupported status visible.

## Verification and acceptance

- Every live probe is reproducible from the command recorded above with disposable HOME and no secrets.
- `npm test` is green after the pre-existing release-origin golden mismatch is either corrected in its own change or documented as an intentional baseline exception.
- Native and fallback outputs are both tested, idempotent, marker-owned, uninstallable, and within the existing context/line caps.
- `status` and `doctor` agree on integration state and expose actionable remediation in English, Portuguese, and Spanish.
- Git features never edit global hooks/trust, never print secret matches, and remain opt-in where they can block a user's workflow.
- No package or generated file contains an absolute clone path, organization name, account identifier, credential, or token.

Verdict: the native Codex/Gemini surfaces are sufficient for a trust-safe parity roadmap, while Git improvements should ship as opt-in, repository-local slices with the existing Markdown fallback preserved.
