import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express, { type Request } from "express";
import { eq, inArray, sql } from "drizzle-orm";
import { db, pool, usersTable, loginSessionsTable } from "@workspace/db";
import authRouter from "./auth.js";
import sessionsRouter from "./login-sessions.js";
import { createStaffSession, hashPassword, hrCookie, type StaffRole } from "../lib/hr-session.js";
import { createConnectionProof, readConnectionProof, describeAgent } from "../lib/login-connection.js";

describe("connection metadata", () => {
  it("rejects unsigned, modified, expired, mismatched-agent and non-edge metadata", () => {
    process.env.SESSION_SECRET = "login-monitor-tests";
    const oldVercel = process.env.VERCEL;
    const oldNodeEnv = process.env.NODE_ENV;
    const req = {
      headers: { "x-forwarded-for": "203.0.113.1", "x-vercel-ip-country": "MN", "x-vercel-ip-city": "%D0%A3%D0%91" },
      get: () => "browser-one",
    } as unknown as Request;
    try {
      process.env.VERCEL = "1"; process.env.NODE_ENV = "production";
      const proof = createConnectionProof(req, 1000)!;
      assert.deepEqual(readConnectionProof(proof, req, 1001), { ip: "203.0.113.1", country: "MN", city: "УБ" });
      assert.equal(readConnectionProof(`${proof}x`, req, 1001).ip, null);
      assert.equal(readConnectionProof(proof, req, 61000).ip, null);
      assert.equal(readConnectionProof(proof, { ...req, get: () => "other-browser" } as unknown as Request, 1001).ip, null);
      assert.equal(readConnectionProof("fake", req).ip, null);
      assert.equal(createConnectionProof({ ...req, headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" } } as unknown as Request), null);
      process.env.NODE_ENV = "development";
      assert.equal(createConnectionProof(req), null);
    } finally {
      if (oldVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = oldVercel;
      if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
    }
  });
  it("classifies devices and browsers without claiming hardware identity", () => {
    assert.deepEqual(describeAgent("Mozilla Windows Chrome/120 Safari/537 Edg/120"), { browser: "Edge", device: "Windows компьютер" });
    assert.equal(describeAgent("iPhone CriOS/120 Safari/537").device, "Гар утас");
    assert.equal(describeAgent("iPad Safari/537").device, "Таблет");
    assert.equal(describeAgent("").browser, "Тодорхойгүй");
  });
});

describe("login monitoring integration", () => {
  let server: Server;
  let base: string;
  const ids: number[] = [];
  const cookies: Record<string, string> = {};
  const prefix = `session-test-${randomUUID().slice(0, 8)}`;
  const password = "fixture-password-only";
  const roles: StaffRole[] = ["admin", "accountant", "hr", "warehouse", "viewer", "technologist"];
  before(async () => {
    process.env.SESSION_SECRET = "login-monitor-tests";
    const hash = await hashPassword(password);
    for (const role of roles) {
      const username = `${prefix}-${role}`;
      const [user] = await db.insert(usersTable).values({
        username, normalizedUsername: username, role, passwordHash: hash,
      }).returning();
      ids.push(user.id);
      cookies[role] = `${hrCookie.name}=${createStaffSession(user)}`;
    }
    const app = express();
    app.use(express.json()); app.use("/api", authRouter, sessionsRouter);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });
  after(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (ids.length) {
      await db.delete(loginSessionsTable).where(inArray(loginSessionsTable.userId, ids));
      await db.delete(usersTable).where(inArray(usersTable.id, ids));
    }
    await pool.end();
  });
  async function login(role = "accountant") {
    const response = await fetch(`${base}/auth/login`, {
      method: "POST", headers: { "content-type": "application/json", "user-agent": "Windows Chrome/120" },
      body: JSON.stringify({ username: `${prefix}-${role}`, password }),
    });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie")!.split(";")[0];
  }
  async function history(query = "") {
    const response = await fetch(`${base}/users/login-sessions?username=${prefix}${query}`, { headers: { cookie: cookies.admin } });
    assert.equal(response.status, 200);
    return response.json();
  }
  it("requires admin and never leaks history to any other role", async () => {
    assert.equal((await fetch(`${base}/users/login-sessions`)).status, 401);
    for (const role of roles.filter(r => r !== "admin")) {
      assert.equal((await fetch(`${base}/users/login-sessions`, { headers: { cookie: cookies[role] } })).status, 403);
    }
    assert.equal((await fetch(`${base}/users/login-sessions?page=0`, { headers: { cookie: cookies.admin } })).status, 400);
  });
  it("replaces the previous login, including legacy cookies, without affecting other accounts", async () => {
    const first = await login();
    const second = await login();
    let result = await history("&role=accountant&status=active");
    assert.equal(result.total, 1);
    assert.equal(result.items[0].browser, "Chrome");
    assert.equal(result.items[0].ip, null);
    assert.equal(result.items[0].city, null);
    for (const key of ["tokenVersion", "userId", "passwordHash", "cookie"]) assert.equal(key in result.items[0], false);
    assert.equal((await (await fetch(`${base}/auth/me`, { headers: { cookie: first } })).json()).authenticated, false);
    assert.equal((await (await fetch(`${base}/auth/me`, { headers: { cookie: cookies.accountant } })).json()).authenticated, false);
    const logout = await fetch(`${base}/auth/logout`, { method: "POST", headers: { cookie: first } });
    assert.equal(logout.status, 204);
    assert.equal((await (await fetch(`${base}/auth/me`, { headers: { cookie: first } })).json()).authenticated, false);
    assert.equal((await (await fetch(`${base}/auth/me`, { headers: { cookie: second } })).json()).authenticated, true);
    result = await history("&role=accountant&status=ended");
    assert.equal(result.total, 1); assert.equal(result.items[0].status, "revoked");
    assert.equal(result.items[0].endedAt, null);
    assert.equal((await (await fetch(`${base}/auth/me`, { headers: { cookie: cookies.hr } })).json()).authenticated, true);
    await fetch(`${base}/auth/logout`, { method: "POST", headers: { cookie: second } });
    assert.equal((await (await fetch(`${base}/auth/me`, { headers: { cookie: second } })).json()).authenticated, false);
    result = await history("&role=accountant&status=ended");
    assert.equal(result.total, 2);
    assert.equal(result.items[0].status, "logged_out");
    assert.ok(result.items[0].endedAt);
  });
  it("keeps exactly one valid session after concurrent logins for the same account", async () => {
    const attempts = await Promise.all(Array.from({ length: 4 }, () => login()));
    const states = await Promise.all(attempts.map(async cookie =>
      (await (await fetch(`${base}/auth/me`, { headers: { cookie } })).json()).authenticated));
    assert.equal(states.filter(Boolean).length, 1);
    assert.equal((await history("&role=accountant&status=active")).total, 1);
  });
  it("shows expiry and account revocation without inventing a logout timestamp", async () => {
    await login("hr");
    await db.update(loginSessionsTable).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(loginSessionsTable.userId, ids[2]));
    const revokedCookie = await login("warehouse");
    await db.update(usersTable).set({ tokenVersion: sql`${usersTable.tokenVersion} + 1` }).where(eq(usersTable.id, ids[3]));
    const expired = await history("&role=hr");
    assert.equal(expired.items[0].status, "expired");
    assert.equal(expired.items[0].endedAt, null);
    const revoked = await history("&role=warehouse");
    assert.equal(revoked.items[0].status, "revoked");
    assert.equal(revoked.items[0].endedAt, null);
    assert.equal((await (await fetch(`${base}/auth/me`, { headers: { cookie: revokedCookie } })).json()).authenticated, false);
  });
  it("updates last seen on authenticated traffic, retains snapshots and paginates", async () => {
    const cookie = await login("viewer");
    const [record] = await db.select().from(loginSessionsTable).where(eq(loginSessionsTable.userId, ids[4]));
    await db.update(loginSessionsTable).set({ lastSeenAt: new Date(Date.now() - 120_000) }).where(eq(loginSessionsTable.id, record.id));
    await fetch(`${base}/auth/me`, { headers: { cookie } });
    const result = await history("&role=viewer");
    assert.ok(Date.now() - Date.parse(result.items[0].lastSeenAt) < 10_000);
    const rows = Array.from({ length: 26 }, () => ({
      id: randomUUID(), userId: ids[5], username: `${prefix}-technologist`, role: "technologist",
      tokenVersion: 0, browser: "Firefox", device: "Таблет", expiresAt: new Date(Date.now() + 60_000),
    }));
    await db.insert(loginSessionsTable).values(rows);
    const first = await history("&role=technologist&page=1");
    const second = await history("&role=technologist&page=2");
    assert.equal(first.total, 26); assert.equal(first.items.length, 25); assert.equal(second.items.length, 1);
    assert.ok(!first.items.some((r: { id: string }) => r.id === second.items[0].id));
    await db.delete(usersTable).where(eq(usersTable.id, ids[5]));
    const deleted = await history("&role=technologist&status=ended&page=2");
    assert.equal(deleted.items[0].status, "revoked");
  });
  it("does not record a failed login or accept forged connection metadata", async () => {
    const validCookie = await login();
    const before = (await history()).total;
    const response = await fetch(`${base}/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: `${prefix}-admin`, password: "wrong" }),
    });
    assert.equal(response.status, 401);
    assert.equal((await history()).total, before);
    const failedReplacement = await fetch(`${base}/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: `${prefix}-accountant`, password: "wrong" }),
    });
    assert.equal(failedReplacement.status, 401);
    assert.equal((await (await fetch(`${base}/auth/me`, { headers: { cookie: validCookie } })).json()).authenticated, true);
    const proof = await fetch(`${base}/auth/connection-proof`);
    assert.equal(proof.headers.get("cache-control"), "no-store");
    assert.equal((await proof.json()).proof, null);
  });
  it("replays the expand migration safely and keeps audit data during logical rollback", async () => {
    const client = await pool.connect();
    const schema = `login_migration_${randomUUID().replaceAll("-", "")}`;
    try {
      await client.query("BEGIN");
      await client.query(`CREATE SCHEMA "${schema}"`);
      const forward = (await readFile(new URL("../../../../lib/db/migrations/20261130_login_sessions.sql", import.meta.url), "utf8"))
        .replaceAll("public.", `"${schema}".`);
      await client.query(forward);
      await client.query(forward);
      await client.query(`INSERT INTO "${schema}".login_sessions (id,user_id,username,role,token_version,device,browser,expires_at)
        VALUES ($1,1,'fixture','admin',1,'device','browser',now() + interval '1 hour')`, [randomUUID()]);
      await client.query(await readFile(new URL("../../../../lib/db/migrations/20261130_login_sessions.rollback.sql", import.meta.url), "utf8"));
      const result = await client.query(`SELECT count(*)::integer AS total FROM "${schema}".login_sessions`);
      assert.equal(result.rows[0].total, 1);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
