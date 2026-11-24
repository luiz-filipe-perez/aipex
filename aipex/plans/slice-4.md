# Plan: phase 2, slice 4 (usage limits)

Specs: 017 (all of §3, §4, §5 A1-A15, §6), 019 §3.4, 012 §8. Owner decision D7 binds it.

## Rows (PHASE2-CODE-CHANGES.md, tag slice 4)

1. `aipex limits` with `ingest`, `set`, `clear`; `selectLimit`, `band`, `priceAt`, `costOrder`, declared `cli` readers, store `state/limits.json`.
2. `aipex limits ingest --origin agentistics`: reuses `mapPlanLimits` of slice 3 (no second normalizer).
3. `aipex doctor`: `LIMITS_STALE`, `ACCOUNT_UNMAPPED`, `PRICE_INVERSION_AHEAD`, `CAPACITY_UNKNOWN`.

## Files

- `scripts/lib/limits-core.mjs`: pure (no fs, no clock, no env). `band`, `paceOf`, `selectLimit`, `priceAt`, `costOrder`, `priceInversions`.
- `scripts/limits.mjs`: CLI (store, ingest, set, clear, probe, print).
- `scripts/doctor.mjs`: the four limits findings only; other 012 §8 findings belong to other slices.
- `install.mjs`: dispatch `limits` and `doctor`.

## Steps (test first in each)

1. **band, pace, prices.** Tests: the A10 table (1 unit 69/70/84/85; 5 units 93/94/96/97; 8 units; spend cap; unknown capacity; cap at 99; `atPct` and `reserveUnits` both follow changed `policy.brakes`; blocked; stale one step tighter; `kind: none` clear; unknown), pace, `priceAt` (open-ended, `until`), `costOrder` on 2026-11-30 vs 2026-12-01 (A12), `priceInversions` horizon 14 days (11-16 silent, 11-17 warns).
2. **selectLimit.** Tests: A1, A2, A3, A4, A5, A6, A7, A9, A13, A15 and the shape test (one field set for every origin), all with fixtures and a fixed `now`.
3. **CLI and store.** Tests: ingest agentistics from a fixture file (mapping, stale flag, `hold`, unmapped, bad input exit 3 stores nothing), `set`, `clear`, `limits --json` (A1 end to end), `--no-probe`, reader probe with a fake command (5 s, no shell, failure kept as a failure), A8, A14 (temp dir assertion), security (no raw identity in the file, workspace `limits.cli` refused).
4. **doctor.** Tests: one crafted fixture emits each of the four findings with exit 4; clean fixture exits 0; `PRICE_INVERSION_AHEAD` from 2026-11-17 only.
5. **Docs and gates.** README en/pt, AGENTS.md, llms.txt, one `method/` note; suite on Node 24 and Node 18.

## Decisions inside the spec's silence (for the leader)

- A stored failure (`ACCOUNT_UNMAPPED`, `NO_READING`, `SOURCE_ERROR`, `PARSE_ERROR`) is an entry of the same file, keyed like an observation, so `doctor` can see it. A probe failure never overwrites a good stored reading.
- `set` stores one observation per call (last write wins, 017 §3.9); several `--window` groups in one call make several windows of that one observation.
- `kind: none` is checked before the stale tightening in `band` (a stale no-limit account stays `clear`).
- `costOrder` is all-or-nothing: price order when every rung has a row at the date in one unit, else `costIndex` for all (keeps the order transitive).
- A `cli` reader prints one plan-limits budget entry (or `{budgets: [...]}`), the same shape as Agentistics, so it goes through the same normalizer.

## Out of scope

- The `ledger` reader (needs `outcome` lines, slice 7); `selectLimit` accepts ledger observations and tags them `LEDGER_BLIND_SPOT`, `aipex limits` just has none to read yet.
- Counting tokens from harness session files (`cli` counted reader): no harness has `usage: counted` verified (020 §3.2.1). The selector already turns a `derived` observation into `usedPct` from `limits.manualCaps` or `NO_CAP`.
- Router use of `band` (slice 5), hints (slice 10), other doctor findings.
