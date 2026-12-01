# Plan: phase 2, slice 6 (router F1b: account profile and onboarding)

Specs: 010 §4 (all), §9 A13-A21, §10 (Onboarding and Leak rows); 016 §3.2-3.3; 012 §4.3, §6.1, §6.2, A33; 015 (purge by hash).
Owner decisions of 2026-11-24 bind it (plan asked with billing in one question; capacity by plan; leadership `strongest`).
Later slices (F2 brakes and mix, F3 escalation, ledger summary) are not built here and nothing here blocks them.

## Rows (PHASE2-CODE-CHANGES.md, tag slice 6)

1. `aipex init`: quick path (default), full path (`--full`, `--only <section>`, `--edit`), `--answers <file>` with a human approval token issued by `--answers <file> --dry-run` (010 §4.2).
2. `aipex account add` (questions 3 to 6 for one account), and the exit 12 question of §4.3 returned by `route` (F1 built the payload; its `store` command now works).
3. Compat row (line 77): `--purge` removes an unmodified workspace `config.json` and keeps an edited one (hash match, 015).

## Files

- `scripts/lib/onboard-core.mjs`: pure. Question text (en, pt), answers validation, change planning (flat keys, from/to, "kept (your edit)"), the proposal for the quick and full paths. No `fs`, env, clock.
- `scripts/lib/config-write.mjs`: the one writer of user-layer config. One journaled multi-key change (`via: init`), snapshot first, journal first, then files, then a reload; pre-read hash guard (exit 9); a failed reload restores the old files. Every write through `safe-fs.mjs`. Never the workspace layer.
- `scripts/init.mjs`: `aipex init` shell (detection of harnesses on PATH, prompts on an injected line reader, `--answers`, approval token, diff, confirm).
- `scripts/account.mjs`: `aipex account add [--id <id> | --harness <h> [--identifier <x>] [--label <l>]]`.
- `scripts/lib/onboard-i18n.mjs`: messages en/pt (short, no em dash).
- `install.mjs`: dispatch `init` and `account`; `--purge` fix if the test shows config.json is not removed.

## Steps (test first in each)

1. **Safety tests.** A14 (static search of the onboarding modules plus a fixture with provider env vars, key-shaped values, a credentials file and a plan-like label: billing stays `unknown`/absent), A13 (route exits 12 with every account unknown; known one picked and the other in `skipped[]` with `BILLING_UNKNOWN`), A20 (grep of workspace and ledger), A21 (`--answers` without a valid token writes nothing, exit 5).
2. **Core.** Answers validation (billing has no default: missing is an error; `plan` must be an offer of the harness; `pool` only `api-company`), change planning and "kept (your edit)".
3. **Writer.** Journal lines (`via: init`, one per key, one change id), snapshot, hash guard, rollback, user layer only, human facts stored with `answeredAt`/`answeredBy: human`.
4. **Quick path.** A19 (one question per detected account, preset `moderate`, leadership harness = running harness, mode `strongest`, plan offers as options, no default, EOF writes nothing).
5. **Full path and `--only`.** A19 (each of the ten answers changes exactly its keys), `--edit` keeps hand edits.
6. **`--answers` and token.** Dry run issues the token to the terminal only; real run consumes it once; changed file means a new change id.
7. **`account add`**, exit 12 loop (route 12 → account add → route 0), same harness as subscription and as company API in two homes.
8. **Properties** A17, A18 over class × billing × level; A15, A16 through onboarding answers.
9. **Purge** compat row; docs (README en/pt first run, AGENTS.md, llms.txt); suite on Node 24 and 18.

## Out of scope

- Journal retention (last 20 snapshots, 90 days), `undo`, `aipex config set`, `catalog refresh`.
- `account add` with an answers file (interactive confirm only).
- F2/F3, `route outcome`, ledger summary.
- Workspace-layer team policy (a separate `--layer workspace` change, not written here).
