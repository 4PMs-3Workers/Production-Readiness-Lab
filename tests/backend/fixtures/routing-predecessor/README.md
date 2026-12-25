These three files are exact Git blob bytes from develop commit
`1e7b5cf787aa592f435261b2ddfe3918104a28c4`, the base of PR #154.
The transition regression verifies their SHA-256 identities before using them.
All other configuration inputs are unchanged from that base. Keeping these
small fixtures allows the actual-base check to run in shallow CI checkouts.
