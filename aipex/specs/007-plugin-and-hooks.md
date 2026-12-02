# Spec 007: Plugin manifest, marketplace and hooks

Status: implemented (retroactive)

## Index

1. Problem
2. Contract
3. Limits
4. Acceptance criteria
5. Gaps
6. Context cost

## 1. Problem

AIPEx can be installed as a Claude Code plugin and exposes a SessionStart hook
that injects current role context. The repository also includes shell shims for
the role and resolver scripts.

## 2. Contract

`.claude-plugin/plugin.json:1-8` declares plugin name `aipex`, version `0.1.0`,
MIT license, author and repository. `.claude-plugin/marketplace.json:1-12`
declares marketplace `aipex`, owner and local plugin source `./`.

`aipex/hooks/hooks.json:1-15` registers `SessionStart` for `startup|resume|clear|compact`.
The command runs `node ${CLAUDE_PLUGIN_ROOT}/scripts/role.mjs context --stdin`.
The role script emits the `hookSpecificOutput` envelope or `{}` outside a
discoverable `.aipe/` workspace (`aipex/scripts/role.mjs:215-237`).

`aipex/bin/aipex-role:1-2` imports `aipex/scripts/role.mjs`; `aipex/bin/aipex-resolve:1-2`
imports `aipex/scripts/resolve-specialist.mjs`. Both are Node shebang shims and do
not duplicate implementation.

The hook has no arguments for a model, workspace or role. Workspace discovery,
session-ID precedence and JSON handling are delegated to the role script and
common helpers.

## 3. Limits

- The hook is Claude-specific; Codex and Gemini receive installer Markdown blocks. Other harnesses, their hooks and the degradation matrix: [Spec 020](020-harness-contract.md).
- The hook must stay valid JSON and factual; missing role data is not an order.
- `${CLAUDE_PLUGIN_ROOT}` is resolved by the harness, so a clone path is not embedded.
- Role context is capped at 1,200 characters (Spec 014): `aipex/scripts/lib/context-budget.mjs` replaces an over-budget context with one explicit `OVER_BUDGET` line, never a cut text (Spec 021 §3.2, phase 2 slice 0).

## 4. Acceptance criteria

- Plugin and marketplace manifests parse and identify one local plugin.
- SessionStart covers the four listed lifecycle events and invokes role context.
- `hooks/hooks.json` also registers one `PreToolUse` hook (`scripts/guard.mjs`, matcher `Task|Agent|Bash`), the explicit-model guard owned by [Spec 010](010-router.md) §3.10; this spec does not own its contract.
- Role and resolver shims execute under plain Node and preserve their exit behavior.
- A non-workspace hook invocation returns `{}` with exit 0.
- Hook output contains no repository clone absolute path.

## 5. Gaps

- No test invokes Claude's marketplace parser or simulates each SessionStart matcher.
- The hook manifest has no explicit timeout or error policy; failure behavior is left to the harness.
- The 1,200-character budget is enforced by `aipex/scripts/role.mjs context` and by `aipex/tests/budget.test.mjs` (Spec 021 §3.2).

## 6. Context cost

The hook's measured workspace payload is 152 characters, about 38 estimated
tokens, and outside a workspace it is zero (`specs/014-token-budget.md:28-36`).
Only role context should be injected; detailed method files stay demand-loaded.
