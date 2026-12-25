# Mobile cookie transport decision

**Status:** Candidate for full session acceptance. The user reports the basic role smoke flows
passed on the approved devices; advanced session lifecycle validation is deferred to #207.

## Context

The API authenticates with the `HttpOnly` `prl_session` cookie. Writes also require the signed
CSRF token and the configured same-origin `Origin` or `Referer`. The mobile client must keep this
server contract and must not copy the session cookie into a JavaScript bearer token.

React Native's fetch implementation is wired behind `MobileTransport` and currently sends
`credentials: include`, `cache: no-store`, rejects redirects, and adds the configured application
origin for writes. Session-sensitive operations and the CSRF/check/write sequence are serialized;
clearing the session cancels queued requests from the replaced generation. This code path is
replaceable. Unit tests and Expo bundle exports do not prove that Android and iOS persist, send,
replace or clear cookies as required.

## Candidate

Keep the injectable `FetchCookieTransport`. The user reports login, a protected action, logout and
app reopen for each role in the locally signed Android APK and Expo Go on a physical iPhone.
Standalone iOS delivery is deferred by the user's approved scope. Follow-up #207 validates
`/auth/me`, CSRF bootstrap, persisted protected-write read-back, revocation, restart/resume, delayed
responses and account/session switching. Record only sanitized request IDs and persisted read-back;
never record raw cookies, CSRF tokens, credentials or private response bodies.

## Decision rule

The basic user-reported smoke flows do not establish the advanced session lifecycle cases. Keep
this transport candidate open until follow-up #207 passes on both approved runtimes. Expo Go
evidence does not establish standalone iOS behavior. If either platform fails, replace the transport
behind the adapter or propose an API transport change with a separate reviewed contract and web
compatibility tests. Never relax exact-origin or CSRF checks, disable TLS verification, or expose
the `HttpOnly` session as a JavaScript token to make the spike pass.

## Current result

An isolated fictional HTTPS API environment passed the
[desktop API preflight](../evidence/issue-190/https-api-preflight.json) for all three roles. The
user reports the basic role smoke flows passed on Samsung S25 Ultra / Android 17 and iPhone 12 Pro
Max / iOS 26.5.2 / Expo Go 58.0.9. The temporary endpoint is supplied through ignored local
configuration; the `.invalid` sample remains non-routable. The Android ID is approved as
`com.prl.consultation.dev`. Persisted native read-back and advanced cookie/session acceptance are
deferred to #207. Standalone iOS signing and behavior are outside the current issue scope.
