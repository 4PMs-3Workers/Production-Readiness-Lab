# CI formatting correction

Refs #125 · 12 December 2026

## Observed failure

The push and pull-request Backend models workflows failed at the Black check on head 10b9ed00ba26a55ce9cd7b3ba82b34fae1c09086. Backend test execution had not started. The [push job log](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48961326949/job/150590978320) reported two files requiring formatting.

- src/backend/app/services/staff_appointments.py
- src/backend/migrations/versions/20261212_1200_support.py

Earlier local formatting verification used Ruff's formatter. It did not establish that Black's separate CI gate would pass. The exact Black command from the workflow reproduced the same two-file failure locally.

## Correction and verification

Applied the pinned Black 26.10.1 to those two files. The changes wrap a conditional argument and two migration calls. Comparing Python ASTs before and after formatting confirms identical program structure, including the exact SQL string values.

The complete primary CI Black selection passed with 537 files unchanged. Release quality selections passed with 11 and 56 files unchanged. The corresponding Ruff checks passed. This correction changes formatting only, so no additional behavioral tests were introduced or rerun locally.

The original six review commits remain intact. A seventh corrective commit records this formatting fix and evidence. Subsequent CI status must be assessed at the new head. Historical results and source identities in verification.json continue to describe their recorded snapshots.
