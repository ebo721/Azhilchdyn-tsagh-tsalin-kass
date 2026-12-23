import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { and, eq, inArray } from "drizzle-orm";
import {
  bankTransactionsTable, cashClosuresTable, cashTransactionsTable, chartOfAccountsTable, db,
  fixedAssetsTable, inventoryPurchasePaymentGroupMembersTable, inventoryPurchasePaymentGroupsTable,
  inventoryItemsTable, inventoryPurchaseItemsTable, inventoryPurchasesTable,
  inventorySuppliersTable, journalEntriesTable, journalLinesTable,
  operatingExpensesTable, usersTable,
} from "@workspace/db";
import app from "../app";
import { createStaffSession, hrCookie } from "../lib/hr-session";
import { lockCashDate } from "../lib/cash-date-lock.js";

describe("bank document linking", () => {
  let server: Server;
  let baseUrl: string;
  let cookie: string;
  const bankIds: number[] = [];
  const cashIds: number[] = [];
  const purchaseIds: number[] = [];
  const inventoryItemIds: number[] = [];
  const supplierIds: number[] = [];
  const expenseIds: number[] = [];
  const fixedAssetIds: number[] = [];
  const journalIds: number[] = [];
  const paymentGroupIds: number[] = [];
  const closureIds: number[] = [];
  const userIds: number[] = [];
  let accountId: number;

  before(async () => {
    process.env.SESSION_SECRET = "bank-document-linking-test";
    const suffix = `link-${process.pid}-${Date.now()}`;
    const [user] = await db.insert(usersTable).values({
      username: suffix, normalizedUsername: suffix,
      role: "admin", passwordHash: "test",
    }).returning();
    userIds.push(user.id);
    cookie = `${hrCookie.name}=${createStaffSession(user)}`;
    const [account] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(and(eq(chartOfAccountsTable.type, "expense"), eq(chartOfAccountsTable.isActive, true))).limit(1);
    assert.ok(account);
    accountId = account.id;
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (bankIds.length) await db.update(bankTransactionsTable).set({ cashTransactionId: null, transferredAt: null }).where(inArray(bankTransactionsTable.id, bankIds));
    if (paymentGroupIds.length) {
      await db.delete(inventoryPurchasePaymentGroupMembersTable).where(inArray(inventoryPurchasePaymentGroupMembersTable.groupId, paymentGroupIds));
      await db.delete(inventoryPurchasePaymentGroupsTable).where(inArray(inventoryPurchasePaymentGroupsTable.id, paymentGroupIds));
    }
    if (closureIds.length) await db.delete(cashClosuresTable).where(inArray(cashClosuresTable.id, closureIds));
    if (expenseIds.length) await db.update(operatingExpensesTable).set({ bankTransactionId: null, cashTransactionId: null }).where(inArray(operatingExpensesTable.id, expenseIds));
    if (cashIds.length) await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.id, cashIds));
    if (journalIds.length) {
      const reversals = await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(and(
        eq(journalEntriesTable.sourceType, "reversal"),
        inArray(journalEntriesTable.sourceId, journalIds),
      ));
      if (reversals.length) await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, reversals.map((row) => row.id)));
      await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, journalIds));
    }
    if (expenseIds.length) await db.delete(operatingExpensesTable).where(inArray(operatingExpensesTable.id, expenseIds));
    if (purchaseIds.length) await db.delete(inventoryPurchaseItemsTable).where(inArray(inventoryPurchaseItemsTable.purchaseId, purchaseIds));
    if (inventoryItemIds.length) await db.delete(inventoryItemsTable).where(inArray(inventoryItemsTable.id, inventoryItemIds));
    if (purchaseIds.length) await db.delete(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id, purchaseIds));
    if (fixedAssetIds.length) await db.delete(fixedAssetsTable).where(inArray(fixedAssetsTable.id, fixedAssetIds));
    if (bankIds.length) await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, bankIds));
    if (supplierIds.length) await db.delete(inventorySuppliersTable).where(inArray(inventorySuppliersTable.id, supplierIds));
    if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  });

  async function bank(date: string, amount: number, label: string) {
    const [row] = await db.insert(bankTransactionsTable).values({
      transactionAt: new Date(`${date}T10:00:00Z`), type: "expense", amount,
      description: label, counterparty: label, fingerprint: `link-${label}-${Date.now()}-${Math.random()}`,
    }).returning();
    bankIds.push(row.id);
    return row.id;
  }

  it("relinks income using the assigned bank GL without changing cash date or income month", async () => {
    const [revenue] = await db.select().from(chartOfAccountsTable)
      .where(and(eq(chartOfAccountsTable.code, "4000"), eq(chartOfAccountsTable.isActive, true))).limit(1);
    assert.ok(revenue);
    const bankId = await bank("2099-08-05", 63_000, "income-relink-bank-gl");
    await db.update(bankTransactionsTable).set({ type: "income", accountId: revenue.id })
      .where(eq(bankTransactionsTable.id, bankId));
    const [cash] = await db.insert(cashTransactionsTable).values({
      type: "income", category: "Борлуулалтын орлого", description: "Income relink",
      amount: 63_000, date: "2099-08-05", incomeMonth: "2099-07",
    }).returning();
    cashIds.push(cash.id);
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-cash`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ cashTransactionId: cash.id }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const [linked] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, cash.id));
    assert.equal(linked.date, "2099-08-05");
    assert.equal(linked.incomeMonth, "2099-07");
    assert.equal(linked.bankTransactionId, bankId);
    assert.ok(linked.bankVerifiedAt);
    assert.equal(linked.accountId, revenue.id);
    assert.ok(linked.journalEntryId);
    journalIds.push(linked.journalEntryId!);
    const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, linked.journalEntryId!));
    assert.equal(lines.find(l => Number(l.credit) > 0)?.accountId, revenue.id);
  });

  it("posts a journal when linking a legacy cash row that has no journal", async () => {
    const bankId = await bank("2099-08-05", 63_000, "legacy-cash-without-journal");
    const [cash] = await db.insert(cashTransactionsTable).values({
      type: "expense",
      category: "Legacy expense",
      description: "Legacy cash without journal",
      amount: 63_000,
      date: "2099-08-05",
      accountId,
    }).returning();
    cashIds.push(cash.id);
    assert.equal(cash.journalEntryId, null);

    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-cash`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ cashTransactionId: cash.id }),
    });
    assert.equal(response.status, 200);

    const [operatingExpense] = await db.select().from(operatingExpensesTable)
      .where(eq(operatingExpensesTable.cashTransactionId, cash.id));
    assert.ok(operatingExpense);
    expenseIds.push(operatingExpense.id);
    const [linkedCash] = await db.select().from(cashTransactionsTable)
      .where(eq(cashTransactionsTable.id, cash.id));
    assert.ok(linkedCash.journalEntryId);
    journalIds.push(linkedCash.journalEntryId);
    const lines = await db.select().from(journalLinesTable)
      .where(eq(journalLinesTable.journalEntryId, linkedCash.journalEntryId));
    assert.equal(lines.reduce((sum, line) => sum + Number(line.debit), 0), 63_000);
    assert.equal(lines.reduce((sum, line) => sum + Number(line.credit), 0), 63_000);
  });

  it("replaces an existing fixed asset cash journal with one credited to bank", async () => {
    const createResponse = await fetch(`${baseUrl}/api/fixed-assets`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Existing bank-paid asset",
        unitPrice: 150_000,
        quantity: 2,
        date: "2099-08-06",
        purchased: true,
      }),
    });
    assert.equal(createResponse.status, 201);
    const asset = await createResponse.json() as { id: number };
    fixedAssetIds.push(asset.id);
    const [cashBefore] = await db.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
      eq(cashTransactionsTable.sourceKey, `fixed-asset:${asset.id}`),
    ));
    assert.ok(cashBefore?.journalEntryId);
    cashIds.push(cashBefore.id);
    journalIds.push(cashBefore.journalEntryId);
    const bankId = await bank("2099-08-06", 300_000, "existing-fixed-asset");

    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-fixed-asset`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ fixedAssetId: asset.id }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { cashTransactionId: number; journalEntryId: number };
    assert.equal(result.cashTransactionId, cashBefore.id);
    assert.notEqual(result.journalEntryId, cashBefore.journalEntryId);
    journalIds.push(result.journalEntryId);

    const [oldJournal] = await db.select().from(journalEntriesTable)
      .where(eq(journalEntriesTable.id, cashBefore.journalEntryId));
    assert.equal(oldJournal.status, "void");
    const lines = await db.select({
      code: chartOfAccountsTable.code,
      debit: journalLinesTable.debit,
      credit: journalLinesTable.credit,
    }).from(journalLinesTable)
      .innerJoin(chartOfAccountsTable, eq(chartOfAccountsTable.id, journalLinesTable.accountId))
      .where(eq(journalLinesTable.journalEntryId, result.journalEntryId));
    assert.equal(Number(lines.find((line) => line.code === "1800")?.debit), 300_000);
    assert.equal(Number(lines.find((line) => line.code === "1010")?.credit), 300_000);
    const [linkedCash] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, cashBefore.id));
    assert.equal(linkedCash.bankTransactionId, bankId);
    assert.equal(linkedCash.journalEntryId, result.journalEntryId);
    const [linkedBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(linkedBank.cashTransactionId, cashBefore.id);
    assert.equal(linkedBank.journalEntryId,result.journalEntryId);

    const protectedDelete = await fetch(`${baseUrl}/api/journal/entries/${result.journalEntryId}`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(protectedDelete.status, 409);
    const protectedVoid = await fetch(`${baseUrl}/api/journal/entries/${result.journalEntryId}/void`, {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}",
    });
    assert.equal(protectedVoid.status, 409);

    const update = await fetch(`${baseUrl}/api/fixed-assets/${asset.id}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Changed linked asset",
        unitPrice: 100_000,
        quantity: 3,
        date: "2099-08-06",
        purchased: true,
      }),
    });
    assert.equal(update.status, 200);
    const updatedAsset = await update.json() as { bankTransactionId: number | null; totalAmount: number };
    assert.equal(updatedAsset.bankTransactionId, bankId);
    assert.equal(updatedAsset.totalAmount, 300_000);
    const [cashAfterUpdate] = await db.select().from(cashTransactionsTable)
      .where(eq(cashTransactionsTable.id, cashBefore.id));
    assert.equal(cashAfterUpdate.description, "Changed linked asset (3 ширхэг)");
    assert.equal(cashAfterUpdate.bankTransactionId, bankId);
    const [bankAfterEdit] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id,bankId));
    assert.equal(bankAfterEdit.journalEntryId,cashAfterUpdate.journalEntryId);
    assert.notEqual(cashAfterUpdate.journalEntryId, result.journalEntryId);
    assert.ok(cashAfterUpdate.journalEntryId);
    journalIds.push(cashAfterUpdate.journalEntryId);
    const [replacedBankJournal] = await db.select().from(journalEntriesTable)
      .where(eq(journalEntriesTable.id, result.journalEntryId));
    assert.equal(replacedBankJournal.status, "void");
    const [bankJournalReversal] = await db.select().from(journalEntriesTable).where(and(
      eq(journalEntriesTable.sourceType, "reversal"),
      eq(journalEntriesTable.sourceId, result.journalEntryId),
    ));
    assert.ok(bankJournalReversal);
    journalIds.push(bankJournalReversal.id);
    const protectedReversalDelete = await fetch(`${baseUrl}/api/journal/entries/${bankJournalReversal.id}`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(protectedReversalDelete.status, 409);
    const protectedReversalVoid = await fetch(`${baseUrl}/api/journal/entries/${bankJournalReversal.id}/void`, {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}",
    });
    assert.equal(protectedReversalVoid.status, 409);
    const updatedLines = await db.select({
      code: chartOfAccountsTable.code,
      debit: journalLinesTable.debit,
      credit: journalLinesTable.credit,
    }).from(journalLinesTable)
      .innerJoin(chartOfAccountsTable, eq(chartOfAccountsTable.id, journalLinesTable.accountId))
      .where(eq(journalLinesTable.journalEntryId, cashAfterUpdate.journalEntryId));
    assert.equal(Number(updatedLines.find((line) => line.code === "1800")?.debit), 300_000);
    assert.equal(Number(updatedLines.find((line) => line.code === "1010")?.credit), 300_000);

    const mismatchedUpdate = await fetch(`${baseUrl}/api/fixed-assets/${asset.id}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Mismatched linked asset",
        unitPrice: 149_000,
        quantity: 2,
        date: "2099-08-06",
        purchased: true,
      }),
    });
    assert.equal(mismatchedUpdate.status, 409);
    const deletion = await fetch(`${baseUrl}/api/fixed-assets/${asset.id}`, {
      method: "DELETE",
      headers: { cookie },
    });
    assert.equal(deletion.status, 409);
    const [stillPosted] = await db.select().from(journalEntriesTable)
      .where(eq(journalEntriesTable.id, cashAfterUpdate.journalEntryId));
    assert.equal(stillPosted.status, "posted");
  });

  it("suggests only eligible bank expenses matching a fixed asset draft", async () => {
    const date = "2099-08-30";
    const bestId = await bank(date, 25_000, "Тоног төхөөрөмж");
    const weakerId = await bank(date, 25_000, "Өөр гүйлгээ");
    const wrongDateId = await bank("2099-08-31", 25_000, "Тоног төхөөрөмж");
    const wrongAmountId = await bank(date, 25_001, "Тоног төхөөрөмж");
    const resolvedId = await bank(date, 25_000, "Тоног төхөөрөмж");
    await db.update(bankTransactionsTable).set({ transferredAt: new Date() }).where(eq(bankTransactionsTable.id, resolvedId));
    const inventoryId = await bank(date, 25_000, "Тоног төхөөрөмж");
    const [inventoryAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    assert.ok(inventoryAccount);
    await db.update(bankTransactionsTable).set({ accountId: inventoryAccount.id }).where(eq(bankTransactionsTable.id, inventoryId));

    const response = await fetch(`${baseUrl}/api/fixed-assets/bank-suggestions?date=${date}&amount=25000&description=${encodeURIComponent("Тоног төхөөрөмж")}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 200);
    const suggestions = await response.json() as Array<{ id: number; score: number }>;
    assert.equal(suggestions[0].id, bestId);
    assert.ok(suggestions.some((row) => row.id === weakerId));
    assert.ok(suggestions[0].score > suggestions.find((row) => row.id === weakerId)!.score);
    for (const id of [wrongDateId, wrongAmountId, resolvedId, inventoryId]) {
      assert.ok(!suggestions.some((row) => row.id === id));
    }
    const [closure] = await db.insert(cashClosuresTable).values({ date }).returning({ id: cashClosuresTable.id });
    closureIds.push(closure.id);
    const closedDay = await fetch(`${baseUrl}/api/fixed-assets/bank-suggestions?date=${date}&amount=25000&description=${encodeURIComponent("Тоног төхөөрөмж")}`, {
      headers: { cookie },
    });
    assert.equal(closedDay.status, 200);
    assert.deepEqual(await closedDay.json(), []);
    const blocked = await fetch(`${baseUrl}/api/bank-transactions/${bestId}/link-fixed-asset`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Closed asset", date, quantity: 1, unitPrice: 25_000 }),
    });
    assert.equal(blocked.status, 409);
  });

  it("does not link a fixed asset while its cash day is being closed", async () => {
    const date = "2099-09-03";
    const bankId = await bank(date, 4_000, "Closing date asset");
    let release!: () => void;
    let acquired!: () => void;
    const waitToRelease = new Promise<void>((resolve) => { release = resolve; });
    const lockAcquired = new Promise<void>((resolve) => { acquired = resolve; });
    const closing = db.transaction(async (tx) => {
      await lockCashDate(tx, date);
      acquired();
      await waitToRelease;
      const [closure] = await tx.insert(cashClosuresTable).values({ date }).returning({ id: cashClosuresTable.id });
      closureIds.push(closure.id);
    });
    await lockAcquired;
    const link = fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-fixed-asset`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Closing date asset", date, quantity: 1, unitPrice: 4_000 }),
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
    } finally {
      release();
    }
    await closing;
    const response = await link;
    assert.equal(response.status, 409);
    const [unclaimed] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(unclaimed.cashTransactionId, null);
  });

  it("edits an existing fixed asset and links a suggested bank in one transaction", async () => {
    const create = await fetch(`${baseUrl}/api/fixed-assets`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Original asset", unitPrice: 2_000, quantity: 1, date: "2099-09-01", purchased: true }),
    });
    assert.equal(create.status, 201);
    const { id: assetId } = await create.json() as { id: number };
    fixedAssetIds.push(assetId);
    const [oldCash] = await db.select().from(cashTransactionsTable)
      .where(and(eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"), eq(cashTransactionsTable.sourceKey, `fixed-asset:${assetId}`)));
    assert.ok(oldCash?.journalEntryId);
    cashIds.push(oldCash.id);
    journalIds.push(oldCash.journalEntryId);
    const bankId = await bank("2099-09-02", 3_000, "Updated asset");
    const link = (unitPrice: number) => fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-fixed-asset`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        fixedAssetId: assetId,
        assetUpdate: { name: "Updated asset", unitPrice, quantity: 1, date: "2099-09-02" },
      }),
    });
    const mismatch = await link(2_500);
    assert.equal(mismatch.status, 409);
    const [unchanged] = await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.id, assetId));
    assert.equal(unchanged.name, "Original asset");
    assert.equal(unchanged.date, "2099-09-01");
    const [unclaimed] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(unclaimed.cashTransactionId, null);
    const mixed = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-fixed-asset`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        fixedAssetId: assetId,
        assetUpdate: { name: "Invalid update", date: "2099-09-02", unitPrice: -1, quantity: 1 },
        name: "Must not be created", date: "2099-09-02", unitPrice: 3_000, quantity: 1,
      }),
    });
    assert.equal(mixed.status, 400);
    assert.deepEqual(await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.name, "Must not be created")), []);

    const response = await link(3_000);
    assert.equal(response.status, 200);
    const result = await response.json() as { cashTransactionId: number; journalEntryId: number };
    journalIds.push(result.journalEntryId);
    assert.equal(result.cashTransactionId, oldCash.id);
    const [asset] = await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.id, assetId));
    assert.equal(asset.name, "Updated asset");
    assert.equal(asset.date, "2099-09-02");
    assert.equal(asset.purchased, true);
    const [cash] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, oldCash.id));
    assert.equal(cash.bankTransactionId, bankId);
    assert.equal(cash.journalEntryId, result.journalEntryId);
    assert.equal(cash.description, "Updated asset (1 ширхэг)");
    const [oldJournal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, oldCash.journalEntryId));
    assert.equal(oldJournal.status, "void");
    const lines = await db.select({
      code: chartOfAccountsTable.code, debit: journalLinesTable.debit, credit: journalLinesTable.credit,
    }).from(journalLinesTable)
      .innerJoin(chartOfAccountsTable, eq(chartOfAccountsTable.id, journalLinesTable.accountId))
      .where(eq(journalLinesTable.journalEntryId, result.journalEntryId));
    assert.equal(Number(lines.find((line) => line.code === "1800")?.debit), 3_000);
    assert.equal(Number(lines.find((line) => line.code === "1010")?.credit), 3_000);
  });

  it("creates a new fixed asset from a bank transaction without a duplicate cash journal", async () => {
    const bankId = await bank("2099-08-07", 360_000, "new-fixed-asset");
    const details = { category: "Тоног төхөөрөмж", commissionedAt: "2099-08-07", location: "Оффис",
      depreciationEnabled: true, usefulLifeMonths: 60, depreciationStartMonth: "2099-09", salvageValue: 60_000 };
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-fixed-asset`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        name: "New bank-paid asset",
        details,
        unitPrice: 120_000,
        quantity: 3,
        date: "2099-08-07",
      }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { fixedAssetId: number; cashTransactionId: number; journalEntryId: number };
    fixedAssetIds.push(result.fixedAssetId);
    cashIds.push(result.cashTransactionId);
    journalIds.push(result.journalEntryId);
    const [asset] = await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.id, result.fixedAssetId));
    assert.equal(asset.purchased, true);
    assert.deepEqual(asset.details, { ...details, responsibleName: null });
    const entries = await db.select().from(journalEntriesTable).where(and(
      eq(journalEntriesTable.sourceType, "fixed_asset"),
      eq(journalEntriesTable.sourceId, result.fixedAssetId),
    ));
    assert.equal(entries.length, 1);
    assert.equal(entries[0].id, result.journalEntryId);
    const lines = await db.select({ code: chartOfAccountsTable.code, debit: journalLinesTable.debit, credit: journalLinesTable.credit })
      .from(journalLinesTable).innerJoin(chartOfAccountsTable, eq(chartOfAccountsTable.id, journalLinesTable.accountId))
      .where(eq(journalLinesTable.journalEntryId, result.journalEntryId));
    assert.equal(Number(lines.find(line => line.code === "1800")?.debit), 360_000);
    assert.equal(Number(lines.find(line => line.code === "1010")?.credit), 360_000);
    assert.equal(lines.some(line => line.code === "1000"), false);
    const read = async () => {
      const response = await fetch(`${baseUrl}/api/fixed-assets`, { headers: { cookie } });
      assert.equal(response.status, 200);
      return (await response.json() as Array<{ id: number; assetCode: string; monthlyDepreciation: number; bookValue: number; details: typeof details }>).find(item => item.id === asset.id)!;
    };
    const displayed = await read();
    assert.equal(displayed.assetCode, `FA-${String(asset.id).padStart(6, "0")}`);
    assert.equal(displayed.monthlyDepreciation, 5000);
    assert.equal(displayed.bookValue, 360000);
    const legacyEdit = await fetch(`${baseUrl}/api/fixed-assets/${asset.id}`, {
      method: "PUT", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: asset.name, unitPrice: asset.unitPrice, quantity: asset.quantity, date: asset.date, purchased: true }),
    });
    assert.equal(legacyEdit.status, 200);
    assert.deepEqual((await read()).details, asset.details);
    const metadataEdit = await fetch(`${baseUrl}/api/fixed-assets/${asset.id}`, {
      method: "PUT", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: asset.name, unitPrice: asset.unitPrice, quantity: asset.quantity, date: asset.date, purchased: true, details: { location: "Шинэ байршил" } }),
    });
    assert.equal(metadataEdit.status, 200);
    assert.equal((await read()).details.location, "Шинэ байршил");
    assert.equal((await read()).details.usefulLifeMonths, 60);
    const disable = await fetch(`${baseUrl}/api/fixed-assets/${asset.id}`, {
      method: "PUT", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: asset.name, unitPrice: asset.unitPrice, quantity: asset.quantity, date: asset.date, purchased: true, details: { depreciationEnabled: false } }),
    });
    assert.equal(disable.status, 200);
    assert.equal((await read()).details.depreciationEnabled, false);
    assert.equal((await read()).details.usefulLifeMonths, null);
    assert.equal((await read()).monthlyDepreciation, null);
    const replay = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-fixed-asset`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: asset.name, unitPrice: asset.unitPrice, quantity: asset.quantity, date: asset.date, details }),
    });
    assert.equal(replay.status, 409);
    const afterEntries = await db.select().from(journalEntriesTable).where(and(
      eq(journalEntriesTable.sourceType, "fixed_asset"), eq(journalEntriesTable.sourceId, asset.id),
    ));
    assert.equal(afterEntries.length, 1, "metadata edits and replay must not add purchase journals");

    const mismatchBankId = await bank("2099-08-08", 50_000, "mismatched-fixed-asset");
    const mismatch = await fetch(`${baseUrl}/api/bank-transactions/${mismatchBankId}/link-fixed-asset`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Mismatch", unitPrice: 49_999, quantity: 1, date: "2099-08-08" }),
    });
    assert.equal(mismatch.status, 400);
    const [unclaimed] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, mismatchBankId));
    assert.equal(unclaimed.cashTransactionId, null);
  });

  it("rejects invalid depreciation settings before creating a bank-funded asset or journal", async () => {
    const date = "2099-08-28";
    const bankId = await bank(date, 100_000, "invalid-asset-metadata");
    const details = { category: "Тоног төхөөрөмж", commissionedAt: date, depreciationEnabled: true,
      usefulLifeMonths: 12, depreciationStartMonth: "2099-09", salvageValue: 0 };
    for (const changed of [{ usefulLifeMonths: null }, { depreciationStartMonth: "2099-07" },
      { salvageValue: 100_000 }, { commissionedAt: "2099-02-30" }, { responsibleEmployeeId: 2147483647 }, { category: "" }]) {
      const name = `Invalid bank asset ${randomUUID()}`;
      const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-fixed-asset`, {
        method: "POST", headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ name, date, unitPrice: 100_000, quantity: 1, details: { ...details, ...changed } }),
      });
      assert.equal(response.status, 400, await response.text());
      assert.deepEqual(await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.name, name)), []);
      const [unchanged] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
      assert.equal(unchanged.cashTransactionId, null);
      assert.equal(unchanged.transferredAt, null);
    }
  });

  it("rejects a bank-funded fixed asset with a fractional-cent unit price atomically", async () => {
    const date = "2099-08-21";
    const name = `Fractional-cent bank asset ${randomUUID()}`;
    const bankId = await bank(date, 1, "fractional-cent-fixed-asset");
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-fixed-asset`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name, unitPrice: 0.333, quantity: 3, date }),
    });
    const assets = await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.name, name));
    fixedAssetIds.push(...assets.map((asset) => asset.id));
    const cashByBank = await db.select().from(cashTransactionsTable)
      .where(eq(cashTransactionsTable.bankTransactionId, bankId));
    const assetCash = assets.length
      ? await db.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
        inArray(cashTransactionsTable.sourceKey, assets.map((asset) => `fixed-asset:${asset.id}`)),
      ))
      : [];
    const cashRows = [...new Map([...cashByBank, ...assetCash].map((cash) => [cash.id, cash])).values()];
    cashIds.push(...cashRows.map((cash) => cash.id));
    const assetJournals = assets.length
      ? await db.select().from(journalEntriesTable).where(and(
        eq(journalEntriesTable.sourceType, "fixed_asset"),
        inArray(journalEntriesTable.sourceId, assets.map((asset) => asset.id)),
      ))
      : [];
    const descriptionJournals = await db.select().from(journalEntriesTable)
      .where(eq(journalEntriesTable.description, `${name} (3 ширхэг)`));
    const [savedBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    if (savedBank.journalEntryId) journalIds.push(savedBank.journalEntryId);
    journalIds.push(...assetJournals.map((entry) => entry.id), ...descriptionJournals.map((entry) => entry.id));
    journalIds.push(...cashRows.flatMap((cash) => cash.journalEntryId ? [cash.journalEntryId] : []));

    assert.equal(response.status, 400);
    assert.equal(assets.length, 0);
    assert.equal(cashRows.length, 0);
    assert.equal(assetJournals.length, 0);
    assert.equal(descriptionJournals.length, 0);
    assert.equal(savedBank.cashTransactionId, null);
    assert.equal(savedBank.transferredAt, null);
    assert.equal(savedBank.journalEntryId, null);
  });

  it("requires a fixed-asset document for GL 1800 bank expenses across documentless flows", async () => {
    const [fixedAssetAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1800"));
    assert.ok(fixedAssetAccount);
    const date = "2099-08-20";
    const amount = 12_000;
    const bankRows = await Promise.all([
      bank(date, amount, "fixed-asset-document-required-journal"),
      bank(date, amount, "fixed-asset-document-required-transfer"),
      bank(date, amount, "fixed-asset-document-required-cash"),
      bank(date, amount, "fixed-asset-document-required-expense"),
      bank(date, amount, "fixed-asset-document-required-purchase"),
      bank(date, amount, "fixed-asset-document-required-purchases"),
    ]);
    await db.update(bankTransactionsTable).set({ accountId: fixedAssetAccount.id })
      .where(inArray(bankTransactionsTable.id, bankRows));

    const [purchaseAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    assert.ok(purchaseAccount);
    const [purchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: purchaseAccount.id, documentName: "Documentless protection purchase",
      date, totalAmount: amount,
    }).returning();
    purchaseIds.push(purchase.id);
    const [firstGroupedPurchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: purchaseAccount.id, documentName: "Documentless protection group A",
      date, totalAmount: amount / 2,
    }).returning();
    const [secondGroupedPurchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: purchaseAccount.id, documentName: "Documentless protection group B",
      date, totalAmount: amount / 2,
    }).returning();
    purchaseIds.push(firstGroupedPurchase.id, secondGroupedPurchase.id);
    const [manualCash] = await db.insert(cashTransactionsTable).values({
      type: "expense", category: "Miscellaneous", description: "Manual cash for fixed-asset protection",
      amount, date, accountId,
    }).returning();
    cashIds.push(manualCash.id);

    const headers = { cookie, "content-type": "application/json" };
    const responses = await Promise.all([
      fetch(`${baseUrl}/api/bank-transactions/${bankRows[0]}/post-journal`, {
        method: "POST", headers, body: JSON.stringify({ accountId }),
      }),
      fetch(`${baseUrl}/api/bank-transactions/${bankRows[1]}/transfer-to-cash`, {
        method: "POST", headers, body: JSON.stringify({ incomeMonth: null }),
      }),
      fetch(`${baseUrl}/api/bank-transactions/${bankRows[2]}/link-cash`, {
        method: "POST", headers, body: JSON.stringify({ cashTransactionId: manualCash.id }),
      }),
      fetch(`${baseUrl}/api/bank-transactions/${bankRows[3]}/link-expense`, {
        method: "POST", headers,
        body: JSON.stringify({ description: "Documentless fixed-asset expense", accountId, date, amount }),
      }),
      fetch(`${baseUrl}/api/bank-transactions/${bankRows[4]}/link-purchase`, {
        method: "POST", headers, body: JSON.stringify({ inventoryPurchaseId: purchase.id }),
      }),
      fetch(`${baseUrl}/api/bank-transactions/${bankRows[5]}/link-purchases`, {
        method: "POST", headers,
        body: JSON.stringify({ inventoryPurchaseIds: [firstGroupedPurchase.id, secondGroupedPurchase.id] }),
      }),
    ]);

    for (const [index, response] of responses.entries()) {
      const bankId = bankRows[index];
      const [savedBank] = await db.select().from(bankTransactionsTable)
        .where(eq(bankTransactionsTable.id, bankId));
      const linkedCash = await db.select().from(cashTransactionsTable)
        .where(eq(cashTransactionsTable.bankTransactionId, bankId));
      const directJournals = await db.select().from(journalEntriesTable).where(and(
        inArray(journalEntriesTable.sourceType, ["bank", "bank_transaction"]),
        eq(journalEntriesTable.sourceId, bankId),
      ));
      if (savedBank?.journalEntryId) journalIds.push(savedBank.journalEntryId);
      for (const cash of linkedCash) {
        cashIds.push(cash.id);
        if (cash.journalEntryId) journalIds.push(cash.journalEntryId);
      }
      journalIds.push(...directJournals.map((entry) => entry.id));
      const linkedExpenses = await db.select({ id: operatingExpensesTable.id })
        .from(operatingExpensesTable).where(eq(operatingExpensesTable.bankTransactionId, bankId));
      expenseIds.push(...linkedExpenses.map((expense) => expense.id));
      const groups = await db.select({ id: inventoryPurchasePaymentGroupsTable.id })
        .from(inventoryPurchasePaymentGroupsTable)
        .where(eq(inventoryPurchasePaymentGroupsTable.bankTransactionId, bankId));
      paymentGroupIds.push(...groups.map((group) => group.id));

      assert.equal(response.status, 409);
      assert.equal(savedBank.cashTransactionId, null);
      assert.equal(savedBank.transferredAt, null);
      assert.equal(savedBank.journalEntryId, null);
      assert.equal(savedBank.accountId, fixedAssetAccount.id);
      assert.equal(linkedCash.length, 0);
      assert.equal(directJournals.length, 0);
      assert.equal(groups.length, 0);
      assert.equal(linkedExpenses.length, 0);
    }
    const [cashAfter] = await db.select().from(cashTransactionsTable)
      .where(eq(cashTransactionsTable.id, manualCash.id));
    assert.equal(cashAfter.bankTransactionId, null);
    assert.equal(cashAfter.journalEntryId, null);

    const mixedBankId = await bank(date, amount, "fixed-bank-inventory-cash-precedence");
    await db.update(bankTransactionsTable).set({ accountId: fixedAssetAccount.id })
      .where(eq(bankTransactionsTable.id, mixedBankId));
    const [inventoryCash] = await db.insert(cashTransactionsTable).values({
      type: "expense", category: "Бараа материал", description: "Inventory cash with fixed-asset bank",
      amount, date, accountId,
    }).returning();
    cashIds.push(inventoryCash.id);
    const mixedResponse = await fetch(`${baseUrl}/api/bank-transactions/${mixedBankId}/link-cash`, {
      method: "POST", headers, body: JSON.stringify({ cashTransactionId: inventoryCash.id }),
    });
    assert.equal(mixedResponse.status, 409);
    assert.equal((await mixedResponse.json() as { error: string }).error,
      "Бараа материал, хангамжийн кассын гүйлгээг шууд холбохгүй. Худалдан авалтын баримттай холбох эсвэл шинээр үүсгэнэ үү");
  });

  it("applies the same inventory-account restriction to cash, expense and fixed-asset links", async () => {
    const date = "2099-08-22";
    const amount = 12_500;
    const headers = { cookie, "content-type": "application/json" };
    for (const code of ["1500", "1510"]) {
      const [inventoryAccount] = await db.select({ id: chartOfAccountsTable.id })
        .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, code));
      assert.ok(inventoryAccount);
      const bankIds = await Promise.all([
        bank(date, amount, `inventory-${code}-cash`),
        bank(date, amount, `inventory-${code}-expense`),
        bank(date, amount, `inventory-${code}-fixed-asset`),
      ]);
      await db.update(bankTransactionsTable).set({ accountId: inventoryAccount.id })
        .where(inArray(bankTransactionsTable.id, bankIds));
      const [manualCash] = await db.insert(cashTransactionsTable).values({
        type: "expense", category: "Бусад", description: `Inventory ${code} cash`,
        date, amount, accountId,
      }).returning();
      cashIds.push(manualCash.id);
      const inputs = [
        ["link-cash", { cashTransactionId: manualCash.id }],
        ["link-expense", { description: `Inventory ${code} expense`, accountId, date, amount }],
        ["link-fixed-asset", { name: `Inventory ${code} asset`, unitPrice: amount, quantity: 1, date }],
      ] as const;
      for (const [index, [path, body]] of inputs.entries()) {
        const response = await fetch(`${baseUrl}/api/bank-transactions/${bankIds[index]}/${path}`, {
          method: "POST", headers, body: JSON.stringify(body),
        });
        assert.equal(response.status, 409, `${code} ${path}`);
        const [unclaimed] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankIds[index]));
        assert.equal(unclaimed.cashTransactionId, null);
        assert.equal(unclaimed.journalEntryId, null);
      }
      const [cashAfter] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, manualCash.id));
      assert.equal(cashAfter.bankTransactionId, null);
    }
  });

  it("still allows inventory-coded banks through the corresponding purchase documents", async () => {
    const date = "2099-08-26";
    for (const [code, materialType, grouped] of [
      ["1500", "food", false],
      ["1510", "supply", true],
    ] as const) {
      const [account] = await db.select({ id: chartOfAccountsTable.id })
        .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, code));
      assert.ok(account);
      const bankId = await bank(date, 10_000, `purchase-account-${code}`);
      await db.update(bankTransactionsTable).set({ accountId: account.id })
        .where(eq(bankTransactionsTable.id, bankId));
      const purchases = await db.insert(inventoryPurchasesTable).values(
        (grouped ? [0, 1] : [0]).map((index) => ({
          materialType, accountId: account.id, documentName: `${code} purchase ${index}`,
          date, totalAmount: grouped ? 5_000 : 10_000,
        })),
      ).returning({ id: inventoryPurchasesTable.id });
      purchaseIds.push(...purchases.map((purchase) => purchase.id));
      const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/${grouped ? "link-purchases" : "link-purchase"}`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify(grouped
          ? { inventoryPurchaseIds: purchases.map((purchase) => purchase.id) }
          : { inventoryPurchaseId: purchases[0].id }),
      });
      assert.equal(response.status, 200, `${code} purchase`);
      const result = await response.json() as { cashTransactionId: number; journalEntryId: number };
      cashIds.push(result.cashTransactionId);
      journalIds.push(result.journalEntryId);
      if (grouped) {
        const [group] = await db.select({ id: inventoryPurchasePaymentGroupsTable.id })
          .from(inventoryPurchasePaymentGroupsTable)
          .where(eq(inventoryPurchasePaymentGroupsTable.bankTransactionId, bankId));
        assert.ok(group);
        paymentGroupIds.push(group.id);
      }
      const [claimed] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
      assert.equal(claimed.cashTransactionId, result.cashTransactionId);
    }
  });

  it("keeps payroll cash links reusable and idempotent after the shared bank check", async () => {
    const date = "2099-08-23";
    const bankId = await bank(date, 15_000, "payroll-cash-reuse");
    const [cash] = await db.insert(cashTransactionsTable).values({
      type: "expense", category: "Цалин", description: "Payroll cash reuse",
      amount: 15_000, date, sourceType: "payroll", sourceKey: `payroll:eligibility-${randomUUID()}`,
    }).returning();
    cashIds.push(cash.id);
    const link = () => fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-cash`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ cashTransactionId: cash.id }),
    });
    const first = await link();
    assert.equal(first.status, 200);
    const [linkedCash] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, cash.id));
    assert.equal(linkedCash.sourceType, "payroll");
    assert.equal(linkedCash.bankTransactionId, bankId);
    assert.ok(linkedCash.journalEntryId);
    journalIds.push(linkedCash.journalEntryId);
    const retry = await link();
    assert.equal(retry.status, 200);
    const [afterRetry] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, cash.id));
    assert.equal(afterRetry.journalEntryId, linkedCash.journalEntryId);
  });

  it("uses the cash date for link-cash closure and the bank date for document closure", async () => {
    const bankDate = "2099-08-24";
    const cashDate = "2099-08-25";
    const amount = 9_000;
    const bankId = await bank(bankDate, amount, "closed-cash-date");
    const expenseBankId = await bank(bankDate, amount, "closed-bank-date");
    const [cash] = await db.insert(cashTransactionsTable).values({
      type: "expense", category: "Бусад", description: "Closed cash date",
      date: cashDate, amount, accountId,
    }).returning();
    cashIds.push(cash.id);
    const [cashClosure] = await db.insert(cashClosuresTable).values({ date: cashDate }).returning();
    closureIds.push(cashClosure.id);
    const headers = { cookie, "content-type": "application/json" };
    const blockedCash = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-cash`, {
      method: "POST", headers, body: JSON.stringify({ cashTransactionId: cash.id }),
    });
    assert.equal(blockedCash.status, 409);
    assert.equal((await blockedCash.json() as { error: string }).error,
      "Өндөрлөсөн өдрийн кассын гүйлгээг холбох боломжгүй");
    const mismatchId = await bank(bankDate, amount + 1, "amount-before-closed");
    const mismatched = await fetch(`${baseUrl}/api/bank-transactions/${mismatchId}/link-cash`, {
      method: "POST", headers, body: JSON.stringify({ cashTransactionId: cash.id }),
    });
    assert.equal(mismatched.status, 409);
    assert.equal((await mismatched.json() as { error: string }).error,
      "Банк болон кассын гүйлгээний дүн таарахгүй байна");
    const [bankClosure] = await db.insert(cashClosuresTable).values({ date: bankDate }).returning();
    closureIds.push(bankClosure.id);
    const blockedExpense = await fetch(`${baseUrl}/api/bank-transactions/${expenseBankId}/link-expense`, {
      method: "POST", headers, body: JSON.stringify({ description: "Closed bank date", accountId, date: bankDate, amount }),
    });
    assert.equal(blockedExpense.status, 409);
    for (const id of [bankId, expenseBankId, mismatchId]) {
      const [unclaimed] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id));
      assert.equal(unclaimed.cashTransactionId, null);
    }
  });

  it("links an existing unpaid purchase, posts a balanced journal, and removes review row", async () => {
    const [purchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: (await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500")))[0].id,
      documentName: "Existing linked purchase", date: "2099-07-23", totalAmount: 42_000,
    }).returning();
    purchaseIds.push(purchase.id);
    const bankId = await bank("2099-08-01", 42_000, "existing-purchase");
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchase`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ inventoryPurchaseId: purchase.id }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { cashTransactionId: number; journalEntryId: number };
    cashIds.push(result.cashTransactionId); journalIds.push(result.journalEntryId);
    const [saved] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, purchase.id));
    assert.equal(saved.date, "2099-07-23");
    assert.equal(saved.paymentDate, "2099-08-01"); assert.equal(Number(saved.paymentAmount), 42_000);
    const [linked] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(linked.cashTransactionId, result.cashTransactionId); assert.ok(linked.transferredAt);
    const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, result.journalEntryId));
    assert.equal(lines.reduce((sum, line) => sum + Number(line.debit), 0), 42_000);
    assert.equal(lines.reduce((sum, line) => sum + Number(line.credit), 0), 42_000);
    const review = await fetch(`${baseUrl}/api/bank-transactions/journal-review`, { headers: { cookie } });
    assert.equal((await review.json() as Array<{ id: number }>).some((row) => row.id === bankId), false);
    assert.equal((await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchase`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ inventoryPurchaseId: purchase.id }) })).status, 409);
  });

  it("creates and links a new supply purchase with account 1510 without duplicating it on retry", async () => {
    const suffix = randomUUID();
    const date = "2099-08-18";
    const amount = 86_420;
    const supplierName = `Тест хангамж нийлүүлэгч ${suffix}`;
    const itemName = `Тест хангамж ${suffix}`;
    const normalizedSupplierName = supplierName.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("mn-MN");
    const normalizedItemName = itemName.toLocaleLowerCase("mn-MN");
    const bankId = await bank(date, amount, `new-supply-${suffix}`);
    const input = {
      materialType: "supply",
      supplierName,
      hasReceipt: true,
      date,
      items: [{ name: itemName, category: "Тестийн хангамж", unit: "ширхэг", quantity: 2, unitPrice: 43_210 }],
    };
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchase`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as {
      inventoryPurchaseId: number;
      cashTransactionId: number;
      journalEntryId: number;
    };
    purchaseIds.push(result.inventoryPurchaseId);
    cashIds.push(result.cashTransactionId);
    journalIds.push(result.journalEntryId);

    const [supplier] = await db.select().from(inventorySuppliersTable)
      .where(eq(inventorySuppliersTable.normalizedName, normalizedSupplierName));
    if (supplier) supplierIds.push(supplier.id);
    const [item] = await db.select().from(inventoryItemsTable)
      .where(eq(inventoryItemsTable.normalizedName, normalizedItemName));
    if (item) inventoryItemIds.push(item.id);
    const [[purchase], [bankTransaction], [cash], [journal], purchaseItems, lines, [supplyAccount], [bankAccount]] = await Promise.all([
      db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, result.inventoryPurchaseId)),
      db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId)),
      db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, result.cashTransactionId)),
      db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, result.journalEntryId)),
      db.select().from(inventoryPurchaseItemsTable).where(eq(inventoryPurchaseItemsTable.purchaseId, result.inventoryPurchaseId)),
      db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, result.journalEntryId)),
      db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1510")),
      db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1010")),
    ]);
    assert.ok(supplier);
    assert.ok(item);
    assert.ok(supplyAccount);
    assert.ok(bankAccount);
    assert.equal(purchase.materialType, "supply");
    assert.equal(purchase.accountId, supplyAccount.id);
    assert.equal(supplyAccount.code, "1510");
    assert.equal(purchase.date, date);
    assert.equal(Number(purchase.totalAmount), amount);
    assert.equal(purchase.paymentDate, date);
    assert.equal(Number(purchase.paymentAmount), amount);
    assert.equal(purchase.hasReceipt, true);
    assert.equal(bankTransaction.cashTransactionId, result.cashTransactionId);
    assert.ok(bankTransaction.transferredAt);
    assert.equal(cash.category, "Хангамжийн материал");
    assert.equal(cash.accountId, supplyAccount.id);
    assert.equal(cash.bankTransactionId, bankId);
    assert.equal(cash.journalEntryId, result.journalEntryId);
    assert.ok(cash.bankVerifiedAt);
    assert.equal(journal.sourceType, "inventory_purchase");
    assert.equal(journal.sourceId, result.inventoryPurchaseId);
    assert.equal(lines.length, 2);
    assert.equal(lines.find((line) => Number(line.debit) > 0)?.accountId, supplyAccount.id);
    assert.equal(lines.find((line) => Number(line.credit) > 0)?.accountId, bankAccount.id);
    assert.equal(lines.reduce((sum, line) => sum + Number(line.debit), 0), amount);
    assert.equal(lines.reduce((sum, line) => sum + Number(line.credit), 0), amount);
    assert.equal(supplier.normalizedName, normalizedSupplierName);
    assert.equal(item.materialType, "supply");
    assert.equal(item.name, itemName);
    assert.equal(Number(item.quantity), 2);
    assert.equal(purchaseItems.length, 1);
    assert.equal(purchaseItems[0].inventoryItemId, item.id);
    assert.equal(Number(purchaseItems[0].totalAmount), amount);

    const retry = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchase`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    assert.equal(retry.status, 409);
    const [[savedBank], savedPurchases, savedCash, savedJournals, savedItems, savedSuppliers, savedPurchaseItems] = await Promise.all([
      db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId)),
      db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.documentName, supplierName)),
      db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bankId)),
      db.select().from(journalEntriesTable).where(and(
        eq(journalEntriesTable.sourceType, "inventory_purchase"),
        eq(journalEntriesTable.sourceId, result.inventoryPurchaseId),
      )),
      db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.normalizedName, normalizedItemName)),
      db.select().from(inventorySuppliersTable).where(eq(inventorySuppliersTable.normalizedName, normalizedSupplierName)),
      db.select().from(inventoryPurchaseItemsTable).where(eq(inventoryPurchaseItemsTable.purchaseId, result.inventoryPurchaseId)),
    ]);
    assert.equal(savedBank.cashTransactionId, result.cashTransactionId);
    assert.equal(savedPurchases.length, 1);
    assert.equal(savedCash.length, 1);
    assert.equal(savedJournals.length, 1);
    assert.equal(savedItems.length, 1);
    assert.equal(savedSuppliers.length, 1);
    assert.equal(savedPurchaseItems.length, 1);
  });

  it("links distinct unpaid purchases as one atomic bank payment and cancels the group atomically", async () => {
    const [inventoryAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    assert.ok(inventoryAccount);
    const [first] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: inventoryAccount.id, documentName: "Grouped purchase A",
      date: "2099-07-31", totalAmount: 42_000,
    }).returning();
    const [second] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: inventoryAccount.id, documentName: "Grouped purchase B",
      date: "2099-08-04", totalAmount: 18_000,
    }).returning();
    purchaseIds.push(first.id, second.id);
    const bankId = await bank("2099-08-09", 60_000, "grouped-purchases");
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchases`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ inventoryPurchaseIds: [second.id, first.id] }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as {
      bankTransactionId: number; inventoryPurchaseIds: number[]; cashTransactionId: number; journalEntryId: number;
    };
    assert.deepEqual(result.inventoryPurchaseIds, [first.id, second.id]);
    cashIds.push(result.cashTransactionId);
    journalIds.push(result.journalEntryId);
    const [cash] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, result.cashTransactionId));
    assert.equal(cash.amount, 60_000);
    assert.equal(cash.date, "2099-08-09");
    assert.equal(cash.sourceType, "inventory_purchase_group");
    const cashListResponse = await fetch(`${baseUrl}/api/cash/transactions`, { headers: { cookie } });
    assert.equal(cashListResponse.status, 200);
    const cashRows = await cashListResponse.json() as Array<{ id: number; transactionKind: string }>;
    assert.equal(cashRows.find((row) => row.id === result.cashTransactionId)?.transactionKind, "inventory_purchase_group");
    const entries = await db.select().from(journalEntriesTable)
      .where(eq(journalEntriesTable.id, result.journalEntryId));
    assert.equal(entries.length, 1);
    assert.equal(entries[0].date, "2099-08-09");
    const lines = await db.select({
      accountId: journalLinesTable.accountId,
      debit: journalLinesTable.debit,
      credit: journalLinesTable.credit,
    }).from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, result.journalEntryId));
    assert.equal(lines.length, 3);
    const debitLines = lines.filter((line) => Number(line.debit) > 0);
    assert.deepEqual(debitLines.map((line) => Number(line.debit)), [42_000, 18_000]);
    assert.deepEqual(debitLines.map((line) => line.accountId), [inventoryAccount.id, inventoryAccount.id]);
    const [bankAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1010"));
    assert.deepEqual(lines.filter((line) => Number(line.credit) > 0).map((line) => line.accountId), [bankAccount.id]);
    assert.equal(lines.reduce((sum, line) => sum + Number(line.debit), 0), 60_000);
    assert.equal(lines.reduce((sum, line) => sum + Number(line.credit), 0), 60_000);
    const [claimedBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(claimedBank.cashTransactionId, result.cashTransactionId);
    assert.equal(claimedBank.journalEntryId, result.journalEntryId);
    const paidPurchases = await db.select().from(inventoryPurchasesTable)
      .where(inArray(inventoryPurchasesTable.id, [first.id, second.id]))
      .orderBy(inventoryPurchasesTable.id);
    assert.deepEqual(paidPurchases.map((purchase) => [purchase.date, purchase.paymentDate, Number(purchase.paymentAmount)]), [
      ["2099-07-31", "2099-08-09", 42_000], ["2099-08-04", "2099-08-09", 18_000],
    ]);
    const members = await db.select().from(inventoryPurchasePaymentGroupMembersTable)
      .where(inArray(inventoryPurchasePaymentGroupMembersTable.purchaseId, [first.id, second.id]));
    assert.equal(members.length, 2);
    const [group] = await db.select().from(inventoryPurchasePaymentGroupsTable)
      .where(eq(inventoryPurchasePaymentGroupsTable.bankTransactionId, bankId));
    paymentGroupIds.push(group.id);
    const purchaseList = await fetch(`${baseUrl}/api/inventory/purchases`, { headers: { cookie } });
    const purchaseRows = await purchaseList.json() as Array<{ id: number; paid: boolean; paymentGroupBankTransactionId: number | null; bankConnection: { id: number; kind: string; amount: number } | null }>;
    assert.equal(purchaseRows.find((purchase) => purchase.id === first.id)?.paymentGroupBankTransactionId, bankId);
    assert.equal(purchaseRows.find((purchase) => purchase.id === second.id)?.paymentGroupBankTransactionId, bankId);
    for (const id of [first.id, second.id]) {
      assert.equal(purchaseRows.find(p => p.id === id)?.paid, true);
      const link = purchaseRows.find(p => p.id === id)?.bankConnection;
      assert.ok(link);
      assert.equal(link.id, bankId);
      assert.equal(link.kind, "group");
      assert.equal(link.amount, 60_000);
    }
    const protectedEdit = await fetch(`${baseUrl}/api/inventory/purchases/${first.id}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        materialType: "food", supplierName: "Changed supplier", hasReceipt: false, date: "2099-08-09",
        items: [{ name: "Changed item", category: "Food", unit: "ширхэг", quantity: 1, unitPrice: 42_000 }],
      }),
    });
    assert.equal(protectedEdit.status, 409);
    const protectedReclassification = await fetch(`${baseUrl}/api/inventory/purchases/${second.id}/reclassify-as-expense`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ accountId }),
    });
    assert.equal(protectedReclassification.status, 409);
    const protectedJournalUnlink = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/journal`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(protectedJournalUnlink.status, 409);
    const [closure] = await db.insert(cashClosuresTable).values({ date: "2099-08-09" }).returning();
    closureIds.push(closure.id);
    const blockedCancel = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/purchase-group`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(blockedCancel.status, 409);
    const [stillActiveGroup] = await db.select().from(inventoryPurchasePaymentGroupsTable)
      .where(eq(inventoryPurchasePaymentGroupsTable.id, group.id));
    assert.equal(stillActiveGroup.status, "active");
    await db.delete(cashClosuresTable).where(eq(cashClosuresTable.id, closure.id));
    closureIds.splice(closureIds.indexOf(closure.id), 1);
    await db.update(inventoryPurchasesTable).set({ paymentAmount: 41_999 }).where(eq(inventoryPurchasesTable.id, first.id));
    const inconsistentPurchaseCancel = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/purchase-group`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(inconsistentPurchaseCancel.status, 409);
    await db.update(inventoryPurchasesTable).set({ paymentAmount: 42_000 }).where(eq(inventoryPurchasesTable.id, first.id));
    await db.update(cashTransactionsTable).set({ amount: 60_001 }).where(eq(cashTransactionsTable.id, result.cashTransactionId));
    const inconsistentCashCancel = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/purchase-group`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(inconsistentCashCancel.status, 409);
    await db.update(cashTransactionsTable).set({ amount: 60_000 }).where(eq(cashTransactionsTable.id, result.cashTransactionId));
    await db.update(journalEntriesTable).set({ status: "void" }).where(eq(journalEntriesTable.id, result.journalEntryId));
    const inconsistentJournalCancel = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/purchase-group`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(inconsistentJournalCancel.status, 409);
    await db.update(journalEntriesTable).set({ status: "posted" }).where(eq(journalEntriesTable.id, result.journalEntryId));

    const individualCancel = await fetch(`${baseUrl}/api/inventory/purchases/${first.id}/payment`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(individualCancel.status, 409);
    const individualDelete = await fetch(`${baseUrl}/api/inventory/purchases/${second.id}`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(individualDelete.status, 409);

    const cancel = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/purchase-group`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(cancel.status, 200);
    const cancelled = await cancel.json() as { inventoryPurchaseIds: number[]; cancelled: boolean };
    assert.deepEqual(cancelled.inventoryPurchaseIds, [first.id, second.id]);
    assert.equal(cancelled.cancelled, true);
    const afterCancelRows = await (await fetch(`${baseUrl}/api/inventory/purchases`, { headers: { cookie } })).json() as Array<{ id: number; bankConnection: unknown }>;
    for (const id of [first.id, second.id]) assert.equal(afterCancelRows.find(p => p.id === id)?.bankConnection, null);
    const [cancelledGroup] = await db.select().from(inventoryPurchasePaymentGroupsTable)
      .where(eq(inventoryPurchasePaymentGroupsTable.id, group.id));
    assert.equal(cancelledGroup.status, "cancelled");
    assert.ok(cancelledGroup.cancelledAt);
    const savedPurchases = await db.select().from(inventoryPurchasesTable)
      .where(inArray(inventoryPurchasesTable.id, [first.id, second.id]));
    assert.ok(savedPurchases.every((purchase) => purchase.paymentDate === null && purchase.paymentAmount === null));
    const purchaseListAfterCancel = await fetch(`${baseUrl}/api/inventory/purchases`, { headers: { cookie } });
    const rowsAfterCancel = await purchaseListAfterCancel.json() as Array<{ id: number; paymentGroupBankTransactionId: number | null }>;
    assert.equal(rowsAfterCancel.find((purchase) => purchase.id === first.id)?.paymentGroupBankTransactionId, null);
    const historicalMembers = await db.select().from(inventoryPurchasePaymentGroupMembersTable)
      .where(eq(inventoryPurchasePaymentGroupMembersTable.groupId, group.id));
    assert.equal(historicalMembers.length, 2);
    const deleteAfterCancel = await fetch(`${baseUrl}/api/inventory/purchases/${first.id}`, {
      method: "DELETE", headers: { cookie },
    });
    assert.equal(deleteAfterCancel.status, 204);
    const [unlinkedBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(unlinkedBank.cashTransactionId, null);
    assert.equal(unlinkedBank.journalEntryId, null);
    const [voidedEntry] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, result.journalEntryId));
    assert.equal(voidedEntry.status, "void");
    const reversal = await db.select().from(journalEntriesTable).where(and(
      eq(journalEntriesTable.sourceType, "reversal"),
      eq(journalEntriesTable.sourceId, result.journalEntryId),
    ));
    assert.equal(reversal.length, 1);
    journalIds.push(reversal[0].id);
  });

  it("rejects mismatched grouped totals without leaving a bank claim or partial accounting rows", async () => {
    const [inventoryAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    assert.ok(inventoryAccount);
    const [first] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: inventoryAccount.id, documentName: "Mismatch group A",
      date: "2099-08-10", totalAmount: 4_000,
    }).returning();
    const [second] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: inventoryAccount.id, documentName: "Mismatch group B",
      date: "2099-08-10", totalAmount: 5_000,
    }).returning();
    purchaseIds.push(first.id, second.id);
    const bankId = await bank("2099-08-10", 10_000, "mismatched-purchase-group");
    const duplicate = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchases`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ inventoryPurchaseIds: [first.id, first.id] }),
    });
    assert.equal(duplicate.status, 400);
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchases`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ inventoryPurchaseIds: [first.id, second.id] }),
    });
    assert.equal(response.status, 409);
    const [unclaimed] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(unclaimed.cashTransactionId, null);
    assert.equal(unclaimed.transferredAt, null);
    assert.equal((await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bankId))).length, 0);
    assert.equal((await db.select().from(inventoryPurchasePaymentGroupsTable)
      .where(eq(inventoryPurchasePaymentGroupsTable.bankTransactionId, bankId))).length, 0);
    assert.equal((await db.select().from(journalEntriesTable).where(and(
      eq(journalEntriesTable.sourceType, "inventory_purchase_group"),
      eq(journalEntriesTable.sourceId, bankId),
    ))).length, 0);
  });

  it("links a group of supply purchases using supply cash category and GL 1510", async () => {
    const [supplyAccount] = await db.select({ id: chartOfAccountsTable.id, code: chartOfAccountsTable.code })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1510"));
    assert.ok(supplyAccount);
    const [first] = await db.insert(inventoryPurchasesTable).values({
      materialType: "supply", accountId: supplyAccount.id, documentName: "Grouped supply purchase A",
      date: "2099-08-11", totalAmount: 24_000,
    }).returning();
    const [second] = await db.insert(inventoryPurchasesTable).values({
      materialType: "supply", accountId: supplyAccount.id, documentName: "Grouped supply purchase B",
      date: "2099-08-12", totalAmount: 36_000,
    }).returning();
    purchaseIds.push(first.id, second.id);
    const bankId = await bank("2099-08-13", 60_000, `grouped-supply-${randomUUID()}`);
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchases`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ inventoryPurchaseIds: [second.id, first.id] }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { cashTransactionId: number; journalEntryId: number };
    cashIds.push(result.cashTransactionId);
    journalIds.push(result.journalEntryId);
    const [group] = await db.select({ id: inventoryPurchasePaymentGroupsTable.id })
      .from(inventoryPurchasePaymentGroupsTable)
      .where(eq(inventoryPurchasePaymentGroupsTable.bankTransactionId, bankId));
    assert.ok(group);
    paymentGroupIds.push(group.id);

    const [cash] = await db.select().from(cashTransactionsTable)
      .where(eq(cashTransactionsTable.id, result.cashTransactionId));
    assert.equal(cash.category, "Хангамжийн материал");
    assert.equal(cash.accountId, supplyAccount.id);
    assert.equal(cash.amount, 60_000);
    const cashListResponse = await fetch(`${baseUrl}/api/cash/transactions`, { headers: { cookie } });
    assert.equal(cashListResponse.status, 200);
    const cashRows = await cashListResponse.json() as Array<{
      id: number; category: string; accountCode: string | null;
    }>;
    const listedCash = cashRows.find((row) => row.id === result.cashTransactionId);
    assert.equal(listedCash?.category, "Хангамжийн материал");
    assert.equal(listedCash?.accountCode, "1510");

    const [bankAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1010"));
    assert.ok(bankAccount);
    const lines = await db.select({
      accountId: journalLinesTable.accountId,
      debit: journalLinesTable.debit,
      credit: journalLinesTable.credit,
    }).from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, result.journalEntryId));
    const debitLines = lines.filter((line) => Number(line.debit) > 0);
    const creditLines = lines.filter((line) => Number(line.credit) > 0);
    assert.equal(debitLines.length, 2);
    assert.deepEqual(debitLines.map((line) => line.accountId), [supplyAccount.id, supplyAccount.id]);
    assert.equal(supplyAccount.code, "1510");
    assert.deepEqual(creditLines.map((line) => line.accountId), [bankAccount.id]);
    assert.equal(lines.reduce((sum, line) => sum + Number(line.debit), 0), 60_000);
    assert.equal(lines.reduce((sum, line) => sum + Number(line.credit), 0), 60_000);
  });

  it("links a mixed food and supply purchase group with separate 1500 and 1510 debit lines and cancels cleanly", async () => {
    const [foodAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    const [supplyAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1510"));
    assert.ok(foodAccount);
    assert.ok(supplyAccount);
    const [food] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: foodAccount.id, documentName: "Mixed group food purchase",
      date: "2099-08-14", totalAmount: 25_000,
    }).returning();
    const [supply] = await db.insert(inventoryPurchasesTable).values({
      materialType: "supply", accountId: supplyAccount.id, documentName: "Mixed group supply purchase",
      date: "2099-08-14", totalAmount: 35_000,
    }).returning();
    purchaseIds.push(food.id, supply.id);
    const bankId = await bank("2099-08-15", 60_000, `mixed-purchase-group-${randomUUID()}`);
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchases`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ inventoryPurchaseIds: [food.id, supply.id] }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json() as { cashTransactionId: number; journalEntryId: number };
    cashIds.push(result.cashTransactionId);
    journalIds.push(result.journalEntryId);
    const [group] = await db.select({ id: inventoryPurchasePaymentGroupsTable.id })
      .from(inventoryPurchasePaymentGroupsTable)
      .where(eq(inventoryPurchasePaymentGroupsTable.bankTransactionId, bankId));
    assert.ok(group);
    paymentGroupIds.push(group.id);

    const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, result.journalEntryId));
    assert.equal(lines.length, 3);
    assert.equal(Number(lines.find((line) => line.accountId === foodAccount.id && Number(line.debit) > 0)?.debit), 25_000);
    assert.equal(Number(lines.find((line) => line.accountId === supplyAccount.id && Number(line.debit) > 0)?.debit), 35_000);
    assert.equal(lines.reduce((sum, line) => sum + Number(line.credit), 0), 60_000);

    const cancel = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/purchase-group`, {
      method: "DELETE",
      headers: { cookie },
    });
    assert.equal(cancel.status, 200, await cancel.clone().text());
    const unpaid = await db.select().from(inventoryPurchasesTable)
      .where(inArray(inventoryPurchasesTable.id, [food.id, supply.id]));
    assert.ok(unpaid.every((purchase) => purchase.paymentDate === null));
  });

  it("rejects a purchase dated after the bank payment in single and grouped links", async () => {
    const [inventoryAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    assert.ok(inventoryAccount);
    const [futurePurchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: inventoryAccount.id, documentName: "Future purchase",
      date: "2099-08-16", totalAmount: 6_000,
    }).returning();
    const [earlierPurchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: inventoryAccount.id, documentName: "Earlier purchase",
      date: "2099-08-12", totalAmount: 4_000,
    }).returning();
    purchaseIds.push(futurePurchase.id, earlierPurchase.id);
    const singleBankId = await bank("2099-08-15", 6_000, "future-single-purchase");
    const groupBankId = await bank("2099-08-15", 10_000, "future-group-purchase");
    const headers = { cookie, "content-type": "application/json" };
    const single = await fetch(`${baseUrl}/api/bank-transactions/${singleBankId}/link-purchase`, {
      method: "POST", headers,
      body: JSON.stringify({ inventoryPurchaseId: futurePurchase.id }),
    });
    assert.equal(single.status, 409);
    const group = await fetch(`${baseUrl}/api/bank-transactions/${groupBankId}/link-purchases`, {
      method: "POST", headers,
      body: JSON.stringify({ inventoryPurchaseIds: [earlierPurchase.id, futurePurchase.id] }),
    });
    assert.equal(group.status, 409);
    const unclaimedBanks = await db.select().from(bankTransactionsTable)
      .where(inArray(bankTransactionsTable.id, [singleBankId, groupBankId]));
    assert.ok(unclaimedBanks.every((row) => row.cashTransactionId === null && row.transferredAt === null));
    const untouchedPurchases = await db.select().from(inventoryPurchasesTable)
      .where(inArray(inventoryPurchasesTable.id, [futurePurchase.id, earlierPurchase.id]));
    assert.ok(untouchedPurchases.every((row) => row.paymentDate === null && row.paymentAmount === null));
    assert.equal((await db.select().from(cashTransactionsTable)
      .where(inArray(cashTransactionsTable.bankTransactionId, [singleBankId, groupBankId]))).length, 0);
  });

  it("serializes grouped bank linking against the existing single-purchase payment path", async () => {
    const [inventoryAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1500"));
    assert.ok(inventoryAccount);
    const [first] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: inventoryAccount.id, documentName: "Racing purchase A",
      date: "2099-08-11", totalAmount: 12_000,
    }).returning();
    const [second] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food", accountId: inventoryAccount.id, documentName: "Racing purchase B",
      date: "2099-08-11", totalAmount: 20_000,
    }).returning();
    purchaseIds.push(first.id, second.id);
    const bankId = await bank("2099-08-11", 32_000, "racing-purchase-group");
    const singleBankId = await bank("2099-08-11", 12_000, "racing-purchase-single");
    const headers = { cookie, "content-type": "application/json" };
    const [groupResponse, singleResponse] = await Promise.all([
      fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchases`, {
        method: "POST",
        headers,
        body: JSON.stringify({ inventoryPurchaseIds: [first.id, second.id] }),
      }),
      fetch(`${baseUrl}/api/inventory/purchases/${first.id}/payment`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ date: "2099-08-11", amount: 12_000, bankTransactionId: singleBankId }),
      }),
    ]);
    assert.deepEqual([groupResponse.status, singleResponse.status].sort(), [200, 409]);
    if (groupResponse.status === 200) {
      const result = await groupResponse.json() as { cashTransactionId: number; journalEntryId: number };
      cashIds.push(result.cashTransactionId);
      journalIds.push(result.journalEntryId);
      const [group] = await db.select().from(inventoryPurchasePaymentGroupsTable)
        .where(eq(inventoryPurchasePaymentGroupsTable.bankTransactionId, bankId));
      paymentGroupIds.push(group.id);
    } else {
      const [cash] = await db.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "inventory_purchase"),
        eq(cashTransactionsTable.sourceKey, `purchase:${first.id}`),
      ));
      assert.ok(cash?.journalEntryId);
      cashIds.push(cash.id);
      journalIds.push(cash.journalEntryId);
    }
    const [bankAfter] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    if (groupResponse.status === 200) {
      assert.ok(bankAfter.cashTransactionId);
      assert.equal(bankAfter.amount, 32_000);
    } else {
      assert.equal(bankAfter.cashTransactionId, null);
    }
  });

  it("serializes reverse and forward linking without a deadlock or duplicate journal", async () => {
    const [inventoryAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.code, "1500"));
    assert.ok(inventoryAccount);
    const [purchase] = await db.insert(inventoryPurchasesTable).values({
      materialType: "food",
      accountId: inventoryAccount.id,
      documentName: "Concurrent linked purchase",
      date: "2099-08-04",
      totalAmount: 27_000,
    }).returning();
    purchaseIds.push(purchase.id);
    const bankId = await bank("2099-08-04", 27_000, "concurrent-purchase");
    const headers = { cookie, "content-type": "application/json" };
    const [forward, reverse] = await Promise.all([
      fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-purchase`, {
        method: "POST",
        headers,
        body: JSON.stringify({ inventoryPurchaseId: purchase.id }),
      }),
      fetch(`${baseUrl}/api/inventory/purchases/${purchase.id}/payment`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ date: "2099-08-04", amount: 27_000, bankTransactionId: bankId }),
      }),
    ]);
    assert.deepEqual([forward.status, reverse.status].sort(), [200, 409]);
    const cashRows = await db.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "inventory_purchase"),
      eq(cashTransactionsTable.sourceKey, `purchase:${purchase.id}`),
    ));
    assert.equal(cashRows.length, 1);
    cashIds.push(cashRows[0].id);
    assert.ok(cashRows[0].journalEntryId);
    journalIds.push(cashRows[0].journalEntryId!);
  });

  it("creates and links a new operating expense atomically", async () => {
    const bankId = await bank("2099-08-02", 31_000, "new-operating-expense");
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-expense`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ description: "New linked operating expense", accountId, date: "2099-08-02", amount: 31_000 }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { operatingExpenseId: number; cashTransactionId: number; journalEntryId: number };
    expenseIds.push(result.operatingExpenseId); cashIds.push(result.cashTransactionId); journalIds.push(result.journalEntryId);
    const [expense] = await db.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id, result.operatingExpenseId));
    assert.equal(expense.paymentDate, "2099-08-02"); assert.equal(expense.bankTransactionId, bankId); assert.equal(expense.cashTransactionId, result.cashTransactionId);
    const [cash] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, result.cashTransactionId));
    assert.equal(cash.bankTransactionId, bankId); assert.ok(cash.journalEntryId);
    const [bankAfterExpense] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id,bankId));
    assert.equal(bankAfterExpense.journalEntryId,cash.journalEntryId);
  });

  it("rolls back a mismatched new expense without claiming the bank", async () => {
    const bankId = await bank("2099-08-03", 19_000, "mismatch");
    const response = await fetch(`${baseUrl}/api/bank-transactions/${bankId}/link-expense`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ description: "Should roll back", accountId, date: "2099-08-03", amount: 18_999 }),
    });
    assert.equal(response.status, 400);
    const [linked] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    assert.equal(linked.cashTransactionId, null); assert.equal(linked.transferredAt, null);
    assert.equal((await db.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.description, "Should roll back"))).length, 0);
    assert.equal((await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bankId))).length, 0);
    assert.equal((await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.description, "Should roll back"))).length, 0);
  });

  it("posts GL 1800 bank expenses as pending fixed assets and adopts cash/journal on registration", async () => {
    const [fixedAssetAccount] = await db.select({ id: chartOfAccountsTable.id })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1800"));
    assert.ok(fixedAssetAccount);
    const headers = { cookie, "content-type": "application/json" };
    const date = "2099-08-28";
    const bankForExisting = await bank(date, 180_000, "pending-fixed-asset-existing");
    const bankForNew = await bank(date, 240_000, "pending-fixed-asset-new");

    const [existingAsset] = await db.insert(fixedAssetsTable).values({
      name: "Unlinked Pending Laptop",
      unitPrice: 180_000,
      quantity: 1,
      date,
      purchased: false,
    }).returning();
    fixedAssetIds.push(existingAsset.id);

    const [postA, postB] = await Promise.all([
      fetch(`${baseUrl}/api/bank-transactions/${bankForExisting}/post-journal`, {
        method: "POST", headers, body: JSON.stringify({ accountId: fixedAssetAccount.id }),
      }),
      fetch(`${baseUrl}/api/bank-transactions/${bankForNew}/post-journal`, {
        method: "POST", headers, body: JSON.stringify({ accountId: fixedAssetAccount.id }),
      }),
    ]);
    assert.equal(postA.status, 200);
    assert.equal(postB.status, 200);
    const postedA = await postA.json() as { id: number; journalEntryId: number };
    const postedB = await postB.json() as { id: number; journalEntryId: number };
    journalIds.push(postedA.journalEntryId, postedB.journalEntryId);

    const pendingRes = await fetch(`${baseUrl}/api/fixed-assets/pending`, { headers });
    assert.equal(pendingRes.status, 200);
    const pendingList = await pendingRes.json() as Array<{ id: number; amount: number }>;
    assert.ok(pendingList.some((row) => row.id === bankForExisting && row.amount === 180_000));
    assert.ok(pendingList.some((row) => row.id === bankForNew && row.amount === 240_000));

    const sugRes = await fetch(`${baseUrl}/api/fixed-assets/pending/${bankForExisting}/suggestions`, { headers });
    assert.equal(sugRes.status, 200);
    const suggestions = await sugRes.json() as Array<{ id: number; linkable: boolean }>;
    assert.ok(suggestions.some((row) => row.id === existingAsset.id && row.linkable));

    const regExistingRes = await fetch(`${baseUrl}/api/fixed-assets/pending/${bankForExisting}/register`, {
      method: "POST", headers, body: JSON.stringify({ fixedAssetId: existingAsset.id }),
    });
    assert.equal(regExistingRes.status, 200);
    const regExisting = await regExistingRes.json() as { cashTransactionId: number; journalEntryId: number; fixedAssetId: number };
    cashIds.push(regExisting.cashTransactionId);
    assert.equal(regExisting.fixedAssetId, existingAsset.id);
    assert.equal(regExisting.journalEntryId, postedA.journalEntryId);

    const regNewRes = await fetch(`${baseUrl}/api/fixed-assets/pending/${bankForNew}/register`, {
      method: "POST", headers, body: JSON.stringify({
        name: "Pending Registered Printer",
        unitPrice: 240_000,
        quantity: 1,
        date,
        details: { category: "Тоног төхөөрөмж", location: "Оффис", commissionedAt: date, depreciationEnabled: false },
      }),
    });
    assert.equal(regNewRes.status, 200);
    const regNew = await regNewRes.json() as { cashTransactionId: number; journalEntryId: number; fixedAssetId: number };
    cashIds.push(regNew.cashTransactionId);
    fixedAssetIds.push(regNew.fixedAssetId);
    assert.equal(regNew.journalEntryId, postedB.journalEntryId);

    const pendingAfter = await (await fetch(`${baseUrl}/api/fixed-assets/pending`, { headers })).json() as Array<{ id: number }>;
    assert.ok(!pendingAfter.some((row) => row.id === bankForExisting || row.id === bankForNew));

    const [journalA] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, postedA.journalEntryId));
    assert.equal(journalA.sourceType, "fixed_asset");
    assert.equal(journalA.sourceId, existingAsset.id);
  });
});