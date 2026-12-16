# Current requirements for support booking — issue #160

The owner-only support slots endpoint returns `duration_minutes` and
`requires_free_text` alongside date, business timezone, configuration revision
and slots. Both fields are required even for an empty day. The assigned purpose
requirements and slot generation use the same consistent database snapshot.
The ordinary availability response remains unchanged.

The student form uses these current requirements rather than the previous
detail read. Missing or inconsistent metadata blocks booking and offers retry.
Whitespace-only required descriptions and descriptions exceeding 2,000
normalized Unicode code points cannot be sent.

Availability remains a preview. The write transaction checks current policy.
If a changed duration still permits the selected start, the saved appointment
uses that duration. After success, the appointment detail is authoritative.
A definitive validation/conflict failure offers a refresh before a new choice.
An uncertain write retains its original payload and key for replay.

Verification covers the component and wire contract suites, real MySQL support
and availability integration suites, and support intake API E2E on desktop and
mobile. The E2E changes purpose requirements in an independent ADMIN session
after the student has already loaded the request detail.

Related contracts are [support intake](support-intake.md) and
[booking](appointment-booking.md). No migration or POST contract change is needed.
