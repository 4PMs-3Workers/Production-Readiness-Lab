# Local verification and admin handoff · 12 December 2026

This supplement is based on PR head
`d3069452d0ceb52b913c636e804429c9bedaaecf`, develop
`05b7c6fe8ae343d282dd82c19922980df1f193f2`, test merge
`34fc8b3ca776188d03a4647e9450d09fb6110349`.
Only documents and sanitized evidence were changed in this follow-up.
There was no new behavioral defect requiring workflow edits or new RED/GREEN
tests. Existing negative regression coverage was rerun without modification.

Windows PowerShell, Python 3.12.14, pytest 9.0.3, Black 26.10.1,
Ruff 0.14.0, Pyright 1.1.407, actionlint 1.7.12, Prettier 3.9.10.
The existing locked virtual environment from the earlier #155 worktree was
reused as a read-only interpreter. PYTHONPATH selected this new checkout.
Both app and offhost_probe imports were printed and confirmed inside it.

Commands below ran from the new worktree. Each check returned exit 0.
Pyright reported zero errors/warnings, plus a diagnostic that the local
.venv directory is missing. It was supplied the existing interpreter explicitly.
No frontend build, live MySQL, container lab or publish was rerun locally.

```powershell
$python = 'C:/Users/ThinkBook/.codex/worktrees/issue-148/Production-Readiness-Lab/.venv/Scripts/python.exe'
$env:PYTHONPATH = "$((Resolve-Path src/backend).Path);$((Resolve-Path tools/infra/offhost).Path)"
& C:/Users/ThinkBook/.codex/worktrees/issue-148/lint/actionlint.exe
& $python -m black --check tools/scripts/merge_gate.py tests/backend/unit/test_merge_gate.py
& $python -m ruff check tools/scripts/merge_gate.py tests/backend/unit/test_merge_gate.py
& $python -m pyright --pythonpath $python tools/scripts/merge_gate.py tests/backend/unit/test_merge_gate.py
$tests = (Get-ChildItem tests/backend/unit/test_merge_gate.py,tests/backend/unit/test_release*.py,tests/backend/unit/test_nfr03*.py,tests/load/test_export_probe.py).FullName
& $python -m pytest -q -ra --tb=short @tests
& $python C:/Users/ThinkBook/.codex/worktrees/issue-148/check_release.py
D:/SE/node_modules/.bin/prettier.cmd --check docs/tasks/ci-merge-gates.md docs/tasks/immutable-releases.md docs/other/GITFLOW.md docs/tasks/evidence/issue-148/*.json
git diff --check
```

The pytest selection passed **243 tests**, zero failures and zero skips,
in 33.55 seconds. It includes test_merge_gate.py, all release unit tests and
NFR-03 unit/probe regressions. The separate existing release shell fixture
executed one positive and 18 negative cases with Git Bash. These are local
simulations. They establish no GitHub merge enforcement.

[hosted.json](hosted.json) contains observed develop PR results and sanitized
checkout log excerpts. The NFR ZIP SHA-256 and source ZIP SHA-256 matched
the run artifact metadata. Only small NFR and source archives were read.
OCI candidate metadata and successful candidate job were inspected without
downloading the 168 MB image archive or using a registry credential.
Both observed PR verdicts are successful. Main producers are unverified.

[policy.json](policy.json) contains endpoint URLs, UTC, HTTP status and
redacted policy fields. The list including parents returned two repository
rulesets. Full organization inventory, classic policy and release-publish
remain unverified following HTTP 404 responses. Read failure is not proof of
absence. The current reader's bypass value is never, while all bypass actors
remain unverified. Admins must provide the exports listed in the runbook.

[canary.csv](canary.csv) contains 46 explicitly unexecuted acceptance rows.
No isolated target, controlled hosted tests, approval invalidation test,
eligibility probe or merge was performed. In particular, an open blocked
PR with successful checks does not isolate which rule blocked it.

At preparation time, this documentation patch was local and the #155 body
requested independent review without a named reviewer. The dated results above
are historical evidence for H, not acceptance of a later push or edited event.
After publishing the correction to #155, verify the new H/B/M and the latest
pair of PR verdicts, and obtain an independent CI/release maintainer's approval
on that head. Isolated canary writes still need separate owner authorization.
No issue closure or #150 release approval follows from this handoff.
