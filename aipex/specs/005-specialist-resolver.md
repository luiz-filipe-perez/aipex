# Spec 005: Specialist resolver

Status: implemented (retroactive)

## Index

1. Problem
2. Contract
3. Limits
4. Acceptance criteria
5. Gaps
6. Context cost

## 1. Problem

The resolver maps a repository, optional package and role to exactly one
specialist persona. It validates `.aipe/brain.yaml`, `.aipe/personas.yaml`,
installed skills, reference copies and workspace confinement before returning a
dispatchable JSON result.

## 2. Contract

CLI: `node aipex/scripts/resolve-specialist.mjs --check`, or
`--repo REPO [--package PACKAGE] --role dev|dev-fullstack|qa|cortex`, or
`--persona NAME [--repo REPO --package PACKAGE]`
(`aipex/scripts/lib/resolve-core.mjs:563-592`). `--workspace`, `--registry` and
`--brain` override discovery. `dev` aliases `dev-fullstack`
(`aipex/scripts/lib/resolve-core.mjs:9-10`).

The brain has exactly one `context.coordinator`, at least one repo, and repo
path plus package name/path/group fields. Paths are resolved with symlink-aware
`realResolve`, confined to workspace/repo, and duplicate physical package paths
are rejected (`aipex/scripts/lib/resolve-core.mjs:255-316,367-391`).

The registry has exactly one matching coordinator and specialist records with
unique names/routes. Specialist roles are `dev-fullstack` or `qa`; package names
can resolve through a group alias, but aliases mapping to two canonical
packages are invalid (`aipex/scripts/lib/resolve-core.mjs:433-508`).

Each persona must live under `<repo>/.claude/skills/<slug>`, have a non-symlink
`SKILL.md`, and match a non-symlink reference copy under
`<workspace>/.aipe/personas/<repo>/<slug>`. Bytes must match; the result includes
SHA-256 (`aipex/scripts/lib/resolve-core.mjs:398-429`).

Output is one sorted JSON object with `schema: aipe.specialist-resolution/v1`,
paths, persona, role, package/group, `dispatchable`, and optional
`dispatch_blocker: PACKAGE_PATH_MISSING` (`aipex/scripts/lib/resolve-core.mjs:511-556`).

Exit codes: 0 resolved or valid `--check`; 2 usage; 3 invalid registry/path or
workspace; 4 no match/not found/scope mismatch; 5 ambiguous selection
(`aipex/scripts/resolve-specialist.mjs:3-9`, `aipex/scripts/lib/resolve-core.mjs:594-685`).

Role `cortex` ([Spec 023](023-cortex.md) §3.9). AIPEx never writes `.aipe/`, so Cortex personas live in the
overlay registry `personas.cortex.yaml` in the workspace state tree (`.aipex/personas.cortex.yaml`), with the record
shape of `personas.yaml` and role `cortex`; the overlay is optional and is read only for `--role cortex` and for
`--persona`. A repo persona sits in `<repo>/.claude/skills/<slug>/SKILL.md` with a byte-equal reference copy at
`<workspace>/.aipex/personas/<repo>/<slug>/SKILL.md`. The general Cortex has `repo: null`, lives at
`<workspace>/.claude/skills/<slug>/SKILL.md` and keeps its reference copy at `.aipex/personas/_general/<slug>/SKILL.md`.
`--repo <r> --role cortex` returns that repo's Cortex, or the general one with warning `CORTEX_GENERAL_FALLBACK`;
`--role cortex` without `--repo` returns the general one. The JSON gains `warnings: []` (always present, empty by
default; the one field added to schema `aipe.specialist-resolution/v1`). Exits as above.

## 3. Limits

- The YAML reader accepts only the exact line-based subset emitted by AIPe.
- Every path is confined; symlinks cannot escape a workspace, repo or persona directory.
- A resolver result does not dispatch a worker; it only names and validates one.

## 4. Acceptance criteria

Tests cover the full matrix, `--check`, workspace discovery, reverse lookup,
aliases, missing package dispatchability, role aliases, scope, ambiguity,
selector errors, Portuguese messages, duplicate/invalid registries, symlinks,
hashes, confinement and explicit files (`aipex/tests/resolve-specialist.test.mjs:63-196,200-486`).

## 5. Gaps

- There is no YAML dependency or schema migration; unsupported constructs fail as registry invalid.
- The command returns a valid result for a missing package path but leaves dispatchability to the caller.
- The public resolver has no machine-readable warning array; diagnostics are stderr strings.

## 6. Context cost

The resolver is demand-loaded as a script and emits no SessionStart context.
Its JSON output is a contract for the caller, not injected instruction text, so
Spec 014 fixed-context caps do not apply to the resolver body.
