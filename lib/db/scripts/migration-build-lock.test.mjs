import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { migrationConnectionString, withMigrationBuildLock, migrationAdvisoryLockId } from "./migration-build-lock.mjs";
import { runCommand } from "./run-production-migrations.mjs";

function fixture(answers = [true], { release = true, connectError } = {}) {
  const calls = [];
  class Client extends EventEmitter {
    constructor(config) { super(); this.config = config; calls.push(["config", config]); }
    async connect() { calls.push(["connect"]); if (connectError) throw connectError; }
    async query(query) {
      calls.push(["query", query]);
      return { rows: [query.text.includes("pg_try")
        ? { acquired: answers.length > 1 ? answers.shift() : answers[0] }
        : { released: release }] };
    }
    async end() { calls.push(["end"]); }
  }
  return { Client, calls };
}
const pooled = "postgresql://fixture:password@ep-test-pooler.us-east-2.aws.neon.tech/app?sslmode=require";

test("uses the matching direct Neon endpoint without changing credentials, database or TLS", () => {
  const original = new URL(pooled);
  const direct = new URL(migrationConnectionString(pooled));
  assert.equal(direct.hostname, "ep-test.us-east-2.aws.neon.tech");
  for (const property of ["username", "password", "pathname", "search", "port"]) {
    assert.equal(direct[property], original[property]);
  }
  assert.equal(new URL(pooled).hostname, original.hostname, "Original app URL stays pooled");
  assert.equal(migrationConnectionString("postgres://localhost/app"), "postgres://localhost/app");
  assert.equal(migrationConnectionString(direct.toString()), direct.toString());
  assert.throws(() => migrationConnectionString("postgres://host-pooler.example.com/app"), /direct/);
  assert.throws(() => migrationConnectionString("bad private value"), /valid PostgreSQL/);
  assert.throws(() => migrationConnectionString("https://example.com"), /PostgreSQL/);
});

test("holds the same session across migration commit and build, then verifies unlock", async () => {
  const { Client, calls } = fixture([false, true]);
  const result = await withMigrationBuildLock(pooled, async (client, signal) => {
    assert.equal(signal.aborted, false);
    await client.query({ text: "BEGIN" });
    await client.query({ text: "COMMIT" });
    calls.push(["build"]);
    assert.equal(calls.some(c => c[0] === "query" && c[1].text.includes("pg_advisory_unlock")), false);
    return 42;
  }, { Client, pollIntervalMs: 1 });
  assert.equal(result, 42);
  assert.match(calls[0][1].connectionString, /ep-test\.us-east/);
  assert.equal(calls.filter(c => c[0] === "connect").length, 1);
  assert.equal(calls.filter(c => c[0] === "query" && c[1].text.includes("pg_try")).length, 2);
  const release = calls.at(-2);
  assert.match(release[1].text, /pg_advisory_unlock/);
  assert.deepEqual(release[1].values, [migrationAdvisoryLockId]);
  assert.equal(calls.at(-1)[0], "end");
});

test("times out a blocked lock without migrations, builds, blocking SQL or force-unlocking", async () => {
  const { Client, calls } = fixture([false]);
  await assert.rejects(withMigrationBuildLock(pooled, () => assert.fail("must not run"), {
    Client, lockTimeoutMs: 10, pollIntervalMs: 2,
  }), /lock timed out/);
  assert.equal(calls.at(-1)[0], "end");
  assert.ok(calls.filter(c => c[0] === "query").every(c => c[1].text.includes("pg_try_advisory_lock")));
});

for (const stage of ["migration", "build"]) {
  test(`releases the lock and connection after ${stage} failure`, async () => {
    const { Client, calls } = fixture();
    const failure = new Error(`${stage} failed`);
    await assert.rejects(withMigrationBuildLock(pooled, async () => { throw failure; }, { Client }), e => e === failure);
    assert.match(calls.at(-2)[1].text, /pg_advisory_unlock/);
    assert.equal(calls.at(-1)[0], "end");
  });
}

test("connection failure closes the client without attempting unlock", async () => {
  const { Client, calls } = fixture([true], { connectError: new Error("unavailable") });
  await assert.rejects(withMigrationBuildLock(pooled, () => assert.fail(), { Client }), /unavailable/);
  assert.deepEqual(calls.map(c => c[0]), ["config", "connect", "end"]);
});

test("lost ownership cannot report a successful build", async () => {
  const { Client, calls } = fixture([true], { release: false });
  await assert.rejects(withMigrationBuildLock(pooled, async () => {}, { Client }), /ownership was lost/);
  assert.equal(calls.at(-1)[0], "end");
});

test("abort while waiting closes the session without running the build", async () => {
  const { Client, calls } = fixture([false]);
  const controller = new AbortController();
  const pending = withMigrationBuildLock(pooled, () => assert.fail(), { Client, signal: controller.signal });
  setTimeout(() => controller.abort(new Error("interrupted")), 5);
  await assert.rejects(pending, /interrupted/);
  assert.equal(calls.at(-1)[0], "end");
});

test("a broken session aborts protected work and cleans up", async () => {
  const { Client, calls } = fixture();
  await assert.rejects(withMigrationBuildLock(pooled, async (client, signal) => {
    client.emit("error", new Error("private driver context"));
    signal.throwIfAborted();
  }, { Client }), /session was lost/);
  assert.equal(calls.at(-1)[0], "end");
});

test("protected command propagates successful, failed and missing commands", async () => {
  await runCommand([process.execPath, "-e", "process.exit(0)"]);
  await assert.rejects(runCommand([process.execPath, "-e", "process.exit(7)"]), /exit 7/);
  await assert.rejects(runCommand(["/nonexistent/staff-ops-build-command"]), /ENOENT/);
});

test("interruption stops the protected build before releasing the database lock", async () => {
  const { Client, calls } = fixture();
  const controller = new AbortController();
  const pending = withMigrationBuildLock(pooled, async (_, signal) => {
    setTimeout(() => controller.abort(new Error("build interrupted")), 100);
    await runCommand([process.execPath, "-e", "setInterval(() => {}, 1000)"], signal);
    assert.fail("cancelled command must not succeed");
  }, { Client, signal: controller.signal });
  await assert.rejects(pending, /build interrupted/);
  assert.match(calls.at(-2)[1].text, /pg_advisory_unlock/);
  assert.equal(calls.at(-1)[0], "end");
});
