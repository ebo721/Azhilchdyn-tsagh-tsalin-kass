import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { and, eq, inArray } from "drizzle-orm";
import {
  chartOfAccountsTable,
  db,
  employeesTable,
  inventoryItemsTable,
  inventoryPurchaseItemsTable,
  inventoryPurchasesTable,
  journalEntriesTable,
  journalLinesTable,
  payablesTable,
  usersTable,
} from "@workspace/db";
import app from "../app";
import { createStaffSession, hrCookie } from "../lib/hr-session";

describe("employee payable linked to inventory purchases (1500/1510)", () => {
  let server: Server;
  let baseUrl: string;
  let cookie: string;
  let foodAccountId: number;
  let supplyAccountId: number;
  let expenseAccountId: number;
  let payableAccountId: number;
  let employeeId: number;
  const purchaseIds: number[] = [];
  const itemIds: number[] = [];
  const journalIds: number[] = [];

  before(async () => {
    process.env.SESSION_SECRET = "employee-payable-inventory-test";
    const [admin] = await db.select().from(usersTable).where(eq(usersTable.role, "admin")).limit(1);
    assert.ok(admin);
    cookie = `${hrCookie.name}=${createStaffSession(admin)}`;
    const [food] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.code, "1500"));
    const [supply] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.code, "1510"));
    const [ap] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.code, "2000"));
    const [exp] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(and(eq(chartOfAccountsTable.type, "expense"), eq(chartOfAccountsTable.isActive, true))).limit(1);
    const [emp] = await db.select({ id: employeesTable.id }).from(employeesTable)
      .where(eq(employeesTable.status, "active")).limit(1);
    assert.ok(food && supply && ap && exp && emp);
    foodAccountId = food.id;
    supplyAccountId = supply.id;
    payableAccountId = ap.id;
    expenseAccountId = exp.id;
    employeeId = emp.id;
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (purchaseIds.length) {
      await db.update(inventoryPurchasesTable)
        .set({ journalEntryId: null, paymentDate: null, paymentAmount: null })
        .where(inArray(inventoryPurchasesTable.id, purchaseIds));
      await db.delete(inventoryPurchaseItemsTable).where(inArray(inventoryPurchaseItemsTable.purchaseId, purchaseIds));
      await db.delete(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id, purchaseIds));
    }
    if (itemIds.length) {
      await db.delete(inventoryItemsTable).where(inArray(inventoryItemsTable.id, itemIds));
    }
    if (journalIds.length) {
      await db.delete(payablesTable).where(inArray(payablesTable.journalEntryId, journalIds));
      const reversals = await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(and(
        eq(journalEntriesTable.sourceType, "reversal"),
        inArray(journalEntriesTable.sourceId, journalIds),
      ));
      if (reversals.length) {
        await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, reversals.map((r) => r.id)));
      }
      await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, journalIds));
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function api(path: string, init?: RequestInit) {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  async function createPurchase(materialType: "food" | "supply", date: string, totalAmount: number) {
    const suffix = randomUUID().slice(0, 8);
    const res = await api("/api/inventory/purchases", {
      method: "POST",
      body: JSON.stringify({
        materialType,
        supplierName: `Тест нийлүүлэгч ${suffix}`,
        hasReceipt: true,
        date,
        items: [{
          name: `Тест бараа ${suffix}`,
          category: "Бусад",
          unit: "ширхэг",
          quantity: 1,
          unitPrice: totalAmount,
        }],
      }),
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    purchaseIds.push(res.body.id);
    if (res.body.items?.[0]?.inventoryItemId) itemIds.push(res.body.items[0].inventoryItemId);
    return res.body;
  }

  it("links a single supply purchase (1510) to a payable, protects it, and restores on void", async () => {
    const purchase = await createPurchase("supply", "2026-11-10", 45000);
    const created = await api("/api/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-11-12",
        amount: 45000,
        description: "Хангамжийн материал өглөгөөр",
        counterAccountId: supplyAccountId,
        inventoryPurchaseIds: [purchase.id],
      }),
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.date, "2026-11-10");
    journalIds.push(created.body.journalEntryId);

    const detailRes = await api(`/api/journal/payables/${created.body.id}`);
    assert.equal(detailRes.status, 200, JSON.stringify(detailRes.body));
    assert.equal(detailRes.body.payable.date, "2026-11-10");
    assert.equal(detailRes.body.linkedInventoryPurchases.length, 1);
    assert.equal(detailRes.body.linkedInventoryPurchases[0].id, purchase.id);
    assert.equal(detailRes.body.settlements.length, 0);

    const listRes = await api("/api/inventory/purchases?materialType=supply");
    assert.equal(listRes.status, 200);
    const found = listRes.body.find((p: { id: number }) => p.id === purchase.id);
    assert.ok(found);
    assert.equal(found.paid, true);
    assert.equal(found.payableId, created.body.id);
    assert.equal(found.editable, false);

    // Edit, delete, and payment cancel must be blocked (409)
    const editRes = await api(`/api/inventory/purchases/${purchase.id}`, {
      method: "PUT",
      body: JSON.stringify({
        materialType: "supply",
        supplierName: found.supplierName,
        hasReceipt: true,
        date: "2026-11-10",
        items: [{ name: found.items[0].name, category: "Бусад", unit: "ширхэг", quantity: 1, unitPrice: 45000 }],
      }),
    });
    assert.equal(editRes.status, 409);

    const cancelPayRes = await api(`/api/inventory/purchases/${purchase.id}/payment`, { method: "DELETE" });
    assert.equal(cancelPayRes.status, 409);

    const delRes = await api(`/api/inventory/purchases/${purchase.id}`, { method: "DELETE" });
    assert.equal(delRes.status, 409);

    // Voiding the payable journal restores the purchase
    const voidRes = await api(`/api/journal/entries/${created.body.journalEntryId}/void`, { method: "POST" });
    assert.equal(voidRes.status, 200, JSON.stringify(voidRes.body));

    const afterVoid = await api("/api/inventory/purchases?materialType=supply");
    const restored = afterVoid.body.find((p: { id: number }) => p.id === purchase.id);
    assert.equal(restored.paid, false);
    assert.equal(restored.payableId, null);
    assert.equal(restored.editable, true);
  });

  it("links multiple food purchases (1500) to one payable and restores all on void", async () => {
    const p1 = await createPurchase("food", "2026-11-05", 30000);
    const p2 = await createPurchase("food", "2026-11-08", 55000);

    const created = await api("/api/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-11-09",
        amount: 85000,
        description: "Хүнсний 2 худалдан авалт",
        counterAccountId: foodAccountId,
        inventoryPurchaseIds: [p1.id, p2.id],
      }),
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.date, "2026-11-08");
    journalIds.push(created.body.journalEntryId);

    const lines = await db.select().from(journalLinesTable)
      .where(eq(journalLinesTable.journalEntryId, created.body.journalEntryId));
    assert.equal(lines.length, 3);
    assert.equal(lines.filter((l) => l.accountId === foodAccountId).length, 2);
    assert.equal(lines.filter((l) => l.accountId === payableAccountId).length, 1);

    // Double-linking either purchase fails with 409
    const dup = await api("/api/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-11-09",
        amount: 30000,
        description: "Давхар холболт",
        counterAccountId: foodAccountId,
        inventoryPurchaseIds: [p1.id],
      }),
    });
    assert.equal(dup.status, 409);

    // Void restores both
    const voidRes = await api(`/api/journal/entries/${created.body.journalEntryId}/void`, { method: "POST" });
    assert.equal(voidRes.status, 200);
    const rows = await db.select().from(inventoryPurchasesTable)
      .where(inArray(inventoryPurchasesTable.id, [p1.id, p2.id]));
    assert.ok(rows.every((r) => r.paymentDate === null && r.paymentAmount === null && r.journalEntryId === null));
  });

  it("validates required link, amount match, date order, and account match", async () => {
    const foodPurchase = await createPurchase("food", "2026-11-15", 20000);

    // Missing inventoryPurchaseIds on 1500
    const missing = await api("/api/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-11-15",
        amount: 20000,
        description: "Холбоогүй",
        counterAccountId: foodAccountId,
      }),
    });
    assert.equal(missing.status, 400);

    // Mismatched amount
    const wrongAmt = await api("/api/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-11-15",
        amount: 25000,
        description: "Зөрүүтэй дүн",
        counterAccountId: foodAccountId,
        inventoryPurchaseIds: [foodPurchase.id],
      }),
    });
    assert.equal(wrongAmt.status, 400);

    // Wrong inventory account (1510 payable with 1500 purchase)
    const wrongAcc = await api("/api/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-11-15",
        amount: 20000,
        description: "Буруу данс",
        counterAccountId: supplyAccountId,
        inventoryPurchaseIds: [foodPurchase.id],
      }),
    });
    assert.equal(wrongAcc.status, 400);

    // Non-inventory account with inventoryPurchaseIds
    const nonInv = await api("/api/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-11-15",
        amount: 20000,
        description: "Зардлын данс",
        counterAccountId: expenseAccountId,
        inventoryPurchaseIds: [foodPurchase.id],
      }),
    });
    assert.equal(nonInv.status, 400);
  });
});
