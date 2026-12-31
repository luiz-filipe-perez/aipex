# Spec 012: Configuration management after setup

Status: implemented (2026-12-04; see [STATUS-AUDIT](STATUS-AUDIT.md)). Implemented: `config show --effective`, `config get`, `config set`, `config unset`, `explain`, `history`, `undo` (keys, overrides, adjustments, `account add`, `catalog apply`, `reset --all-state`), `reset` (including `--all-state`), `import`, `validate`, `config migrate`, `profile list|use|diff|create`, `export`, `overrides list|cancel|extend`, `pause`/`resume`, `init --only`, `catalog refresh`/`apply`, `doctor` configuration findings (§8) and `doctor --fix-safe`, the SessionStart override line, the `config-chat` skill and the generated `policy`/`config`/`accounts`/`catalog`/`plans` schema files with `x-layers`/`x-risk`. Left out by decision (2026-12-02): `config edit` and `profile create` opening an editor (they would run `$VISUAL`/`$EDITOR` on an interactive terminal; the way to hand edit is to edit the file and run `aipex config validate`), and a real migration step (every schema is at version 1, so `config migrate` reports and refuses a newer file; the step table goes in when a schema moves to 2). Scope: how a user views, changes, overrides, shares and audits AIPEx configuration after `aipex init`.

### Decisions of the restante slice (2026-12-02; the owner may override)

- **One gate.** `unset`, `reset` and `import` go through the same journaled writer and approval gate as `set`: the effect is judged by comparing the effective configuration before and after. `--yes` alone is never a human. `reset` and `import` always ask for the person's yes, even when they only lower, because they change many keys at once (the more restrictive reading of 4.3); `unset` asks when the fall-through raises, and always on the workspace layer.
- **`reset`** works on the user and workspace layers, takes a snapshot (through the writer), skips `policy.pause` (only `pause`/`resume` change it) and unknown hand-written keys, and `undo` restores it. `--keys` is a `*` glob over dotted keys.
- **`import`** reads one regular local file (no URL, no link, at most 64 KB), schema `aipex/preset/1` only, top-level keys from a closed list. Each leaf must be a known key the target layer may hold: no `null`, no wildcard, no command key, no account key, no `policy.pause`, and a secret-shaped string anywhere in the text refuses the whole file. Default layer is `workspace`; a user-only key there exits 7, any other defect exits 3, and nothing is written. The journal actor is `import`. A looser workspace value is applied by the writer's own check and reported as `WORKSPACE_LOOSENS`.
- **`validate`** only reads: loader errors and warnings, a secret-shaped string in any layer file, `SCHEMA_NEWER`; `--file` checks a preset the way `import` would.
- **Newer schema.** A write command (`set`, `unset`, `reset`, `import`) refuses a file whose `version` is above 1 with `SCHEMA_NEWER` (exit 3) instead of rewriting it as version 1 (A38).
- **`doctor --fix-safe`** deletes only snapshot folders beyond both the newest 20 and 90 days, named as a change id, never a link; it changes no configuration value, so it asks nothing.
- **Schemas.** `schemas/policy.schema.json` and `schemas/config.schema.json` are generated from the key table by `node scripts/gen-schemas.mjs`; a test fails when they drift or a property lacks `x-layers`/`x-risk` (A8). Tests: `tests/config-rest.test.mjs`.

### Decisions of the doctor slice (2026-12-04; the owner may override)

- **`CONFLICT_LAYERS`** compares configured layers (`user`, `workspace`, `session`), excluding `default`, and fires when two of them set the same key to different values (showing the winning layer).
- **`CATALOG_STALE` & `PLANS_STALE`** fire when `updated` is missing/invalid or older than 30 days (`now - Date.parse(updated) > 30d`; severity by the date's owner, §8); the CLI model-discovery branch of `CATALOG_STALE` stays out of scope here.
- **`CLOCK_SKEW`** compares `now` against the newest valid timestamp already recorded in existing state files (`user`/`workspace` `journal.jsonl`, `overrides.json`) without creating any file, firing when `now` is more than 5 minutes behind it.
- **`EXEC_IN_SHARED`** inspects workspace `policy.json` and `config.json` for command keys (`/command/i` or `limits.cli`); when `loadEffectiveConfig` fails only with `EXEC_FORBIDDEN`, `doctor` still emits `EXEC_IN_SHARED` in `findings` and exits 4.
- **`SECRET_IN_CONFIG`** reuses the `config validate` secret detector across `user` (`policy`, `config`, `accounts`, `catalog`, `plans`, `overrides`) and `workspace` (`policy`, `config`) files, never printing the secret value.
- **`ENV_BILLING_TRAP`** warns when a `subscription` account's harness has a pay-per-use API key env var set (`claude`: `ANTHROPIC_API_KEY`, `CLAUDE_API_KEY`; `codex`: `OPENAI_API_KEY`, `CODEX_API_KEY`; `gemini`: `GEMINI_API_KEY`, `GOOGLE_API_KEY`; `kimi`: `KIMI_API_KEY`, `MOONSHOT_API_KEY`), naming the variable only and never fixing it.
- **`SCHEMA_OLD`** fires on layer files with integer `version < 1` or `schema` ending in `/0` (hand-written files without `version` remain version 1).
- **`JOURNAL_BROKEN`** checks existing `user` and `workspace` `journal.jsonl` files; fires if unreadable or any non-empty line is not a JSON object with `schema: "aipex/journal/1"`, `id`, valid `at`, `layer`, and `key`.

### Decisions of the accounts/catalog undo slice (2026-12-04; the owner may override)

- **Generated schemas for `accounts`, `catalog`, `plans`.** `scripts/lib/schema-gen.mjs` and `node scripts/gen-schemas.mjs` also generate `aipex/schemas/accounts.schema.json`, `catalog.schema.json` and `plans.schema.json` from the Spec 010 §3.4/§4.1 and Spec 016/012 §7.1 contracts, with `x-layers: ["user"]`, `x-risk`, `description_en` and `description_pt` on every property. Existing runtime validators in `config-core.mjs` and `catalog.mjs` stay unchanged; the schemas describe them and A8 in `tests/config-rest.test.mjs` verifies all five generated schemas.
- **`undo` of account and catalog changes.** `aipex undo [id]` reverts `accounts[id].*` / `approvers.*` (`via: init`, including `aipex account add`) and `catalog.rungs.*` (`via: catalog`, from `aipex catalog apply`) through `applyChange` (`config-write.mjs`) and the §4.3 `gate`, appending a new journal entry with `revertOf` and never rewriting history.
- **Approval and billing.** Reverting any `billing`, `plan`, `pool`, `payer`, `approver`/`approvers.*`, `hardLimit`, or restoring a removed account always requires a human yes (`--yes` alone is never human); restoring a paid account (`subscription`, `api-personal`, `api-company`) or raising/removing `hardLimit` sets `raisesSpend: true`. `billing` is never inferred (missing/null stays `unknown`). Undoing a `catalog apply` change that restores or alters a rung's `model`, `class`, `gate`, or un-retires a rung sets `raisesSpend: true` and requires a human yes.
- **No undo of an undo.** An entry with `revertOf` is not a target of `undo` (it exits 6, `UNKNOWN_CHANGE`, as key undo already did before this slice); to redo, apply the change again (`account add`, `catalog apply`, `config set`).
- **`hardLimit.per`.** The schema lists `day`, `month` and `credit` because the loader accepts all three (`lib/config-core.mjs`); the spend ledger enforces only `day` and `month`, so a `credit` limit is described, not paced.
- **Conflicts.** A later open journal entry touching the same account id (`accounts[id].*`), approver (`approvers.<name>`), or rung (`catalog.rungs.<id>`) emits `UNDO_CONFLICT` and requires a human yes (exiting 5 without one), matching key undo.

### Decisions of the closing slice (2026-12-04; the owner may override)

- **`reset --all-state`.** Resets the `user` and `workspace` (when present) configuration layers (`policy.json`, `config.json`, skipping `policy.pause` and unknown hand-written keys, same as `reset`) and removes the user state files `overrides.json`, `limits.json`, `hints.json`, `approvals.json`, and `reviews/`. Always keeps `journal.jsonl`, `snapshots/`, `value.jsonl`, `runtime-pins.json`, `migrations/`, `accounts.json`, `catalog.json`, and `plans.json` (accounts are never deleted by reset, and `billing` never changes). Before writing or deleting, takes a snapshot of everything it will change or remove (`state/snapshots/<id>/...`), records one journal entry (`actor: { kind: 'reset', label: 'cli' }`, with the list of affected files), and `aipex undo <id>` restores the files from that snapshot. Always requires a human yes (`--yes` alone is never human); `--dry-run` lists what would be changed or removed without writing; never follows symlinks and never deletes outside the user directory (`safe-fs`).
- **`CATALOG_STALE` (new-model discovery branch).** In addition to age (`> 30d`), `doctor` inspects the latest catalog review in `state/reviews/cr-*.json` (written by `aipex catalog refresh --review`). When that review is valid, its `catalogHash` matches the current merged catalog's hash, and its `changes` include `kind === 'new-model'` entries, `doctor` emits `CATALOG_STALE` with the `newModels` count. `doctor` stays read-only and never runs a harness CLI.
- **`reset --all-state` token bind.** The bind is the target list without `state/approvals.json`: issuing the token (dry run) and spending it (apply) both rewrite that file, so tying the token to it made it void itself; the token stays single use and still refuses any other change to the target set.
- **`reset --all-state` concurrency.** After the gate it takes the writers' own locks (`approvals.json.lock`, `overrides.json.lock`, alphabetical order, released in a `finally`), reads every target again and compares the bytes with those read before the gate (`approvals.json` is read fresh, since the gate spends the token in it); any difference ends in `CONFIG_CONCURRENT` (a lock held elsewhere, in `CONFIG_BUSY`) with nothing written, otherwise snapshot, journal entry and removal all happen under the locks.
- **`reset --all-state` snapshot and undo bytes.** Targets are read, snapshotted and restored as Buffers (`readRegularIn(..., { raw: true })`, `writeGuarded` with a Buffer), so invalid UTF-8, CRLF and a missing final newline come back byte for byte.
- **`reset --all-state` token bind (r2).** The bind is now the sha256 of each target's bytes (layer files and state files), always without `approvals.json`; a new override, a new key or a new file after the dry run voids the token (exit 5).
- **`reset --all-state` removal by rename (r2).** After the snapshot copies are written, each state target (and `reviews/` as one folder) is renamed atomically into `snapshots/<id>/.moved/`, and the moved bytes are compared with those read under the locks. A difference means a lock-free writer got in: every rename is reversed, the half snapshot is removed, nothing is journaled, exit 9. Otherwise the journal and the layer rewrites follow and `.moved/` is deleted. A rename refused by the OS (EPERM/EBUSY on Windows) is reversed and gives `RESET_BUSY`. Limit: the layer files (`policy.json`, `config.json`) are rewritten, not removed, so a lock-free write to them in the last milliseconds can still be lost; a lock shared with `applyChange` is a follow-up, not built.
- **`reset --all-state` aborted after the token was spent (r2).** `RESET_BUSY` and `RESET_CONCURRENT` (both exit 9) tell the user the token is spent and to run `--dry-run` again for a new one (en and pt). A failure while releasing a lock never hides the original error.
- **`reset --all-state` journal failure (r3).** If the journal append fails after the renames (ENOSPC, a read-only `journal.jsonl`), every rename is reversed, the half snapshot is removed and the command exits 9 `RESET_JOURNAL_FAILED` (en and pt); nothing stays outside its place without an entry.
- **`reset --all-state` failed way back (r3).** If a reverse rename also fails (or a file reappeared at its place), the exit is 9 `RESET_STRANDED`, which names `snapshots/<id>/.moved/` so the files can be copied back by hand; it never says "Nothing was removed".
- **`reset --all-state` refused move (r3).** A rename the OS refuses (EXDEV, EBUSY, EPERM) is `RESET_MOVE_FAILED` with the error code; `RESET_BUSY` stays only for a lock held by another process.
- **Torn journal line (r4).** On a failed journal append the reset cuts `journal.jsonl` back to its size before the append (`truncateSync`), so an ENOSPC partial write leaves no fragment. `writeGuarded({ append })` also starts a new line when the file does not end in `\n`, for every journal writer, so an old fragment can never swallow the next entry.
- **`RESET_STRANDED` text (r4).** Says to copy the contents of `.moved/` into the aipex folder that holds `state/`, with the example path, so nobody ends in `state/state/`.
- **Error code fallback (r4).** A move or journal failure without `code` reports `e?.code || e?.id || e?.message`, never an invented `EIO`.
- **Message fill (r5).** `{key}` and `{hint}` are replaced everywhere in a message (`split/join`), so `RESET_STRANDED` names the real `.moved/` path at each of its three places, en and pt.
- **Journal created by a failed append (r5).** If there was no journal before and the append fails, the reset removes the `journal.jsonl` it created instead of leaving it empty; with a journal before, it is cut back to its old size.
- **Follow-up, closed (R2-N5).** One common lock, `state/config.lock` (`acquireConfigLock`, same `acquireLock` protocol), is taken by `applyChange` (so init, pause, value, catalog and undo), `writeLayer` (after the gate, around the prune and the apply), `reset --all-state` and its undo (after their gate, released last in the `finally`) and `hints off`. Not taken: `writeOverrides`, `consumeApproval`/`issueApproval`, runtime pins, value record/delete, handoff and cortex take only their own specific lock, and none of them takes the common one afterwards, so there is no cycle; `migrate` is a one-off with its own lock; `limits.json`, `hints.json` and `reviews/` writers have no lock, and the reset's rename-then-compare catches them. Order: the common lock first, then the specific ones (approvals, overrides) alphabetically. It is reentrant inside one process (a nested take only counts), so `writeLayer` and the `applyChange` inside it never deadlock; nothing waits for a person while holding it. Busy: `CONFIG_BUSY` (`applyChange`, `writeLayer`, `hints off`; exit 9 in pause, init, value and catalog too), `RESET_BUSY` (reset and its undo). Tests in `tests/config-lock.test.mjs`.
- **Follow-up, closed (R2-N2).** The way back no longer checks then renames: `restoreNoClobber` (`safe-fs.mjs`) hard-links the moved file back (EEXIST if a lock-free writer created it meanwhile, atomic), then removes the source; where hard links fail (EPERM/EXDEV) it copies with `COPYFILE_EXCL`. EEXIST counts as "not put back": the file stays in `.moved` and the abort reports `RESET_STRANDED`. The reviews folder keeps a plain rename (POSIX refuses it over a non-empty folder). Tests in `tests/config-last.test.mjs`.
- **Follow-up, closed.** `approvals.json` keeps mode 0600 through snapshot and undo (QA N3): the snapshot copy and the undo write now carry the source file's mode explicitly (`mode` option of `writeGuarded`); other files are unchanged. Test in `tests/config-last.test.mjs`.

Related: router ([010](010-router.md)), [Spec 013](013-project-adjustments.md), [Spec 017](017-usage-limits.md) (usage limits), [Spec 019](019-agentistics-adapter.md) (optional Agentistics adapter).
Names: CLI `aipex`, env prefix `AIPEX_`. Paths: see [Spec 015](015-state-paths-migration.md), the single source of the tree. Effective object: [Spec 016](016-effective-config.md).

## 0. Principles

1. One file per concern, one owner layer per key. A key has exactly one layer where it may be written for risky values.
2. Facts and choices are separate: catalog and plans are facts, policy is choice, accounts are personal facts.
3. Anything that executes a command, holds a secret, or states how someone pays lives only at user level.
4. The AI never infers `billing`. Unknown stays `unknown` until a human sets it. `unknown` is never treated as any billing kind: such an account receives no routed work, and the router asks the billing question (Spec 016 §3.3).
5. Every write is journaled, diffable and undoable. No silent edits.
6. A change that raises spend or permissiveness needs a human yes, at every permissiveness level including 3.
7. Plain language first: every key has a one-sentence explanation in `en` and `pt`.
8. Scripts: Node 18+, no external dependency, `node:` only. Same behavior on Linux, macOS, Windows.

## 1. Layers and precedence

Order, lowest to highest: `default < user < workspace < session`.

| Layer | Location | Written by | Shared via git | Lifetime |
|---|---|---|---|---|
| default | built into the package | release | n/a | per version |
| user | user directory of Spec 015 §3.2 (file names in §7.1) | the person, `aipex config`, the skill | never | permanent |
| workspace | workspace directory of Spec 015 §3.1 (file names in §7.1) | the team, `aipex config --layer workspace` | yes, designed to be committed | permanent, reviewed in PRs |
| session | env `AIPEX_*`, one-off flags, temporary overrides (section 5) | the person, the skill | never | until expiry or process end |

Environment variable mapping: key `policy.permissiveness` becomes `AIPEX_POLICY_PERMISSIVENESS`. Dots become underscores, upper case. Arrays and objects use JSON text.

### 1.1 What may live in each layer

| Content | default | user | workspace | session |
|---|---|---|---|---|
| Profile name, `policy.leadership.harness`, `policy.leadership.mode`, `policy.leadership.harnesses` (user and session only; mode per Spec 010 §4.4, owner decision 2026-11-24), permissiveness, mix targets, caps, brakes, `neverUse`, QA rules | yes | yes | yes, tighten-only (see 1.2) | yes |
| `cortex.approval` (`ask-first`, `leader-choice`), `cortex.caps.perLeader`, `cortex.caps.perManager`, `cortex.caps.perDayTokens`, `cortex.budget.tokens` ([Spec 023](023-cortex.md) §3.3, §3.7) | yes | yes | yes, tighten-only (`approval` only `ask-first`) | yes |
| `cortex.budget.cost` ([Spec 023](023-cortex.md) §3.7) | no | yes | no | no |
| `policy.pause` (boolean, default `false`): the owner's explicit stop switch ([Spec 010](010-router.md) §5.2, owner decision 2026-11-25). A workspace value is ignored as `WORKSPACE_LOOSENS`; a session value (override or environment) is `LAYER_FORBIDDEN`, because neither carries the owner's own order | yes | yes | no | no |
| `limits.sources`, `limits.ttlMinutes`, `limits.paceTolerancePct` (Spec 017 §3.7) | yes | yes | yes, tighten-only | yes |
| `limits.readers.<harness>.enabled` (Spec 027 §3.6; opt-in for `networkByCli: true` readers) | no | yes | no | no |
| `value.enabled`, `value.minSample` (Spec 028 §3.1; voluntary local ledger, `minSample >= 10`) | no | yes | no | no |
| `agentistics.mode` (Spec 019 §3.1; Nay has no key of her own, owner decision 2026-11-24) | yes | yes | `off` only | no |
| `hints.agentistics`, `hints.periodDays` (Spec 019 §3.6) | yes | yes | no | no |
| Task-type table overrides `policy.kinds` (class, effort) | yes | yes | yes, tighten-only | yes |
| Account profile (`accounts.json`, field names of Spec 016 §3.2): `billing`, `plan`, `pool`, `windows`, `hardLimit`, `approver`, plus the `payer` contact of a pool | no | yes | no | no |
| Approver identities and contacts (`approvals.approvers`, in `accounts.json`) | no | yes | no | no |
| Anything that runs a command (`limits.cli.<harness>.command`, hook paths, CLI probes, custom scripts) | no | yes | no | no |
| Personal usage facts: `limits.manualCaps` (Spec 017) | no | yes | no | no |
| Secrets, tokens, API keys, vault references | no | no (never stored; only a vault reference name) | no | no |
| Catalog and plan facts | yes | yes (local edits) | no | no |
| Language, editor, color | no | yes | no | yes |
| Team preset (profile choice plus tighten-only limits, no personal facts) | no | import target | yes | no |

Why: the workspace layer travels by git to other people and other machines. A command there is remote code execution on checkout; a billing fact there leaks how someone pays; a secret there is a leak.

### 1.2 Tighten-only rule for the workspace layer

For risk keys the workspace may only move toward stricter than the user layer:

| Key | Tighten means |
|---|---|
| `policy.preset` | `conservative` over `moderate` over `liberal` (Spec 016) |
| `policy.permissiveness` | lower number, compared per billing kind; a scalar or a per-billing map, the effective object always holds the map (Spec 016) |
| `policy.caps.*` | lower ceiling |
| `cortex.caps.*`, `cortex.budget.tokens` | lower number ([Spec 023](023-cortex.md) §4) |
| `cortex.approval` | `ask-first` only |
| `policy.neverUse` | add entries, never remove |
| `policy.gates.human`, `policy.gates.reason` | add entries, never remove |
| `policy.profile` | `frugal` over `balanced` over `max-quality` |
| `policy.kinds.<k>.class`, `.effort` | lower or equal (the Spec 010 silent floor still applies) |
| `policy.brakes[].atPct` | lower percentage |
| `policy.brakes[].reserveUnits` | higher reserve (capacity units; an `atPct` is compared after conversion, Spec 017 §3.7, owner decision 2026-11-24) |
| `policy.brakes[].maxFronts` | lower number |
| `limits.ttlMinutes.*`, `limits.paceTolerancePct` | lower number (Spec 017) |
| `limits.sources` | remove entries only |
| `agentistics.mode` | `off` only (Spec 019; `off` also removes Nay) |

A looser workspace value is ignored, reported by `doctor` as `WORKSPACE_LOOSENS` with the ignored value, and shown in `--source` as `workspace (ignored: looser than user)`. A workspace value for a user-only preference key (`hints.*`, `policy.leadership.*`, language, editor) counts as looser and is ignored the same way. A workspace value for an account, approver, command or secret key is not ignored: the load fails with `LAYER_FORBIDDEN` or `EXEC_FORBIDDEN` (Spec 016 §3.6), because the file already leaked or executes. A person who wants it looser changes it at the user layer.

### 1.3 Merge semantics

Objects merge key by key. Scalars replace. Arrays replace unless the key is declared `union` (`neverUse`, `gates.human`, `gates.reason`) in the schema. `policy.brakes` merges entry by entry, keyed by `(window, action)` (`blocked` for the blocked brake): a higher layer changes or adds an entry and never removes one, and the workspace's tighten-only rule applies per entry. Each layer is normalized before the merge (Spec 016 §3.1). `null` at a higher layer means "explicitly unset, fall back to the next lower layer".

### 1.4 Effective value with source

`aipex config show --effective --source` prints each key with value, winning layer, file and line, and the lower layers it overrode. Example:

```
policy.permissiveness  2   user (~/.aipex/policy.json:7)   overrides: default=1
policy.profile         frugal  session (override ov-3, expires 2026-11-27 18:00)   overrides: workspace=balanced, user=balanced
policy.caps.parallel.max  3  workspace (.aipex/policy.json:12)  (tighter than user=4)
```

`--effective --json` returns the Spec 016 object as `data`; the router receives the same object and never reads these files.

## 2. CLI

All commands accept `--json` (stable machine output, one document on stdout, human text to stderr), `--layer default|user|workspace|session`, `--workspace <dir>`, `--lang en|pt`, `--no-color`, `--quiet`. Without `--layer`, reads are effective and writes go to the layer that owns the key (user for personal keys, user by default for the rest; `--layer workspace` for team policy).

| Command | Behavior |
|---|---|
| `aipex config show [--effective] [--source] [--layer L] [--keys glob]` | Raw layer content, or merged result. `--source` adds winning layer, file and, when the parser can give it, line. Secrets never exist, billing facts are shown only when the layer is user |
| `aipex config get <key> [--source]` | One value. Exit 6 if the key is unknown |
| `aipex config set <key> <value> [--layer L] [--why "..."] [--expires 2h\|ISO] [--dry-run] [--yes]` | Validates against schema, shows diff and effect sentence, applies. `--expires` makes it a temporary override (section 5) instead of a file edit |
| `aipex config unset <key> [--layer L]` | Removes the key at that layer so a lower layer shows through |
| `aipex config edit [--layer L] [--file config\|policy\|accounts]` | **Not built, by decision (2026-12-02), see the header.** Designed: opens the layer's file (default `policy`) in `$VISUAL`, then `$EDITOR`, else a platform default. Safe: edits a temp copy, validates on close, on error reprints the plain-language errors and offers re-open, discard or save-as-draft. Never evaluates the file. Refuses a command from `$EDITOR` that contains shell metacharacters; run as an argv array, no shell |
| `aipex profile list` | Built-in `frugal`, `balanced`, `max-quality`, `custom`, plus user presets, with one-line effect |
| `aipex profile use <name> [--layer L] [--until <time>]` | Switch profile. `--until` creates a temporary override |
| `aipex profile diff <a> [<b>]` | Field-by-field difference, with effect in words. `<b>` defaults to the current effective profile |
| `aipex profile create <name> [--extends balanced]` | New `custom` profile at user layer, opens an editor on the overrides only |
| `aipex reset [--layer L] [--keys glob] [--all-state]` | Reset a layer or keys to the layer below. Always takes a backup snapshot first. Requires `--yes` or an interactive confirm |
| `aipex history [--since 30d] [--key k] [--layer L]` | The journal (section 3) |
| `aipex undo [<change-id>] [--dry-run]` | Reverts one change (default: last). Also an adjustment change (§3). If later changes touched the same key, shows the conflict and asks |
| `aipex export [--out file] [--preset-name n]` | Writes a shareable preset. Strips every personal fact (see 4.3) |
| `aipex import <file\|url-free path> [--layer workspace\|user] [--dry-run]` | Validates, rejects anything the target layer may not hold, shows diff, applies after a yes |
| `aipex validate [--layer L] [--file f]` | Schema and cross-file checks. No writes |
| `aipex doctor [--fix-safe]` | Findings with id, severity, plain explanation, suggested command. `--fix-safe` applies only changes that lower or keep spend |
| `aipex explain <key> [--lang]` | What the key does, allowed values, default, effect of each value, which layer may hold it, current value and source |
| `aipex init --only <section>[,<section>]` | Partial onboarding (section 6) |
| `aipex overrides list\|cancel <id>\|extend <id> <duration>` | Manage temporary overrides |
| `aipex catalog refresh [--review]` | Section 6.3 |
| `aipex config migrate [--dry-run]` | Section 7.3 |
| `aipex pause [--reason "<words>"]` / `aipex resume` (`[--dry-run] [--json] [--lang en\|pt]`) | The owner's stop order: sets or clears `policy.pause` in the user layer, section 2.3 |

### 2.1 JSON output contract

`--json` always returns `{ "ok": bool, "command": str, "data": ..., "warnings": [{id, message}], "errors": [{id, key, message_en, message_pt, hint}], "needsApproval": null | {id, summary, raisesSpend, raisesPermissiveness}, "schemaVersion": n }`. Agents must treat `needsApproval != null` as "stop and ask a human".

### 2.2 Exit codes

| Code | Meaning |
|---|---|
| 0 | ok |
| 1 | unexpected error |
| 2 | usage error (bad flag, missing argument) |
| 3 | validation failed (schema or cross-file) |
| 4 | doctor found problems (warnings or errors, see JSON) |
| 5 | needs human approval, nothing applied |
| 6 | unknown key or profile |
| 7 | layer not writable or not allowed for this key (for example a command in workspace) |
| 8 | migration required before this command can run |
| 9 | concurrent change detected (file changed since read), retry |
| 11 | wait: nothing opens now and the work is not refused; it resumes when a front frees or at the reset named in the payload (same code as the router; owner decision 2026-11-25) |
| 14 | stopped by the owner's explicit order (`policy.pause`, a spend cap); only the owner lifts it (same code as the router; owner decision 2026-11-25) |

Router exits (Spec 010 §3.8): 10 needs approval or a written reason; 12 billing question; 13 catalog gap or no candidate; 11 and 14 are shared. No automatic brake exits 14: AIPEx decelerates near a ceiling and never stops on its own (owner decision 2026-11-25). Exception kept for phase-1 compatibility: `aipex-role inherit` exits 4 when the predecessor record is missing (Spec 004, Spec 018 §3.3); `aipex status` is a second explicit exception and reserves exit 4 for `--strict`, so ordinary status keeps exit 0 even when doctor finds warnings or errors; 4 keeps its doctor meaning for every other `aipex` command. Decided by consolidator; owner may override.

### 2.3 `aipex pause` and `aipex resume` (owner decision 2026-11-25)

The one-line form of the owner's stop order (Spec 010 §5.2 exit 14 `OWNER_PAUSE`; row `policy.pause` in 1.1 and 4.3). `aipex pause [--reason "<words>"] [--dry-run] [--json] [--lang en|pt]` sets `policy.pause: true`; `aipex resume [--dry-run] [--json] [--lang en|pt]` sets it to `false`.

- **Owner only, user layer only.** The write goes through `aipex/scripts/lib/config-write.mjs` (journal first, one change id, `via: pause`, `why` is the reason or "owner order"), never the workspace or session layer. The owner's yes is the one `aipex init` and `aipex account add` use (6.1, 6.2): an interactive confirm at a terminal, or a single-use approval token (`--dry-run` at a terminal writes the token to that terminal only; the command is then run again with `AIPEX_HUMAN_APPROVAL=<token>`). The token binds the order and the reason. Without a terminal and without a valid token the command is refused with `OWNER_ORDER_REQUIRED` (exit 5) and nothing is written. The owner's yes is asked for and journaled, so an agent that keeps the contract never pauses or resumes on its own judgment (4.3); the check looks at the terminal and the token, so it does not stop an agent that fakes a terminal, and hardening it is the owner's design call (it also covers `init` and `account add`). A token that is wrong or for another order is `OWNER_ORDER_INVALID` (exit 5).
- **Idempotent.** Pausing a paused AIPEx, or resuming a running one, exits 0 with a note (`PAUSE_ALREADY`, `RESUME_ALREADY`), writes nothing and asks nothing.
- **Exit codes** (2.2): 0 done or already so; 2 usage; 3 `policy.json` is not readable (`POLICY_UNREADABLE`, nothing is written, the message says to fix or delete it) or the write itself broke the configuration (the old file is put back). Only the file this order writes is checked: an unrelated broken user file such as `accounts.json`, or an error that was already there, never blocks the owner's order (`route` still refuses to open work until it is fixed); 5 owner order required, not confirmed or no answer; 9 the file changed meanwhile.
- **`--json`** prints the 2.1 envelope with `command` `pause` or `resume` and `data` `{ paused, changed, changeId }`; every error carries `id`, `message_en` and `message_pt`, usage errors (exit 2, `PAUSE_USAGE`) included; `--reason` takes the next word as its value only if it does not start with `--`. `--dry-run` shows the change (`needsApproval.summary` with `--json`, a plain line otherwise) and writes nothing (it only issues the token, as above).
- **Visibility.** `aipex config show --effective` already shows `policy.pause` and its source; `aipex status` and `doctor` are not changed here (Spec 024 is pending the owner).

Messages (7.2): `PAUSE_DONE`, `RESUME_DONE`, `PAUSE_ALREADY`, `RESUME_ALREADY`, `OWNER_ORDER_REQUIRED`, `OWNER_ORDER_INVALID`, `PAUSE_USAGE`, in en and pt.

## 3. Journal, history and undo

File: `state/journal.jsonl` in the user directory for user and session layers, `journal.jsonl` in the workspace directory for workspace layer changes (Spec 015 §3) (contains no personal facts; actor is a label, not an email).

One line per change:

```json
{"id":"ch-0042","at":"2026-11-23T14:02:11Z","layer":"user","key":"policy.profile",
 "from":"balanced","to":"frugal","actor":{"kind":"human|ai|import|migration|expiry","label":"cli"},
 "why":"saving the week","via":"cli|skill|editor|import","approvedBy":"human|none-needed",
 "raisesSpend":false,"raisesPermissiveness":false,"expiresAt":null,"revertOf":null}
```

Rules:
- `actor.kind=ai` always carries the `why` the AI proposed and the sentence the human saw.
- `undo` writes a new entry with `revertOf` set; history is append-only, never rewritten.
- **Undo of adjustments (013 A7, decided 2026-12-02 option b).** `undo <change-id>` (or the last change) accepts the journal entries of keys `adjustments.adj-N` (`via: adjust`; `expiry` entries are time-driven and never undone). It reverts only the item line: the journal carries `file`, `from` and `to` (the rendered line, `null` when absent). Rules: (1) the entry must belong to this workspace (`workspace` id and `root` real path equal), else `ADJ_UNDO_SCOPE` (exit 3); (2) the target is always `adjustments.local.md` or `adjustments.md` built from `paths.mjs`, chosen by the entry's `file` against that positive list, never a path read from the journal, and a file whose real path leaves the workspace state folder is refused (`ADJ_UNDO_SCOPE`); (3) the current line of that id must equal `to` (absent when `to` is `null`), else `ADJ_UNDO_CHANGED` (exit 9, nothing written): undo never overwrites a later edit; (4) `from` must parse as a valid item line with the same id, else `ADJ_UNDO_SCOPE`; (5) the team file needs a human yes through the §4.3 gate, the local file does not; `--dry-run` writes nothing; (6) it never grants an approval: a restored or re-edited item waits for `aipex adjust approve`, as after any edit; (7) the undo is journaled with `revertOf` and the file hash is re-checked before the write (exit 9). `approve` (from equals to) is not undone: `ADJ_UNDO_APPROVE` (exit 7, use `aipex adjust pause` or `remove`). A second `undo` of the same id finds nothing open (`UNKNOWN_CHANGE`, exit 6), so undo is idempotent.
- Before any multi-key write or `reset`, a snapshot goes to `state/snapshots/<id>/` in the user directory (Spec 015 §3.2; retention: last 20, or 90 days).
- Journal write failure aborts the config write (journal first, then file, then confirm).
- Writes are atomic: temp file, fsync, rename. A hash of the pre-read file guards against concurrent edits (exit 9).

## 4. Editing by conversation (skill `config-chat`)

### 4.1 Flow

1. User says something like "be more economical this week" or "let it use the flagship for design without asking".
2. The skill calls `aipex config show --effective --source --json` and `aipex explain` for relevant keys.
3. It maps the wish to keys using the table in 4.2, never inventing keys. If ambiguous, it asks one short question.
4. It runs `aipex config set ... --dry-run --json` and presents: the exact diff, the effect in plain words (one to three sentences), whether it is temporary, and what it costs or risks.
5. It waits for a yes. It applies with `--yes` only after a human message that approves that specific diff.
6. It confirms with the change id and how to undo ("say undo, or `aipex undo ch-0042`").

### 4.2 Wish to change mapping (examples)

| User says | Proposed change | Direction | Approval |
|---|---|---|---|
| "be more economical this week" | `policy.profile=frugal` as temporary override until end of week | lowers spend | no human yes needed at level >= 1; shown and applied; announced in one line. At level 0 asks |
| "stop using the biggest model for now" | `aipex config set freeze.classes frontier --expires 2h` (section 5) | lowers spend | same as above |
| "let it use the flagship for design without asking" | `policy.gates.human` remove the flagship entry for task type `design` only, plus `policy.gates.notify` add it | raises spend and permissiveness | always a human yes, at any level, with the cost note in words |
| "just decide, stop asking me" | `policy.permissiveness` 1 to 3 | raises permissiveness | always a human yes |
| "cap my weekend at 20 percent" | `policy.caps.spend.<harness>.weekPct=20` (Spec 016 §3.2 shape) | lowers | no yes needed |
| "I now pay per token on this one" | `accounts[id].billing=api-personal` or `api-company`, whichever the human says; if they did not say, ask (user layer) | changes rigor upward | human yes; AI may only propose it when the human states it |

### 4.3 Approval rules (hard)

| Change | Human yes needed |
|---|---|
| Raises spend: higher caps, looser mix, removing a `neverUse`, cheaper-to-costlier class shift, lifting a freeze | always, all levels |
| `cortex.approval: leader-choice` or higher Cortex caps (raise permissiveness or spend, [Spec 023](023-cortex.md) §3.3) | always, all levels |
| Raises permissiveness: higher level, removing `gates.human` or `gates.reason`, loosening brakes | always, all levels |
| `policy.pause`, either way (setting it stops the work; lifting it resumes spend) | always, all levels, and only from the owner's own words: an agent never pauses or resumes on its own judgment (owner decision 2026-11-25) |
| Changes `billing`, `plan`, `pool`, `payer`, `approvers` | always, and only when the human supplied the fact in their own words. The AI must not infer them from plan names, env vars, key formats or detected files. If undetectable, set `unknown` and say so |
| Lowers spend or permissiveness | not required at level >= 1; required at level 0 |
| Neutral (language, editor) | no |
| Any write to workspace layer | human yes (the change reaches other people when committed) |
| Anything executing commands | cannot be done by the skill; user edits at user layer by hand with `aipex config edit` |

The approval is enforced by the CLI, not by the skill alone: a `set` that raises spend or permissiveness without `--yes` and an interactive TTY confirm exits 5. `--yes` is accepted from a non-interactive caller only when the environment carries `AIPEX_HUMAN_APPROVAL=<token>` issued for that change id by a prior `--dry-run`. The token is written only to the interactive terminal (`/dev/tty`, the Windows console), never to stdout, stderr or `--json`; with no terminal, the dry run says the human must run it in one. Issued tokens are stored hashed with change id, expiry (15 minutes) and a used flag in the user state file `state/approvals.json` (Spec 015 §3.2), verified and single-use. The AI therefore cannot approve its own proposal through the output it reads.

Two more rules close ways to revive a token (`aipex/scripts/lib/approvals.mjs:10-15,33-66`):

- **Real clock** (`aipex/scripts/lib/approvals.mjs:10-15`). Issuing, checking and consuming a token read the real clock (`Date.now()`). The `now` option and `AIPEX_NOW` count only when the environment of the process carries `NODE_TEST_CONTEXT` (Node's test runner sets it in every test child). Without it both are ignored, so moving the clock back cannot revive an expired token. Setting `NODE_TEST_CONTEXT` by hand is a visible act in the command line, not something a tool does on its own.
- **File binding** (`aipex/scripts/lib/approvals.mjs:33-44,47-53,56-66`). A token is also bound to a `bind` string the caller passes at issue time: the sha256 of each user file the change will alter, read at that moment (`init` and `account add`: `policy` and `accounts`; `pause` and `resume`: `policy`; `catalog apply`: `catalog`, besides the review id in the change id). Checking and consuming pass the hash read again; if the file changed in between (for example a pause then a resume), the token does not hold: exit 5, `needsApproval`, nothing written. The stored entry keeps only the sha256 of `bind`.

### 4.4 Undo by conversation

"Undo that" maps to `aipex undo`. The skill shows what will revert and applies it; undo of a change that raised spend is itself a lowering and needs no yes, undo of a change that lowered spend (which would raise it) needs a yes.

## 5. Temporary overrides

Stored in `state/overrides.json` in the user directory (Spec 015 §3.2; per workspace id; never in git). Each override:

```json
{"id":"ov-3","workspace":"<id>","set":{"policy.profile":"frugal"},"freeze":null,"allow":null,
 "createdAt":"...","expiresAt":"2026-11-27T18:00:00Z","why":"saving the week",
 "createdBy":"human|ai","approvedBy":"human|none-needed"}
```

| Kind | Example command | Meaning |
|---|---|---|
| value override | `aipex profile use frugal --until fri` | any config key, applied at session layer |
| freeze | `aipex config set freeze.rungs <rung-id> --expires 2h` or `freeze.classes frontier` | the router treats matching rungs as unavailable; route returns the next candidate |
| harness hold | `aipex config set freeze.harnesses <harness> --expires 1d` | exclude a harness |
| allowance | `aipex config set allow <gate-ref> [--kinds design] --expires 2h` | raises spend, needs human yes |

The record's `freeze` is `{ "rungs": [], "classes": [], "harnesses": [] }` and its `allow` is `{ "target": "<gate-ref>", "kinds": [] }`, the shapes Spec 016 §3.2 reads into `overrides.freeze` and `approvals.allowances`.

Time syntax: `30m`, `2h`, `1d`, `fri`, `eow`, `eod`, ISO 8601. Weekday names resolve in the user's timezone at the next such day, end of that day unless a time is given. Maximum duration 30 days for lowering overrides and 7 days for raising ones; longer needs a normal layer edit.

Behavior:
- Expiry is evaluated lazily at every `aipex` call, router call and SessionStart, against the system clock. No daemon is required. Reads (the loader, `route`, SessionStart, `show`, `list`) only ignore an expired override in memory and write nothing; the next write command of this spec removes it from `state/overrides.json` and writes its `kind:expiry` journal entry. The next context digest says it ended.
- Visibility: SessionStart context includes one line per active override: "Override ov-3: profile frugal until Fri 18:00 (set by you)". `aipex config show --effective` marks them. `aipex overrides list --json` for agents.
- A session override beats workspace and user. A tighten-only workspace rule still applies unless the override came with a human yes and the key is user-level policy. Env variables and flags carry no human yes: they never loosen a workspace tighten-only value (ignored with `WORKSPACE_LOOSENS`).
- Clock skew or a missing clock: if the clock moves backwards more than 5 minutes, overrides are kept and a `doctor` warning `CLOCK_SKEW` appears; they are never extended silently.
- Cancel or extend: `aipex overrides cancel ov-3`; extending a raising override needs a yes.

## 6. Re-running setup partially

### 6.1 `aipex init --only`

Sections: `harnesses`, `accounts`, `leadership`, `profile`, `permissiveness`, `caps`, `brakes`, `approvers`, `mix`, `workspace`, `language`. The questionnaire for a section reuses the same questions as full onboarding, with the current value as default (Enter keeps it). The quick and full paths and their questions are Spec 010 §4.2. Changes are shown as a diff before writing; derived values marked `derivedFrom` are refreshed only when their source changed, and hand-edited values win and are shown in the diff as "kept (your edit)".

`aipex init --dry-run` with no terminal is read-only and issues no token; `aipex init --answers-template` prints an answers file to fill in (038 R2).

`aipex init --edit` stays an alias for "all sections, current values as defaults".

### 6.2 Adding an account or harness later

| Trigger | Behavior |
|---|---|
| New harness CLI detected by `doctor` or `aipex init --only harnesses` | Lists it as "detected, not profiled". Nothing is routed to it until it has an account entry and a catalog rung with a class |
| `aipex account add` (alias of `init --only accounts` for one entry) | Asks the harness and account identity (giving the `id` of Spec 016 §3.3), billing (explicit choice, default `unknown`), plan (for subscriptions), pool (company API), windows, hard limit and approver: the fields of Spec 016 §3.2. Billing is never prefilled from detection. An interactive confirm, or a valid approval token, stores `answeredAt` and `answeredBy: human` with the answers |
| Account removed | Rungs pointing to it become `unavailable`; journal keeps the entry; `doctor` lists orphan rungs |
| Account shared with a team (`pool: true`) | Requires `mix` and a payer contact (user level only) |

### 6.3 Catalog refresh with review

`aipex catalog refresh --review` runs only installed CLI listings (no own network), then prints a change set:

| Change | Handling |
|---|---|
| New model | enters with `class: null`, gate `human` until classified; review asks class and bucket, shows price if known |
| Removed model | marked `retired`, never deleted; if a policy rule or rung mapping references it, listed as impact |
| Price changed or price inversion | shown with old and new; inversion is a warning and never auto-switches. Order is computed per date by `costOrder` (Spec 017 §3.8); `doctor` warns `PRICE_INVERSION_AHEAD` before a dated inversion |
| Effort mapping changed | shown |
| Plan facts older than 30 days | `doctor` finding `PLANS_STALE` |

Mechanics (decided in the implementing branch; owner may override):

- **Listing.** A harness may declare `harnesses.<h>.listing: { command: [argv...], format: "lines" | "json" }` in the user catalog (nothing is shipped: no listing command is invented). `lines` is one model alias per line; `json` is an array of strings or `{model, efforts?, price?: {in, out, unit}}`. The command is run as an argv array, no shell, with a timeout, and only if its binary is on `PATH`. A harness whose CLI is missing, that declares no listing, or whose listing fails is *reported* (`not-installed`, `no-listing`, `failed`) and is never an error; its rungs are never marked retired from a listing that did not run. The reader is one injectable function so tests use fixtures.
- **Matching.** A listed model is known when a rung of that harness has the same `model`. Rungs with `model: null` are never matched or retired. A new model becomes a rung `{ id: <harness>-<alias>, class: null, gate: "human" }` (class and bucket are set afterwards by hand; the review does not ask; the id never reuses an existing or already proposed id: a collision gets `-2`, `-3`, in listing order) with the listed efforts (else `["medium"]`) and, if the listing carries a price, a dated price row (`source: "cli listing"`); a rung with `class: null` may have no cost yet (`CAT_NO_COST` applies only once it has a class). A removed model gets `retired: true` in a full copy of the rung in the user catalog; impact lists every key of the effective policy whose value is that rung id or model. A changed price closes the open row at today and opens a new one; a changed `efforts` list replaces it. Inversions created by the proposed prices are reported as `PRICE_INVERSION_AHEAD` warnings.
- **Commands.** `refresh` prints the change set and writes nothing. `refresh --review` also stores it as `~/.aipex/state/reviews/<review-id>.json` (Spec 015) and prints the id. `apply <review-id> [--only n,n] [--dry-run]` applies the numbered changes (default all) to the user catalog file through the journaled writer of §3 (`via: catalog`, snapshot first), so `history` shows it and the snapshot can restore it; it never touches policy or accounts. It refuses a review made against another catalog hash, and a review file edited after `--review` made it (a sha256 of `changes` is stored and checked), both exit 9. Approval is derived from what is written, never from the `kind` label: a rung id not in the current catalog, or any change of `model`, `class` or `gate` on an existing rung, needs a human approval token, as `init --answers` does (§4.3). The token is bound to the review id and the exact set of numbers applied (`<id>:<sorted n>`): `apply --only 1 --dry-run` approves only `--only 1`. `apply --dry-run` sends the token to the terminal, then `AIPEX_HUMAN_APPROVAL=<token> aipex catalog apply <id>`. Without it: exit 5, `needsApproval` set, nothing written. Retire, price and effort changes alone need no token. Exit 3 if the resulting catalog does not validate.

Review is interactive (accept all, accept one by one, skip) or `--json` plus `aipex catalog apply <review-id>` for agents. The apply step is human-approved when any new model could raise spend (every new model does). Refresh never changes policy.

## 7. Schemas and migrations

### 7.1 Files and schemas

| File | Layer | Schema id |
|---|---|---|
| `config.json` (language, editor, telemetry off flag, limits probes and caps of Spec 017; `agentistics.mode`, `hints.agentistics`, `hints.periodDays` of Spec 019; workspace: `pairs` and the tightening values of Spec 015 §3.5) | user, workspace | `aipex/config/1` |
| `accounts.json` (accounts, and `approvers` with their contacts) | user | `aipex/accounts/1` |
| `policy.json` (`policy.brakes[].action` is `limit`, `minimum`, `downshift` or `excludeHarness`, and `stopNew` is still read as `minimum`; `policy.pause` with `x-layers: [user]`, owner decision 2026-11-25; also the `cortex.*` keys, each with `x-layers` and `x-risk`; hard bounds `cortex.caps.perLeader` <= 3, `cortex.caps.perManager` <= 16, `cortex.caps.perDayTokens` >= 10,000, `cortex.budget.tokens` <= 1,200,000; `cortex.caps.perDayTokens` lowered only by the workspace; [Spec 023](023-cortex.md) §4) | user and workspace | `aipex/policy/1` |
| `catalog.json` (schema owned by Spec 010 §3.4 / §4.1) | user (default shipped) | `aipex/catalog/1` |
| `plans.json` (schema owned by Spec 010 §3.4 / §4.1) | user (default shipped) | `aipex/plans/1` |
| `workspace.json` (workspace id, preset reference, schema version; created when absent by install or `aipex migrate`, Spec 015 §5) | workspace | `aipex/workspace/1` |
| `presets/*.json` | workspace, user | `aipex/preset/1` |
| `journal.jsonl`, `overrides.json` | state | `aipex/journal/1`, `aipex/overrides/1` |
| `manifest.json` (files touched by install) | workspace | `aipex/manifest/1` |
| answers file for `aipex init --answers` (input only, never stored; Spec 010 §4.2) | none | `aipex/answers/1` |
| `layout.json` (layout version, Spec 015 §3.1) | user, workspace | `aipex/layout/1` |
| `effective` (output only, never stored; built by the loader) | none | `aipex/effective/1` (Spec 016) |

`aipex hints off` is an alias of `aipex config set hints.agentistics false` (Spec 019 §3.6).

Schemas ship in the package under `aipex/schemas/*.schema.json`, JSON Schema 2020-12, with `title`, `description_en`, `description_pt` and `x-layers` (allowed layers) and `x-risk` (`raises-spend`, `raises-permissiveness`, `fact`, `neutral`, `executes`) annotations on every property. `x-layers` and `x-risk` drive layer checks (section 1.1), approval rules (4.3) and `explain`. The validator is a small built-in subset implementation (type including `null`, enum, range, required, pattern, `oneOf`, union arrays, `x-` annotations); no dependency. `oneOf` covers the scalar-or-map `permissiveness` and the `reserveUnits`-or-`atPct` brake; conditional rules such as `pool` only with `api-company` are cross-checks (Spec 016 §3.6).

Every file carries `"schema": "aipex/<name>/<n>"` and a numeric `version`.

### 7.2 Validation messages (plain language, en and pt)

Each error has an id, the key, a sentence, and a hint. Selected by `--lang`, `AIPEX_LANG`, or `LANG` (starting with `pt` gives Portuguese).

| id | en | pt |
|---|---|---|
| `VAL_ENUM` | "`policy.profile` must be one of frugal, balanced, max-quality, custom. You wrote `cheap`." | "`policy.profile` deve ser frugal, balanced, max-quality ou custom. Você escreveu `cheap`." |
| `VAL_RANGE` | "`policy.permissiveness` goes from 0 (always ask) to 3 (decide within limits). You wrote 5." | "`policy.permissiveness` vai de 0 (sempre perguntar) a 3 (decidir dentro dos limites). Você escreveu 5." |
| `LAYER_FORBIDDEN` | "`accounts` cannot live in the workspace folder because it is shared through git. Move it to your user folder." | "`accounts` não pode ficar na pasta do projeto porque ela é compartilhada pelo git. Mova para a sua pasta de usuário." |
| `EXEC_FORBIDDEN` | "A command was found in a shared file. Commands are only allowed in your user config." | "Foi encontrado um comando em um arquivo compartilhado. Comandos só valem na sua configuração de usuário." |
| `BILLING_UNKNOWN` | "I do not know how `<account>` is paid, so I will not send it work. Tell me how you pay." | "Não sei como `<account>` é cobrada, então não mando trabalho para ela. Diga como você paga." |
| `WORKSPACE_LOOSENS` | "The project asks for a looser setting than yours; yours wins." | "O projeto pede algo mais frouxo que a sua configuração; vale a sua." |
| `MIX_SUM` | "Mix targets add up to 95, not 100." | "As metas de mistura somam 95, não 100." |
| `HINT_AGENTISTICS_1` | "Tip: Agentistics adds live session liveness to AIPEx. Turn this tip off: aipex hints off" | "Dica: o Agentistics acrescenta ao AIPEx a checagem de sessões vivas. Para desligar esta dica: aipex hints off" |
| `HINT_AGENTISTICS_2` | "Tip: Agentistics adds task rollups to AIPEx. Turn this tip off: aipex hints off" | "Dica: o Agentistics acrescenta ao AIPEx o resumo de tarefas. Para desligar esta dica: aipex hints off" |
| `HINT_AGENTISTICS_3` | "Tip: Agentistics adds quota meters to AIPEx. Turn this tip off: aipex hints off" | "Dica: o Agentistics acrescenta ao AIPEx os medidores de cota. Para desligar esta dica: aipex hints off" |
| `term.cortex` | "Cortex" | "Córtex" |
| `CORTEX_COORDINATOR_ONLY` | "Only a leader or a manager can call a Cortex. Ask your leader." | "Só um leader ou um manager pode chamar o Córtex. Peça ao seu leader." |
| `CORTEX_OVER_CAP` | "This would be one Cortex more than allowed. The manager or the person must say yes." | "Seria um Córtex além do limite. O manager ou a pessoa precisa dizer sim." |
| `CORTEX_OVER_CAP_AWAY` | "The person is away, so no extra Cortex opens now. Wait: open it again when one finishes." | "A pessoa está ausente, então nenhum Córtex extra abre agora. Espere: abra de novo quando um terminar." |
| `CORTEX_HEAVIER_ASK` | "This Cortex runs on a heavier model than the leader's. Do you agree?" | "Este Córtex roda num modelo mais pesado que o do leader. Você concorda?" |
| `CORTEX_DAY_CAP_ASK` | "Today's Cortex token limit was reached. Do you want one more consult?" | "O limite de tokens do Córtex de hoje foi atingido. Quer mais uma consulta?" |
| `CORTEX_DAY_CAP_AWAY` (warning) | "Today's Cortex token limit was reached and the person is away: this consult opens decelerated (one class down, half the budget, one live)." | "O limite de tokens do Córtex de hoje foi atingido e a pessoa está ausente: esta consulta abre desacelerada (uma classe abaixo, metade do orçamento, uma ativa)." |
| `DECELERATE_BUDGET` (warning) | "The account is near its limit: this Cortex gets half the usual budget." | "A conta está perto do limite: este Córtex recebe metade do orçamento de sempre." |
| `BRAKE_ACTION_RENAMED` (warning) | "The brake action `stopNew` is now `minimum`: near the limit AIPEx decelerates instead of stopping. Your value was kept." | "A ação de freio `stopNew` agora é `minimum`: perto do limite o AIPEx desacelera em vez de parar. Seu valor foi mantido." |
| `OWNER_PAUSE` | "You paused AIPEx (`policy.pause`): nothing new opens until you lift it." | "Você pausou o AIPEx (`policy.pause`): nada novo abre até você liberar." |
| `CORTEX_REPORT_SHAPE` | "The Cortex report is missing a required heading." | "O relatório do Córtex não tem um título obrigatório." |
| `CORTEX_WROTE_CODE` | "Files changed outside the Cortex folder. Check each one before keeping it." | "Arquivos mudaram fora da pasta do Córtex. Confira cada um antes de manter." |
| `CORTEX_NO_REPORT` | "The consult closed without a valid report." | "A consulta fechou sem um relatório válido." |
| `CORTEX_OVER_BUDGET` | "The Cortex used more than its budget." | "O Córtex gastou mais que o orçamento dele." |
| `CORTEX_UNDERUSED` | "Heavy work passed with no Cortex. Consider one on the next." | "Houve trabalho pesado sem Córtex. Considere um no próximo." |
| `CORTEX_OVERUSED` | "Cortex is above the expected band. Keep it for the triggers." | "O Córtex está acima da faixa esperada. Guarde para os gatilhos." |
| `CORTEX_GENERAL_FALLBACK` | "This repo has no Cortex of its own, so the general Cortex was used." | "Este repositório não tem Córtex próprio, então usei o Córtex geral." |
| `CORTEX_HEAVIER_SKIPPED` | "Heavier models were skipped because the person is away and did not approve them." | "Modelos mais pesados foram pulados porque a pessoa está ausente e não os aprovou." |
| `CORTEX_EFFORT_CAPPED` | "Effort was capped at the leader's because the person is away." | "O esforço foi limitado ao do leader porque a pessoa está ausente." |
| `MANAGER_OFFLINE` | "The manager is not live, so the person decides." | "O manager não está ativo, então a pessoa decide." |
| `UNKNOWN_KEY` | "`policy.profil` is not a setting. Did you mean `policy.profile`?" | "`policy.profil` não é uma configuração. Quis dizer `policy.profile`?" |
| `SCHEMA_NEWER` | "This file was written by a newer AIPEX. Update before editing." | "Este arquivo foi escrito por uma versão mais nova do AIPEX. Atualize antes de editar." |

The Cortex ids above are defined in [Spec 023](023-cortex.md) §3 and §5.

Messages never print secret values. Typos are suggested by edit distance <= 2.

### 7.3 Migrations

- Each schema has an integer version and a chain of pure migration functions `n to n+1`, tested with fixtures.
- On any command, files with an older version trigger exit 8 with "run `aipex config migrate`". Read-only commands (`show`, `validate`, `explain`, `doctor`) migrate in memory without writing.
- `migrate` snapshots first, journals one entry per file (`actor.kind=migration`), is idempotent, and `--dry-run` prints the diff. Unknown keys are preserved under `x-unknown` and reported, never dropped.
- Downgrade: not supported. A newer file refuses with `SCHEMA_NEWER`; the snapshot allows manual restore.
- Two commands, two jobs. `aipex config migrate` upgrades the schema version of config files (this section). `aipex migrate` moves the workspace and user folders to a new layout and is owned by Spec 015 §4; its step `0 -> 1` follows the same snapshot and journal rules.

## 8. `aipex doctor` for configuration

| id | Severity | Finding |
|---|---|---|
| `CONFLICT_LAYERS` | warn | A key set in two layers with different values (informational, shows winner) |
| `WORKSPACE_LOOSENS` | warn | Section 1.2 |
| `CATALOG_GAP` | warn, or info | A class used by a kind has no rung with a model in any enabled harness (Spec 010 §3.8). `info` when no enabled harness behind the gap has a model argument (nothing to fill; Spec 010 §3.4 amendment A13) |
| `CATALOG_STALE` | warn, or info | Catalog older than 30 days, or a CLI lists models the catalog lacks. Age alone on the shipped date is `info` (below) |
| `PLANS_STALE` | warn, or info | Plan facts older than 30 days. Age alone on the shipped date is `info` (below) |
| `BILLING_UNKNOWN` | warn | An account with `billing: unknown` |
| `CAPACITY_UNKNOWN` | info | A subscription account without a declared plan, or a plan offer without `capacityUnits`; its brakes use one base-plan unit (Spec 017 §3.7, owner decision 2026-11-24) |
| `LIMITS_STALE` | warn (info until the first reading) | Every enabled usage source is stale or absent for an account (Spec 017). `info` while the account never had a reading (`SOURCE_ABSENT`, `NO_READING`), the state right after `init` ([038](038-onboarding-next-step.md) R9) |
| `LIMITS_READER_ABSENT` | info | A declared usage reader binary is missing for an installed harness (Spec 027 §3.6) |
| `LIMITS_READER_FORMAT` | warn | A usage reader returned `PARSE_ERROR`, naming the harness, `cliVersionSeen` and `verifiedAt` (Spec 027 §3.6) |
| `VALUE_FILE_INVALID` | warn | More than 10 percent of lines in `state/value.jsonl` are unreadable (Spec 028 §3.6) |
| `VALUE_ON_NO_ENTRIES` | info | `value.enabled` has been on for 30 or more days with 0 entries (Spec 028 §3.6) |
| `ACCOUNT_UNMAPPED` | warn | A usage observation names no known account (Spec 017 §3.4) |
| `PRICE_INVERSION_AHEAD` | warn | A dated price within 14 days reverses the order of two rungs (Spec 017 §3.8) |
| `HARNESS_UNPROFILED` | warn | Harness CLI detected, no account, or no rung with class |
| `RUNG_ORPHAN` | warn | Rung points to a removed account |
| `CLI_DEFAULT_EXPENSIVE` | warn | A harness CLI default model is the top class (from the router doctor) |
| `OVERRIDE_EXPIRING` | info | Override ends within 24 h |
| `OVERRIDE_RAISING_ACTIVE` | info | A raising override is active |
| `CLOCK_SKEW` | warn | The clock moved backwards more than 5 minutes; overrides kept (section 5) |
| `EXEC_IN_SHARED` | error | A command found in a workspace file |
| `SECRET_IN_CONFIG` | error | A string matching common key shapes or `*_KEY`, `*_TOKEN` field |
| `ENV_BILLING_TRAP` | warn | An env var that switches a harness to pay per use while the account says subscription (reported as a fact to confirm, never auto-fixed) |
| `SCHEMA_OLD` | error | Migration needed |
| `JOURNAL_BROKEN` | error | Journal unreadable or hash mismatch |

**Shipped data is not the person's problem (amendment 2026-12-31).** Age is a `warn` only when the person owns the date: the user catalog file sets an `updated` other than the shipped one (`scripts/doctor.mjs:247-254`), or the user plans file sets a string `updated` (`scripts/doctor.mjs:258-265`). When the date in force is the one AIPEx shipped, an old date is `info` with its own message (a newer AIPEx release refreshes the data) and the exit stays 0: no command the person can run moves that date (`catalog refresh` needs a `listing` that nothing ships, §6.3, and `catalog apply` does not write `updated`), so a warning would turn every install 30 days after a release into exit 4. A pending review with new models stays `warn`, because `catalog apply` acts on it (`scripts/doctor.mjs:249-254`).

`--fix-safe` may fix only: stale snapshots cleanup, schema migrations, ordering. It never changes billing, caps or permissiveness.

Path findings (`LEGACY_PATH_PRESENT`, `STRAY_USER_ROLES`) belong to Spec 015 §4.5 and print in the same `doctor` output.

## 9. Optional visual editor (later phase, not in v1)

| Option | Description | Decision |
|---|---|---|
| Local page | `aipex config ui` starts a loopback-only server on a random port, one-time token in the URL, single page: layers side by side, effective value with source, toggles and sliders for profile, permissiveness, caps and brakes, a diff panel, undo list, overrides with countdown | preferred, phase 5 |
| TUI | `aipex config tui`, same screens in a terminal with keyboard navigation, for SSH use | phase 6, optional |

Both are thin views over the same CLI operations (they call the library functions that `aipex config set --dry-run` uses), enforce the same approval rules, never expose secrets, never write the workspace layer without a visible "this changes your team's file" confirmation, and ship without any remote asset or telemetry. Not required for acceptance of v1.

## 10. Agentistics adapter hooks (optional)

Nothing here is required; absence of the tool changes nothing. The adapter is [Spec 019](019-agentistics-adapter.md); usage limits are [Spec 017](017-usage-limits.md).

- Read limits: the skill pipes the tool's JSON to `aipex limits ingest --origin agentistics -`; the default `limits.sources` is `[agentistics, cli, manual, ledger]` and absent sources fall through (Spec 017 §3.3).
- Write config from the tool: not supported. Every edit goes through `aipex config`, so approval rules and the journal apply.
- Panel publishing is left out (Spec 019 §8).

## 11. Phased slices (smallest useful first)

| Phase | Deliverable | Done when |
|---|---|---|
| 1 | Layers loader, effective merge with sources, `show`, `get`, `explain`, `validate`, JSON output, exit codes, schemas for config, policy, accounts, en/pt messages | Acceptance A1 to A8 pass |
| 2 | `set`, `unset`, `edit`, journal, `history`, `undo`, snapshots, approval enforcement, tighten-only rule | A9 to A18 pass |
| 3 | Temporary overrides with expiry, `profile use|list|diff|create`, SessionStart override line, `config-chat` skill | A19 to A27 pass |
| 4 | `export`/`import`, `reset`, `doctor` configuration findings, `init --only`, `account add`, `catalog refresh --review` | A28 to A36 pass |
| 5 | Migrations tooling, schema version bump drill, Agentistics adapter hooks | A37 to A40 pass |
| 6 | Local visual editor, then optional TUI | own spec |

## 12. Acceptance criteria

Layers and display
- A1. With a value in default, user, workspace and session, `config get --source` returns the session value and lists the three overridden values.
- A2. `config show --effective --source --json` is valid against a published output schema and includes file and line for file layers.
- A3. An env var `AIPEX_POLICY_PERMISSIVENESS=0` wins over files and is shown as `session (env)`.
- A4. A `null` at a higher layer falls through to the next lower layer.
- A5. `union` arrays merge across layers; plain arrays replace.
- A6. `explain <key>` prints description in en and pt, allowed values, default, allowed layers, and current value with source; unknown key exits 6 with a suggestion.
- A7. Validation errors for every id in 7.2 render in both languages and never contain secret values.
- A8. Schema files carry `x-layers` and `x-risk` on every property (checked by a test that walks the schema).

Writes, journal, undo
- A9. `set` of a user-only key at workspace layer exits 7 and writes nothing.
- A10. A command string in any workspace file is rejected on load with `EXEC_FORBIDDEN`, and `doctor` reports `EXEC_IN_SHARED`.
- A11. A looser workspace value for a risk key is ignored and reported; a stricter one applies.
- A12. Every successful write adds exactly one journal entry with actor kind, why, from, to, and flags; a failed journal write prevents the file write.
- A13. `undo` restores the prior value, adds a `revertOf` entry, and leaves history intact.
- A14. Two concurrent writers: the second gets exit 9 and the first write is intact.
- A15. Power loss simulation (kill between temp write and rename) leaves either the old or new file, never a partial one.
- A16. `reset --layer user` takes a snapshot, and `undo` of the reset restores the layer.
- A17. `edit` with invalid content on close never replaces the file, shows plain errors, and offers re-open or discard; `$EDITOR` with metacharacters is refused.
- A18. No command ever writes a secret value; a test greps all written files against secret-shaped fixtures.

Approvals and conversation
- A19. Any change that raises spend or permissiveness exits 5 without a human confirm at levels 0, 1, 2 and 3 (table-driven test over all levels and all `x-risk` classes).
- A20. A non-interactive caller cannot apply a raising change without a valid single-use approval token from a prior dry run; reuse of the token fails.
- A21. Changes to `billing`, `plan`, `pool`, `payer`, `approvers` require a human supplied value; the CLI rejects a value passed with `via=skill` and no human approval token.
- A22. For "be more economical this week" the skill produces a `profile=frugal` override with expiry end of week, shows the diff and effect in plain words, and does not apply before a yes at level 0 (and applies after announcing at levels 1 to 3 since it lowers spend).
- A23. For "use the flagship for design without asking" the skill produces the diff, states it raises spend, and applies only after an explicit yes at every level.
- A24. The skill never edits files directly; all writes go through the CLI (checked by the skill's allowed tools and a transcript test).

Overrides
- A25. An override with `--expires 2h` is active at +1h59m and gone at +2h01m without any daemon; reads in between write nothing, and after the next write command a journal entry of kind `expiry` exists.
- A26. SessionStart output contains one line per active override with end time; `overrides list --json` matches.
- A27. A freeze of a rung class makes `aipex route` skip those rungs and say so in the reason; after expiry the rung returns.
- A28. A raising override over 7 days or a lowering one over 30 days is refused with a hint to use a normal edit.

Sharing, setup, catalog
- A29. `export` output contains no account id, plan, payer, approver, path, email, command or secret (a test uses a loaded fixture and greps).
- A30. `import` into workspace rejects a file with any user-only key and applies tighten-only rules; `--dry-run` shows the diff.
- A31. `init --only accounts` changes only `accounts.json` and keeps hand edits elsewhere; the diff marks derived values as refreshed or kept.
- A32. A newly detected harness appears in `doctor` as `HARNESS_UNPROFILED` and receives no routes until profiled.
- A33. `account add` defaults billing to `unknown`; nothing in the code path sets billing from detection (static test plus fixture).
- A34. `catalog refresh --review` classifies new models as `class: null`, gate `human`, never changes policy, never deletes a model.
- A35. `doctor` emits each finding of section 8 on a crafted fixture, with severity and exit 4; `--fix-safe` never touches caps, billing or permissiveness.
- A36. `profile diff frugal balanced` lists every differing field with an effect sentence.

Schemas and migration
- A37. Fixtures for schema version n-1 migrate to n, are idempotent, and preserve unknown keys under `x-unknown`.
- A38. A file with a newer schema is refused for writes with `SCHEMA_NEWER` and readable for `show`.
- A39. Migration takes a snapshot and one journal entry per file.
- A40. Optional adapter absent: all commands pass with no Agentistics tool present; present: `limits` reads observations ingested by the skill (Spec 017), no command depends on it.

## 13. Test plan

| Layer | What | How |
|---|---|---|
| Unit | Merge engine, precedence, tighten-only, union arrays, null fall-through, duration parser, expiry evaluator, schema validator, migration functions, message catalog completeness (every id has en and pt) | `node --test`, pure functions, no I/O |
| Property | Permissiveness monotonicity: higher level never asks more; approval table over all levels x risk classes; `export` then `import` round trip loses no allowed key and adds no personal key | seeded random generators in `node --test` |
| Integration | Each CLI command against temp dirs: exit codes, JSON shapes, journal, snapshots, atomic write, concurrent write, kill between write steps | spawn the CLI, temp user and workspace dirs via `AIPEX_HOME` and `--workspace`, fake clock via `AIPEX_NOW` |
| Security | Secret-shape fixtures never written; workspace commands rejected; editor argv handling; approval token single-use; loopback-only for the later UI | targeted tests plus a grep gate on written files |
| Conversation | Skill transcripts for the wish table in 4.2 using a scripted harness double that records tool calls; assert the CLI calls, the diff shown, and no write before yes | golden transcripts, no network |
| Docs | Every key in the schema has en and pt text; every command has a documented exit code table entry; `explain` output matches docs | generated docs diffed in CI |
| Cross-platform | Path handling and editor launch on Linux, macOS, Windows | CI matrix, Node 18 and current |
| Leak gate | The briefing grep over the repo returns zero | CI step |

No network in any test. The clock is injected (`AIPEX_NOW`) so expiry tests are deterministic.

## 14. Open questions

1. Should a team preset be allowed to carry a `profile` default that users may loosen? Current answer: no, tighten-only, to keep one rule.
2. Session scope definition for harnesses without a session id: tie overrides to workspace plus user, with expiry as the only boundary (current decision).
3. Approval token issuance without a TTY: the token is written only to an interactive terminal (the Windows console counts); with none, the dry run tells the human to run it in a terminal (§4.3). Never printed where the AI reads it.
