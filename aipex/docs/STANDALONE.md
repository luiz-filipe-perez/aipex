# AIPEx with and without Agentistics

Verified 2026-12-02 inside `agentop run --rm`, `PATH` without `agentop`, no `AGENTOP_*`, workspace with `.aipe/` and git. Contract: [Spec 042](../specs/042-standalone.md). Automated: `tests/standalone.test.mjs`.

| Command | With Agentistics | Without Agentistics | Result (exit) |
|---|---|---|---|
| install | same | same | ok (0); `AIPe workspace not found` is normal without `.aipe/` |
| init, account add | same | needs a terminal | `NO_TERMINAL` (5), never prompts without one |
| status, doctor | live roles from the roster | roles from files | ok (0) |
| role assert | same | same | ok (0), `ROLE_UNVERIFIED` (3) on bad readback |
| role.mjs set/get/context | session from `AGENTOP_MANAGED_ID` | needs `--session` or `AIPEX_SESSION_ID` | ok (0); missing id: usage (2) |
| role.mjs roster | live state from agentop | `liveness unknown`, shows all | ok (0) |
| handoff save/check/show | same | same (file packet) | ok (0) |
| handoff claim/resume | session defaults from env | `--session` required | ok (0); without it usage (2) |
| agentistics terminals | lists and reattaches live sessions without a terminal | `AGENTISTICS_ABSENT` warning, nothing to do | ok (0) |
| agentistics handoff | step engine | core inherit only | ok (0) + `AGENTISTICS_ABSENT` |
| report draft/list/show | owner notice via session_notify | no notice (`notice: null`) | ok (0) |
| adjust | same | same | ok (0) |
| config | same | same | ok (0) |
| route | same | same | ok (0); `NO_CANDIDATE` (13) until a harness is profiled |
| spend | same | same | ok (0) |
| limits | feed via `ingest --origin agentistics` | `limits set`, usage readers | ok (0); no source: `SOURCE_ABSENT`, band unknown |
| package | same | same | ok (0) |
| hints off | same | same | ok (0) |

Without `.aipe/`: handoff, report, adjust and spend answer `NO_WORKSPACE` (3 for handoff, 2 for spend and learn). That is the AIPe requirement, not Agentistics.

An `agentop` that exits non-zero or hangs is read as absent after at most 5 s.
