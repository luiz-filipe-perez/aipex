# AIPEx ideas after v1

Status: proposal, 2026-12-02. Nothing here is built, decided or on a spec yet; it ranks what to do next. Evidence comes from [DOGFOOD](DOGFOOD-2026-12-02.md), [ATRITOS](ATRITOS.md), the [clean install](OWNER/INSTALACAO-LIMPA.md), QA reports, the [ROADMAP](../specs/ROADMAP.md) and owner requests (marked "PE"). Estimates are agent-hours (one agent, code + tests + docs, no QA round); they are rough.

How to read the score: **value** to the user (1-5) x **cost** (1 cheap - 5 dear) x **risk** (1 safe - 5 touches approvals, money or other people's repos). Priority = value high, cost and risk low. Anything that touches an approval gate or a repository outside the fork needs the owner's yes first ([DECISOES](OWNER/DECISOES.md)).

## 1. Ranking

| # | Idea | Value | Cost | Risk | Hours | Group |
|---|---|:-:|:-:|:-:|---:|---|
| 1 | A13: catalog for every harness, not only Claude | 5 | 2 | 1 | 6 | Cheap |
| 2 | `aipex` on PATH (shim / installer) | 5 | 2 | 2 | 6 | Cheap |
| 3 | `init --dry-run` and `--answers-template` without a terminal | 4 | 2 | 2 | 6 | Cheap |
| 4 | `aipex undo` for adjustments | 3 | 1 | 1 | 4 | Cheap |
| 5 | Spend observability (first real ledger, weekly digest) | 4 | 2 | 1 | 8 | Cheap |
| 6 | Problem reports that open an issue (`report send`) | 3 | 2 | 3 | 8 | Cheap |
| 7 | Same behavior with and without Agentistics | 4 | 3 | 2 | 12 | Medium |
| 8 | Automatic handoff (leader and worker) | 4 | 3 | 3 | 16 | Medium |
| 9 | Auto sync with an AIPe tag, then PR (036) | 4 | 3 | 3 | 14 | Medium |
| 10 | Contribute back to AIPe | 3 | 3 | 4 | 10 | Medium |
| 11 | Learning (030) on real data | 3 | 3 | 3 | 12 | Medium |
| 12 | Real meters per harness (031, 017, 027) | 5 | 5 | 3 | 40 | Big bet |
| 13 | macOS and Windows | 4 | 4 | 3 | 24 | Big bet |
| 14 | Session role and fork as one flow (033 + fork) | 3 | 4 | 4 | 20 | Big bet |

## 2. High value, cheap (do first)

### 1. A13: catalog for every harness
- **Problem:** after a correct `init` with only Codex (or Gemini, Cursor, Copilot, Kimi), `aipex route` exits 13 (`CATALOG_GAP`, `MODEL_NULL`) and `doctor` warns three times. The shipped catalog only has Claude models, so the first real command fails for most non-Claude users.
- **What:** ship a model row per harness (marked `verified: false` where no one checked it live), have `init` fill the row for the assistant the user named, and end `init`/`status` with the one command that fills a gap. Also make `CATALOG_GAP` an expected note, not a warning, right after `init`.
- **Done differently (A13):** `init` does not write a row in the user catalog. A user row beats the shipped one, so it would freeze a model name that goes stale and block later fixes of the shipped catalog; it would also widen what the `init` approval covers (today only `policy` and `accounts`). The shipped `verified: false` row is the fill. The "fill a gap" step points to the user catalog (`aipex catalog validate`), since `catalog refresh --review` fills nothing.
- **Evidence:** [ATRITOS](ATRITOS.md) A13; [clean install](OWNER/INSTALACAO-LIMPA.md) step 8 (Codex only, exit 13).
- **Spec sketch:** amend 010 §catalog and 038: `init` writes catalog rows for the chosen harness; `route` never exits 13 on a catalog that `init` produced.
- **Hours:** 6. **Risk:** model names go stale; mitigated by `aipex catalog refresh`.

### 2. `aipex` on PATH
- **Problem:** the README says `aipex ...` everywhere, but nothing puts `aipex` on PATH; users type `node .../install.mjs <cmd>`.
- **What:** installer writes a small shim into a per-user bin folder and prints the one line to add it to PATH if needed (never edits shell profiles by itself); uninstall removes the shim.
- **Evidence:** DOGFOOD F1; ATRITOS A10; spec 037.
- **Spec sketch:** 008 amendment: `--install` creates `<bin>/aipex`, reports `PATH: ok|missing`; `--uninstall` removes it.
- **Hours:** 6 (POSIX shim; the Windows `.cmd` waits for idea 13).

### 3. `init --dry-run` and `--answers-template` without a terminal
- **Problem:** `init` refuses without a terminal, even as a dry run, so CI and sandboxes cannot see what it would change or what the answers JSON looks like.
- **What:** `--dry-run` only prints the plan and writes nothing (a test proves zero disk writes); `--answers-template` prints an example answers file. The approval gate for real writes stays as is.
- **Evidence:** DOGFOOD F5; ATRITOS A4, A5, A8; [DECISOES](OWNER/DECISOES.md) item 4 (owner recommended (c)).
- **Spec sketch:** 038 R2 + 040: dry run is read-only and needs no token; real run unchanged.
- **Hours:** 6. **Needs the owner's yes** (touches an approval gate).

### 4. `aipex undo` for adjustments
- **Problem:** `undo` refuses adjustment keys (`UNDO_UNSUPPORTED`); each adjustment prints its inverse command, which users lose.
- **What:** `undo` reads the journal (file, old value, new value) and reverts the last adjustment.
- **Evidence:** spec 013 A7; ROADMAP §1.2; DECISOES item 3 (recommended after v0.2.0).
- **Spec sketch:** 012 `undo` accepts `adjust:*` ids; refuses if the file changed since.
- **Status:** built on w/undo (spec 012 §3, 013 A7).
- **Hours:** 4.

### 5. Spend observability
- **Problem:** the fixed cost is measured (~1.1-1.3k tokens per session), but the saving has no number because no real ledger exists on the machine.
- **What:** a one-line `aipex spend --week` digest (by kind, by harness, estimated vs reported), a documented way to turn the ledgers on, and a nudge from `status` once there are ≥10 tasks per group. Optionally a JSON export Agentistics can show.
- **Evidence:** ATRITOS A12, A11; [TOKENS](TOKENS.md); specs 011, 014, 028.
- **Spec sketch:** 011 amendment: `spend --week [--json]`; `status` line `Ledger: n tasks`.
- **Hours:** 8.

### 6. Problem reports that open an issue
- **Problem:** `aipex report send` only prints the draft by design, so a friction report never reaches anyone.
- **What:** `report send --issue` opens an issue in the fork through `gh`, with the draft text only after the user sees it and says yes; no paths, e-mails or tokens in the body (the draft already scrubs them).
- **Evidence:** spec 034; DOGFOOD F7 (empty summary column); PE request (problem reports).
- **Spec sketch:** 034: add a `--issue` path behind the approval gate, scrub check before send.
- **Hours:** 8. **Risk 3:** outward-facing, so always confirmed.
- **Status:** built 2026-12-02 on spec 034 §7 (`report send <id> --issue`).

## 3. Medium: worth doing after the cheap ones

### 7. Same behavior with and without Agentistics
- **Problem:** the adapter works inside Agentistics, and standalone mode exists, but the two paths drift (missing `claude`, `NO_TERMINAL`, `LAYOUT_OLD` appeared differently in two runs).
- **What:** one test matrix that runs every command twice (with the adapter, without) and compares output and exit codes; fix differences; `status` says which mode it is in.
- **Evidence:** PE request; [STANDALONE](STANDALONE.md); specs 019, 042; DOGFOOD F10.
- **Spec sketch:** 042: "mode parity" test suite; `status` prints `Mode: standalone|agentistics`.
- **Hours:** 12.

### 8. Automatic handoff
- **Problem:** the baton between leaders is manual (a file and a note to the successor); orphaned workers need the native reparent that Agentistics lacks.
- **What:** `aipex handoff --auto` writes the durable state, lists live workers and queue, and prints the exact line for the successor; closing the old leader stays a human or adapter step until `session.adopt` exists.
- **Evidence:** PE request (passagem automática); specs 018, 019 Q1; ROADMAP §2 (worker-level handoff).
- **Spec sketch:** amend 018: `handoff --auto` = checklist + file + successor prompt; no shutdown.
- **Hours:** 16.

### 9. Auto sync with an AIPe tag, then a PR
- **Problem:** the first real sync with AIPe is a manual merge by the owner; every later tag repeats the work.
- **What:** a watcher that sees a new upstream tag, runs `sync-check` and the contract check (035), prepares a branch and a **draft** PR with the report, and stops there.
- **Evidence:** specs 026, 029 §8 step 12, 035, 036; ROADMAP §1.2.
- **Spec sketch:** 036 follow-up: `sync-upstream --propose` builds the branch and draft PR text; never merges.
- **Hours:** 14. **Risk 3:** pushes branches; needs the owner's yes per repository.

### 10. Contribute back to AIPe
- **Problem:** fixes made in the fork stay in the fork; the first contribution (029 step 13) is not done.
- **What:** tag each change as `upstreamable` or `fork-only`, produce a clean patch and a message for the AIPe author for the upstreamable ones.
- **Evidence:** spec 029 step 13; [MENSAGEM-BRYAN](OWNER/MENSAGEM-BRYAN.md).
- **Spec sketch:** 029: `upstream-candidates` list from commit trailers; patch export only.
- **Hours:** 10. **Risk 4:** another person's project; the owner sends, not the tool.

### 11. Learning (030) on real data
- **Problem:** learned floors and Cortex bands are built but off; with no real ledger nothing is learned.
- **What:** after idea 5 yields ≥4 weeks of data, run `learn` in report-only mode, review the numbers with the owner, then decide to enable.
- **Evidence:** spec 030 §8 gate; DECISOES item 2; ROADMAP §3 item 7.
- **Spec sketch:** no new spec; an evaluation note against 030 §8.
- **Hours:** 12 (mostly waiting for data, little agent time).

## 4. Big bets

### 12. Real meters per harness
- **Problem:** every harness is `usage: none`, so limits are `declared`, not `measured`, and pacing (011) cannot be trusted.
- **What:** a live reader per harness, one at a time, starting where a local file or command exists; each verified live before it counts.
- **Evidence:** specs 031, 017 §3.2, 027, 020 §3.2.1; ROADMAP §1.
- **Spec sketch:** 031: per-harness reader contract; `measured` only after a live check recorded in the spec.
- **Hours:** about 40 (8 per harness); needs the owner's accounts for Cursor, Copilot, Kimi.

### 13. macOS and Windows
- **Problem:** gate G3 (`win32`) is deferred; path, shim and hook behavior are only tested on Linux.
- **What:** CI matrix on three systems, Windows shim (`.cmd`), path and line-ending fixes, `release-check` G3 passing.
- **Evidence:** RELEASE-0.2.0-GATES; 022 §3.4 item 3; DOGFOOD "not covered" (Windows).
- **Spec sketch:** 022: add G3 runs; 008: per-OS shim.
- **Hours:** 24; needs access to the machines or runners.

### 14. Session role and fork as one flow
- **Problem:** role declaration (033), forking a session for a side task and handing back the result are three separate steps the user composes by hand.
- **What:** one `aipex fork --role worker` that declares the role, passes the brief, and returns a handback record.
- **Evidence:** PE request (papel de sessão, fork); specs 033, 018.
- **Spec sketch:** new spec after 033: `fork` = `role assert` + brief + handback file.
- **Hours:** 20. **Risk 4:** overlaps what Agentistics does; decide who owns it first.

## 5. Suggested order

1. Ideas 1, 2, 3, 4 in one slice (about 22 h); they remove the first-hour frictions.
2. Idea 5 right after, so idea 11 gets data.
3. Ideas 7 and 9 next; 8 and 6 once the owner approves the outward-facing parts.
4. Big bets only with the owner's call on accounts and machines.

## 6. Open points for the owner

- Yes to idea 3 (touches the `init` gate) and to idea 6 (opens issues).
- Which of ideas 9 and 10 may push or message outside the fork.
- Idea 14: AIPEx or Agentistics owns fork and handback?
