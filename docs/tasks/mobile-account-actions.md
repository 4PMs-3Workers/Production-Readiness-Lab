# Mobile account actions follow-up

User-approved follow-up to #196: use the Student portal layout for all roles,
disable route transition animations, switch Admin tabs without discard dialogs,
and place one Settings button beside the notification bell. Settings opens two
choices: password change and confirmed logout. The menu can also be dismissed
without performing either action.
Navigation remains disabled during writes. Unsaved section edits are discarded
when the user leaves that section.

## Self-service password change

All authenticated roles can open Settings, choose password change and change their own password.
This is separate from the existing Admin password-reset action and does not
implement forgotten-password email delivery.

`POST /api/v1/auth/password` accepts only `current_password` and `new_password`.
Both are write-only secrets, at most 1024 characters. The new password must have
at least 12 characters, contain a non-whitespace character and differ from the
current password. Whitespace is preserved. The form confirms the new password
locally; the confirmation is not sent or stored.

The endpoint requires a valid session, same-origin request and signed CSRF token.
The existing bounded IP throttle also covers this endpoint; password verification
has an account-specific throttle. An incorrect current password returns
`400 CURRENT_PASSWORD_INVALID` without ending the current session.

Password hashing happens outside the database transaction. The final transaction
locks the user, rechecks the password snapshot, role, active account and active
session, then changes the hash, advances the account version, revokes every
session and adds a secret-free audit event atomically. No schema migration is
required. Success returns 204, clears cookies and requires signing in again.

The app clears password inputs after submission and on identity changes. It does
not persist passwords in recovery storage or automatically retry a change with an
uncertain result; it offers a session check and instructs the user to try the new
password before changing it again. Existing booking recovery barriers survive
session loss using their established owner-scoped behavior.

Verification covers all roles, wrong current passwords, CSRF/origin checks,
validation/redaction, throttling, concurrent changes, revocation during hashing,
and rollback of the password and session changes after an audit commit failure
on MySQL 8.4. Physical-device acceptance for #196 remains separate.
