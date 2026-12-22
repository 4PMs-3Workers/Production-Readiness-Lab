# B05 | Seven-day measurement review, 21 December 2026

**Both targets passed for the measured deployment. Final release applicability remains open.**
[Operator handoff](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/149#issuecomment-7889283665)
and [independent QA recomputation](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/149#issuecomment-7889867488)
supersede the earlier tooling-only observation in E7.

| Field                             | Measured value                                                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Campaign                          | `prl-azure-slo-2026-12` on `azure-malaysia-staging` (demo)                                                                       |
| Source                            | `dda95650c47ac16c6bce8b461971f849d75299f4`                                                                                       |
| UTC window                        | [2026-12-13 14:20, 2026-12-20 14:20), 168 hours                                                                                  |
| Availability                      | 26,302 / 26,303 = 99.996198% (target â‰¥99.5%, PASS)                                                                             |
| Successful requests within 500 ms | 26,294 / 26,302 = 99.969584% (target â‰¥95%, PASS)                                                                               |
| Coverage                          | 2,016 complete five-minute buckets in 2,018 attempts. The final two scans added no requests.                                     |
| Population                        | 26,302 successes + 1 service failure + 11 excluded + 50,702 out of scope = 77,016 unique requests. Zero unknown classifications. |
| Probe                             | 19,526 healthy samples, maximum gap 60 s against 90 s allowed. Probe and healthcheck counts stay outside both ratios.            |

The independent review retained one login 503 (1,202 ms, 17 December 08:00â€“08:05 UTC)
and eight slow login successes. The failure counts against availability. The eight
remain in the latency denominator. Cause remains undetermined. All eleven required
route groups met the minimum. Low synthetic traffic cannot establish peak capacity.

## Verification trail

On 21 December the AI-assisted dossier check used the exported bundle locally.
All four digests matched SHA256SUMS. The JSON and restricted archive also matched
the operator's posted digests. The CLI reported `verified`, complete coverage and
the aggregate hash below. The SLO tools had no diff between the measured source
and `3e96170`. The independent reconstruction from the private journal is credited
to the linked QA review. This check did not replay private telemetry.

```powershell
Get-FileHash -Algorithm SHA256 report.json,report.md,evidence-manifest.json,evidence-private.tar.gz
# From the repository with the approved export path in $report
python -m tools.slo.cli verify $report
git diff --stat dda9565 3e96170 -- tools/slo
git diff --stat dda9565 214335b -- src
```

| SHA-256 identity     | Value                                                              |
| -------------------- | ------------------------------------------------------------------ |
| Protocol             | `def7e691ea33fcbdf7c66fac629e3517ff629c42967ba8a8ca83c868adc1df35` |
| Configuration        | `6e9b8dce07195abb5046e997edfea95bf9d5e32f7c39958442c3fa56fae31e77` |
| Artifact attestation | `75c9f97c847048a8829c888a5b0841bc4f748ec729d4caa4598cd4828961e303` |
| Aggregate buckets    | `e358350fbcd8bf73eaae888300e3203ac058cf0a6e6d77fd2b7eb6e82177710f` |
| Report JSON          | `eb363765103a57ca4f3e27db9338893ea6ddb067f26e4b4bac512e280bf1eca8` |
| Report Markdown      | `39ca8aceb7f6836e8d16ed234ea58dafeb9814a0e6596966ed177f697357e880` |
| Evidence manifest    | `c299d5003a6311a7a94c745901ce6ee61a337eb0acd602f9379f8894d0df612c` |
| Restricted archive   | `2f3a6b00eb7ab18cc97de013d5f19329570c5ef81d2a6e04c549bfe684d496d2` |

## Actions requested at the initial 21 December checkpoint

1. The initial review requested a classification decision from @Duyhai2005 on [#149](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/149), including the 503, slow responses, low traffic, host-local archive and loopback receiver. It also requested confirmation of the approval record. See the decision below.
2. Compare the frozen source, artifacts, configuration and target to this campaign. [Changes through develop](https://github.com/4PMs-3Workers/Production-Readiness-Lab/compare/dda9565...214335b) affect 29 source files, including availability, notifications, reminders and intake. #159â€“#161 landed after the measured source. No later revision inherits these verdicts.
3. For a different final candidate, follow the [measurement sequence](operations-handover.md#target-and-measurement-sequence) and [approved protocol](../../tasks/issue-149-seven-day-slo.md) for a fresh full window. Retain this campaign and its adverse events. Link the final reports, independent recomputation and dated acceptance in [the closure record](closure.md).

## Scoped acceptance recorded on 21 December 2026 UTC

At 17:18 UTC the [SLI review](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/149#issuecomment-7920437627) approved both indicators.
At 17:27 UTC @Duyhai2005 [confirmed the retained pre-window approval and closed #149](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/149#issuecomment-7920680032).
The confirmation preserves the original approval timestamp. This completes item 1
above for the measured campaign. Availability **99.996198% PASS** and fast success
**99.969584% PASS** apply only to `dda95650c47ac16c6bce8b461971f849d75299f4`
on the declared demo target and configuration for
`[2026-12-13T14:20:00Z, 2026-12-20T14:20:00Z)`.

F149-01 retains the login 503 and eight slow successes. The cause of the 503
remains undetermined. Traffic was low and synthetic. The gateway archive used
independent ingestion on the application VM. The loopback receiver leaves
human paging and whole-host recovery unverified.

**B05 remains open for #150.** Items 2 and 3 still apply to the later integration.
The scoped decision leaves #53, #54 and release GO separate.
