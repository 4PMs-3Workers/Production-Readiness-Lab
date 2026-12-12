# Availability fixture follow-up · 12 December 2026

## Observed hosted failure

On head `4608ed9930a423bc31040fe166f551920304c3b2`, push
[Backend models job 150552832441](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48949422481/job/150552832441)
reported **1 failed, 3260 passed, 7 deselected**. The failure was
`test_overlapping_absence_union_and_delete_keep_remaining_availability_rules`:
the third availability GET returned 503 instead of 200 after deleting the final
absence. The separate 15 authentication failure tests had passed.

The hosted log does not identify which timeout/SQL phase produced the 503.
The scenario still used the fixture's `NullPool`, unlike the API's normal pool.
Authentication and availability therefore each opened a physical connection
inside their existing one-second query budgets on every preview request.

## Controlled local reproduction

Windows, Python 3.12.14, pytest 9.0.3, isolated real MySQL 8.4.11 with the full
Alembic migration path. A local-only pytest plugin delayed physical
`dialect.connect` by 1.1 seconds only during the third availability GET, using
`sqlalchemy.util.concurrency.await_only(asyncio.sleep(1.1))`.

- Before: `NullPool`; first two GETs returned 200 and each opened two physical
  connections. The third returned `503 SERVICE_UNAVAILABLE` after 1.01 seconds,
  reproducing the original status assertion failure. **1 failed in 12.23s**.
- After selecting the existing `auth_env=pooled` fixture: all three GETs returned
  200, no new physical connections were opened during those GETs, and the same
  injected-delay run passed. **1 passed in 9.25s**.

This proves the cold-connect failure mechanism is reproducible; it does not
prove the original hosted failure had exactly that injected delay. The fix
changes only this functional scenario's pool selection. It asserts the API pool
type and zero checked-out connections after each response, preserves every slot
and HTTP-status assertion, and includes response text in future failure output.
Production code, deadlines, retries, and dedicated auth timeout coverage are
unchanged. Fresh hosted results on the next head remain required.

## Verification

Black and Ruff passed for the changed test module. Pyright reported zero errors
and warnings, with the expected missing local `.venv` diagnostic while using the
existing interpreter explicitly. Full staff-configuration and authentication
failure regressions against isolated MySQL passed: **41 passed in 266.67s**, no
failures or skips, using:

```powershell
python -m pytest tests/backend/integration/test_staff_configuration.py tests/backend/integration/test_auth_failures.py --require-mysql -q -ra --tb=short
```

`Refs #148`, independent current-head review, and the merge hold remain in effect.
