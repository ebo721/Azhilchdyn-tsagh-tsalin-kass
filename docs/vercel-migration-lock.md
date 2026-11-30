# Vercel migration/build locking

The production migration runner keeps the existing migration ledger, checksums,
release-mode gates, schema fingerprint and build-scoped advisory lock. It must
use one dedicated PostgreSQL session through migration **and** compilation.

For Neon, the runner removes `-pooler` from the endpoint hostname on its private
copy of `DATABASE_URL`. Database, role, password and TLS options stay unchanged.
The application and child build commands still receive the original environment.
No new secret or Vercel setting is needed. Other PostgreSQL hosts must already
provide a direct session-preserving connection.

Neon documents that transaction-pooled connections do not support session-level
advisory locks: https://neon.com/docs/connect/connection-pooling

The runner tries to acquire the existing lock for up to 60 seconds, then fails
with an actionable message rather than waiting indefinitely. Connection setup is
bounded to 10 seconds and each lock query to 5 seconds. A failed migration or
build still releases the lock and closes its dedicated session; a lost session
aborts the protected build. Successful release is checked rather than assumed.

Vercel may invoke the build more than once. Each invocation must acquire and
release independently; a successful earlier invocation is not a reason to skip
the migration guard.

## Existing stuck deployments

This code does **not** cancel deployments, terminate sessions, or release another
session's locks. A lock leaked by an older pooled build can still block a fixed
build; the fixed runner will now fail within the bounded wait.

Inspect `pg_locks` and `pg_stat_activity` read-only, confirm the owning session and
its build, and obtain separate approval before cancelling a deployment or
terminating a production session. Do not disable the lock or change its key to
bypass an existing owner.

## Verification

`pnpm --filter @workspace/db test:migrations`

Tests cover URL handling, repeated acquisition, lock ownership across commit and
build, bounded contention, connection/build/migration failures, and cancellation.
They do not connect to production or execute production migrations.
