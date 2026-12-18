import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import {
  cashTransactionsTable,
  chartOfAccountsTable,
  db,
  inventoryPurchasesTable,
  inventorySuppliersTable,
  pool,
  usersTable,
} from "@workspace/db";
import router from "./index.js";
import { createStaffSession, hashPassword, hrCookie } from "../lib/hr-session.js";

describe("inventory supplier merge", () => {
  const prefix = `sup-merge-${randomUUID()}`;
  let server: Server;
  let base = "";
  let cookie = "";
  let adminId = 0;
  const supplierIds: number[] = [];
  const purchaseIds: number[] = [];
  const cashIds: number[] = [];

  before(async () => {
    const hash = await hashPassword("Merge-pass-123");
    const [admin] = await db.insert(usersTable).values({
      username: `${prefix}-admin`,
      normalizedUsername: `${prefix}-admin`,
      role: "admin",
      passwordHash: hash,
    }).returning();
    adminId = admin.id;
    cookie = `${hrCookie.name}=${createStaffSession(admin)}`;

    const app = express();
    app.use(express.json());
    app.use("/api", router);
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    try {
      if (cashIds.length) await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.id, cashIds));
      if (purchaseIds.length) await db.delete(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id, purchaseIds));
      if (supplierIds.length) await db.delete(inventorySuppliersTable).where(inArray(inventorySuppliersTable.id, supplierIds));
      if (adminId) await db.delete(usersTable).where(eq(usersTable.id, adminId));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    }
  });

  it("merges duplicate supplier purchases and cash descriptions into the target supplier and deletes the old supplier", async () => {
    const [account] = await db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    const [source] = await db.insert(inventorySuppliersTable).values({
      name: `${prefix} Номин ХХК`,
      normalizedName: `${prefix} номин ххк`,
    }).returning();
    const [target] = await db.insert(inventorySuppliersTable).values({
      name: `${prefix} Номин`,
      normalizedName: `${prefix} номин`,
    }).returning();
    supplierIds.push(source.id, target.id);

    const [p1] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food",
      accountId: account.id,
      documentName: source.name,
      hasReceipt: false,
      date: "2098-07-10",
      totalAmount: 12000,
      discountAmount: 0,
    }).returning();
    const [p2] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food",
      accountId: account.id,
      documentName: target.name,
      hasReceipt: false,
      date: "2098-07-11",
      totalAmount: 8000,
      discountAmount: 0,
    }).returning();
    purchaseIds.push(p1.id, p2.id);

    const [cash] = await db.insert(cashTransactionsTable).values({
      type: "expense",
      category: "Хүнсний бараа материал",
      accountId: account.id,
      description: source.name,
      amount: 12000,
      date: "2098-07-10",
      sourceType: "inventory_purchase",
      sourceKey: `purchase:${p1.id}`,
    }).returning();
    cashIds.push(cash.id);

    // Self-merge rejected with 400
    const selfRes = await fetch(`${base}/api/inventory/suppliers/${source.id}/merge`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ targetSupplierId: source.id }),
    });
    assert.equal(selfRes.status, 400);

    // Merge source into target
    const res = await fetch(`${base}/api/inventory/suppliers/${source.id}/merge`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ targetSupplierId: target.id }),
    });
    assert.equal(res.status, 200, await res.clone().text());
    const merged = await res.json() as { id: number; name: string; purchaseCount: number; totalAmount: number };
    assert.equal(merged.id, target.id);
    assert.equal(merged.name, target.name);
    assert.equal(merged.purchaseCount, 2);
    assert.equal(merged.totalAmount, 20000);

    // Old supplier deleted; purchases & cash updated to target name
    const oldRows = await db.select().from(inventorySuppliersTable).where(eq(inventorySuppliersTable.id, source.id));
    assert.equal(oldRows.length, 0);
    const [updatedP1] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, p1.id));
    assert.equal(updatedP1.documentName, target.name);
    const [updatedCash] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, cash.id));
    assert.equal(updatedCash.description, target.name);

    // Filtering purchases by Cyrillic + Latin-s supplier name returns both merged purchases
    const listRes = await fetch(`${base}/api/inventory/purchases?supplierName=${encodeURIComponent(target.name)}`, {
      headers: { cookie },
    });
    assert.equal(listRes.status, 200);
    const listed = await listRes.json() as Array<{ id: number }>;
    assert.equal(listed.length, 2);
  });
});
