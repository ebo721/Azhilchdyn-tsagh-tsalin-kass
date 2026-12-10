import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, inArray } from "drizzle-orm";
import {
  cashTransactionsTable,
  bankTransactionsTable,
  db,
  inventoryPurchasesTable,
  chartOfAccountsTable,
  journalEntriesTable,
  journalLinesTable,
  usersTable,
} from "@workspace/db";
import app from "../app";
import { createStaffSession, hrCookie } from "../lib/hr-session";

describe("inventory purchase payment", () => {
  let server: Server;
  let baseUrl: string;
  let adminCookie: string;
  let purchaseId: number;
  let bankTransactionId: number;
  let journalEntryIds: number[] = [];
  let inventoryAccountId: number;

  before(async () => {
    process.env.SESSION_SECRET = "inventory-purchase-payment-test";
    const [admin] = await db.select().from(usersTable).where(eq(usersTable.role, "admin")).limit(1);
    assert.ok(admin, "An admin database user is required for the integration test");
    adminCookie = `${hrCookie.name}=${createStaffSession(admin)}`;
    const [inventoryAccount] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    assert.ok(inventoryAccount);
    inventoryAccountId = inventoryAccount.id;
    const [purchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food",
      documentName: `Payment test ${process.pid}`,
      hasReceipt: true,
      date: "2099-01-10",
      totalAmount: 120_000,
      accountId: inventoryAccountId,
    }).returning({ id: inventoryPurchasesTable.id });
    purchaseId = purchase.id;
    const [bankTransaction] = await db.insert(bankTransactionsTable).values({
      transactionAt: new Date("2099-01-15T09:30:00.000Z"),
      type: "expense",
      amount: 120_000,
      account: "1234567890",
      counterparty: `Payment test ${process.pid}`,
      description: `Payment test ${process.pid} бараа материал`,
      accountId: inventoryAccountId,
      fingerprint: `inventory-payment-bank-${process.pid}`,
    }).returning({ id: bankTransactionsTable.id });
    bankTransactionId = bankTransaction.id;
    server = app.listen(0);
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await db.delete(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "inventory_purchase"),
      eq(cashTransactionsTable.sourceKey, `purchase:${purchaseId}`),
    ));
    if (journalEntryIds.length) {
      const reversalIds = await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(and(
        eq(journalEntriesTable.sourceType, "reversal"),
        inArray(journalEntriesTable.sourceId, journalEntryIds),
      ));
      await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, journalEntryIds));
      if (reversalIds.length) {
        await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, reversalIds.map((row) => row.id)));
      }
    }
    await db.delete(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankTransactionId));
    await db.delete(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, purchaseId));
    server.close();
  });

  it("suggests, links, and releases a bank transaction with the cash expense", async () => {
    const suggestionsResponse = await fetch(`${baseUrl}/api/inventory/purchases/${purchaseId}/payment-bank-suggestions`, {
      headers: { cookie: adminCookie },
    });
    assert.equal(suggestionsResponse.status, 200);
    const suggestions = await suggestionsResponse.json() as Array<{ id: number; score: number }>;
    assert.equal(suggestions[0]?.id, bankTransactionId);
    assert.ok((suggestions[0]?.score ?? 0) > 0);

    const partialResponse = await fetch(`${baseUrl}/api/inventory/purchases/${purchaseId}/payment`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ date: "2099-01-15", amount: 119_999, bankTransactionId }),
    });
    assert.equal(partialResponse.status, 409);
    const [unpaidPurchase] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, purchaseId));
    assert.equal(unpaidPurchase.paymentDate, null);
    assert.equal((await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bankTransactionId))).length, 0);
    const [unclaimedBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankTransactionId));
    assert.equal(unclaimedBank.cashTransactionId, null);

    const confirmResponse = await fetch(`${baseUrl}/api/inventory/purchases/${purchaseId}/payment`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ date: "2099-01-15", amount: 120_000, bankTransactionId }),
    });
    assert.equal(confirmResponse.status, 200);
    const confirmed = await confirmResponse.json() as { paid: boolean; paymentDate: string; paymentAmount: number };
    assert.equal(confirmed.paid, true);
    assert.equal(confirmed.paymentDate, "2099-01-15");
    assert.equal(confirmed.paymentAmount, 120_000);

    const [cashExpense] = await db.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "inventory_purchase"),
      eq(cashTransactionsTable.sourceKey, `purchase:${purchaseId}`),
    ));
    assert.ok(cashExpense);
    assert.equal(cashExpense.date, "2099-01-15");
    assert.equal(cashExpense.category, "Хүнсний бараа материал");
    assert.equal(Number(cashExpense.amount), 120_000);
    assert.equal(cashExpense.bankTransactionId, bankTransactionId);
    assert.ok(cashExpense.bankVerifiedAt);
    assert.ok(cashExpense.journalEntryId);
    journalEntryIds.push(cashExpense.journalEntryId);
    const [journal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, cashExpense.journalEntryId));
    assert.equal(journal?.sourceType, "inventory_purchase");
    assert.equal(journal?.sourceId, purchaseId);
    assert.equal(journal?.status, "posted");
    const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, cashExpense.journalEntryId));
    assert.equal(lines.length, 2);
    const [inventoryAccount] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    const [bankAccount] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1010"));
    assert.equal(lines.find((line) => Number(line.debit) > 0)?.accountId, inventoryAccount?.id);
    assert.equal(lines.find((line) => Number(line.credit) > 0)?.accountId, bankAccount?.id);
    const [linkedBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankTransactionId));
    assert.equal(linkedBank?.cashTransactionId, cashExpense.id);
    assert.ok(linkedBank?.transferredAt);

    const reconfirmResponse = await fetch(`${baseUrl}/api/inventory/purchases/${purchaseId}/payment`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ date: "2099-01-16", amount: 110_000, bankTransactionId }),
    });
    assert.equal(reconfirmResponse.status, 409);

    const cancelResponse = await fetch(`${baseUrl}/api/inventory/purchases/${purchaseId}/payment`, {
      method: "DELETE",
      headers: { cookie: adminCookie },
    });
    assert.equal(cancelResponse.status, 200);
    const cancelled = await cancelResponse.json() as { paid: boolean; paymentDate: null; paymentAmount: null };
    assert.equal(cancelled.paid, false);
    assert.equal(cancelled.paymentDate, null);
    assert.equal(cancelled.paymentAmount, null);

    const [removedCashExpense] = await db.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "inventory_purchase"),
      eq(cashTransactionsTable.sourceKey, `purchase:${purchaseId}`),
    ));
    assert.equal(removedCashExpense, undefined);
    const [reversal] = await db.select().from(journalEntriesTable).where(and(
      eq(journalEntriesTable.sourceType, "reversal"),
      eq(journalEntriesTable.sourceId, cashExpense.journalEntryId),
    ));
    assert.equal(reversal?.status, "posted");
    const [releasedBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankTransactionId));
    assert.equal(releasedBank?.cashTransactionId, null);
    assert.equal(releasedBank?.transferredAt, null);

    const relinkResponse = await fetch(`${baseUrl}/api/inventory/purchases/${purchaseId}/payment`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ date: "2099-01-15", amount: 120_000, bankTransactionId }),
    });
    assert.equal(relinkResponse.status, 200);
    const [relinkedCash] = await db.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "inventory_purchase"),
      eq(cashTransactionsTable.sourceKey, `purchase:${purchaseId}`),
    ));
    assert.ok(relinkedCash?.journalEntryId);
    if (relinkedCash?.journalEntryId) journalEntryIds.push(relinkedCash.journalEntryId);
    const deleteResponse = await fetch(`${baseUrl}/api/inventory/purchases/${purchaseId}`, {
      method: "DELETE",
      headers: { cookie: adminCookie },
    });
    assert.equal(deleteResponse.status, 204);
    const [releasedAfterDelete] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankTransactionId));
    assert.equal(releasedAfterDelete?.cashTransactionId, null);
    assert.equal(releasedAfterDelete?.transferredAt, null);
  });

  it("rejects a bank-linked single-purchase payment that is less than the full purchase total", async () => {
    const [partialPurchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food",
      documentName: `Partial bank payment ${process.pid}`,
      hasReceipt: true,
      date: "2099-01-11",
      totalAmount: 125_000,
      accountId: inventoryAccountId,
    }).returning({ id: inventoryPurchasesTable.id });
    const [partialBank] = await db.insert(bankTransactionsTable).values({
      transactionAt: new Date("2099-01-16T09:30:00.000Z"),
      type: "expense",
      amount: 120_000,
      description: `Partial bank payment ${process.pid}`,
      fingerprint: `inventory-payment-partial-${process.pid}`,
    }).returning({ id: bankTransactionsTable.id });
    try {
      const partialResponse = await fetch(`${baseUrl}/api/inventory/purchases/${partialPurchase.id}/payment`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: adminCookie },
        body: JSON.stringify({ date: "2099-01-16", amount: 120_000, bankTransactionId: partialBank.id }),
      });
      assert.equal(partialResponse.status, 409);
      const [unpaid] = await db.select().from(inventoryPurchasesTable)
        .where(eq(inventoryPurchasesTable.id, partialPurchase.id));
      assert.equal(unpaid.paymentDate, null);
      assert.equal(unpaid.paymentAmount, null);
      const [unclaimed] = await db.select().from(bankTransactionsTable)
        .where(eq(bankTransactionsTable.id, partialBank.id));
      assert.equal(unclaimed.cashTransactionId, null);
      assert.equal(unclaimed.transferredAt, null);
      assert.equal((await db.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "inventory_purchase"),
        eq(cashTransactionsTable.sourceKey, `purchase:${partialPurchase.id}`),
      ))).length, 0);
    } finally {
      const partialCash = await db.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "inventory_purchase"),
        eq(cashTransactionsTable.sourceKey, `purchase:${partialPurchase.id}`),
      ));
      await db.update(bankTransactionsTable).set({ cashTransactionId: null, transferredAt: null, journalEntryId: null })
        .where(eq(bankTransactionsTable.id, partialBank.id));
      if (partialCash.length) await db.delete(cashTransactionsTable)
        .where(inArray(cashTransactionsTable.id, partialCash.map((row) => row.id)));
      const partialEntries = await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(and(
        eq(journalEntriesTable.sourceType, "inventory_purchase"),
        eq(journalEntriesTable.sourceId, partialPurchase.id),
      ));
      if (partialEntries.length) await db.delete(journalEntriesTable)
        .where(inArray(journalEntriesTable.id, partialEntries.map((row) => row.id)));
      await db.delete(bankTransactionsTable).where(eq(bankTransactionsTable.id, partialBank.id));
      await db.delete(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, partialPurchase.id));
    }
  });

  it("allows only one purchase to claim the same bank transaction concurrently", async () => {
    const purchases = await db.insert(inventoryPurchasesTable).values([
      { documentName: `Concurrent payment A ${process.pid}`, hasReceipt: true, date: "2099-02-10", totalAmount: 50_000, accountId: inventoryAccountId },
      { documentName: `Concurrent payment B ${process.pid}`, hasReceipt: true, date: "2099-02-10", totalAmount: 50_000, accountId: inventoryAccountId },
    ]).returning({ id: inventoryPurchasesTable.id });
    const purchaseIds = purchases.map((purchase) => purchase.id);
    const [bank] = await db.insert(bankTransactionsTable).values({
      transactionAt: new Date("2099-02-11T10:00:00.000Z"),
      type: "expense",
      amount: 50_000,
      description: `Concurrent payment ${process.pid}`,
      fingerprint: `inventory-payment-concurrent-${process.pid}`,
    }).returning({ id: bankTransactionsTable.id });
    try {
      const responses = await Promise.all(purchaseIds.map((id) => fetch(`${baseUrl}/api/inventory/purchases/${id}/payment`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: adminCookie },
        body: JSON.stringify({ date: "2099-02-11", amount: 50_000, bankTransactionId: bank.id }),
      })));
      assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
      const linkedCash = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bank.id));
      assert.equal(linkedCash.length, 1);
    } finally {
      await db.update(bankTransactionsTable).set({ cashTransactionId: null, transferredAt: null }).where(eq(bankTransactionsTable.id, bank.id));
      await db.delete(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bank.id));
      await db.delete(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id, purchaseIds));
      await db.delete(bankTransactionsTable).where(eq(bankTransactionsTable.id, bank.id));
    }
  });

  it("lists inventory-classified expenses across previous and later months without a top-ten cutoff", async () => {
    const [supply] = await db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1510"));
    const [other] = await db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1200"));
    assert.ok(supply); assert.ok(other);
    const [purchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", documentName: `All months ${process.pid}`, date: "2098-06-15",
      totalAmount: 120_000, accountId: inventoryAccountId,
    }).returning();
    const positive = Array.from({ length: 13 }, (_, index) => ({
      transactionAt: new Date(index < 6 ? "2098-01-10T09:00:00Z" : "2098-12-10T09:00:00Z"),
      type: "expense", amount: 120_000, description: `Classified material ${index}`,
      accountId: index === 12 ? supply.id : inventoryAccountId,
      fingerprint: `inventory-all-months-${process.pid}-${index}`, account: "test",
    }));
    const base = { ...positive[0], description: "Бараа материал" };
    const banks = await db.insert(bankTransactionsTable).values([
      ...positive,
      { ...base, accountId: null, fingerprint: `inventory-all-months-${process.pid}-unclassified` },
      { ...base, accountId: other.id, fingerprint: `inventory-all-months-${process.pid}-other` },
      { ...base, type: "income", fingerprint: `inventory-all-months-${process.pid}-income` },
      { ...base, transferredAt: new Date(), fingerprint: `inventory-all-months-${process.pid}-used` },
      { ...base, unclearAt: new Date(), fingerprint: `inventory-all-months-${process.pid}-unclear` },
    ]).returning();
    try {
      const res = await fetch(`${baseUrl}/api/inventory/purchases/${purchase.id}/payment-bank-suggestions`, {
        headers: { cookie: adminCookie },
      });
      assert.equal(res.status, 200);
      const suggestions = await res.json() as Array<{ id: number; transactionAt: string }>;
      const ids = new Set(suggestions.map(row => row.id));
      for (const bank of banks.slice(0, positive.length)) {
        assert.ok(ids.has(bank.id), `Missing inventory expense from ${bank.transactionAt.toISOString()}`);
      }
      for (const bank of banks.slice(positive.length)) {
        assert.ok(!ids.has(bank.id), "Only classified, unused, clear inventory expenses are selectable");
      }
    } finally {
      await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, banks.map(bank => bank.id)));
      await db.delete(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, purchase.id));
    }
  });

  it("requires a valid bank selection and leaves historical bankless payments unchanged", async () => {
    const [purchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food",
      documentName: `Cash payment ${process.pid}`,
      hasReceipt: true,
      date: "2099-03-10",
      totalAmount: 25_000,
      accountId: inventoryAccountId,
      paymentDate: "2099-03-10",
      paymentAmount: 25_000,
    }).returning({ id: inventoryPurchasesTable.id });
    const [cashPayment] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food",
      documentName: `Cash rollback ${process.pid}`,
      hasReceipt: true,
      date: "2099-03-11",
      totalAmount: 26_000,
      accountId: inventoryAccountId,
    }).returning({ id: inventoryPurchasesTable.id });
    try {
      for (const bankId of [undefined, null, 0, -1, "invalid"]) {
        const response = await fetch(`${baseUrl}/api/inventory/purchases/${cashPayment.id}/payment`, {
          method: "PUT",
          headers: { "content-type": "application/json", cookie: adminCookie },
          body: JSON.stringify({ date: "2099-03-11", amount: 26_000, bankTransactionId: bankId }),
        });
        assert.equal(response.status, 400);
        assert.match((await response.json() as { error: string }).error, /банкны гүйлгээ/);
      }
      const [unpaid] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, cashPayment.id));
      assert.equal(unpaid?.paymentDate, null);
      assert.equal(unpaid?.paymentAmount, null);
      const [rolledCash] = await db.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "inventory_purchase"),
        eq(cashTransactionsTable.sourceKey, `purchase:${cashPayment.id}`),
      ));
      assert.equal(rolledCash, undefined);
      const listed = await (await fetch(`${baseUrl}/api/inventory/purchases`, { headers: { cookie: adminCookie } })).json() as Array<{ id: number; paid: boolean; paymentDate: string | null; bankConnection: unknown }>;
      const historical = listed.find(row => row.id === purchase.id);
      assert.equal(historical?.paid, true);
      assert.equal(historical?.paymentDate, "2099-03-10");
      assert.equal(historical?.bankConnection, null);
    } finally {
      const sourceEntries = await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(and(
        eq(journalEntriesTable.sourceType, "inventory_purchase"),
        inArray(journalEntriesTable.sourceId, [purchase.id, cashPayment.id]),
      ));
      const reversalEntries = sourceEntries.length
        ? await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(and(
          eq(journalEntriesTable.sourceType, "reversal"),
          inArray(journalEntriesTable.sourceId, sourceEntries.map((row) => row.id)),
        ))
        : [];
      if (sourceEntries.length) await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, sourceEntries.map((row) => row.id)));
      if (reversalEntries.length) await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, reversalEntries.map((row) => row.id)));
      await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.sourceKey, [`purchase:${purchase.id}`, `purchase:${cashPayment.id}`]));
      await db.delete(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id, [purchase.id, cashPayment.id]));
    }
  });

  it("pays a purchase across multiple bank transactions and cancels all linked rows atomically", async () => {
    const [account] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.code, "1500")).limit(1);
    assert.ok(account);
    const [purchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food",
      accountId: account.id,
      documentName: "Multi-Bank Purchase Test",
      hasReceipt: true,
      date: "2099-04-10",
      totalAmount: 100_000,
    }).returning();
    const [bankA, bankB] = await db.insert(bankTransactionsTable).values([
      {
        transactionAt: new Date("2099-04-11T09:00:00Z"),
        type: "expense",
        amount: 40_000,
        accountId: account.id,
        account: "5001",
        description: "Multi bank part 1",
        fingerprint: `multi-bank-1-${Date.now()}`,
      },
      {
        transactionAt: new Date("2099-04-12T10:00:00Z"),
        type: "expense",
        amount: 60_000,
        accountId: account.id,
        account: "5001",
        description: "Multi bank part 2",
        fingerprint: `multi-bank-2-${Date.now()}`,
      },
    ]).returning();
    try {
      const mismatch = await fetch(`${baseUrl}/api/inventory/purchases/${purchase.id}/payment`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: adminCookie },
        body: JSON.stringify({ date: "2099-04-11", amount: 40_000, bankTransactionIds: [bankA.id] }),
      });
      assert.equal(mismatch.status, 409);

      const confirmed = await fetch(`${baseUrl}/api/inventory/purchases/${purchase.id}/payment`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: adminCookie },
        body: JSON.stringify({
          date: "2099-04-12",
          amount: 100_000,
          bankTransactionId: bankA.id,
          bankTransactionIds: [bankA.id, bankB.id],
        }),
      });
      assert.equal(confirmed.status, 200);
      const paidBody = await confirmed.json() as {
        paid: boolean;
        paymentDate: string | null;
        paymentAmount: number | null;
        bankConnection: { id: number } | null;
        bankConnections?: Array<{ id: number; amount: number }>;
      };
      assert.equal(paidBody.paid, true);
      assert.equal(paidBody.paymentDate, "2099-04-12");
      assert.equal(paidBody.paymentAmount, 100_000);
      assert.deepEqual((paidBody.bankConnections ?? []).map((b) => b.id), [bankA.id, bankB.id]);

      const cashRows = await db.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "inventory_purchase"),
        inArray(cashTransactionsTable.sourceKey, [
          `purchase:${purchase.id}:bank:${bankA.id}`,
          `purchase:${purchase.id}:bank:${bankB.id}`,
        ]),
      ));
      assert.equal(cashRows.length, 2);
      assert.equal(cashRows.reduce((s, r) => s + Number(r.amount), 0), 100_000);

      const cancelled = await fetch(`${baseUrl}/api/inventory/purchases/${purchase.id}/payment`, {
        method: "DELETE",
        headers: { cookie: adminCookie },
      });
      assert.equal(cancelled.status, 200);
      const cancelBody = await cancelled.json() as { paid: boolean; bankConnections?: unknown[] };
      assert.equal(cancelBody.paid, false);
      assert.deepEqual(cancelBody.bankConnections, []);

      const banksAfter = await db.select().from(bankTransactionsTable)
        .where(inArray(bankTransactionsTable.id, [bankA.id, bankB.id]));
      for (const b of banksAfter) {
        assert.equal(b.cashTransactionId, null);
        assert.equal(b.journalEntryId, null);
        assert.equal(b.transferredAt, null);
      }
    } finally {
      const sourceEntries = await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(and(
        eq(journalEntriesTable.sourceType, "inventory_purchase"),
        eq(journalEntriesTable.sourceId, purchase.id),
      ));
      const reversalEntries = sourceEntries.length
        ? await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(and(
          eq(journalEntriesTable.sourceType, "reversal"),
          inArray(journalEntriesTable.sourceId, sourceEntries.map((row) => row.id)),
        ))
        : [];
      await db.update(bankTransactionsTable)
        .set({ cashTransactionId: null, transferredAt: null, journalEntryId: null })
        .where(inArray(bankTransactionsTable.id, [bankA.id, bankB.id]));
      await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.sourceKey, [
        `purchase:${purchase.id}`,
        `purchase:${purchase.id}:bank:${bankA.id}`,
        `purchase:${purchase.id}:bank:${bankB.id}`,
      ]));
      if (reversalEntries.length) await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, reversalEntries.map((row) => row.id)));
      if (sourceEntries.length) await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, sourceEntries.map((row) => row.id)));
      await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, [bankA.id, bankB.id]));
      await db.delete(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, purchase.id));
    }
  });

  it("subtracts discountAmount from purchase total on create and update, and rejects invalid discounts", async () => {
    let createdId: number | null = null;
    try {
      const invalidRes = await fetch(`${baseUrl}/api/inventory/purchases`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: adminCookie },
        body: JSON.stringify({
          materialType: "food",
          supplierName: "Discount Test Supplier",
          hasReceipt: true,
          date: "2099-05-10",
          discountAmount: 50_000,
          items: [{ name: `Discount Item ${Date.now()}`, category: "Хүнс", unit: "ширхэг", quantity: 2, unitPrice: 25_000 }],
        }),
      });
      assert.equal(invalidRes.status, 400);

      const itemName = `Discount Item ${Date.now()}`;
      const createRes = await fetch(`${baseUrl}/api/inventory/purchases`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: adminCookie },
        body: JSON.stringify({
          materialType: "food",
          supplierName: "Discount Test Supplier",
          hasReceipt: true,
          date: "2099-05-10",
          discountAmount: 7_500,
          items: [{ name: itemName, category: "Хүнс", unit: "ширхэг", quantity: 2, unitPrice: 25_000 }],
        }),
      });
      assert.equal(createRes.status, 201);
      const created = await createRes.json() as { id: number; discountAmount: number; totalAmount: number };
      createdId = created.id;
      assert.equal(created.discountAmount, 7_500);
      assert.equal(created.totalAmount, 42_500);

      const updateRes = await fetch(`${baseUrl}/api/inventory/purchases/${created.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: adminCookie },
        body: JSON.stringify({
          materialType: "food",
          supplierName: "Discount Test Supplier",
          hasReceipt: true,
          date: "2099-05-10",
          discountAmount: 10_000,
          items: [{ name: itemName, category: "Хүнс", unit: "ширхэг", quantity: 2, unitPrice: 25_000 }],
        }),
      });
      assert.equal(updateRes.status, 200);
      const updated = await updateRes.json() as { discountAmount: number; totalAmount: number };
      assert.equal(updated.discountAmount, 10_000);
      assert.equal(updated.totalAmount, 40_000);
    } finally {
      if (createdId !== null) {
        await fetch(`${baseUrl}/api/inventory/purchases/${createdId}`, {
          method: "DELETE",
          headers: { cookie: adminCookie },
        });
      }
    }
  });
});