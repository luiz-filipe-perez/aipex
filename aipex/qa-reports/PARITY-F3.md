# PARITY-F3

Scope: native roles, skills and explicit model routing for Codex and Gemini (Spec 046, "Roles, skills and model"). Claude is unchanged. `preToolHook` and `sessionStart` stay false for both (hooks are F4).

What shipped:

- `scripts/lib/role-render.mjs` (pure): neutral roles (the shipped agents plus manager, leader, worker) to a Gemini agent `.md`, a Codex agent `.toml` and a skill `SKILL.md`; model routing from the catalog; the proof gates (`agentGate`, `skillGate`) that read `harness-verification.json`.
- `scripts/lib/native-roles.mjs`: writes and removes those files only through `installOwnedFile` and `removeOwnedFile` (F2). No raw write.
- `install.mjs`: for `--harness codex|gemini` in an AIPe workspace (a plain folder keeps only the Markdown block), install and uninstall call it; a refusal is one line in en/pt/es.

Decisions (recorded, not reopened):

- Gemini agents are generated: `model` is proven, `effort` is `unsupported`, so the role's effort is a sentence in the prompt. Skills go to the shared `.agents/skills/aipex-<name>/SKILL.md` (one copy for both harnesses; kept while the other harness is installed).
- Codex agents are NOT written: `agents.model` and `agents.effort` are `unknown`. The renderer exists and is tested; the install prints `unverified: agents.model, agents.effort` and the Markdown fallback with the catalog model stays. Proving the two fields turns the files on with no code change.
- No model, no file: a role whose class has no rung with a model (or a harness with no model argument) is a catalog gap printed in en/pt/es; any old AIPEx file for it is removed at refresh. Catalog ids marked `verified: false` (all Codex and Gemini ones today) still render and the install counts them; the Codex `gpt-5-codex` id is not promoted.
- The role text of manager, leader and worker is short, in `role-render.mjs`; descriptions stay within the 300-character cap and skill bodies within 120 lines.

Tests (`tests/role-render.test.mjs`, 10 tests, throwaway HOME): every role routes to an explicit model; Gemini model present and no effort field; Codex TOML has model and effort offline while the install writes no `.codex`; gap and mutation target; skill discovery and prefix; Spec 014 limits; refresh after a catalog change (only affected roles change, a hand-written file and an edited AIPEx file are never touched); exact-tree uninstall for gemini, codex and both; dry run; the real installer run, run again and uninstalled.

Existing tests adjusted because the install now writes files: harness-contract (clean check moved after uninstall; the "no skills" check keeps `.claude` and `.codex`), install uninstall tree (no manifest after uninstall), and the slice-9 golden (new Gemini and Codex lines and files; reviewed: additions only, except the two corrections of round 2 below).

Mutation control (shown, then reverted): letting a rung without a model through and dropping the renderer's no-model refusal made 2 tests fail (the gap test and the refresh test).

Left: Codex agent files and their effort are waiting for a live proof (F1 follow-up); model ids marked `verified: false` need a live check; Gemini tool names beyond the three seen in the fixtures are not listed.

## Round 2 (QA of round 1: 3 "must", fixed)

- **Must 1, "unknown harness: claude".** The native line had been placed before the old `else`, which then belonged to it, so every valid non-native harness (claude, cursor, copilot, kimi) logged "unknown harness". Now `if (!a) log(unknown) else { installer; native when codex or gemini }`. The golden `harness-golden.json` was regenerated, and the honest diff against round 1 is: the two lines `"unknown harness: claude"` are gone (so it is NOT additions only), and three hashes changed because of the cortex text (below): `.gemini/agents/aipex-cortex.md` and `.aipex/native-ownership.json`, each in the two golden entries that install Gemini. Test: installing every valid non-native harness never logs "unknown harness", while a made-up name still does.
- **Must 2, orphan shared skills.** The use of `.agents/skills` was read from the layout manifest, which only accumulates harnesses. It is now read from the workspace: another native harness counts as still installed while its Markdown block is in its instruction file. Tests through the real `install.mjs`, both orders (gemini then codex, codex then gemini): the tree returns to the original, no `.agents` left, no "kept" message at the end.
- **Must 3, "Nothing was written" was false.** Before any harness is applied the installer now makes a dry pass over the whole native plan of every chosen harness (every `rel`: ownership or collision, edited, removal of stale files). A refusal therefore happens before the Markdown block, the agents and the ownership manifest are touched. Tests: with a hand-written `aipex-*` file (Gemini agent, Codex skill, both harnesses together) the install exits 1 and the whole tree is byte for byte what it was. Mutation (shown, then reverted): removing that dry pass makes this test fail.
- **Optional 1.** Uninstall no longer needs `.aipe`: the ownership manifest is in `.aipex/`, so it cleans up by it. Test: install gemini, delete `.aipe`, uninstall, no native file left. Limit: without `.aipe` nothing else tells that Codex was installed, but the Markdown block still does (above), so the shared skills are kept while it is there.
- **Optional 2, cortex.** The Claude source keeps "No fixed model: ..." (true there). The renderer drops that sentence from the generated native description, so the text no longer contradicts `model: "gemini-2.5-pro"`. Spec 046 now documents the default class: an agent whose alias maps to no class renders as `reasoning`, effort `high`.
- **Optional 4.** `harness-contract.test.mjs` 3.3.5 again asserts, for `claude`, that `.agents` and `.gemini` are absent.
- **Optional 3 (not changed).** An edited file stopping an uninstall halfway is the F2 contract (a refusal that keeps what the person edited; deleting the file by hand and uninstalling again cleans the rest). Registered only.

Probe of the QA (`probe.mjs`, throwaway HOME and workspaces): 56 PASS, 0 FAIL.

Result: see the runner summaries in the final handback (Node 24 and Node 18, 0 fail, 0 skip).

## Round 3 (QA of round 2: 1 "must", fixed, plus two optionals)

- **Must, orphan shared skills with cursor, copilot or kimi.** Round 2 read "is Codex still installed?" from the instruction-file block, but cursor, copilot and kimi write the same block into the same `AGENTS.md`. Installing gemini with cursor and then uninstalling gemini printed a false "kept because another harness still uses them", and uninstalling cursor left the 8 `.agents/skills/aipex-*` for good; the order of names in one command changed the result. Now the source of truth is AIPEx's own record: a `users` field in the ownership manifest (`native-ownership.json`, written through the F2 layer under its lock), `{".agents/skills": ["codex", "gemini"]}`. A native harness is added on install and removed on uninstall; the shared skills go when no other native harness is left, where "other" excludes every harness of the same command, so the order does not matter. No instruction-file text is read any more.
- **Migration.** A workspace set up by the previous version has no record. Then a native harness counts as still using the skills only if the manifest holds agent files of its own under that harness's agent folder; with none, the skills go. The first install after the upgrade seeds the record from the same rule plus the harness being installed. Limit: a Codex-only workspace from the old version has no files of its own (Codex agents are off), so uninstalling Gemini there removes the skills; the next Codex install records Codex.
- **Optional 1 (hand-deleted GEMINI.md block).** Uninstalling codex no longer removes skills Gemini still uses: the record, not the block, decides. Test with `GEMINI.md` deleted.
- **Optional 2 (uninstall dry pass).** Uninstall now runs the same dry pass as install over the whole native plan. A symlink, collision or edited file in any item is refused before the Markdown block or any agent is removed, so "Nothing was written" is true there. Test with `.agents/skills` as a symlink.
- **Optional 3 (race between processes).** Not changed, registered: the F2 lock is taken per file, so a second process writing between the dry pass and the real pass can still make the sentence false.
- Tests (`role-render.test.mjs`, through the real `install.mjs`): gemini with cursor, copilot and kimi in both orders, in separate commands and in one command, back to the exact original tree; codex+gemini and codex+copilot; hand-deleted block; a record-less (migrated) workspace; symlink refusal. Golden: only the three `native-ownership.json` hashes changed (the new field). Mutation (shown, then reverted): treating every native harness as "still in use" fails 7 tests including the gemini+cursor one.
- Probes of the QA: `probe-r2.mjs` 33 PASS, 0 FAIL; `probe.mjs` 56 PASS, 0 FAIL.

Result: see the runner summaries in the final handback.

## Round 4 (QA of round 3: 1 "must", fixed, plus two optionals; rebased on the F4 part 1 main)

- **Must, uninstall refused a symlink on a path AIPEx never wrote.** `removeOwnedFile`, `removeJsonItem` and `setFolderUsers` checked the path (symlink, outside the workspace) before asking whether the ownership manifest or the record holds it. With the uninstall dry pass, a workspace set up by the published 0.3.0 (Markdown block only) with `.agents` or `.gemini` as a symlink to a shared folder could no longer uninstall: exit 1 and the block stayed. Now a path with no manifest entry (and no change to the record) returns `{ changed: false }` without touching or judging the path; a path AIPEx does own is still refused when a symlink is on the way. Test through the real `install.mjs` (gemini and codex, `.agents`, `.gemini` and `.codex` as symlinks to a folder with a user file): exit 0, block gone, the shared folder intact. Mutation (shown, then reverted): putting the path check back before the ownership check fails exactly that test. The existing test with `.agents/skills` as a symlink over AIPEx's own files still refuses.
- **Optional 1, the record and the files.** The `users` record is now written before the files on install (after them on uninstall), and the manifest is no longer dropped while it holds a record but no entry. A crash between the two leaves the safe side: a recorded user with no files yet, never files with no user. Test: Gemini's install stopped on its first agent file after the record is written; uninstalling Codex then keeps the 8 shared skills. Mutation (shown, then reverted): writing the record after the files fails it.
- **Optional 2, the message.** The refusal for an edited file during uninstall now also says the uninstall stopped, nothing was removed and the Markdown block stays (en, pt, es); the install-time sentence is unchanged. Test in the three languages checks the sentence and that the tree is byte for byte the same.
- **Optional 3 (race between two uninstalls).** Not changed, registered: uninstall of Codex and uninstall of Gemini at the same instant can leave the skills with an empty record; the next uninstall of either one cleans it.
- **Rebase on main (F4 part 1).** One conflict in Spec 046 (both sections kept: F4 hooks, then F3 roles) and, in the golden, only the F4 runtime file list against the F3 hashes. The golden was regenerated with `AIPEX_UPDATE_GOLDEN=1`; the result is the union: three added runtime lines (`scripts/codex-hook.mjs`, `scripts/gemini-hook.mjs`, `scripts/lib/native-hook-core.mjs`) over the round 3 golden, nothing else.
- Probes of the QA against this tree: `probe.mjs` 56 PASS, 0 FAIL; `probe-r2.mjs` 33 PASS, 0 FAIL; `probe-r3.mjs` 28 PASS, 0 FAIL; `gate.sh` delivers 0 Codex TOML, 8 with explicit model when the two proofs are flipped in the copy, uninstall leaves 0 files.

Result: see the runner summaries in the final handback.
