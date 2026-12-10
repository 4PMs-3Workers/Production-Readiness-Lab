# NFR-03 export load: implementation checkpoint

Branch: `codex/nfr03-export-pool`, based on PR55 `8dcfd1c`.

## Implemented measurement foundation

- Separate opt-in `test_appointment_export_nfr03.py`; historical harness is unchanged.
- All seven bursts, including warmup, must contain 80 unique successful samples and meet nearest-rank p95 <= 2.5 seconds.
- Fixture-derived CSV ID/order oracle rather than trusting the first response.
- Pool checkout/checkin measurements for auth/export acquisition and hold time, peak and invalidation count. Acquisition includes connect/pre-ping/scheduling and must not be reported as pure queue wait.
- Unique report directories, checksum, bounded output, source dirty flag and measured source-file hashes; partial runs cannot pass.
- Diagnostics can be disabled with `NFR03_DIAGNOSTICS=0`. No runtime setting, auth behavior or production pool has been changed.

## Preliminary measurements

Two development runs used Windows, MySQL 8.4.13 on a dedicated loopback lab port, real schema/session authentication, and ASGI transport. Both used pool 5+5 and pool timeout 0.5 seconds. They used an uncommitted diagnostic harness; these are preliminary observations, not immutable release acceptance.

| Run | Diagnostics | Errors / 560 | Successful-request p95 range |
| --- | --- | --- | --- |
| c963ae18787840a48ed1ec617b997ad7 | ON | 331 | 0.793–1.015 s |
| f3c57bb1a88340ea948fef7883a0e407 | OFF | 323 | 0.797–0.996 s |

The measured pool reached 10 checkouts, drained to zero and recorded zero invalidations. Auth hold p95 was about 0.062–0.113 s; export hold p95 about 0.102–0.236 s. Acquisition and send skew were substantial. This does not establish a connection leak or justify a particular pool increase. ASGI client/server scheduling is shared, so the next discriminating experiment needs an external HTTP client and an isolated release-like server.

Raw reports are ignored under `build/nfr03/nfr03-export-v2/8dcfd1c824963ae343e1d87db658d3fd502ad0ac/`. No raw request logs are committed.

## Reproduce the diagnostic

Run in this branch's virtual environment with a dedicated `MYSQL_TEST_URL`, never a shared or production database. The integration fixture owns its UUID schemas.

```powershell
$env:BT3_RUN_LOAD = '1'
$env:NFR03_DIAGNOSTICS = '1' # use 0 for the control
$env:PYTHONUTF8 = '1'
try {
    & .venv/Scripts/python.exe -m pytest 'tests/backend/integration/test_appointment_export_nfr03.py::test_export_nfr03[production]' -q -s --require-mysql
} finally {
    Remove-Item Env:BT3_RUN_LOAD
    Remove-Item Env:NFR03_DIAGNOSTICS
}
```

`tools/load/export_probe.py` currently contains evidence/verdict/pool-measurement helpers. An HTTP probe CLI has not yet been implemented; do not present this module as a completed gateway load runner.

## Remaining implementation and release blockers

Checkpoint validation: 103 tests passed across `tests/load` and export MySQL integration with `--require-mysql` (zero skips). Black, Ruff and targeted Pyright passed. Both opt-in load runs failed their performance gates as recorded above; those failures are not included in the functional pass count. The dedicated MySQL lab was shut down after validation; its private data and ignored reports are retained locally.

1. Validate instrumentation and generator overhead on separate-process HTTP transport; extend SQL/transaction-exit timing and pool-lifecycle regression coverage.
2. Implement gateway probe, isolated fixture profile, target attestation, multi-session controls and sanitized HTTP evidence according to the implementation plan.
3. Diagnose and choose a runtime/configuration fix from that evidence. No production fix has been selected or measured in this checkpoint.
4. Obtain the intended API/worker replica and resource inventory, effective runtime settings and MySQL connection budget before choosing deployment tuning.
5. Complete three repeat acceptance runs, sustained/mixed checks and required final-head CI.

Docker Desktop's Linux daemon was unavailable at the checkpoint. A release-like Linux/gateway lab and its non-secret topology information are needed for release certification. NFR-03 remains **FAIL/open**.


## HTTP isolation and candidate configuration follow-up

The branch now includes loopback HTTP transport with a separately owned Uvicorn process, real readiness preflight and bounded cleanup. Set `NFR03_TRANSPORT=http`; `NFR03_PROFILE` accepts `default`, `retain10`, `capacity20`, `capacity40` and `candidate40`. Server-side diagnostic wrappers are opt-in with `NFR03_SERVER_DIAGNOSTICS=1`, recorded separately from acceptance. This remains a test entry point, not a production HTTP CLI.

Preliminary experiments retained all outcomes: default HTTP 242/560 failures; retaining 10 connections 250/560; capacity20 194/560; capacity40 4/560 in an unprofiled run and 26/560 in a separately profiled run. Server instrumentation located the remaining profiled errors at auth pool acquisition. A single-query auth experiment produced 241/560 failures and was discarded; no auth code change is retained.

The candidate configuration is `tools/deploy/profiles/nfr03-candidate.env.example`: pool40, overflow0, queue0.75s, query1s and request3s. It is not automatically enabled and leaves production defaults unchanged. The queue budget remains inside the existing transaction/request deadlines; those deadlines were not increased. The bounded example requires deployment review: if one API and one worker share these settings, reserve up to 80 application connections plus explicit operational headroom. The lab server reports max_connections=151; this is not evidence of the actual production capacity or RAM/CPU budget.

Six alternating runs at clean source `25a65bdb6beb9d05ed433ad51fa262379b10e33f` used order A/B/B/A/A/B, where A=default and B=candidate40. Every report recorded source_dirty=false and generator_saturated=false.

| Run ID | Profile | Errors / 560 | Burst p95 success range, s |
| --- | --- | --- | --- |
| e868c35a3eb8447ab20e39254cffa556 | default | 242 | 0.742–0.872 |
| 835ca5664ae246019774320c3c077a51 | candidate40 | 0 | 1.061–1.288 |
| 71c5884c74db4d2cbad03d9b0269a52b | candidate40 | 0 | 1.099–1.298 |
| b333d6bd4a44418ba556edfcfbc41c70 | default | 278 | 0.740–0.927 |
| d709dd962aef44baa726facc4e02dfee | default | 238 | 0.733–0.887 |
| 0f91e7c6908a46cb9deec09f297224bb | candidate40 | 0 | 1.146–1.836 |

These are Windows native HTTP/MySQL lab results, not gateway/TLS/container acceptance. The new `NFR-03 isolated HTTP lab` workflow records a Linux default baseline, requires three candidate runs, checks contracts with zero skips and retains sanitized artifacts for 30 days. Its API runs in a native process and has no container CPU quota or worker; its MySQL service has a 1 CPU/1 GiB limit. Do not compare its numbers directly to Windows as a before/after improvement.

Current remaining release gates: actual gateway/TLS and target attestation, multi-session/sustained mixed workload, intended replica/resource/connection budgets and final candidate deployment review. The local three-run success is evidence for the candidate profile, not closure of production NFR-03. Earlier checkpoint statements above describe their dated stage and are superseded by this section where noted.


## Review remediation, 27 November 2026

The follow-up integrates current develop (quota/account schema merge included) and addresses all five findings on PR69. It does not change application runtime code, pool profiles or business deadlines.

Protocol `nfr03-export-v3` separates 10 ms lag sampling from 250 ms MySQL snapshots, observes at least 30 ms and starts the sampler before the workload barrier. Response latencies end when the body is received; observation/cleanup time is recorded separately. Missing lag evidence is incomplete, not measured saturation, and cannot pass. ASGI occupancy sampling uses the outer transport target again.

The native lab explicitly passes `--workers 1`, even under `WEB_CONCURRENCY=2`. The workflow sets that inherited value intentionally to exercise the override. Observer connect/read I/O has driver timeouts of 1 second (the pinned driver has no write_timeout option); snapshot/metadata deadlines are 2 seconds. Watcher stop waits 1 second then cancels and drains for at most another second. Monitor/client cleanup is bounded. Completed and cancelled response records are retained in partial reports, and observer failures cannot yield PASS.

The workflow tracks dependency manifests, root/backend fixtures, integration inputs, migrations/configuration inputs and the installed offhost package. Harness regression tests run without the load opt-in and are included in formatting, lint, typecheck and contracts. Base moves to develop now that PR55 is merged.

The original seven regression cases failed before the fix for the reviewed boundaries; the expanded thirteen-case suite passes after the fix. Old protocol-v2 results above are retained as historical measurements and do not certify the new sampler or the newly combined source. Final-head workflow and v3 lab results are recorded in PR69, with sanitized artifacts rather than committed raw JSON/logs. Production release limitations remain open.


## Protocol v4 lag cutoff follow-up, 28 November 2026

Protocol `nfr03-export-v4` records each lag sample's scheduled deadline and measured delay. The workload cutoff is captured once immediately after downloads finish. Samples due at or before that cutoff feed the lag p95 and late-sample ratio, including a sample that wakes after the cutoff. If fewer than two samples are due in the request window, only the earliest tail samples needed to reach two count toward the verdict. The full observation stream remains in the report with each sample marked as included or excluded; the 30 ms minimum observation period remains outside request latency.

This rule prevents a healthy post-burst sample from reducing the p95 of a slow in-window tick. Four v4 regression cases cover the 445 ms p95 boundary, inclusive cutoff, short bursts and the full `run_bursts()` reporting path. Existing missing-evidence behavior remains covered. The harness now collects 17 tests. Protocol v2 and v3 reports remain historical and are not compared as v4 acceptance. The v4 Linux baseline and three candidate runs must be recorded on the same clean final source before they can certify this sampler. Production NFR-03 remains open.

## Issue #140 remediation checkpoint — 9 December 2026

This section supplements the historical results above; it does not replace them.
The issue was read with all current comments (none). The fetched develop base was
`ead4c694ff3391b4a4789e5d0800093d2b3c88ee`; historical reproduction remains
`0964175410f472edf2c9510f411c82d00de7d605`. PRs #55, #69, #75, #131, #141 and
#143 were examined. Between the historical source and this base, the relevant
runtime changes are #141's ASGI-entry request deadline and #143's login write
connection acquisition. Authenticated read-auth/export, the v4 harness and locked
runtime dependencies are otherwise unchanged. Neither fix is reverted or repeated.
DEMO-02 is not implicated or changed.

### Controlled runtime and source provenance

The owned lab uses Debian 12 containers on Docker Desktop/WSL2 kernel
`6.18.33.2-microsoft-standard-WSL2`, rather than an Ubuntu 24.04 GitHub runner.
Python is exactly 3.12.13 from the release Dockerfile's pinned image
`python:3.12.13-slim-bookworm@sha256:4766d8b510c428e595d74b9cc5bbb2fae8e26316fffb4adc89908d79aacd58a2`.
MySQL 8.4.11 uses digest
`mysql@sha256:0f51e63e537a1f176423fa03ef559aabe6fa4372a53160a44bc7e75da7d15364`,
1 CPU (`cpu.max=100000 100000`) and 1 GiB. Effective max_connections is 151;
InnoDB buffer pool is 128 MiB. The Docker VM exposes 16 logical CPUs and
16,323,862,528 bytes of RAM. API/generator share an unbounded runner container
(`cpu.max=max 100000`, `memory.max=max`), but are separate processes. There is
exactly one Uvicorn worker, loopback HTTP, MySQL TCP across the private bridge,
and no expiry worker. This is a release-like Linux lab, not identical CI hardware.
Do not calculate an improvement by comparing it with historical Python 3.11 or CI.

Dependencies come from this source's requirements files: SQLAlchemy 2.0.44,
asyncmy 0.2.16, FastAPI 0.143.0, Uvicorn 0.54.0 and Pydantic 2.14.1. Each pytest
invocation creates and migrates its own UUID schema and starts a fresh API.
Source is cloned with full Git metadata inside Linux; performance controls use
committed, clean source and byte comparisons with Git blobs. Supplemental run
manifests hash the repository query and shared student mapper as well as the
existing harness hash inventory. Secrets, DSNs, cookies and CSV bodies are not
included in those manifests.

### Measurements and deliberately bounded changes

All following uninstrumented controls use candidate40 unless indicated. Each has
560 requests, complete generator lag evidence, an unsaturated generator and clean
source. These single controls are investigation evidence, not a three-run gate.

| Source     | Profile     | Report ID                          | Errors / 560 | Verdict      |
| ---------- | ----------- | ---------------------------------- | -----------: | ------------ |
| `ead4c694` | default     | `be4c6d05703443bba88dc7a82ab16e4b` |          358 | FAIL         |
| `ead4c694` | candidate40 | `8e03168acbbf42c8871411a4c6ddf767` |          151 | FAIL         |
| `646c1fcc` | candidate40 | `30a86899bbc64677b3ae2516e9899e20` |           18 | FAIL         |
| `46dc7455` | candidate40 | `077de0a47cc94e559a4e757f6fab3baf` |            3 | FAIL         |
| `59a033ca` | candidate40 | `6b1af8d2a0224f5eb6ee81cc56e853b3` |            0 | PASS control |

A supplemental cProfile run on the base identified buffered result processing,
DTO mapping and CSV serialization as material Python costs. In that instrumented
run, 27,700 mapped rows spent 1.147 s cumulatively in `_list_item`; CSV rendering
spent 1.401 s, while route resolution spent 0.246 s. Profiling changes timing;
these are attribution measurements, not acceptance latencies or production costs.

1. The export repository now selects the 12 list DTO fields instead of all
   appointment detail/receipt fields. Joins, student/status predicates, ordering
   and LIMIT 1001 are retained. The SQL projection guard failed on the base and
   passed after the change, together with the existing exact CSV contract.
2. Buffered SQLAlchemy Rows are mapped after read-transaction rollback. A real
   MySQL regression failed while the transaction was still open on the previous
   code and now checks both transaction state and checkout/checkin at mapping
   and rendering. A separate cancellation/recovery regression is retained.
3. The shared student mapper uses Pydantic `from_attributes=True` to validate the
   same allowlisted fields without constructing an intermediate dictionary.
   CSV JSON serialization includes only its nine columns. Pydantic validation,
   timestamp serialization and all formula/escaping guards are preserved.
   Two materialized-Row microbenchmarks asserted equal DTOs/CSV first: mapping
   2,000 rows used 0.03856 s vs 0.03426 s CPU; rendering 3,000 rows used 0.05639 s
   vs 0.05049 s. These are local CPU controls, not end-to-end acceptance.

No auth caching, query/request/lock deadline change, schema/API change,
production default change, dependency update or automatic profile activation is
included. The chosen configuration remains the existing opt-in candidate40:
40 retained, overflow 0, acquisition 0.75 s, connect 1 s, query 1 s, request 3 s,
lock 0.5 s. Default remains 5+5/0.5 s and must be reported independently.

### Stage attribution and cleanup limits

Existing diagnostics were used first. A retained, opt-in lab hook then separated
auth checkout, buffered SQL/ORM work, DB UTC clock, context mapping and transaction
exit; it also sampled API scheduling and bounded shutdown drain. The hook is
outside application source, hashed with the evidence and removed entirely before
acceptance. Diagnostic and profiler runs, including startup failures and missing
CPU artifacts from early hook attempts, are retained and never counted as PASS.

A matched candidate40 detailed comparison (561 server samples including the one
serial preflight) found:

| Stage p95, seconds                   |     Base | Optimized code |
| ------------------------------------ | -------: | -------------: |
| Auth successful checkout acquisition |  0.82139 |        0.95127 |
| Auth buffered SQL/ORM                |  0.16288 |        0.05529 |
| Auth DB UTC clock                    |  0.04058 |        0.03914 |
| Auth context mapping                 | 0.000016 |       0.000016 |
| Auth transaction exit                |  0.04872 |        0.07808 |
| Export checkout                      |  0.08695 |        0.10410 |
| Export buffered execute/fetch        |  0.34152 |        0.17762 |
| Result.all extraction                | 0.000090 |       0.000075 |
| DTO mapping                          | 0.004027 |       0.003525 |
| Export rollback                      |  0.37095 |        0.31010 |
| Export connection hold               |  0.57472 |        0.41350 |
| CSV rendering                        | 0.003270 |       0.002743 |
| API scheduling lag                   |  0.11665 |        0.08325 |

These runs still had 115 and 92 HTTP errors respectively and are not acceptance.
Acquisition includes connect, pre-ping and scheduling; buffered execute includes
network fetch; Result.all only extracts buffered rows. Percentiles are separate
sample populations and must not be added. Lower export cost is supported; a
unique cause, portable capacity and stable zero errors are not established by
these measurements alone.

Some detailed overload runs retained outstanding pool checkouts after a short
shutdown drain; this remains unresolved and must not be described as a proven
application connection leak. A pool-only default overload control returned all
checkouts (0 before/after drain and after GC). The cancellation regression checks
rollback and successful subsequent export; it does not prove every acquisition
cancellation race. Preserve these limitations in the final verdict.

### Verification, final-series protocol and resource review

Preliminary verification: SQL projection RED 1 failed/16 passed then 17 passed;
lifecycle RED 1 failed/1 passed then 39 export tests passed; expanded export and
student appointments API group 94 passed, zero skips. Black/Ruff passed on the
changed Python files. Pyright 1.1.407 passed with zero errors/warnings using the
existing pinned Windows venv: Linux nodeenv bootstrap failed parsing an upstream
alpha Node version; no dependency was changed to work around it.

Use the existing workflow contract command unchanged, then affected export/list,
auth and diagnostics regressions as recorded in the retained JUnit files. Final
acceptance is a separate fixed series on the final clean SHA: default baseline,
then exactly three candidate40 invocations. Every invocation retains its report,
SHA-256, JUnit and extended source manifest. All three candidates must satisfy
the original v4 seven-burst/80-sample gate, zero errors, per-burst nearest-rank p95
<=2.5 s, exact CSV, complete observer/lag evidence and diagnostics OFF. Any failed
or incomplete run makes that series fail; do not choose successes from retries.

Retained evidence is under ignored `build/nfr03/issue140-20261209/` in this worktree,
with a backup in the lab owner's `D:/SE/tmp/issue140-lab/evidence`. The final-series
index is authoritative for its exact source SHA and outcome; the controls above
must not substitute for it. Local retention/upload is not automatic. The existing
CI workflow retains its own artifacts for 30 days. CI run 48225474165 passed three
candidate runs at PR143 head `55d1770`; that older head does not verify this change.
No final-head GitHub CI is claimed before an authorized push/PR.

Lab potential connections: one API pool 40 + one live observer 1 = 41 during the
burst; setup/migration uses separate NullPool connections outside the timed burst.
The measured MySQL high-water mark was 41. The unused application constructed by
the harness has no active lifespan/engine. The expiry worker count is zero.

For a hypothetical deployment using the profile in both one API and one expiry
worker, capacity is 40+40=80, not 40. Adding observer/monitoring 1, migration 1,
backup 1 and operator/recovery 2 gives 85; reserving a further 20 yields 105 of a
151-connection lab limit (46 remaining). These are explicit review assumptions,
not approved production topology or guaranteed memory/CPU capacity. More replicas
must be added to the sum; two API processes plus one worker would need 120 app
connections before other consumers and reserve. Actual Compose API/worker CPU
caps and worker/mixed workloads differ from this unbounded API lab. Review their
connection retention, CPU/RAM and operational overlap before enabling any profile.
No OOM was observed in the lab cgroup samples; limited throttling observations
cannot rule out host scheduling/resource effects. Gateway/TLS, sustained/mixed
workloads and production certification remain outside Issue #140 acceptance.

Commands used for the focused verification (with the private disposable
`MYSQL_TEST_URL` supplied separately):

```sh
python -m pytest tests/load tests/backend/unit/test_nfr03*.py tests/backend/integration/test_appointment_export.py -q --require-mysql --junitxml=build/nfr03/contracts.xml
python -m pytest tests/backend/integration/test_appointment_export.py tests/backend/unit/test_appointment_export.py tests/backend/integration/test_appointments_api.py -q --require-mysql
python -m pytest tests/backend/integration/test_auth_endpoints.py tests/backend/integration/test_auth_failures.py tests/backend/integration/test_nfr03_pool_diagnostics.py tests/backend/unit/test_transactions.py -q --require-mysql
python -m black --check src/backend/app/repositories/appointments.py src/backend/app/services/appointment_export.py src/backend/app/services/student_appointments.py tests/backend/integration/test_appointment_export.py
python -m ruff check src/backend/app/repositories/appointments.py src/backend/app/services/appointment_export.py src/backend/app/services/student_appointments.py tests/backend/integration/test_appointment_export.py
python -m pyright src/backend/app/repositories/appointments.py src/backend/app/services/appointment_export.py src/backend/app/services/student_appointments.py tests/backend/integration/test_appointment_export.py
```

The required contract command completed with **138 passed, zero skipped** (six
existing deprecation warnings). Extended JUnit/source manifests and the fixed
final-series result are retained with the evidence, rather than committing bulk
reports or private logs. The only Python runtime diff is the export projection,
post-rollback mapping, allowlisted mapper and restricted JSON serialization;
authentication, shared transaction helpers and request-deadline middleware have
no diff against the fetched develop base.


## Issue #140 historical candidate60 checkpoint — 9 December 2026

This supplement supersedes the **implementation choices** in the earlier checkpoint,
while preserving every historical measurement and failed series above. The initial
fetched base was `ead4c694ff3391b4a4789e5d0800093d2b3c88ee`. During verification,
develop advanced to `526116318ba533550897424be28fe0a8c7098d77` (PR #139); that
base was merged locally before the final source freeze. Its guarded demo reset is
unchanged by this work. PR #141's ASGI-entry deadline and #143's login acquisition
remain intact. The final diff has no changes to DEMO-02, shared student mapping,
shared transaction helpers, production defaults, database schema, dependency locks
or OpenAPI.

### Confirmed contributing factors and bounded remedy

- Real MySQL pool-size-one ordering tests distinguish queue hand-off from SQL
  throughput: an auth/export request could borrow a just-returned connection ahead
  of an existing waiter. The test failed with the old ordering and passes with a
  cooperative checkpoint before acquisition in each read path. Both checkpoints
  remain **inside** the existing one-second query budget; no deadline is renewed.
- Read authentication previously issued COMMIT followed by pool-reset ROLLBACK.
  A real driver-boundary test confirmed both commands. For engine-owned sessions,
  closing the active read connection and then resetting the session now issues one
  ROLLBACK, releases its checkout and leaves the session reusable. Merely replacing
  commit with session reset issued two rollbacks and was rejected. Caller-bound
  AsyncConnections keep the original transaction path: tests cover both
  conditional-savepoint and create-savepoint ownership. Login/logout and all
  mutation transaction paths retain their existing behavior. Session/user lookup,
  database UTC expiry, revocation, active account and role checks still run on every
  authenticated request; no authentication cache was introduced.
- The export query selects exactly the nine validated CSV fields. It retains all
  joins, owner/status predicates, descending start/id ordering and LIMIT 1001.
  The internal export DTO does not appear in OpenAPI. Buffered rows are mapped
  after rollback; mapping/CSV work yields every 16 rows so other requests can make
  progress and cancellation stops buffered work early. All CSV stays buffered
  until successful completion; exact columns, escaping, formula protection and
  the 1000-row conflict remain unchanged.
- The selected **opt-in candidate60** is pool 60, overflow 0, acquisition 0.75 s,
  connect/query 1 s, request 3 s and lock 0.5 s. The default remains 5+5 with 0.5 s
  acquisition. No deployment automatically enables the candidate. Pool capacity
  alone was insufficient: a candidate60 control before the lifecycle/hand-off
  fixes had 81/560 errors. The combined code with candidate40 still had 14/560
  (`b78afdc2e04f4a64b1d63276cf44961b`); the corresponding candidate60 control
  `21c197864efe4116809a47fac7919ee6` completed all 560 with zero errors, worst
  burst success p95 1.695682 s and complete unsaturated v4 evidence. This single
  control supports selection, **not final acceptance**.

The failed fixed candidate40 series at `af1016b64` remains retained under series
`5f06dc2e6d524252945ff3ca59f917c3`: 90, 83 and 114 errors (287/1680). Later controls
are attached to their distinct source/configuration identities; no three successes
are selected from a retry population. MySQL OOM/quota pressure or an application
connection leak is not established as the single root cause. Low successful-request
p95 does not excuse request errors.

### Diagnostic fidelity and recovery

The old diagnostic wrapper acquired the export connection before the service's
hand-off checkpoint. The pool-ordering regression exposed that interference.
Diagnostics now observe AsyncSession.connection at the original checkout point
and buffered execute separately, with no eager transaction-wrapper acquisition.
Auth acquisition, lookup/DB clock/context mapping, close/reset, export acquisition,
execute/fetch, Result.all extraction, DTO mapping, rollback/hold and CSV are
separate timings. Acquisition includes connect/pre-ping/scheduling; execute can
include network fetch. Stage p95 values must not be added to infer request p95.
Diagnostic runs remain separate from acceptance.

The native diagnostic process also records bounded API lag (10,000-sample deque,
one-second stop bound), pool counters and actual checked-out count at shutdown.
The ordinary diagnostics-OFF native app has no profiler or external hook. Actual
pool-one fault tests cover slow pre-ping and a real SELECT SLEEP timeout: private
503, no partial CSV, zero checked-out connections, then a successful exact export.
Mapping/transaction cancellation and caller-owned connection recovery are also
covered. These focused recoveries do not certify every possible network failure
or production shutdown race; retained early overload diagnostic checkouts are not
silently reclassified as a proven application leak.

### Verification and final source identity

The required contract command completed at `8261bcdf` with **147 passed, zero
skips**; real native lifecycle verification passed separately (one test). The
forced-shutdown regression was RED on the old helper and all 19 harness tests
passed after the guard. Forced kill now raises before the report can be marked
completed; output handles close even on teardown errors.

Expanded backend/load non-load coverage ran every one of 2,976 cases at
`240e1a13` on four isolated MySQL 8.4.11 servers (each 2 CPUs/2 GiB, tmpfs storage,
functional verification only). Their loopback TCP endpoints satisfy the existing
demo target allowlist without changing that guard. The parallel cohort had 2,972
passes, four failures and zero skips: three checks lacked Docker CLI inside the
Python-only container; one unchanged VT-070 test failed near its 90 ms final-send
margin. Complete Docker-related modules subsequently passed on Windows Python
3.12.14 / Docker 29.6.1 / Compose 5.3.0 (11 + 6 cases); the entire unchanged VT-070
module passed separately on Linux Python 3.12.13 (15 cases). Scheduling influence
on that single failure is supported inference, not a demonstrated runtime defect.
The deadline/staff/notification path has no diff against develop. The failed
parallel cohort is retained and is **not described as a green full invocation**.
The assessment maps every failed case to passing follow-up evidence and accounts
for 2,977 unique cases including the new shutdown test. Latest-head unsharded CI
must still be observed before the final delivery verdict.

Production backend source is byte-identical to that full functional cohort;
subsequent changes affect CI JUnit retention, native shutdown evidence and this
supplement. Black 26.10.1 checked 488 files; Ruff 0.14.0 and full Pyright 1.1.407
passed with zero type errors/warnings. Generated OpenAPI is byte-identical.
The final performance lab retains its original 1 CPU/1 GiB MySQL and Docker
storage; all four functional MySQL containers and their TCP forwarder are stopped
before performance measurements. No external sitecustomize/usercustomize hook is
present. Older interrupted functional invocations and the hostname-prerequisite
failures remain separately retained.

A committed-instrumentation candidate60 diagnostic at `8261bcdf`, report
`61f2099aec9e452cb86ec20966cf3279`, completed all 560 requests but **FAILED with
96 errors** (86 auth, ten export). It is not acceptance and is not substituted
for an uninstrumented run. Its successful-burst p95 maximum was 2.186856 s;
observer/lag evidence was complete and the generator was unsaturated. Separate
server stage p95 measurements below have different sample populations (561 server
samples include serial preflight; checkout/hold include successful acquisitions,
while operation timings also retain failure durations):

| Stage                                                | p95 seconds | Samples |
| ---------------------------------------------------- | ----------: | ------: |
| Auth acquisition through checkout                    |    0.830762 |     504 |
| Auth connection operation, including failed attempts |    0.936884 |     561 |
| Auth SQL/ORM buffered execute                        |    0.159819 |     504 |
| Auth database UTC clock                              |    0.113118 |     488 |
| Auth context mapping                                 |    0.000024 |     479 |
| Auth rollback/connection close                       |    0.084573 |     504 |
| Auth session reset                                   |    0.000208 |     561 |
| Auth connection hold                                 |    0.372054 |     504 |
| Export acquisition                                   |    0.547951 |     475 |
| Export buffered execute/fetch                        |    0.435390 |     475 |
| Result.all extraction                                |    0.000101 |     471 |
| Export DTO mapping                                   |    0.003676 |     465 |
| Export rollback                                      |    0.291987 |     475 |
| Export connection hold                               |    0.687999 |     475 |
| CSV rendering                                        |    0.003940 |     465 |

Shutdown recorded peak pool occupancy 60, 41 invalidations and **zero actual
checked-out connections**, matching pool counters. Whole diagnostic-process API
lag had 719 samples and p95 0.097967 s; it is a different population from the
load-generator's gated burst lag. Operation failures remain in the raw records,
including 57 auth acquisition, 16 auth buffered execute, nine DB-clock and four
auth-exit failures; nested operation counts overlap and must not be summed as
HTTP errors. This confirms bounded cleanup in the measured overload, not every
possible network/cancellation race or a unique root cause.

The final protocol is one default observation followed by **exactly three
candidate60 runs** on the same committed clean final SHA. Each invocation starts
a fresh API process and UUID-owned migrated schema. The workload remains v4,
80 simultaneous requests x seven bursts (warmup included), 100 owned plus one
foreign row, one Uvicorn worker despite WEB_CONCURRENCY=2, real loopback HTTP and
MySQL TCP. Diagnostics are OFF. Every burst must have 80 unique samples, no
request/CSV errors and nearest-rank success p95 <=2.5 s; generator/observer/lag and
cleanup/source gates remain mandatory. All three runs are assessed as one group.

The ignored `build/nfr03/issue140-20261209/` delivery contains the authoritative
final series index, exact final SHA, report IDs/hashes, all seven p95 values,
source-file hashes and JUnit. Investigation evidence, including incomplete and
failed attempts, remains retained under `D:/SE/tmp/issue140-lab/evidence`. No raw
logs, credentials, tokens or bulk reports are committed. The draft PR records
final outcomes and latest-head CI links; CI artifacts use the existing 30-day
retention. A local PASS never substitutes for an unobserved final-head CI result.

Reproduce with the pinned runtime/topology described above and private owned test
credentials supplied separately:

```sh
python -m pytest tests/backend tests/load -m "not load" -q --require-mysql --junitxml=build/backend-tests.xml
python -m pytest tests/load tests/backend/unit/test_nfr03*.py tests/backend/integration/test_appointment_export.py -q --require-mysql --junitxml=build/nfr03/contracts.xml
BT3_RUN_LOAD=1 NFR03_TRANSPORT=http NFR03_PROFILE=default NFR03_SERVER_DIAGNOSTICS=0 WEB_CONCURRENCY=2 python -m pytest 'tests/backend/integration/test_appointment_export_nfr03.py::test_export_nfr03[production]' -q --require-mysql
for attempt in 1 2 3; do
  BT3_RUN_LOAD=1 NFR03_TRANSPORT=http NFR03_PROFILE=candidate60 NFR03_SERVER_DIAGNOSTICS=0 WEB_CONCURRENCY=2 python -m pytest 'tests/backend/integration/test_appointment_export_nfr03.py::test_export_nfr03[production]' -q --require-mysql --junitxml="build/nfr03/candidate-${attempt}.xml" || exit 1
done
```

### Updated total resource review

Selected lab capacity is 60 API connections plus one observer = 61, with no expiry
worker. Fixture/migration NullPool connections are outside the measured burst.
The API and generator are separate processes in the unbounded runner; Uvicorn has
one worker. Each expiry-worker runtime creates one independent pooled engine,
so an assumed one-API/one-worker deployment using this same profile permits
60+60=120 application connections. Observer/monitoring 1 + migration 1 + backup 1

- operator/recovery 2 + reserved headroom 20 gives **145/151**, only six further
  connections against this lab's effective limit. Two API processes plus one worker
  would permit 180 application connections and already exceed 151. Each additional
  engine/process/replica must be included; the lab limit is not a production budget.

During that supplemental candidate60 diagnostic, 12 Docker samples per container
observed MySQL CPU up to 75.08% (100% is one CPU) and 889.8 MiB/1 GiB; the runner
reached 119.71% and 372.6 MiB, **including generator/API/helpers**. These are sampled
maxima, not continuous peaks or API-only usage. In the retained before/after
snapshots MySQL nr_throttled increased by 22, cumulative throttled_usec by
20,662,266 and memory.events max by 627; OOM/kill counters remained zero. Cgroup
throttled time is aggregate scheduler accounting, not request elapsed time.
Resource-limit pressure therefore cannot be dismissed from low sampled CPU or
absence of OOM, and its precise contribution is unresolved. All request-stage
samples and that unfavorable diagnostic remain retained. Fresh resource samples,
cleanup checks and counters for the fixed final uninstrumented group are in its
external delivery manifest/PR, so they do not require a post-acceptance source
commit.

Candidate60 requires an independently approved deployment topology, retained
connection memory, CPU/RAM and simultaneous operational/workload budget before
activation. Gateway/TLS, sustained/mixed load, expiry-worker coexistence capacity
and production certification remain unverified and outside this issue's acceptance.
No deployment, merge or manual issue closure is performed here.


## Issue #140 historical candidate40 checkpoint before admission — 9 December 2026

This section supersedes the candidate60 implementation and protocol choices above;
all earlier observations, including failures, remain historical evidence. The
candidate60 experiment is removed from the final tree. The existing opt-in
candidate40 remains pool 40, overflow 0, acquisition timeout 0.75 s. Production
defaults, query timeout 1 s, ASGI-entry request deadline 3 s and lock timeout
0.5 s remain unchanged. No deployment profile is automatically enabled.

### Evidence and bounded implementation

The fixed candidate60 group at `a7a8910f58bfd5b65de047a8f50b408cead9d121`,
series `dfbc28a9298b40e29c9ad3ea9a035e1a`, FAILED: its three candidates
`384acce9f7e14d86b80f053b846af89b`, `3cacf6e236064f3dab3b2507f56e4100`
and `7e978e1f463243db964cf063a0c41e15` had respectively 20, 5 and 0 errors
(25/1680 total, only one of three passed). Successful-subset p95 maxima were
2.377854, 2.058903 and 2.019931 s. The successful third run is not acceptance.

Further measured fixes are deliberately local:

- Auth co-selects database UTC with the fresh session/user lookup. Near expiry
  (within the unchanged query budget), it still obtains the later database UTC
  before deciding validity. No auth cache or stale account/revocation state is
  introduced. The SQL observer RED/GREEN changed four SELECTs to two across two
  ordinary authentications; delayed near-expiry cases preserve expiry checks.
- Auth and export close their acquired Engine-bound connection and reset the
  session after the buffered read, producing one driver ROLLBACK. An observed
  export RED had two ROLLBACKs; the new test verifies one and session reuse.
  Caller-bound connections retain their existing ownership path. Explicit
  connection lifetime, timeout, cancellation and recovery tests cover both paths.
- CSV mapping/formatting yields after each row rather than each 16-row batch.
  A deterministic pending-I/O RED observed map,map,map; GREEN observes map,io,map.
  Output is still fully buffered, validated and escaped before HTTP delivery.
  Query projection, ownership/status filters, ordering and LIMIT remain fixed.

At production source `1decd38e61647bf6177bd080cc6156f253854181`, controls
`4b127c75cdb344d18d000222defc68ea` (candidate60) and
`bf45d1dc4a724846a64c8100b14e0237` (candidate40) each had 0/560 errors,
max burst p95 2.202951 and 2.223659 s respectively, all existing gates passing.
These are selection controls, not the required three-run group. Candidate40
keeps the smaller existing profile. Production source is identical at `fdc99f53`.

A supplemental committed-instrumentation candidate40 diagnostic at `fdc99f53`,
report `d53645d476ec470e98bea2f84af2f673`, had 1/560 error (auth-exit),
max successful burst p95 1.965284 s. Its 561 server records include preflight.
Stage p95 seconds: auth acquisition .645649, lookup .187506, exit .083153,
hold .237883; export acquisition .447473, execute .222709, mapping .002871,
format .003479, rollback .098086, hold .273598. Stage populations differ and
must not be added. Ordinary auth UTC is part of lookup; there is no separate
UTC query in this long-TTL workload. API lag had 782 samples, p95 .068256 s.
Measured pool peak was 40, invalidations 1 and final actual checked-out 0.
This diagnostic FAIL is retained and cannot count as acceptance. It supports
cleanup diagnosis, not a claim that instrumentation or overload cannot fail.

### Regression evidence and final freeze

On the final production/test source: the minimum workflow contract command
`python -m pytest tests/load tests/backend/unit/test_nfr03*.py tests/backend/integration/test_appointment_export.py -q --require-mysql`
passed 151 tests, zero skips. Full auth-endpoints passed 33 serially; native
pool diagnostic plus real demo-seed/login passed 2. The affected four-shard
suite had 297 passed and one failed initial-login setup out of 298 (zero skips);
the entire 33-test auth module subsequently passed serially, including that case.
Login implementation and the #143 lock budget were not changed. The earlier
2976-test full parallel checkpoint remains 2972 passed/four failed, with all four
cases passing their isolated/module follow-ups as recorded above; it is not
reported as a green full-suite run on the latest source. Latest-head unsharded
CI is still required when a PR exists. Black (488 files), Ruff and full Pyright
passed; generated OpenAPI matched the committed document byte for byte.

The final group is one default observation followed by exactly three
candidate40 runs on one clean committed final SHA, diagnostics OFF, each with a
fresh UUID-owned migrated schema and native single-worker API process. No hook,
prewarmed shared API or test guard change is used. Every existing v4 gate remains:
seven bursts of 80 unique requests, zero errors including warmup, nearest-rank
success p95 <=2.5 s in every burst, complete observer/lag data, unsaturated
generator and successful process/schema cleanup. Failed groups are retained;
no successful control or individual retry can replace this fixed group.
The ignored delivery index and PR will record that SHA and all outcomes without
requiring a source commit after acceptance. Reproduce the earlier shell example
with `NFR03_PROFILE=candidate40` for all three candidates. Always retain all three
results, even if an earlier candidate fails.

### Selected resource budget and limits

The selected lab has one API engine (40) plus one observer (41), no expiry
worker; migration/fixture connections occur outside bursts. Global historical
MySQL Max_used_connections includes the prior candidate60 experiments and must
not be presented as a candidate40-only high-water mark. An expiry worker creates
one independent engine. A hypothetical one-API/one-worker deployment therefore
allows 80 application connections; monitor 1, migration 1, backup 1, operator/
recovery 2 and reserved headroom 20 total **105/151**, leaving 46. Two API
processes plus one worker total **145/151**, leaving only six. All engines,
workers, replicas and concurrent operations must be summed for a real deployment.

The pinned lab remains Python 3.12.13, MySQL 8.4.11 capped at one CPU/1 GiB,
Debian 12 in Docker/WSL2, separate API and generator processes. It differs from
historical Python 3.11 WSL and CI Ubuntu 24.04. The primary database container is
not restarted to clear pressure between experiments. Earlier memory-limit events
and CPU throttling remain relevant uncertainty despite zero OOM kills. Final
sampled CPU/RAM maxima, counter deltas and cleanup checks are retained alongside
the fixed group; runner samples include generator/API/helpers. User-owned API
and frontend containers were observed and left untouched. No claim of complete
host isolation, production capacity, gateway/TLS or sustained/mixed-load
certification is made. No merge, deployment or manual issue closure is performed.


## Issue #140 HTTP admission checkpoint before CSV batching — 9 December 2026

This section supersedes the implementation/protocol selections above. The final
candidate remains pool 40, overflow 0 and pool timeout 0.75 s, with an additional
**EXPORT_MAX_CONCURRENCY=20 per API process**. This setting defaults to None
(disabled), accepts integers 1..128 and is enabled only by explicitly merging the
candidate example. No deployment automatically activates it.

### Why admission, and what its deadline covers

The fixed candidate40 group at `50f0cbdd0b283e462868646661c164e5afc8825e`, series
`7f75124908804ddd840322adc09a02ba`, failed all three candidates: reports
`b192d9dfe90446d088f8b41a12379b93`, `2461667e819840a3b5bc24785ec0c384`
and `9a725f71bf2d4057a0e74ed6ec5d5b3d` had 5, 75 and 39 errors respectively
(119/1680), with successful burst p95 maxima 2.107098, 2.532742 and 2.229407 s.
Projection-only, capacity80, a fresh-MySQL control and a CPU-executor experiment
also failed and remain retained. The executor experiment increased observed API
lag in its diagnostic and is absent from the final tree. Repeated pooling/CPU
changes alone were insufficient; no successful individual retry replaces a group.

The selected mechanism bounds active export work before authentication/DB work.
The existing PrivateApiHttpMiddleware timeout_at encloses the entire admission
wait, auth, export and response. Its absolute deadline still comes from ASGI entry
before route expansion (#141); admission does not grant a new request budget.
Auth/export retain their existing one-second transaction/query budgets, including
pool acquisition and cleanup. Pool/connect and lock budgets are not moved or
extended; #143 login acquisition remains outside its unchanged lock budget.
All 80 HTTP clients still send simultaneously, with seven unchanged v4 bursts.

Only GET /api/v1/appointments/export (including root-path prefixes and slash
redirects) uses the opt-in semaphore. Waiter cancellation uses the standard asyncio
semaphore behavior; acquired slots are released in finally on success, error or
cancellation. An expired queued request receives the existing private 503 before
auth/DB work. Auth is freshly evaluated after admission, so expiry/revocation and
current account/role checks are not cached while queued. Other API routes and
production defaults retain their existing behavior. No CSV is returned until the
entire validated/escaped result is buffered. There is no CPU executor in this design.

The supplemental admission20 wrapper diagnostic had zero HTTP errors but failed
p95 (2.505079 s); admission32 also had zero errors but failed p95 (2.877660 s).
The supplemental admission20 control with real diagnostics OFF passed all gates
at 0/560 errors, maximum p95 2.404538 s. These wrappers are explicitly identified
in external instrumentation manifests and are NOT final acceptance evidence.
After promotion to committed source `2728d58255da03f3c6d847e96ce9f0e66d8b169b`,
the unwrapped native factory control `72e84700fda547c39f16a6c489f79d7e`
passed every gate: 0/560 errors, maximum p95 2.216178 s, complete observer/lag,
unsaturated generator and diagnostics OFF. It is still only a selection control.

### Committed diagnostic and regression evidence

Committed diagnostic `1d23bd21245d44b4bec57e778f6cb806` had 0/560 HTTP errors,
but maximum successful burst p95 2.663584 s, so it is retained as FAIL and never
counts as acceptance. Its 561 server records include preflight. Separate stage
p95 seconds were: admission wait 1.592062; auth acquisition .109382, lookup
.243721, exit .048840, hold .270437; export acquisition .065212, buffered execute
.091589, extraction .000132, map .003872, format .004815, rollback .070293 and
hold .144736. These populations/overlapping wall intervals must not be added.
API lag had 1050 samples, p95 .053671 s. Pool peak was 20, invalidations zero,
and both tracked/actual final checked-out counts zero.

Unit RED/GREEN for admission covered opt-in/default behavior, prefix handling,
active capacity, inherited entry deadline spent while queued, private 503 before
downstream work, cancellation while waiting/active and rejected configuration
bounds. Config/catalog/admission tests passed 95; admission/private deadline
checks passed 34. On clean source 2728d582, the exact workflow minimum passed
162 tests (zero skips), and real demo seed/repeatability/login passed one test.
The broader four-server regression ran 587 cases: 586 passed, one failed, no skips.
The failure was booking/deactivation serialization: booking returned 201 in .759 s
while concurrent admin PATCH returned 503 in .569 s under the unchanged .5 s lock
budget. The complete admin module subsequently passed 29/29 on the SAME source
in isolation. This supports contention as an explanation but does not conclusively
attribute it. The failed parallel run is not relabeled green; its JUnit, traceback
and full-module follow-up are retained in regression-admission-assessment.json.
Latest-head full unsharded CI remains required once the draft PR exists.

Black checked 489 files and Ruff passed the exact backend CI scope; full Pyright
reported zero errors/warnings. Generated OpenAPI was byte-identical. Static checks
used the existing Windows Python 3.12.14 venv with pinned tool versions; functional
and performance checks used pinned Linux Python 3.12.13. An exploratory Black
check over the entire repository found four unchanged files outside backend CI
scope; no unrelated formatting changes were made. Dependencies, database models,
DEMO-02 implementation, core transactions/database, factory and OpenAPI have no
authored diff against the integrated base.

### Final source freeze and resource accounting

The acceptance group remains one default observation followed by exactly three
candidate40 native HTTP runs on ONE clean committed final SHA, fresh owned schema
and single-worker API each time, diagnostics OFF, no external factory/wrapper or
startup hook. Each burst must have 80 unique samples, zero errors including warmup,
nearest-rank success p95 <=2.5 s, complete observer/lag and unsaturated generator;
pytest/JUnit and process/schema cleanup must succeed. There is no gate/workload
relaxation or retry selection. The external index and eventual PR record the exact
final SHA, all seven burst p95 values, hashes and outcomes so no source commit is
needed after acceptance. Local success never certifies unobserved final-head CI.

Configured maximum pool budget is still 40 per API engine and, if the same profile
is separately applied, 40 per independent expiry-worker engine. Thus one API plus
one worker remains 80 app + monitor1 + migration1 + backup1 + operator/recovery2 +
reserve20 = 105/151, leaving46; two APIs plus one worker total145/151, leaving6.
The measured selected diagnostic used 20 API connections plus one observer, not
a smaller configured global pool maximum. Historical global Max_used_connections
includes retired capacity80 experiments and is not a selected-profile-only peak.

Twelve diagnostic samples observed MySQL up to 27.34% CPU and 927.7MiB/1GiB;
runner up to116.77% and378.8MiB INCLUDING generator/API/helpers. These are sampled
maxima, not continuous peaks. The primary container was not restarted/reset.
During that diagnostic, MySQL throttled periods changed by 3,
aggregate throttled_usec by 47620, memory-limit events by
287, OOM events by 0 and OOM kills by 0.
Final uninstrumented-group resource samples, counters, actual worker-process
observations and cleanup are recorded externally alongside its results. Resource
pressure/host scheduling remain limitations; user-owned API/frontend containers
were left untouched. No production activation, capacity certification, gateway/TLS,
sustained/mixed-load claim, merge or manual issue closure is performed.


## Issue #140 final validated CSV batching protocol — 9 December 2026

This section supersedes the source selection above. All HTTP admission settings,
ASGI-entry/query/lock deadlines, pool bounds, v4 workload and gates remain exactly
as documented in the preceding checkpoint. The additional remedy reduces CSV CPU
work; it does not change business rules, validation or output fields.

### The retained failed group and measured CPU remedy

Fixed group `55582a1bfcfe4aba9ca73a98688fe83e` at clean source
`0cdcbad02702e8bcc9fbdba5fb0c039f0374f581` had ZERO errors across all 1680
candidate requests but still FAILED as a group (2/3 PASS). Candidate report
`6bca3a54fe784c49bf2aef46455304af` had first-burst p95 2.539463 s;
`5888916296b74da69a1f1d7e8671ae91` and `e3db5eb9d9e841a3a218f0738bf577e4`
passed with maxima 2.369405 and 2.398514 s. Neither successful individual is reused
for acceptance. The default observation `ac7daf63c4f74245be683a6f87dd51b3`
had 256/560 errors. Full reports, checksums, process observations and all 35 resource
samples from that unsuccessful fixed group remain retained.

CPU profiling showed the per-row path repeatedly constructing CSV writers/buffers
and serializing whole DTOs. A supplemental eight-block counterbalanced CPU
microbenchmark compared the old path with batching and one reused writer, keeping
100 rows/export, full Pydantic validation, the same escaping and an I/O checkpoint
per row. CSV bytes matched. Across four blocks of 150 exports per variant, measured
CPU totaled 2.906739 s old versus 1.622788 s new (ratio .558285). All individual
observations and their variability are retained in formatter-bulk-cpu-abba.json;
this synthetic CPU experiment is NOT HTTP/MySQL acceptance or a production speedup
claim. A writer-only experiment was less conclusive and is retained separately.

The selected implementation uses a compiled TypeAdapter schema to validate each
batch of at most 16 fresh projected rows. No data validation is skipped or cached.
One StringIO/csv.writer is reused per export. Explicit fields use the same existing
UtcTimestamp serializer, UUID string form and generic formula/CSV escaping; no
JSON dictionary of the whole DTO is built per row. The service still yields after
EVERY written row, returns its DB connection before CPU work, buffers the whole
CSV before responding, and stops early on cancellation. No executor is introduced.
Diagnostic mapping sums batch-validation time and format sums row serialization/
writing; buffer/header setup remains included in export-total wall time.

### Source-specific verification

At committed source `427de52d1a3dcd8bfa782e123e6b8c7e07265743`, native unwrapped
control `6e8c294bc4d14f28993faf8f3a36c8fe` passed all existing gates with
0/560 errors, diagnostics OFF and maximum burst p95 1.744821 s. This remains a
selection control, not one of the required final three. No controlled latency
improvement percentage is inferred from sequential successful-subset p95 values.

Committed diagnostic `a1c2503786364de683aaa3f5becc46e3` also had zero errors and
maximum p95 1.989217 s, but is excluded from acceptance because diagnostics were ON.
Its 561 server records include preflight. Stage p95 seconds: admission 1.169634;
auth acquisition .189403, lookup .073863, exit .036262, hold .111072; export
acquisition .054482, buffered execute .072990, extraction .000099, mapping .003152,
format .003241, rollback .057208 and hold .124608. These are separate/overlapping
populations, not additive. API lag: 875 samples, p95 .046356 s. Pool peak20,
invalidations0, tracked and actual checked-out0 at shutdown.

The new CSV oracle checks all nine projected fields, formula text in every free
text column, Unicode/quotes/newlines, offset conversion and microsecond precision.
Bad UUID/status/naive timestamp/duration inputs still fail schema validation.
Unit oracle passed 28 tests. On a clean Linux clone at 427de52d, workflow minimum
plus the complete CSV oracle and native diagnostic passed **191/191, zero skips**,
including real-MySQL ownership/order/filter/1000-row bound, early connection return,
rollback fault, timeout, cancellation, I/O fairness and recovery tests. Black passed
489 files in backend CI scope, Ruff passed and full Pyright reported zero errors/
warnings. Generated OpenAPI again matched byte for byte.

The earlier 587-case regression/29-case admin follow-up and demo/login result remain
checkpoint evidence for unchanged auth, middleware, configuration, repositories and
non-export flows. Git records that only the export formatter, its tests/probes and
documentation changed after that checkpoint. Latest-head unsharded CI is still
required after the authorized draft PR is opened; no older CI run certifies this head.

The final group is freshly executed on a clean committed SHA containing this
protocol: one default observation and exactly three candidate40 runs, all native
factory/one worker, diagnostics OFF, no wrapper/hook, fresh owned schema/API per
run. Every existing gate (including zero errors and every p95 <=2.5 s) must pass
for ALL THREE. The ignored delivery index/PR records the resulting final SHA and
all outcomes without a post-acceptance source commit. No unsuccessful group or
unfavorable observation is removed. Resource accounting remains pool40 per API/
worker engine and active HTTP exports20 per API process; admission is not a global
DB capacity reduction. Final resource/cgroup/process and cleanup evidence is
captured alongside that group, with the deployment limitations above unchanged.
