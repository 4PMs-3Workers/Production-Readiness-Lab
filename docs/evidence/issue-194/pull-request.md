# feat(mobile): deliver support intake and classification across roles (#194)

Refs #194

## Summary

Add native owner intake, admin triage and a restricted staff projection to the #190 Expo app. Keep D1 immutable intake and versioned decisions, D2 staff privacy, D3 assignment review, D4 immutable replay, D5 OTHER exclusion, D6 recipient links and D7 separate booking text and server slot metadata. No changes to web, schema, API, dependency lock or CI policy.

## Acceptance

| Issue row                                        | Local verification                                                                                                   | Remaining                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Student submit to linked appointment             | [Component tests](../../../tests/mobile/components/support.test.tsx) and [API journey](live.cjs)                     | Device navigation and #191            |
| Admin queue, filters and classification          | [Components](../../../tests/mobile/components/support.test.tsx) and [MySQL](README.md)                               | #193 workspace and device walkthrough |
| Minimal staff summary                            | [Projection tests](../../../tests/mobile/unit/support.test.ts) and [API journey](live.cjs)                           | #192 assigned detail entry            |
| Existing API, immutable retries and stale review | [Recovery tests](../../../tests/mobile/components/support.test.tsx)                                                  | Native session and vault lifecycle    |
| Current slots and separate text                  | [Validation](../../../tests/mobile/unit/support.test.ts) and [UI](../../../tests/mobile/components/support.test.tsx) | Device timezones                      |
| Workspace and inbox links                        | [Route helpers](../../../src/mobile/features/support/links.ts) and foundation routes                                 | Final #191–195 wiring                 |
| Android and iOS end to end                       | JS exports only                                                                                                      | Both devices, screenshots             |
| Persisted effects                                | [Fresh MySQL reads](test_live.py)                                                                                    | Device-correlated deltas              |
| Eligibility and replay                           | [Support integration](../../../tests/backend/integration/test_support_intake.py)                                     | Native loss and race cases            |
| Admin privacy and former staff                   | [Service tests](../../../tests/backend/integration/test_support_intake.py)                                           | Cross-role device checks              |

## Recovery and verification

Payloads stay in memory. An environment/target-scoped SecureStore barrier protects unresolved writes. Same-owner explicit retry reuses the original UUID and fields. After process loss reconcile the request or traverse the owner's full list before explicitly starting a different action. No automatic POST.

[Evidence and runbook](README.md) · [Acceptance map](../../tasks/mobile-support-intake.md).
Develop cc88ac34145770cab08e465a30c773e0449ec19c, stacked on unmerged #190 79c0d9e933585d86b77382f64d7c676f00161e92. Local Windows and Docker results cover 69 mobile tests, 45 existing backend tests and one adapter journey. No physical devices or hosted CI. Feature SHA, merge preview, Required merge CI, Immutable candidate verified and independent review pending. Keep open until foundation and device evidence are verified.
