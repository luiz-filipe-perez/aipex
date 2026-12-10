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

Existing tests adjusted because the install now writes files: harness-contract (clean check moved after uninstall; the "no skills" check keeps `.claude` and `.codex`), install uninstall tree (no manifest after uninstall), and the slice-9 golden (new Gemini and Codex lines and files; reviewed: additions only).

Mutation control (shown, then reverted): letting a rung without a model through and dropping the renderer's no-model refusal made 2 tests fail (the gap test and the refresh test).

Left: Codex agent files and their effort are waiting for a live proof (F1 follow-up); model ids marked `verified: false` need a live check; Gemini tool names beyond the three seen in the fixtures are not listed.

Result: see the runner summaries in the final handback (Node 24 and Node 18, 0 fail, 0 skip).
