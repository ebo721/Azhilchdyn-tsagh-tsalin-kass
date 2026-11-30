---
name: Neon production migration sessions
description: Production migration and backup constraints for the external pooled Neon database.
---

Run production migration and rollback SQL only after setting `search_path` to `public` inside the same database session. Vercel production builds use the reviewed expand-only migration manifest, ledger checksums, schema fingerprint, and a build-scoped advisory lock.

**Why:** The pooled production connection can have no default current schema and rejects `search_path` as a startup option. App deployment and external Neon schema changes are separate unless the production build explicitly gates code compilation on migration success.

**How to apply:** New managed migrations must be backward-compatible expansions, transaction-free, listed in order in the production manifest, and accompanied by the updated schema fingerprint. Use manual atomic sessions only for rollbacks.

Session-level migration/build locks require a direct, session-preserving connection, not Neon's transaction-pooled connection. Keep the application's ordinary connection pooled; use a private direct connection only for migration/build protection, with bounded acquisition.

**Why:** A production build's second migration pass waited over 30 minutes behind a lock held by an idle pooled backend. Neon explicitly does not support session-level advisory locks through its transaction pooler; client shutdown or an unlock on another backend cannot guarantee release.

**How to apply:** Preserve the existing lock key and hold its dedicated session through migration and compilation. Confirm lock release and close the session on failure or cancellation. Never bypass an old holder by changing keys or terminate production sessions without separate approval.