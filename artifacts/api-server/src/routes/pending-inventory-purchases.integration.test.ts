import assert from "node:assert/strict";
import { before, after, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, inArray, like } from "drizzle-orm";
import {
  db, pool, usersTable, bankTransactionsTable, cashTransactionsTable, cashClosuresTable,
  chartOfAccountsTable, inventoryItemsTable, inventoryPurchasesTable, inventorySuppliersTable,
  journalEntriesTable, journalLinesTable, operatingExpensesTable, receivablesTable, payablesTable,
  inventoryPurchasePaymentGroupsTable, inventoryPurchasePaymentGroupMembersTable,
} from "@workspace/db";
import app from "../app";
import { createStaffSession, hrCookie } from "../lib/hr-session";

describe("bank purchases awaiting item details", () => {
  const prefix = `pending-purchase-test-${randomUUID()}`;
  const banks: number[] = [], users: number[] = [], journalIds: number[] = [], cashIds: number[] = [], purchases: number[] = [];
  const accounts: Record<string, number> = {};
  const groups: number[] = [];
  const cookies: Record<string, string> = {};
  let server: Server, base: string;
  const call = (path: string, method = "GET", data?: unknown, role = "admin") => fetch(`${base}/api${path}`, {
    method, headers: { cookie: cookies[role], "content-type": "application/json" },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  async function bank(code = "1500", date = "2098-06-15") {
    const [row] = await db.insert(bankTransactionsTable).values({
      transactionAt: new Date(`${date}T09:00:00Z`), type: "expense", amount: 83.45,
      account: prefix, counterparty: "", description: prefix, fingerprint: randomUUID(), accountId: accounts[code],
    }).returning();
    banks.push(row.id);
    return row;
  }
  const input = (type = "food") => ({
    materialType: type, date: "2098-06-15", supplierName: `${prefix}-supplier`, hasReceipt: false,
    items: [{ name: `${prefix}-${type}`, category: "test", unit: "ширхэг", quantity: 1, unitPrice: 83.45 }],
  });
  before(async () => {
    for (const role of ["admin", "accountant", "warehouse", "viewer"] as const) {
      const [user] = await db.insert(usersTable).values({
        username: `${prefix}-${role}`, normalizedUsername: `${prefix}-${role}`, passwordHash: "unused", role,
      }).returning();
      users.push(user.id);
      cookies[role] = `${hrCookie.name}=${createStaffSession(user)}`;
    }
    for (const row of await db.select().from(chartOfAccountsTable).where(inArray(chartOfAccountsTable.code, ["1500", "1510", "6900"]))) accounts[row.code] = row.id;
    server = app.listen(0);
    await new Promise<void>(resolve => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    try {
      // Capture both successful and failed-test fixtures, including cancellation reversals.
      const cash = banks.length ? await db.select().from(cashTransactionsTable).where(inArray(cashTransactionsTable.bankTransactionId, banks)) : [];
      cashIds.push(...cash.map(row => row.id));
      journalIds.push(...cash.flatMap(row => row.journalEntryId ? [row.journalEntryId] : []));
      purchases.push(...(await db.select().from(inventoryPurchasesTable).where(like(inventoryPurchasesTable.documentName, `${prefix}%`))).map(row => row.id));
      const journals = await db.select().from(journalEntriesTable).where(like(journalEntriesTable.description, `%${prefix}%`));
      journalIds.push(...journals.map(row => row.id));
      if (banks.length) {
        const bankJournals = await db.select().from(journalEntriesTable).where(inArray(journalEntriesTable.sourceId, banks));
        journalIds.push(...bankJournals.map(row => row.id));
      }
      if (users.length) {
        const userJournals = await db.select().from(journalEntriesTable).where(inArray(journalEntriesTable.createdBy, users));
        const voidedJournals = await db.select().from(journalEntriesTable).where(inArray(journalEntriesTable.voidedBy, users));
        journalIds.push(...userJournals.map(row => row.id), ...voidedJournals.map(row => row.id));
      }
      const uniqueJournalIds = [...new Set(journalIds)];
      if (groups.length) await db.delete(inventoryPurchasePaymentGroupsTable).where(inArray(inventoryPurchasePaymentGroupsTable.id, groups));
      if (banks.length) await db.delete(inventoryPurchasePaymentGroupsTable).where(inArray(inventoryPurchasePaymentGroupsTable.bankTransactionId, banks));
      if (banks.length) await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, banks));
      if (cashIds.length) await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.id, cashIds));
      if (purchases.length) await db.delete(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id, purchases));
      if (uniqueJournalIds.length) {
        await db.delete(receivablesTable).where(inArray(receivablesTable.originJournalEntryId, uniqueJournalIds));
        await db.delete(payablesTable).where(inArray(payablesTable.journalEntryId, uniqueJournalIds));
        await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, uniqueJournalIds));
      }
      await db.delete(inventoryItemsTable).where(like(inventoryItemsTable.name, `${prefix}%`));
      await db.delete(inventorySuppliersTable).where(like(inventorySuppliersTable.name, `${prefix}%`));
      if (users.length) await db.delete(usersTable).where(inArray(usersTable.id, users));
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await pool.end();
    }
  });

  it("suggests unlinked matching amounts or types and reuses accounting when linking an existing purchase", async () => {
    const row = await bank();
    const postedResponse = await call(`/bank-transactions/${row.id}/post-journal`, "POST", { accountId: accounts["1500"] });
    assert.equal(postedResponse.status, 200);
    const posted = await postedResponse.json();
    journalIds.push(posted.journalEntryId);
    const [saved] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, row.id));
    cashIds.push(saved.cashTransactionId!);
    const fixture = async (materialType = "food", totalAmount = 83.45, paymentDate: string | null = null, date = "2098-06-14") => {
      const [purchase] = await db.insert(inventoryPurchasesTable).values({
        materialType, totalAmount, paymentDate, date, documentName: prefix,
        accountId: accounts[materialType === "food" ? "1500" : "1510"],
      }).returning();
      purchases.push(purchase.id);
      return purchase.id;
    };
    const exact = await fixture();
    const sameType = await fixture("food", 25);
    const sameAmount = await fixture("supply");
    const neither = await fixture("supply", 25);
    const paid = await fixture("food", 83.45, "2098-06-14");
    const future = await fixture("food", 83.45, null, "2098-06-16");
    const cashLinked = await fixture();
    const [cash] = await db.insert(cashTransactionsTable).values({
      type: "expense", category: "Бараа материал", description: prefix,
      date: "2098-06-14", amount: 83.45, sourceType: "inventory_purchase", sourceKey: `purchase:${cashLinked}`,
    }).returning();
    cashIds.push(cash.id);
    const grouped = await fixture();
    const cancelledGroupPurchase = await fixture();
    for (const status of ["active", "cancelled"]) {
      const [group] = await db.insert(inventoryPurchasePaymentGroupsTable).values({
        bankTransactionId: row.id, journalEntryId: posted.journalEntryId, status,
        cancelledAt: status === "cancelled" ? new Date() : null,
      }).returning();
      groups.push(group.id);
      await db.insert(inventoryPurchasePaymentGroupMembersTable).values({
        groupId: group.id, purchaseId: status === "active" ? grouped : cancelledGroupPurchase,
      });
    }
    const list = await call(`/inventory/pending-purchases/${row.id}/suggestions`, "GET", undefined, "warehouse");
    assert.equal(list.status, 200);
    const suggestions = await list.json();
    assert.ok(suggestions.some((p: any) => p.id === exact && p.linkable));
    assert.ok(suggestions.some((p: any) => p.id === sameType && p.sameType && !p.linkable));
    assert.ok(suggestions.some((p: any) => p.id === sameAmount && p.sameAmount && !p.linkable));
    assert.ok(suggestions.some((p: any) => p.id === neither && !p.sameType && !p.sameAmount && !p.linkable));
    assert.ok(suggestions.some((p: any) => p.id === cancelledGroupPurchase && p.linkable));
    for (const id of [paid, future, cashLinked, grouped]) assert.ok(!suggestions.some((p: any) => p.id === id));
    for (const id of [sameType, sameAmount, paid, future, cashLinked, grouped]) {
      assert.equal((await call(`/inventory/pending-purchases/${row.id}/register`, "POST", { inventoryPurchaseId: id }, "warehouse")).status, 409);
    }
    assert.equal((await call(`/inventory/pending-purchases/${row.id}/register`, "POST", { inventoryPurchaseId: exact }, "viewer")).status, 403);
    const results = await Promise.all([1, 2].map(() => call(`/inventory/pending-purchases/${row.id}/register`, "POST", { inventoryPurchaseId: exact }, "warehouse")));
    assert.deepEqual(results.map(r => r.status), [200, 200]);
    const linked = await results[0].json();
    assert.equal(linked.inventoryPurchaseId, exact);
    assert.equal(linked.journalEntryId, posted.journalEntryId);
    assert.equal(linked.cashTransactionId, saved.cashTransactionId);
    const purchaseList = await (await call("/inventory/purchases")).json();
    const exactResult = purchaseList.find((p: any) => p.id === exact);
    assert.equal(exactResult.paid, true);
    assert.equal(exactResult.bankConnection.id, row.id);
    assert.equal(exactResult.bankConnection.kind, "single");
    assert.equal(exactResult.bankConnection.amount, 83.45);
    assert.equal(exactResult.bankConnection.description, prefix);
    assert.equal(purchaseList.find((p: any) => p.id === paid).bankConnection, null);
    assert.equal(purchaseList.find((p: any) => p.id === neither).bankConnection, null);
    assert.equal(purchaseList.find((p: any) => p.id === cashLinked).bankConnection, null);
    assert.equal(purchaseList.find((p: any) => p.id === cancelledGroupPurchase).bankConnection, null);
    const [purchase] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, exact));
    assert.equal(purchase.date, "2098-06-14");
    assert.equal(purchase.paymentDate, "2098-06-15");
    const second = await bank();
    const posted2 = await (await call(`/bank-transactions/${second.id}/post-journal`, "POST", { accountId: accounts["1500"] })).json();
    journalIds.push(posted2.journalEntryId);
    const [saved2] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, second.id));
    cashIds.push(saved2.cashTransactionId!);
    const remaining = await (await call(`/inventory/pending-purchases/${second.id}/suggestions`)).json();
    assert.ok(!remaining.some((p: any) => p.id === exact));
    assert.equal((await call(`/inventory/pending-purchases/${second.id}/register`, "POST", { inventoryPurchaseId: exact }, "warehouse")).status, 409);
  });

  for (const [code, type] of [["1500", "food"], ["1510", "supply"]]) {
    it(`${code}: posts cash and journal once, completes stock once, preserves the existing cancellation flow`, async () => {
      const row = await bank(code);
      const responses = await Promise.all([1, 2].map(() => call(`/bank-transactions/${row.id}/post-journal`, "POST", { accountId: accounts[code] }, "accountant")));
      assert.deepEqual(responses.map(r => r.status), [200, 200]);
      const posted = await responses[0].json();
      assert.equal((await responses[1].json()).journalEntryId, posted.journalEntryId);
      journalIds.push(posted.journalEntryId);
      const [saved] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, row.id));
      assert.ok(saved.cashTransactionId);
      cashIds.push(saved.cashTransactionId);
      assert.equal((await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.name, `${prefix}-${type}`))).length, 0);
      const pending = await (await call("/inventory/pending-purchases", "GET", undefined, "warehouse")).json();
      assert.ok(pending.some((item: { id: number; accountCode: string; amount: number }) => item.id === row.id && item.accountCode === code && item.amount === 83.45));
      assert.equal((await call(`/bank-transactions/${row.id}/unlink-cash`, "POST", {})).status, 409);
      const wrong = input(type); wrong.items[0].unitPrice = 83.44;
      assert.equal((await call(`/inventory/pending-purchases/${row.id}/register`, "POST", wrong, "warehouse")).status, 409);
      const wrongType = input(type === "food" ? "supply" : "food");
      assert.equal((await call(`/inventory/pending-purchases/${row.id}/register`, "POST", wrongType)).status, 409);
      assert.equal((await call(`/inventory/pending-purchases/${row.id}/register`, "POST", input(type), "viewer")).status, 403);
      const complete = await Promise.all([1, 2].map(() => call(`/inventory/pending-purchases/${row.id}/register`, "POST", input(type), "warehouse")));
      assert.deepEqual(complete.map(r => r.status), [200, 200]);
      const linked = await complete[0].json();
      assert.equal((await complete[1].json()).inventoryPurchaseId, linked.inventoryPurchaseId);
      purchases.push(linked.inventoryPurchaseId);
      assert.equal(linked.cashTransactionId, saved.cashTransactionId);
      assert.equal(linked.journalEntryId, posted.journalEntryId);
      const [stock] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.name, `${prefix}-${type}`));
      assert.equal(Number(stock.quantity), 1);
      const [purchase] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, linked.inventoryPurchaseId));
      assert.equal(Number(purchase.paymentAmount), 83.45);
      assert.equal(purchase.paymentDate, "2098-06-15");
      assert.equal((await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, row.id))).length, 1);
      const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, posted.journalEntryId));
      assert.equal(lines.length, 2);
      assert.equal(lines.reduce((sum, line) => sum + Number(line.debit), 0), 83.45);
      assert.equal((await db.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.bankTransactionId, row.id))).length, 0);
      const listed = await (await call("/inventory/pending-purchases")).json();
      assert.ok(!listed.some((item: { id: number }) => item.id === row.id));
      const cancelled = await call(`/inventory/purchases/${linked.inventoryPurchaseId}/payment`, "DELETE");
      assert.equal(cancelled.status, 200, await cancelled.text());
      const [released] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, row.id));
      assert.equal(released.journalEntryId, null);
      assert.equal(released.cashTransactionId, null);
      const [journal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, posted.journalEntryId));
      assert.equal(journal.status, "void");
    });
  }

  it("rolls back supplier, items and completion if custodian validation fails", async () => {
    const row = await bank();
    assert.equal((await call(`/bank-transactions/${row.id}/post-journal`, "POST", { accountId: accounts["1500"] })).status, 200);
    const data = { ...input(), supplierName: `${prefix}-rollback`, responsibleEmployeeId: 2147483647 };
    assert.equal((await call(`/inventory/pending-purchases/${row.id}/register`, "POST", data)).status, 400);
    assert.equal((await db.select().from(inventorySuppliersTable).where(eq(inventorySuppliersTable.name, data.supplierName))).length, 0);
    assert.equal((await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.documentName, data.supplierName))).length, 0);
    assert.ok((await (await call("/inventory/pending-purchases")).json()).some((item: { id: number }) => item.id === row.id));
  });

  it("does not post cash or a journal on a closed cash date", async () => {
    const date = "2098-06-16", row = await bank("1500", date);
    await db.insert(cashClosuresTable).values({ date });
    try {
      assert.equal((await call(`/bank-transactions/${row.id}/post-journal`, "POST", { accountId: accounts["1500"] })).status, 400);
      const [saved] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, row.id));
      assert.equal(saved.cashTransactionId, null);
      assert.equal(saved.journalEntryId, null);
    } finally { await db.delete(cashClosuresTable).where(eq(cashClosuresTable.date, date)); }
  });

  it("reclassifies a pending purchase between supply (1510) and food (1500) across bank, cash, and journal", async () => {
    const row = await bank("1510");
    const postRes = await call(`/bank-transactions/${row.id}/post-journal`, "POST", { accountId: accounts["1510"] });
    assert.equal(postRes.status, 200);
    const posted = await postRes.json() as { journalEntryId: number };

    assert.equal((await call(`/inventory/pending-purchases/${row.id}/material-type`, "PATCH", { materialType: "food" }, "viewer")).status, 403);

    const switchRes = await call(`/inventory/pending-purchases/${row.id}/material-type`, "PATCH", { materialType: "food" }, "warehouse");
    assert.equal(switchRes.status, 200, await switchRes.clone().text());
    const switched = await switchRes.json() as { materialType: string; accountCode: string };
    assert.equal(switched.materialType, "food");
    assert.equal(switched.accountCode, "1500");

    const [updatedBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, row.id));
    assert.equal(updatedBank.accountId, accounts["1500"]);
    assert.notEqual(updatedBank.journalEntryId, posted.journalEntryId);

    const [oldJournal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, posted.journalEntryId));
    assert.equal(oldJournal.status, "void");

    const [newJournal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, updatedBank.journalEntryId!));
    assert.equal(newJournal.status, "posted");
    const newLines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, newJournal.id));
    assert.ok(newLines.some((l) => l.accountId === accounts["1500"] && Number(l.debit) === 83.45));

    const [updatedCash] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, updatedBank.cashTransactionId!));
    assert.equal(updatedCash.accountId, accounts["1500"]);
    assert.equal(updatedCash.journalEntryId, updatedBank.journalEntryId);
    assert.equal(updatedCash.category, "Хүнсний бараа материал");

    // Registering as food now succeeds cleanly!
    const registerRes = await call(`/inventory/pending-purchases/${row.id}/register`, "POST", input("food"), "warehouse");
    assert.equal(registerRes.status, 200, await registerRes.clone().text());
    const linked = await registerRes.json() as { inventoryPurchaseId: number };
    purchases.push(linked.inventoryPurchaseId);

    // Editing the paid registered purchase back to supply also syncs bank, cash, and journal!
    const editRes = await call(`/inventory/purchases/${linked.inventoryPurchaseId}`, "PUT", input("supply"), "warehouse");
    assert.equal(editRes.status, 200, await editRes.clone().text());
    const [bankAfterEdit] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, row.id));
    assert.equal(bankAfterEdit.accountId, accounts["1510"]);
    assert.notEqual(bankAfterEdit.journalEntryId, newJournal.id);
    const [voidedSecond] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, newJournal.id));
    assert.equal(voidedSecond.status, "void");
    const [thirdJournal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, bankAfterEdit.journalEntryId!));
    assert.equal(thirdJournal.status, "posted");
    const thirdLines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, thirdJournal.id));
    assert.ok(thirdLines.some((l) => l.accountId === accounts["1510"] && Number(l.debit) === 83.45));
    const [cashAfterEdit] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, bankAfterEdit.cashTransactionId!));
    assert.equal(cashAfterEdit.accountId, accounts["1510"]);
    assert.equal(cashAfterEdit.category, "Хангамжийн материал");
    assert.equal(cashAfterEdit.journalEntryId, bankAfterEdit.journalEntryId);
  });

  it("links one pending bank purchase to multiple existing unpaid purchases without duplicating cash, and supports group cancellation", async () => {
    const row = await bank("1500");
    const postRes = await call(`/bank-transactions/${row.id}/post-journal`, "POST", { accountId: accounts["1500"] });
    assert.equal(postRes.status, 200);
    const posted = await postRes.json() as { journalEntryId: number };
    const [pendingBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, row.id));

    const createUnpaidPurchase = async (materialType: "food" | "supply", totalAmount: number, date: string, tag: string) => {
      const [purchase] = await db.insert(inventoryPurchasesTable).values({
        materialType, totalAmount, paymentDate: null, date, documentName: `${prefix}-${tag}`,
        accountId: accounts[materialType === "food" ? "1500" : "1510"],
      }).returning();
      purchases.push(purchase.id);
      return purchase.id;
    };
    const p1 = await createUnpaidPurchase("food", 50, "2098-06-14", "group-1");
    const p2 = await createUnpaidPurchase("food", 33.45, "2098-06-15", "group-2");
    const wrongSum = await createUnpaidPurchase("food", 10, "2098-06-14", "group-wrong");
    const wrongType = await createUnpaidPurchase("supply", 33.45, "2098-06-15", "group-supply");

    assert.equal((await call(`/inventory/pending-purchases/${row.id}/link-purchases`, "POST", { inventoryPurchaseIds: [p1, p2] }, "viewer")).status, 403);
    assert.equal((await call(`/inventory/pending-purchases/${row.id}/link-purchases`, "POST", { inventoryPurchaseIds: [p1, wrongSum] }, "warehouse")).status, 409);

    const [r1, r2] = await Promise.all([1, 2].map(() =>
      call(`/inventory/pending-purchases/${row.id}/link-purchases`, "POST", { inventoryPurchaseIds: [p1, p2] }, "warehouse"),
    ));
    assert.deepEqual([r1.status, r2.status], [200, 200]);
    const linked = await r1.json() as { inventoryPurchaseIds: number[]; cashTransactionId: number; journalEntryId: number };
    const retried = await r2.json() as { inventoryPurchaseIds: number[]; cashTransactionId: number; journalEntryId: number };
    assert.deepEqual(linked.inventoryPurchaseIds, [p1, p2].sort((a, b) => a - b));
    assert.equal(linked.cashTransactionId, pendingBank.cashTransactionId);
    assert.equal(retried.journalEntryId, linked.journalEntryId);
    assert.notEqual(linked.journalEntryId, posted.journalEntryId);

    // Original 2-line pending journal voided; new 3-line group journal posted; only 1 cash row exists
    const [oldJournal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, posted.journalEntryId));
    assert.equal(oldJournal.status, "void");
    const [groupJournal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, linked.journalEntryId));
    assert.equal(groupJournal.status, "posted");
    assert.equal(groupJournal.sourceType, "inventory_purchase_group");
    const groupLines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, groupJournal.id));
    assert.equal(groupLines.length, 3);
    assert.equal((await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, row.id))).length, 1);

    // Pending list no longer includes this bank transaction
    const listed = await (await call("/inventory/pending-purchases")).json();
    assert.ok(!listed.some((item: { id: number }) => item.id === row.id));

    // Both purchases are marked paid
    const paidRows = await db.select().from(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id, [p1, p2]));
    assert.ok(paidRows.every((p) => p.paymentDate === "2098-06-15"));

    // Cancelling the group via DELETE /bank-transactions/:id/purchase-group works cleanly
    const cancelRes = await call(`/bank-transactions/${row.id}/purchase-group`, "DELETE");
    assert.equal(cancelRes.status, 200, await cancelRes.clone().text());
    const unpaidRows = await db.select().from(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id, [p1, p2]));
    assert.ok(unpaidRows.every((p) => p.paymentDate === null));

    // Pending bank transaction can also link mixed food (1500) + supply (1510) purchases simultaneously
    const mixedRow = await bank("1500");
    const mixedPosted = await (await call(`/bank-transactions/${mixedRow.id}/post-journal`, "POST", { accountId: accounts["1500"] })).json();
    journalIds.push(mixedPosted.journalEntryId);
    const [mixedPendingBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, mixedRow.id));
    cashIds.push(mixedPendingBank.cashTransactionId!);

    const mixedRes = await call(`/inventory/pending-purchases/${mixedRow.id}/link-purchases`, "POST", {
      inventoryPurchaseIds: [p1, wrongType],
    }, "warehouse");
    assert.equal(mixedRes.status, 200, await mixedRes.clone().text());
    const mixedLinked = await mixedRes.json() as { inventoryPurchaseIds: number[]; cashTransactionId: number; journalEntryId: number };
    journalIds.push(mixedLinked.journalEntryId);
    assert.deepEqual(mixedLinked.inventoryPurchaseIds, [p1, wrongType].sort((a, b) => a - b));
    const mixedLines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, mixedLinked.journalEntryId));
    assert.equal(mixedLines.length, 3);
    assert.equal(Number(mixedLines.find((l) => l.accountId === accounts["1500"] && Number(l.debit) > 0)?.debit), 50);
    assert.equal(Number(mixedLines.find((l) => l.accountId === accounts["1510"] && Number(l.debit) > 0)?.debit), 33.45);
    assert.equal(Number(mixedLines.find((l) => Number(l.credit) > 0)?.credit), 83.45);
    const mixedCancelRes = await call(`/bank-transactions/${mixedRow.id}/purchase-group`, "DELETE");
    assert.equal(mixedCancelRes.status, 200, await mixedCancelRes.clone().text());
  });

  it("records supplier receivable (1200) on overpayment, payable (2000) on underpayment, and supports group difference cancellation", async () => {
    const createUnpaid = async (totalAmount: number, supplierName: string) => {
      const [purchase] = await db.insert(inventoryPurchasesTable).values({
        materialType: "food", totalAmount, paymentDate: null, date: "2098-06-14",
        documentName: supplierName, accountId: accounts["1500"],
      }).returning();
      purchases.push(purchase.id);
      return purchase.id;
    };

    // 1. Single purchase overpayment (bank 83.45 > invoice 60.00 -> receivable 23.45)
    const b1 = await bank("1500");
    assert.equal((await call(`/bank-transactions/${b1.id}/post-journal`, "POST", { accountId: accounts["1500"] })).status, 200);
    const overP = await createUnpaid(60, `${prefix}-over-sup`);
    // Rejected without explicit allowDifference confirmation
    assert.equal((await call(`/inventory/pending-purchases/${b1.id}/register`, "POST", { inventoryPurchaseId: overP }, "warehouse")).status, 409);
    const overRes = await call(`/inventory/pending-purchases/${b1.id}/register`, "POST", { inventoryPurchaseId: overP, allowDifference: true }, "warehouse");
    assert.equal(overRes.status, 200, await overRes.clone().text());
    const overLinked = await overRes.json() as { journalEntryId: number };
    journalIds.push(overLinked.journalEntryId);
    const [rec] = await db.select().from(receivablesTable).where(eq(receivablesTable.originJournalEntryId, overLinked.journalEntryId));
    assert.ok(rec);
    assert.equal(Number(rec.openAmount), 23.45);
    assert.ok(rec.supplierId !== null);

    // 2. Single purchase underpayment (bank 83.45 < invoice 100.00 -> payable 16.55)
    const b2 = await bank("1500");
    assert.equal((await call(`/bank-transactions/${b2.id}/post-journal`, "POST", { accountId: accounts["1500"] })).status, 200);
    const underP = await createUnpaid(100, `${prefix}-under-sup`);
    const underRes = await call(`/inventory/pending-purchases/${b2.id}/register`, "POST", { inventoryPurchaseId: underP, allowDifference: true }, "warehouse");
    assert.equal(underRes.status, 200, await underRes.clone().text());
    const underLinked = await underRes.json() as { journalEntryId: number };
    journalIds.push(underLinked.journalEntryId);
    const [pay] = await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, underLinked.journalEntryId));
    assert.ok(pay);
    assert.equal(Number(pay.remainingBalance), 16.55);
    assert.equal(pay.partyType, "supplier");
    assert.ok(pay.partyId > 0);

    // 3. Multi-purchase group with difference: mixed suppliers rejected; same supplier creates receivable and cancels cleanly
    const b3 = await bank("1500");
    assert.equal((await call(`/bank-transactions/${b3.id}/post-journal`, "POST", { accountId: accounts["1500"] })).status, 200);
    const gp1 = await createUnpaid(30, `${prefix}-grp-sup`);
    const gp2 = await createUnpaid(40, `${prefix}-grp-sup`);
    const gpOther = await createUnpaid(40, `${prefix}-other-sup`);
    assert.equal((await call(`/inventory/pending-purchases/${b3.id}/link-purchases`, "POST", { inventoryPurchaseIds: [gp1, gpOther], allowDifference: true }, "warehouse")).status, 409);
    const grpRes = await call(`/inventory/pending-purchases/${b3.id}/link-purchases`, "POST", { inventoryPurchaseIds: [gp1, gp2], allowDifference: true }, "warehouse");
    assert.equal(grpRes.status, 200, await grpRes.clone().text());
    const grpLinked = await grpRes.json() as { journalEntryId: number };
    journalIds.push(grpLinked.journalEntryId);
    const [grpRec] = await db.select().from(receivablesTable).where(eq(receivablesTable.originJournalEntryId, grpLinked.journalEntryId));
    assert.ok(grpRec);
    assert.equal(Number(grpRec.openAmount), 13.45);
    // Group cancellation voids journal and closes/removes the supplier receivable
    const grpCancel = await call(`/bank-transactions/${b3.id}/purchase-group`, "DELETE");
    assert.equal(grpCancel.status, 200, await grpCancel.clone().text());
    const [grpRecAfter] = await db.select().from(receivablesTable).where(eq(receivablesTable.id, grpRec.id));
    assert.ok(!grpRecAfter || Number(grpRecAfter.openAmount) === 0);
  });

  it("reverts a pending bank purchase back to unlinked bank transaction, voids its journal, and deletes its pending cash row", async () => {
    const row = await bank("1510");
    const postRes = await call(`/bank-transactions/${row.id}/post-journal`, "POST", { accountId: accounts["1510"] });
    assert.equal(postRes.status, 200);
    const posted = await postRes.json() as { journalEntryId: number };
    const [pendingBefore] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, row.id));
    assert.ok(pendingBefore.cashTransactionId);

    // Read-only viewer cannot revert
    assert.equal((await call(`/inventory/pending-purchases/${row.id}/revert`, "POST", undefined, "viewer")).status, 403);

    // Warehouse user reverts the pending purchase
    const revertRes = await call(`/inventory/pending-purchases/${row.id}/revert`, "POST", undefined, "warehouse");
    assert.equal(revertRes.status, 200, await revertRes.clone().text());
    const reverted = await revertRes.json() as {
      bankTransactionId: number;
      deletedCashTransactionId: number;
      voidedJournalEntryId: number;
      reversalJournalEntryId: number;
    };
    assert.equal(reverted.bankTransactionId, row.id);
    assert.equal(reverted.deletedCashTransactionId, pendingBefore.cashTransactionId);
    assert.equal(reverted.voidedJournalEntryId, posted.journalEntryId);
    assert.ok(reverted.reversalJournalEntryId > 0);

    // Bank transaction is unlinked again, cash row is deleted, original journal is voided
    const [bankAfter] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, row.id));
    assert.equal(bankAfter.cashTransactionId, null);
    assert.equal(bankAfter.transferredAt, null);
    assert.equal(bankAfter.journalEntryId, null);
    assert.equal((await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, pendingBefore.cashTransactionId!))).length, 0);
    const [oldJournal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, posted.journalEntryId));
    assert.equal(oldJournal.status, "void");

    // It returns to the list as not yet posted, and a second revert returns 409
    const listed = await (await call("/inventory/pending-purchases")).json();
    assert.equal(listed.find((item: { id: number }) => item.id === row.id)?.posted, false);
    assert.equal((await call(`/inventory/pending-purchases/${row.id}/revert`, "POST", undefined, "warehouse")).status, 409);
  });

  it("supports direct bank-to-purchase linking with overpayment receivable (1200) and underpayment payable (2000)", async () => {
    const createUnpaid = async (totalAmount: number, supplierName: string) => {
      const [purchase] = await db.insert(inventoryPurchasesTable).values({
        materialType: "food", totalAmount, paymentDate: null, date: "2098-06-14",
        documentName: supplierName, accountId: accounts["1500"],
      }).returning();
      purchases.push(purchase.id);
      return purchase.id;
    };

    // 1. Direct single link overpayment (bank 83.45 > invoice 50.00 -> receivable 33.45)
    const b1 = await bank("1500");
    const overP = await createUnpaid(50, `${prefix}-direct-over`);
    assert.equal((await call(`/bank-transactions/${b1.id}/link-purchase`, "POST", { inventoryPurchaseId: overP })).status, 409);
    const overRes = await call(`/bank-transactions/${b1.id}/link-purchase`, "POST", { inventoryPurchaseId: overP, allowDifference: true });
    assert.equal(overRes.status, 200, await overRes.clone().text());
    const overLinked = await overRes.json() as { journalEntryId: number; cashTransactionId: number };
    journalIds.push(overLinked.journalEntryId);
    cashIds.push(overLinked.cashTransactionId);
    const [rec] = await db.select().from(receivablesTable).where(eq(receivablesTable.originJournalEntryId, overLinked.journalEntryId));
    assert.ok(rec);
    assert.equal(Number(rec.openAmount), 33.45);
    assert.ok(rec.supplierId !== null);

    // 2. Direct single link underpayment (bank 83.45 < invoice 120.00 -> payable 36.55)
    const b2 = await bank("1500");
    const underP = await createUnpaid(120, `${prefix}-direct-under`);
    const underRes = await call(`/bank-transactions/${b2.id}/link-purchase`, "POST", { inventoryPurchaseId: underP, allowDifference: true });
    assert.equal(underRes.status, 200, await underRes.clone().text());
    const underLinked = await underRes.json() as { journalEntryId: number; cashTransactionId: number };
    journalIds.push(underLinked.journalEntryId);
    cashIds.push(underLinked.cashTransactionId);
    const [pay] = await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, underLinked.journalEntryId));
    assert.ok(pay);
    assert.equal(Number(pay.remainingBalance), 36.55);
    assert.equal(pay.partyType, "supplier");

    // 3. Direct multi-purchase group underpayment (bank 83.45 < 50 + 60 = 110 -> payable 26.55) + group cancel
    const b3 = await bank("1500");
    const gp1 = await createUnpaid(50, `${prefix}-direct-grp`);
    const gp2 = await createUnpaid(60, `${prefix}-direct-grp`);
    const gpOther = await createUnpaid(60, `${prefix}-direct-other`);
    assert.equal((await call(`/bank-transactions/${b3.id}/link-purchases`, "POST", { inventoryPurchaseIds: [gp1, gpOther], allowDifference: true })).status, 409);
    const grpRes = await call(`/bank-transactions/${b3.id}/link-purchases`, "POST", { inventoryPurchaseIds: [gp1, gp2], allowDifference: true });
    assert.equal(grpRes.status, 200, await grpRes.clone().text());
    const grpLinked = await grpRes.json() as { journalEntryId: number; cashTransactionId: number };
    journalIds.push(grpLinked.journalEntryId);
    cashIds.push(grpLinked.cashTransactionId);
    const [grpPay] = await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, grpLinked.journalEntryId));
    assert.ok(grpPay);
    assert.equal(Number(grpPay.remainingBalance), 26.55);
    const cancelRes = await call(`/bank-transactions/${b3.id}/purchase-group`, "DELETE");
    assert.equal(cancelRes.status, 200, await cancelRes.clone().text());
    const [grpPayAfter] = await db.select().from(payablesTable).where(eq(payablesTable.id, grpPay.id));
    assert.ok(!grpPayAfter || Number(grpPayAfter.remainingBalance) === 0);
  });
});
