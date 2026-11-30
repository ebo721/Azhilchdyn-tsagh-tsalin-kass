import pg from "pg";
import { setTimeout as sleep } from "node:timers/promises";

export const migrationAdvisoryLockId = 2026092401;

/** Session locks must never run through Neon's transaction pooler.
 * Keep credentials, endpoint, database and TLS options otherwise unchanged.
 * This URL is private to the migration client, not the application's children. */
export function migrationConnectionString(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("A valid PostgreSQL DATABASE_URL is required for production migrations");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Error("Production migrations require a PostgreSQL connection");
  }
  if (url.hostname.endsWith(".neon.tech")) {
    url.hostname = url.hostname.replace(/-pooler(?=\.)/, "");
  } else if (url.hostname.split(".")[0].endsWith("-pooler")) {
    throw new Error("Production migrations require a direct, session-preserving PostgreSQL connection");
  }
  return url.toString();
}

/** The same dedicated session owns the lock through migrations AND compilation.
 * try-lock polling is bounded and never creates a server-side waiting query.
 * No business data or migration policy is changed here. */
export async function withMigrationBuildLock(connectionString, work, {
  Client = pg.Client,
  lockTimeoutMs = 60_000,
  pollIntervalMs = 500,
  signal,
} = {}) {
  const client = new Client({
    connectionString: migrationConnectionString(connectionString),
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    application_name: "staff-ops-production-migration",
  });
  let acquired = false;
  let failure;
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  const connectionError = () => controller.abort(new Error("Production migration session was lost"));
  signal?.addEventListener("abort", abort, { once: true });
  client.on("error", connectionError);
  try {
    signal?.throwIfAborted();
    await client.connect();
    const deadline = performance.now() + lockTimeoutMs;
    console.log("[db-migrate] Acquiring dedicated migration/build lock (maximum 60 seconds)");
    while (true) {
      controller.signal.throwIfAborted();
      const result = await client.query({
        text: "SELECT pg_try_advisory_lock($1::bigint) AS acquired",
        values: [migrationAdvisoryLockId],
        query_timeout: Math.min(5_000, Math.max(1, deadline - performance.now())),
      });
      if (result.rows[0]?.acquired === true) {
        acquired = true;
        break;
      }
      const remaining = deadline - performance.now();
      if (remaining <= 0) {
        throw new Error("Migration/build lock timed out. Another build or a stale session holds the lock; inspect it before retrying. No lock was forcibly released.");
      }
      await sleep(Math.min(pollIntervalMs, remaining), undefined, { signal: controller.signal });
    }
    controller.signal.throwIfAborted();
    const result = await work(client, controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    failure = controller.signal.aborted ? controller.signal.reason : error;
    if (failure?.message === "Query read timeout") {
      failure = new Error("Migration/build lock timed out while checking PostgreSQL. No lock was forcibly released.");
    }
    throw failure;
  } finally {
    signal?.removeEventListener("abort", abort);
    try {
      if (acquired) {
        const result = await client.query({
          text: "SELECT pg_advisory_unlock($1::bigint) AS released",
          values: [migrationAdvisoryLockId],
          query_timeout: 5_000,
        });
        if (result.rows[0]?.released !== true) throw new Error("Migration/build lock ownership was lost");
        console.log("[db-migrate] Released migration/build lock");
      }
    } catch (error) {
      if (!failure) throw error;
    } finally {
      await client.end();
      client.removeListener("error", connectionError);
    }
  }
}
