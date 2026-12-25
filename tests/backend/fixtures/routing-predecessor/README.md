The three files under `tools/deploy/` are exact Git blob bytes from develop commit
`1e7b5cf787aa592f435261b2ddfe3918104a28c4`, the base of PR #154.

`Dockerfile.frontend` is the exact Git blob from develop commit
`cc88ac34145770cab08e465a30c773e0449ec19c`, the base of PR #198. Its SHA-256 is
`b0569fa1f5faf1732cb14c7eb91aa231372c0922cd4f11a3173825d72fb8599a`, matching
the reviewed Dockerfile predecessor shared by the routing, room, and account
lifecycle transitions.

The transition regressions verify the captured SHA-256 identities before using
them. All remaining configuration inputs are copied from the current tree.
Keeping these small fixtures allows the checks to run in shallow CI checkouts.
