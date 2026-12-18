import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, after, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq, inArray, like } from "drizzle-orm";
import { db, pool, usersTable, inventoryCustodianEmployeesTable } from "@workspace/db";
import { INVENTORY_PURCHASE_PAYMENT_PERMISSION, ROLE_MENU_PATHS, validMenuSelection } from "@workspace/api-zod";
import authRouter from "./auth.js";
import requireStaffAuth from "../middlewares/require-staff-auth.js";
import { canUseMenuApi } from "../lib/staff-menu-access.js";
import { createStaffSession, hashPassword, hrCookie, type StaffRole } from "../lib/hr-session.js";

describe("staff account creation and role-bounded menus", () => {
  const prefix = `menu-test-${randomUUID()}`;
  const password = "Fixture-password-123";
  let server: Server;
  let base: string;
  let actorId: number;
  let actorCookie: string;
  let readonlyCookie: string;
  const cookie = (user: Pick<typeof usersTable.$inferSelect, "id" | "role" | "tokenVersion">) => `${hrCookie.name}=${createStaffSession(user)}`;
  const call = (path: string, method = "GET", body?: unknown, actor = actorCookie) => fetch(base + path, {
    method, headers: { cookie: actor, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  before(async () => {
    const hash = await hashPassword(password);
    const users = await db.insert(usersTable).values([
      { username: `${prefix}-admin`, normalizedUsername: `${prefix}-admin`, role: "admin", passwordHash: hash },
      { username: `${prefix}-reader`, normalizedUsername: `${prefix}-reader`, role: "viewer", passwordHash: hash },
    ]).returning();
    actorId = users[0].id;
    actorCookie = cookie(users[0]);
    readonlyCookie = cookie(users[1]);
    const app = express();
    app.use(express.json());
    app.use("/api", authRouter);
    app.use("/api", requireStaffAuth);
    // These fixture handlers prove the real authorization boundary independently of module data.
    app.use("/api", (_req, res) => res.json({ authorized: true }));
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });
  after(async () => {
    await new Promise<void>(resolve => server?.close(() => resolve()));
    const owned = await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.normalizedUsername, `${prefix}%`));
    if (owned.length) {
      const ids = owned.map(user => user.id);
      await db.delete(inventoryCustodianEmployeesTable).where(inArray(inventoryCustodianEmployeesTable.userId, ids));
      await db.delete(usersTable).where(inArray(usersTable.id, ids));
    }
    await pool.end();
  });
  const input = (suffix: string, role: StaffRole = "viewer", menuPaths: string[] | null = ["/meal-counts"]) =>
    ({ username: `${prefix}-${suffix}`, password, role, menuPaths });

  it("only admins create accounts, validates credentials/menus/custodians, and never exposes password data", async () => {
    assert.equal((await call("/users", "POST", input("forbidden"), readonlyCookie)).status, 403);
    assert.equal((await call("/users/", "POST", input("forbidden"), readonlyCookie)).status, 403);
    assert.equal((await call("/users", "POST", input("anonymous"), "")).status, 401);
    for (const body of [
      { ...input("short"), password: "short" },
      { ...input("blank"), username: "  " },
      { ...input("bad-type"), role: "superuser" },
      input("unknown-menu", "hr", ["/not-a-module"]),
      input("duplicate-menu", "viewer", ["/meal-counts", "/meal-counts"]),
      input("admin-lockout", "admin", []),
      { ...input("missing-employee", "warehouse", ["/inventory"]), custodianEmployeeIds: [2147483647] },
      { ...input("wrong-custodian-role"), custodianEmployeeIds: [] },
    ]) assert.equal((await call("/users", "POST", body)).status, 400);
    const created = await call("/users", "POST", input("new"));
    assert.equal(created.status, 201, await created.clone().text());
    const user = await created.json();
    assert.deepEqual(user.menuPaths, ["/meal-counts"]);
    assert.equal("passwordHash" in user, false);
    assert.equal("password" in user, false);
    const login = await call("/auth/login", "POST", { username: user.username.toUpperCase(), password });
    assert.equal(login.status, 200);
    assert.deepEqual((await login.json()).menuPaths, ["/meal-counts"]);
    const sessionCookie = login.headers.get("set-cookie")!.split(";")[0];
    assert.equal((await call("/meal-counts", "GET", undefined, sessionCookie)).status, 200);
    assert.equal((await call("/inventory/items", "GET", undefined, sessionCookie)).status, 403);
    assert.equal((await call("/meal-counts/import/", "POST", {}, sessionCookie)).status, 403);
    assert.equal((await call("/auth/login", "POST", { username: user.username, password: "incorrect" })).status, 401);
  });

  it("normalizes usernames and resolves concurrent duplicate creation to one 201 and one 409", async () => {
    const request = input("race");
    const responses = await Promise.all([
      call("/users", "POST", request),
      call("/users", "POST", { ...request, username: ` ${request.username.toUpperCase()} ` }),
    ]);
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
    const saved = await db.select().from(usersTable).where(eq(usersTable.normalizedUsername, request.username));
    assert.equal(saved.length, 1);
    assert.notEqual(saved[0].passwordHash, password);
  });

  it("persists cross-role menus, revokes old sessions and supports no-menu accounts", async () => {
    const created = await call("/users", "POST", input("editable", "hr", ["/employees", "/attendance"]));
    const user = await created.json();
    let [saved] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
    const oldCookie = cookie(saved);
    assert.equal((await call("/attendance", "GET", undefined, oldCookie)).status, 200);
    assert.equal((await call(`/users/${user.id}`, "PUT", { username: user.username, role: "hr", menuPaths: ["/cash"] })).status, 200);
    const edit = await call(`/users/${user.id}`, "PUT", { username: user.username, role: "hr", menuPaths: ["/meal-counts"] });
    assert.equal(edit.status, 200, await edit.clone().text());
    assert.equal((await call("/attendance", "GET", undefined, oldCookie)).status, 401);
    [saved] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
    assert.deepEqual(saved.menuPaths, ["/meal-counts"]);
    assert.equal((await call("/attendance", "GET", undefined, cookie(saved))).status, 403);
    assert.equal((await call("/meal-counts", "GET", undefined, cookie(saved))).status, 200);
    assert.deepEqual((await (await call("/auth/me", "GET", undefined, cookie(saved))).json()).menuPaths, ["/meal-counts"]);
    assert.equal((await call(`/users/${user.id}`, "PUT", { username: user.username, role: "hr", menuPaths: [] })).status, 200);
    [saved] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
    assert.equal((await call("/meal-counts", "GET", undefined, cookie(saved))).status, 403);
    assert.equal((await call("/auth/me", "GET", undefined, cookie(saved))).status, 200);
    assert.equal((await call(`/users/${user.id}`, "DELETE")).status, 204);
    assert.equal((await call("/meal-counts", "GET", undefined, cookie(saved))).status, 401);
    assert.equal((await call(`/users/${actorId}`, "DELETE")).status, 400);
  });

  it("menu selection does not grant writes, and hidden admin modules cannot be reached through path variants", async () => {
    const viewerResponse = await call("/users", "POST", input("cash-viewer", "viewer", ["/cash"]));
    const adminResponse = await call("/users", "POST", input("narrow-admin", "admin", ["/users", "/meal-counts"]));
    const viewer = await viewerResponse.json();
    const admin = await adminResponse.json();
    const [v] = await db.select().from(usersTable).where(eq(usersTable.id, viewer.id));
    const [a] = await db.select().from(usersTable).where(eq(usersTable.id, admin.id));
    assert.equal((await call("/cash", "GET", undefined, cookie(v))).status, 200);
    assert.equal((await call("/cash", "POST", {}, cookie(v))).status, 403);
    for (const path of ["/cash", "/cash/", "/CASH/", "/bank-transactions/journal-review", "/attendance/devices"]) {
      assert.equal((await call(path, "GET", undefined, cookie(a))).status, 403, path);
    }
    assert.equal((await call("/users", "GET", undefined, cookie(a))).status, 200);
    assert.equal((await call(`/users/${a.id}`, "PUT", { username: a.username, role: "admin", menuPaths: ["/meal-counts"] })).status, 400);
    assert.equal((await call("/deletion-requests", "POST", { targetPath: "/cash/1" }, cookie(a))).status, 403);
  });

  it("NULL retains legacy roles and explicit selections keep only necessary read-only page dependencies", () => {
    assert.equal(canUseMenuApi({ role: "warehouse", menuPaths: null }, "/operating-expenses", "POST"), true);
    assert.equal(canUseMenuApi({ role: "accountant", menuPaths: ["/payroll"] }, "/employees", "GET"), true);
    assert.equal(canUseMenuApi({ role: "accountant", menuPaths: ["/payroll"] }, "/employees/1", "PATCH"), false);
    assert.equal(canUseMenuApi({ role: "accountant", menuPaths: ["/payroll"] }, "/cash/closures", "GET"), true);
    assert.equal(canUseMenuApi({ role: "accountant", menuPaths: ["/payroll"] }, "/cash", "GET"), false);
    assert.equal(canUseMenuApi({ role: "admin", menuPaths: ["/users"] }, "/unmapped-new-module", "GET"), false);
    for (const role of Object.keys(ROLE_MENU_PATHS) as StaffRole[]) {
      assert.equal(validMenuSelection(role, ROLE_MENU_PATHS[role]), true);
      if (role !== "admin") assert.equal(validMenuSelection(role, ["/users", "/inventory", "/cash"]), true);
    }
  });
  it("lets every role read an assigned module outside its defaults but not gain mutation rights", async () => {
    for (const role of ["hr", "accountant", "warehouse", "viewer", "technologist"] as StaffRole[]) {
      const created = await call("/users", "POST", input(`custom-${role}`, role, ["/cash", "/inventory", "/users"]));
      assert.equal(created.status, 201, await created.clone().text());
      const user = await created.json();
      const [saved] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
      const c = cookie(saved);
      for (const path of ["/cash", "/cash/", "/inventory/items", "/inventory/purchases", "/users"]) {
        assert.equal((await call(path, "GET", undefined, c)).status, 200, `${role}: ${path}`);
      }
      assert.equal((await call("/attendance", "GET", undefined, c)).status, 403);
      assert.equal((await call("/users", "POST", input(`escalation-${role}`), c)).status, 403);
      if (!["accountant"].includes(role)) assert.equal((await call("/cash", "POST", {}, c)).status, 403);
    }
  });
  it("retains child selections across role changes and rejects unknown sections", async () => {
    const path = "/inventory?section=stock";
    const created = await call("/users", "POST", input("section-user", "accountant", [path]));
    assert.equal(created.status, 201);
    const user = await created.json();
    assert.equal((await call(`/users/${user.id}`, "PUT", { username: user.username, role: "hr" })).status, 200);
    const [saved] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
    assert.deepEqual(saved.menuPaths, [path]);
    assert.equal((await call("/inventory/items", "GET", undefined, cookie(saved))).status, 200);
    assert.equal((await call("/inventory/issues", "GET", undefined, cookie(saved))).status, 403);
    assert.equal((await call("/inventory/purchases", "POST", {}, cookie(saved))).status, 403);
    assert.equal((await call("/users", "POST", input("bad-section", "hr", ["/inventory?section=unknown"]))).status, 400);
  });

  it("enforces per-module editableMenuPaths for writes, deletion requests, and admin-only boundaries", async () => {
    // 1. Grant viewer edit rights on /cash only while /inventory stays view-only.
    const created = await call("/users", "POST", {
      ...input("edit-viewer", "viewer", ["/cash", "/inventory"]),
      editableMenuPaths: ["/cash"],
    });
    assert.equal(created.status, 201, await created.clone().text());
    const user = await created.json();
    assert.deepEqual(user.editableMenuPaths, ["/cash"]);
    const [saved] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
    const c = cookie(saved);
    const me = await (await call("/auth/me", "GET", undefined, c)).json();
    assert.deepEqual(me.editableMenuPaths, ["/cash"]);
    // /cash write passes authorization.
    assert.equal((await call("/cash", "POST", {}, c)).status, 200);
    // /inventory write is blocked with 403 (view-only).
    assert.equal((await call("/inventory/purchases", "POST", {}, c)).status, 403);
    // Deletion request allowed for editable module, blocked for view-only module.
    assert.equal((await call("/deletion-requests", "POST", { targetPath: "/cash/999999" }, c)).status, 200);
    assert.equal((await call("/deletion-requests", "POST", { targetPath: "/inventory/purchases/999999" }, c)).status, 403);
    // Direct DELETE without approved request stays blocked.
    assert.equal((await call("/cash/999999", "DELETE", undefined, c)).status, 403);
    // Admin-only mutations remain blocked even with editableMenuPaths configured.
    assert.equal((await call("/chart-of-accounts", "POST", {}, c)).status, 403);
    assert.equal((await call("/public-holidays", "POST", {}, c)).status, 403);
    assert.equal((await call("/payroll/2026-10/close", "POST", {}, c)).status, 403);

    // 2. Restrict an accountant to view-only on /cash.
    const restricted = await call("/users", "POST", {
      ...input("readonly-acc", "accountant", ["/cash"]),
      editableMenuPaths: [],
    });
    assert.equal(restricted.status, 201);
    const [acc] = await db.select().from(usersTable).where(eq(usersTable.id, (await restricted.json()).id));
    const ac = cookie(acc);
    assert.equal((await call("/cash", "GET", undefined, ac)).status, 200);
    assert.equal((await call("/cash", "POST", {}, ac)).status, 403);
    assert.equal((await call("/deletion-requests", "POST", { targetPath: "/cash/999999" }, ac)).status, 403);

    // 3. Reject invalid editableMenuPaths (unopened menu or admin-only/read-only menus).
    assert.equal((await call("/users", "POST", { ...input("bad-edit-1", "viewer", ["/cash"]), editableMenuPaths: ["/inventory"] })).status, 400);
    assert.equal((await call("/users", "POST", { ...input("bad-edit-2", "viewer", ["/users"]), editableMenuPaths: ["/users"] })).status, 400);
    assert.equal((await call("/users", "POST", { ...input("bad-edit-3", "viewer", ["/public-holidays"]), editableMenuPaths: ["/public-holidays"] })).status, 400);

    // 4. Closing a menu automatically prunes its edit permission.
    const pruneRes = await call(`/users/${user.id}`, "PUT", { username: user.username, role: "viewer", menuPaths: ["/inventory"] });
    assert.equal(pruneRes.status, 200);
    const pruned = await pruneRes.json();
    assert.deepEqual(pruned.editableMenuPaths, []);
  });

  it("enforces separate inventory purchase payment permission for pay and cancel-payment actions", async () => {
    // 1. User can edit purchases, but has NO payment permission.
    const editorRes = await call("/users", "POST", {
      ...input("purchase-editor", "warehouse", ["/inventory?section=purchases"]),
      editableMenuPaths: ["/inventory?section=purchases"],
    });
    assert.equal(editorRes.status, 201, await editorRes.clone().text());
    const [editor] = await db.select().from(usersTable).where(eq(usersTable.id, (await editorRes.json()).id));
    const ec = cookie(editor);
    assert.equal((await call("/inventory/purchases", "POST", {}, ec)).status, 200);
    assert.equal((await call("/inventory/purchases/1/payment", "PUT", {}, ec)).status, 403);
    assert.equal((await call("/inventory/purchases/1/payment", "DELETE", undefined, ec)).status, 403);
    assert.equal((await call("/inventory/purchases/1/receivable-payment", "POST", {}, ec)).status, 403);

    // 2. User has payment permission ONLY (read-only on purchases): can pay & cancel payment directly without deletion request.
    const payerRes = await call("/users", "POST", {
      ...input("purchase-payer", "accountant", ["/inventory?section=purchases"]),
      editableMenuPaths: [INVENTORY_PURCHASE_PAYMENT_PERMISSION],
    });
    assert.equal(payerRes.status, 201, await payerRes.clone().text());
    const payerUser = await payerRes.json();
    assert.deepEqual(payerUser.editableMenuPaths, [INVENTORY_PURCHASE_PAYMENT_PERMISSION]);
    const [payer] = await db.select().from(usersTable).where(eq(usersTable.id, payerUser.id));
    const pc = cookie(payer);
    assert.equal((await call("/inventory/purchases", "POST", {}, pc)).status, 403);
    assert.equal((await call("/inventory/purchases/1/payment", "PUT", {}, pc)).status, 200);
    assert.equal((await call("/inventory/purchases/1/payment", "DELETE", undefined, pc)).status, 200);
    assert.equal((await call("/inventory/purchases/1/receivable-payment", "POST", {}, pc)).status, 200);
    assert.equal((await call("/bank-transactions/1/purchase-group", "DELETE", undefined, pc)).status, 200);

    // 3. Rejects payment permission when purchases section is not opened.
    const invalidRes = await call("/users", "POST", {
      ...input("bad-payer", "viewer", ["/inventory?section=stock"]),
      editableMenuPaths: [INVENTORY_PURCHASE_PAYMENT_PERMISSION],
    });
    assert.equal(invalidRes.status, 400);

    // 4. Closing purchases section prunes the payment permission automatically.
    const prunePayerRes = await call(`/users/${payerUser.id}`, "PUT", {
      username: payerUser.username,
      role: "accountant",
      menuPaths: ["/inventory?section=stock"],
    });
    assert.equal(prunePayerRes.status, 200);
    assert.deepEqual((await prunePayerRes.json()).editableMenuPaths, []);
  });
});
