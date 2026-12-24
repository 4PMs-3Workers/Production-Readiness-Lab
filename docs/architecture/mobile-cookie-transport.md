# Mobile cookie transport decision

**Status:** Candidate only; physical-device evidence is required before acceptance.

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

Keep the injectable `FetchCookieTransport` for the first device spike. On an approved HTTPS
environment, verify login and `/auth/me`, CSRF bootstrap, an authorized protected write, logout,
revocation and restart in the locally signed Android APK and in Expo Go on a physical iPhone. Standalone iOS delivery is deferred by the user's approved scope. Include delayed
login/logout/CSRF responses and account switching so an old cookie response cannot establish the
wrong identity. Record only sanitized request IDs and persisted read-back; never record raw cookies,
CSRF tokens, credentials or private response bodies.

## Decision rule

Do not treat the candidate as accepted for the approved runtimes until that evidence passes on both. Expo Go evidence does not establish standalone iOS behavior. If either
platform fails, replace the transport behind the adapter or propose an API transport change with a
separate reviewed contract and web compatibility tests. Never relax exact-origin or CSRF checks,
disable TLS verification, or expose the `HttpOnly` session as a JavaScript token to make the spike
pass.

## Current result

An isolated fictional HTTPS API environment subsequently passed the
[desktop API preflight](../evidence/issue-190/https-api-preflight.json) for all three roles. The
temporary endpoint is supplied through ignored local configuration; the `.invalid` sample remains
non-routable. The Android ID is approved as `com.prl.consultation.dev`. The user reported that the
iPhone Expo Go app opens and can be tested; individual role/scenario results remain unspecified.
Android APK installation and full device cookie/session acceptance remain unverified, so the
transport decision remains candidate only. Standalone iOS signing and behavior are outside the
current issue scope.
