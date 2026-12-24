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

Keep the injectable `FetchCookieTransport` for the first native spike. On an approved HTTPS
environment, verify login and `/auth/me`, CSRF bootstrap, an authorized protected write, logout,
revocation and cold restart on both a physical Android device and a physical iPhone. Include delayed
login/logout/CSRF responses and account switching so an old cookie response cannot establish the
wrong identity. Record only sanitized request IDs and persisted read-back; never record raw cookies,
CSRF tokens, credentials or private response bodies.

## Decision rule

Do not treat the candidate as accepted until that evidence passes on both platforms. If either
platform fails, replace the transport behind the adapter or propose an API transport change with a
separate reviewed contract and web compatibility tests. Never relax exact-origin or CSRF checks,
disable TLS verification, or expose the `HttpOnly` session as a JavaScript token to make the spike
pass.

## Current result

No approved phone-reachable HTTPS API, application identifiers or physical-device results were
available for this implementation. The `.invalid` sample configuration is intentionally
non-routable. Native cookie persistence, delayed-response behavior, signing and cold-restart
authentication remain unverified.
