# Coherence pass over specs, method, README, ROADMAP, UPSTREAM

Status: record, 2026-12-02, branch `w/coherence`. Documentation only; no code and no test changed.

Method: scripts (kept out of the tree) checked every relative link, every `§` reference against the headings of the target spec, every backticked `scripts|tests|skills|...` path against the tree, every `exits N \`CODE\`` pair of the specs against the code, and every `aipex <command> <sub>` against the dispatcher (`install.mjs:391-417`) and the subcommand tables. The rest was read by hand: status lines against [STATUS-AUDIT](STATUS-AUDIT.md), the file owners of 012, 013, 015, 016, 017, 018, 019, 023, 025, 028, 030 against `scripts/lib/paths.mjs`, the caps of 013/014 against `adjust-core.mjs` and `budget-core.mjs`, UPSTREAM.md against 029 §3.3 and `aipex-ci.yml`.

Result in one line: file ownership (012 x 013 x 015 x 016) and exit codes already agreed with the code; the divergences were stale paths, test names, section pointers, status words and one broken link set. All are fixed below, except the items in section 2, which need a decision.

## 1. Divergences found and corrected

| # | Document | Passage | Divergence | Correction |
|---|---|---|---|---|
| C1 | `method/leadership.md` lines 22, 83 | `(specs/023-cortex.md)`, `(specs/024-status.md)` | The links resolve from `method/`, so `specs/...` pointed at a folder that does not exist (3 broken links) | `../specs/...` |
| C2 | 024 §8 table, PHASE2-CODE-CHANGES slice 13 | `aipex/scripts/lib/status.mjs` | The command lives in `aipex/scripts/status.mjs` (the lib has only `status-i18n.mjs`) | Path corrected in both |
| C3 | 024 §8 table | `aipex/scripts/lib/hints.mjs` (or the 019 hint module) | No such file; the hint module is `aipex/scripts/hints.mjs` plus `aipex/scripts/lib/hints-io.mjs` | Named both |
| C4 | 027 §3.7 item 3 and §8, 031 §3.4 | `aipex/tests/usage-reader-contract.test.mjs` | The suite that exists is `aipex/tests/usage-readers.test.mjs` (its header says X1-X15) | Name corrected in 027 (2 places) and 031 |
| C5 | 027 §3.7 item 3 | "the rows of section 5 (X1 to X12)" | 027 §5 lists X1 to X15; 031 §3 and its change table already say so and asked 027 to follow | X1 to X15 |
| C6 | 027 §3.7 item 5 | "who also re-runs the live check" | 031 P8 requires the reviewer to read the owner's raw output; a reviewer's own re-run needs the owner's explicit yes | Item 5 aligned to 031 P8 (the change 031 §9 lists for 027); 031's note on this point marked as aligned |
| C7 | 031 §3 (status table), matrix P6, P8 | `027 §3.7.1`, `§3.7.2`, `§3.7.5`, `027 §2.1` | 027 has no such sub-sections: §3.7 is a numbered list and §2 a numbered list of principles | `027 §3.7 item N`, `027 §2 principle 1` |
| C8 | 031 header, §1 and out-of-scope note | "ROADMAP §2 row ..." | The row left §2 when 031 got a spec | Pointers now say §1.2 |
| C9 | 030 §9 (changes elsewhere) | `aipex/tests/learn.test.mjs` | The tests are `learn-core.test.mjs` and `learn-cli.test.mjs` | Corrected |
| C10 | 029 §7.1 | `aipex/skills/authoring-rules/SKILL.md` | The skill is AIPe's, at the repository root: `skills/authoring-rules/SKILL.md` | Corrected, noted as AIPe's |
| C11 | 036 §5 | "`scripts/sync-tag.mjs` ... is open question 1" | Q1 is resolved (runbook, no sync script); the status line already says so | Sentence rewritten as resolved |
| C12 | 033 status | "draft, implemented as core + CLI + skill wiring" | README of specs, STATUS-AUDIT and the code all say implemented | `implemented ...; QA by another model pending` |
| C13 | 014 status | "adjustments item stays at zero until spec 013 ships" | 013 shipped and the item stays zero by design (rules are per project) | Wording says so |
| C14 | 015 §3.1 | `handoffs/` lists only `<product>-<front>.md` | 018 §3.9 and `handoff.mjs:57-59` also write `<id>.json`, `<id>.md` and `<id>.lock` there | Sentence added under the table (not a row: `paths.test.mjs` P1 pins the tables to one row per helper entry) |
| C15 | 015 §3.1, §3.2 | no mention of `.migrate.lock` and `state/.migrate.lock` in the trees | 015 §4.3 and `paths.mjs:16,27` use them | Same sentence names them (see P3) |
| C16 | 007 §4 (acceptance criteria) | Hook described as SessionStart only | `hooks/hooks.json` also registers `PreToolUse` -> `scripts/guard.mjs` (010 §3.10) | Bullet added, ownership left with 010 |
| C17 | `aipex/README.md` layout table | `hooks.json` row and `skills/` row | Missing the `PreToolUse` guard and the skills `adjust-chat` and `agentistics` (8 skills exist) | Rows completed |
| C18 | `aipex/AGENTS.md` | "Run `npm test` from the repository root" | In the fork the root is the AIPe tree; the suite runs from `aipex/` (`aipex-ci.yml`, `working-directory: aipex`) | Says `aipex/` |
| C19 | 003 §5 | "four role files" | True, but `aipex/agents/cortex.md` is a fifth agent file | One line saying it belongs to 023 |
| C20 | ROADMAP (whole) | Header said draft 2026-11-25; §1 still listed 028 and 023 §7 Q3 as "not coded"; §2 listed F4 learning, Tier 2 verification, marketplace packaging as "no spec"; §3 item 6 said sync-upstream needs a fuller spec | All have specs and code per STATUS-AUDIT | §1.1 extended (028, Cortex bands, 012/013, 027/031/032, 034-036); new §1.2 for partly done work; §2 reduced to what truly has no spec; §3 items 1, 6, 7 updated, item 8 added |

Checked and found consistent (no change): paths of every file owner in 015 against `paths.mjs`; the 013 caps (15 rules, 160 and 1,000 characters) against `adjust-core.mjs` and 014 §3; 014 caps against `budget-core.mjs` `CAP`; 016 `preferences[]` against 013; UPSTREAM.md edits against 029 §3.3; `.github/README.md` against UPSTREAM.md and 029; the `IGNORED` list against 015 §3.4; exit codes tied to a named code (`CORTEX_*`, `UPSTREAM_UNREADABLE`, `VL_*`, `LEARN_GATE`, ...) against the scripts; all `aipex ...` commands in the specs against the dispatcher. The `§` references left as "sub-level" by the checker (012 "§7.1", 015 "§4.3.1", 030 "§1.2") point to real sections of the spec they sit in.

## 2. Pending: needs a decision, not decided here

| # | Where | What | Why it is not obvious |
|---|---|---|---|
| P1 | `package.json`, `.claude-plugin/plugin.json` (`repository`, `homepage`) vs 029 | Both name `luiz-filipe-perez/aipex`; the fork lives elsewhere and 029 §8 step 10 (rename or archive the old repository) is pending | Product and naming call, and a code change |
| P2 | 012 §7.1 | Says schemas ship in `aipex/schemas/*.schema.json` with `x-layers`/`x-risk` for every file; only `answers` and `effective` exist | The spec is `partial` for this reason (STATUS-AUDIT); the choice is to build them or to cut the claim |
| P3 | 015 §3.4, `IGNORED` in `migrate.mjs:12` | **Resolved 2026-12-02.** `.migrate.lock` and `handoffs/*.lock` are now in the ignore block (test with `git check-ignore`) | None |
| P4 | 030 §10 Q8 | The "Learned floors: n waiting / n active" line is not printed by `aipex status` | 024 owns the format; owner's call |
| P5 | 022 §3.4, RELEASE-0.2.0-GATES, `package.json` | Gates are recorded for `v0.2.0` while `package.json`, `plugin.json` and UPSTREAM.md say 0.1.0 | Which version the first tag carries, and when |
| P6 | 021 M14 | `.claude-plugin/marketplace.json` has no `icon` (only `plugin.json` has) | Spec says nothing technical requires it; the owner may accept or ask |
| P7 | 013 A7 / 012 | **Resolved 2026-12-02.** `aipex undo` exists (`config-cmd.mjs`) but returns `UNDO_UNSUPPORTED` (exit 7) for `adjustments.*`; the hint of `adjust.mjs` now names the real inverse `aipex adjust` command | Decided (b) and built: 012 §3 undo of adjustments |
| P8 | 018 §3.5 vs `handoff-core.mjs:115,117,150` | Spec says unknown or out-of-order `--ack` exits 2; the code raises `StepError` and the exit comes through the CLI wrapper, which this pass did not trace | Needs a test run to confirm; no wording changed |
| P9 | many specs | Line-number citations (`009:27-29`, `role.mjs:71,93`, `agentistics-core.mjs:93`, `014:92` ...) drift with every edit | Not a divergence today for the spots sampled; a rule of "cite the symbol, not the line" would be a method decision (AGENTS.md says cite `file:line`) |

## 3. How to re-run

The checks are cheap to repeat: links (`](path)` that do not exist), `§N` against `^#{2,6} N` headings, backticked paths against `git ls-files`, `exits N \`CODE\`` against `grep CODE aipex/scripts`. A future spec change should rerun them before merge. No test was added in this pass (documentation only); turning them into a test is a possible later slice.
