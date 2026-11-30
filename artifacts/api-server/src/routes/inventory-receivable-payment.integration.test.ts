import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, inArray, like } from "drizzle-orm";
import {
  db, pool, employeesTable, usersTable, chartOfAccountsTable, inventoryPurchasesTable,
  receivablesTable, receivableAllocationsTable, journalEntriesTable, journalLinesTable,
  cashTransactionsTable, bankTransactionsTable, cashClosuresTable,
} from "@workspace/db";
import app from "../app.js";
import { createStaffSession, hrCookie } from "../lib/hr-session.js";
import { postJournalEntry } from "../lib/journal-posting.js";
import { linkBankPurchase, linkBankPurchases } from "../lib/bank-document-linking.js";
import { postPendingInventoryPurchase } from "../lib/pending-inventory-purchases.js";
import type { InventoryPurchase } from "@workspace/api-zod";

describe("inventory employee receivable settlement", () => {
  let server: Server, base: string, employeeId: number, otherEmployeeId: number, receivableId: number, bankId: number;
  const userIds: number[] = [], purchaseIds: number[] = [];
  const cookies: Record<string, string> = {}, accounts: Record<string, number> = {};
  const prefix = `inventory-ar-${randomUUID()}`;
  const date = "2097-08-18";
  const bankDate = "2097-10-18";
  const call = (path: string, method = "GET", data?: unknown, role = "admin") => fetch(`${base}/api${path}`, {
    method, headers: { cookie: cookies[role], "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined,
  });
  const settle = (id: number, amount: number, extra: Record<string, unknown> = {}, role = "admin") =>
    call(`/inventory/purchases/${id}/receivable-payment`, "POST",
      { date, amount, employeeId, receivableId, requestKey: randomUUID(), ...extra }, role);
  const balance = async () => (await db.select().from(receivablesTable).where(eq(receivablesTable.id, receivableId)))[0].openAmount;
  const purchase = async (amount = 700_000, materialType = "supply") => {
    const [p] = await db.insert(inventoryPurchasesTable).values({
      materialType, documentName: prefix, date, totalAmount: amount, accountId: accounts[materialType === "supply" ? "1510" : "1500"],
    }).returning();
    purchaseIds.push(p.id);
    return p.id;
  };
  const cancel = async (id: number) => {
    const res = await call(`/inventory/purchases/${id}/payment`, "DELETE");
    assert.equal(res.status, 200, await res.clone().text());
    return res.json() as Promise<InventoryPurchase>;
  };
  before(async () => {
    process.env.SESSION_SECRET = prefix;
    for (const role of ["admin", "warehouse", "viewer", "hr"]) {
      const [u] = await db.insert(usersTable).values({
        username: `${prefix}-${role}`, normalizedUsername: `${prefix}-${role}`, role,
        passwordHash: "unused-integration-password", menuPaths: role === "admin" ? null : ["/inventory?section=purchases"],
      }).returning();
      userIds.push(u.id); cookies[role] = `${hrCookie.name}=${createStaffSession(u)}`;
    }
    for (const code of ["1200", "1010", "1500", "1510"]) {
      const [a] = await db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, code));
      assert.ok(a, `Missing fixture account ${code}`); accounts[code] = a.id;
    }
    const staff = await db.insert(employeesTable).values([
      { name: `${prefix}-employee`, role: "test", baseSalary: 0 },
      { name: `${prefix}-other`, role: "test", baseSalary: 0 },
    ]).returning();
    employeeId = staff[0].id; otherEmployeeId = staff[1].id;
    const origin = await db.transaction(tx => postJournalEntry(tx, {
      date: "2097-08-17", description: prefix, sourceType: prefix, sourceId: null, createdBy: null,
      lines: [
        { accountId: accounts["1200"], debit: 1_000_000, credit: 0, allocation: { kind: "create", partyType: "employee", employeeId } },
        { accountId: accounts["1010"], debit: 0, credit: 1_000_000 },
      ],
    }));
    [ { id: receivableId } ] = await db.select().from(receivablesTable).where(eq(receivablesTable.originJournalEntryId, origin.journalEntryId));
    const [bank] = await db.insert(bankTransactionsTable).values({
      type: "expense", amount: 300_000, transactionAt: new Date(`${bankDate}T10:00:00Z`),
      description: prefix, fingerprint: prefix, account: "test", accountId: accounts["1510"],
    }).returning();
    bankId = bank.id;
    server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await db.delete(cashClosuresTable).where(eq(cashClosuresTable.date, date));
    if (purchaseIds.length) {
      await db.update(bankTransactionsTable).set({ cashTransactionId: null, journalEntryId: null, transferredAt: null }).where(eq(bankTransactionsTable.id, bankId));
      await db.delete(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bankId));
      await db.delete(cashTransactionsTable).where(and(eq(cashTransactionsTable.sourceType, "inventory_purchase"),
        inArray(cashTransactionsTable.sourceKey, purchaseIds.map(id => `purchase:${id}`))));
      await db.delete(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id, purchaseIds));
    }
    const journals = await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(like(journalEntriesTable.description, `%${prefix}%`));
    if (journals.length) {
      const ids = journals.map(j => j.id);
      await db.delete(receivableAllocationsTable).where(inArray(receivableAllocationsTable.settlementJournalEntryId, ids));
      await db.delete(receivablesTable).where(inArray(receivablesTable.originJournalEntryId, ids));
      await db.delete(journalLinesTable).where(inArray(journalLinesTable.journalEntryId, ids));
      await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, ids));
    }
    if (bankId) await db.delete(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    if (employeeId) await db.delete(employeesTable).where(inArray(employeesTable.id, [employeeId, otherEmployeeId]));
    if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    await new Promise<void>(resolve => server?.close(() => resolve()));
    await pool.end();
  });
  it("closes a smaller purchase from a larger receivable with no duplicate cash or bank movement", async () => {
    const id = await purchase();
    const res = await settle(id, 700_000);
    assert.equal(res.status, 200, await res.clone().text());
    const body = await res.json() as InventoryPurchase;
    assert.equal(body.paid, true); assert.equal(body.paymentAmount, 700_000); assert.equal(body.remainingAmount, 0);
    assert.equal(body.receivableSettlements?.length, 1); assert.equal(await balance(), 300_000);
    assert.equal((await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.sourceKey, `purchase:${id}`))).length, 0);
    const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(bank.journalEntryId, null); assert.equal(bank.transferredAt, null);
    const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, body.receivableSettlements![0].journalEntryId));
    assert.deepEqual(lines.map(l => [l.accountId, l.debit, l.credit]), [
      [accounts["1510"], 700_000, 0], [accounts["1200"], 0, 700_000],
    ]);
    const reset = await cancel(id); assert.equal(reset.paymentAmount, null); assert.equal(await balance(), 1_000_000);
  });
  it("supports repeated partial settlements, rejects over-allocation and makes identical retries idempotent", async () => {
    const id = await purchase(1_300_000, "food"), key = randomUUID();
    for (let i = 0; i < 2; i++) {
      const res = await settle(id, 400_000, { requestKey: key }, "warehouse");
      assert.equal(res.status, 200, await res.clone().text());
      const p = await res.json() as InventoryPurchase;
      assert.equal(p.paymentAmount, 400_000); assert.equal(p.paid, false); assert.equal(p.remainingAmount, 900_000);
    }
    assert.equal(await balance(), 600_000);
    assert.equal((await settle(id, 700_000)).status, 409);
    assert.equal((await settle(id, 400_001, { requestKey: key })).status, 409);
    assert.equal((await settle(id, 600_000)).status, 200);
    assert.equal(await balance(), 0);
    const suggestions = await call(`/inventory/purchases/${id}/payment-bank-suggestions`);
    assert.ok((await suggestions.json() as Array<{ id: number }>).some(row => row.id === bankId), "Later remaining-balance payment stays selectable");
    const bankRes = await call(`/inventory/purchases/${id}/payment`, "PUT", { date: bankDate, amount: 300_000, bankTransactionId: bankId });
    assert.equal(bankRes.status, 200, await bankRes.clone().text());
    const paid = await bankRes.json() as InventoryPurchase;
    assert.equal(paid.paid, true); assert.equal(paid.paymentAmount, 1_300_000);
    const [cash] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.sourceKey, `purchase:${id}`));
    assert.equal(cash.amount, 300_000, "Cash mirror includes only the remaining bank payment");
    await cancel(id); assert.equal(await balance(), 1_000_000);
    const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(bank.cashTransactionId, null); assert.equal(bank.journalEntryId, null);
  });
  it("keeps source changes and generic journal actions from corrupting settlements", async () => {
    const id = await purchase(), res = await settle(id, 100_000);
    const p = await res.json() as InventoryPurchase;
    const journalId = p.receivableSettlements![0].journalEntryId;
    assert.equal((await call(`/inventory/purchases/${id}`, "DELETE")).status, 409);
    assert.equal((await call(`/inventory/purchases/${id}`, "PUT", {
      materialType: "supply", supplierName: prefix, hasReceipt: true, date,
      items: [{ name: prefix, category: "test", unit: "ширхэг", quantity: 1, unitPrice: 700_000 }],
    })).status, 409);
    assert.equal((await call(`/inventory/purchases/${id}/reclassify-as-expense`, "POST", { accountId: accounts["1510"] })).status, 409);
    assert.equal((await call(`/journal/entries/${journalId}/void`, "POST")).status, 409);
    assert.equal((await call(`/journal/entries/${journalId}`, "DELETE")).status, 409);
    assert.equal(await linkBankPurchase(bankId, { inventoryPurchaseId: id }), "purchase_conflict");
    assert.equal(await linkBankPurchases(bankId, [id, await purchase(1)]), "purchase_conflict");
    await cancel(id);
  });
  it("checks employee ownership, dates, amounts and role restrictions without changing balances", async () => {
    const id = await purchase();
    for (const [amount, extra, status] of [
      [100, { employeeId: otherEmployeeId }, 409], [100, { date: "2097-02-30" }, 400],
      [100, { date: "2097-08-16" }, 409], [0, {}, 400], [-1, {}, 400], [0.001, {}, 400],
      [700_001, {}, 409],
    ] as Array<[number, Record<string, unknown>, number]>) assert.equal((await settle(id, amount, extra)).status, status);
    for (const role of ["viewer", "hr"]) assert.equal((await settle(id, 100, {}, role)).status, 403);
    const options = await call(`/inventory/purchases/${id}/receivable-options`, "GET", undefined, "warehouse");
    assert.equal(options.status, 200);
    assert.ok((await options.json() as Array<{ id: number }>).some(r => r.id === receivableId));
    assert.equal(await balance(), 1_000_000);
    await db.insert(cashClosuresTable).values({ date });
    assert.equal((await settle(id, 100)).status, 409);
    await db.delete(cashClosuresTable).where(eq(cashClosuresTable.date, date));
  });
  it("serializes competing settlements and rolls back cancellation when a date is closed", async () => {
    const id = await purchase(800_000);
    const responses = await Promise.all([settle(id, 600_000), settle(id, 600_000)]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    assert.equal(await balance(), 400_000);
    await db.insert(cashClosuresTable).values({ date });
    assert.equal((await call(`/inventory/purchases/${id}/payment`, "DELETE")).status, 409);
    assert.equal(await balance(), 400_000);
    await db.delete(cashClosuresTable).where(eq(cashClosuresTable.date, date));
    await cancel(id); assert.equal(await balance(), 1_000_000);
  });
  it("serializes different purchases spending the same employee receivable", async () => {
    const ids = [await purchase(), await purchase()];
    const results = await Promise.all(ids.map(id => settle(id, 600_000)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.equal(await balance(), 400_000);
    for (const id of ids) await cancel(id);
    assert.equal(await balance(), 1_000_000);
  });
  it("lists and adopts posted pending payments for both material types without another cash or journal", async () => {
    for (const type of ["food", "supply"]) {
      const id = await purchase(300_000, type), competitor = await purchase(300_000, type);
      const code = type === "supply" ? "1510" : "1500";
      const [account] = await db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.id, accounts[code]));
      const [bank] = await db.update(bankTransactionsTable).set({ accountId: account.id })
        .where(eq(bankTransactionsTable.id, bankId)).returning();
      const posted = await db.transaction(tx => postPendingInventoryPurchase(tx, bank, account));
      const [before] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
      const linesBefore = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, posted.journalEntryId));
      const suggestions = await call(`/inventory/purchases/${id}/payment-bank-suggestions`);
      assert.equal(suggestions.status, 200);
      assert.ok((await suggestions.json() as Array<{ id: number }>).some(row => row.id === bankId));
      // A broken pending journal link is neither listed nor accepted.
      await db.update(cashTransactionsTable).set({ journalEntryId: null }).where(eq(cashTransactionsTable.id, before.cashTransactionId!));
      const broken = await call(`/inventory/purchases/${id}/payment-bank-suggestions`);
      assert.ok(!(await broken.json() as Array<{ id: number }>).some(row => row.id === bankId));
      assert.equal((await call(`/inventory/purchases/${id}/payment`, "PUT", {
        date: bankDate, amount: 300_000, bankTransactionId: bankId,
      })).status, 409);
      await db.update(cashTransactionsTable).set({ journalEntryId: posted.journalEntryId }).where(eq(cashTransactionsTable.id, before.cashTransactionId!));
      const results = await Promise.all([id, competitor].map(p => call(`/inventory/purchases/${p}/payment`, "PUT", {
        date: bankDate, amount: 300_000, bankTransactionId: bankId,
      })));
      assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
      const winner = [id, competitor][results.findIndex(r => r.status === 200)];
      const paid = await results.find(r => r.status === 200)!.json() as InventoryPurchase;
      assert.equal(paid.paid, true); assert.equal(paid.remainingAmount, 0);
      const [afterBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
      assert.equal(afterBank.cashTransactionId, before.cashTransactionId);
      assert.equal(afterBank.journalEntryId, posted.journalEntryId);
      const cash = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bankId));
      assert.equal(cash.length, 1); assert.equal(cash[0].sourceKey, `purchase:${winner}`);
      assert.deepEqual(await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, posted.journalEntryId)), linesBefore);
      const used = await call(`/inventory/purchases/${winner === id ? competitor : id}/payment-bank-suggestions`);
      assert.ok(!(await used.json() as Array<{ id: number }>).some(row => row.id === bankId));
      await cancel(winner);
    }
  });
  it("reuses a pending bank payment for the remainder after employee-receivable clearing", async () => {
    const id = await purchase(700_000);
    assert.equal((await settle(id, 400_000)).status, 200);
    const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    const [account] = await db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.id, accounts["1510"]));
    const posted = await db.transaction(tx => postPendingInventoryPurchase(tx, bank, account));
    const response = await call(`/inventory/purchases/${id}/payment`, "PUT", {
      date: bankDate, amount: 300_000, bankTransactionId: bankId,
    }, "warehouse");
    assert.equal(response.status, 200, await response.clone().text());
    const paid = await response.json() as InventoryPurchase;
    assert.equal(paid.paymentAmount, 700_000); assert.equal(paid.remainingAmount, 0);
    const cash = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bankId));
    assert.equal(cash.length, 1); assert.equal(cash[0].amount, 300_000);
    assert.equal(cash[0].journalEntryId, posted.journalEntryId);
    assert.equal(await balance(), 600_000);
    await cancel(id); assert.equal(await balance(), 1_000_000);
  });
});
