# Login-session monitoring

Expand-only migration; no existing business records or authentication cookies
are rewritten by the migration. Old application code can continue running alongside the new table.

The session cookie keeps its existing eight-hour expiry and user token-version
checks. New logins receive a random session identifier; raw cookies, passwords and
connection proofs are never stored in the history. Each successful login atomically
increments that account's token version and inserts its audit record, serializing
concurrent logins with a user-row lock. Only the newest login remains valid, including
when earlier cookies predate monitoring. Failed logins do not replace a valid login.
Other accounts, including those sharing the same role, are unaffected.
Earlier metadata cannot be reconstructed. Replaced sessions appear as revoked,
not explicit logouts; the existing authentication poll returns open screens to login
within 30 seconds while subsequent API requests reject the old cookie immediately.

History is visible only to administrators with user-settings access. An active
session means its cookie remains valid, not that a browser is necessarily online.
Last seen is updated at most once a minute from authenticated requests. Closing
a browser is not recorded as a logout. Explicit logout, expiration, and account
revocation/deletion have separate states. A revocation timestamp is not invented.

Production frontend requests a one-minute signed metadata proof directly from the
existing configured Vercel API origin, without cookies or credentials. The login
request includes this proof through the ordinary same-origin API path. This avoids
attributing a frontend proxy IP to the user. Metadata is informative, not an
authorization factor. The proof is bounded, expires, and is bound to the requesting
user-agent. Country/city are approximate edge-provided IP geolocation; device and
browser labels derive from user-agent and are not hardware identity. No third-party
IP lookup service receives a user's IP. Metadata failures do not block login and
are shown as unavailable; development deliberately does not trust forwarded headers.

Rollback: revert application code, retaining the audit table and records. The
companion rollback SQL is deliberately a no-op and never deletes session history.
