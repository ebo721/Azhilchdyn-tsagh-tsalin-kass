import { test, expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  db, pool, usersTable, bankTransactionsTable, inventorySuppliersTable, chartOfAccountsTable,
  cashTransactionsTable, cashClosuresTable, journalEntriesTable, payablesTable, payableAllocationsTable,
} from "@workspace/db";
import { hashPassword } from "../src/lib/hr-session.js";
import { postJournalEntry } from "../src/lib/journal-posting.js";

const prefix = `payable-cash-backfill-${randomUUID()}`, password = "Fixture-password-123";
const month = "2086-02", date = `${month}-12`, endpoint = "/api/cash/bank-payables/backfill";
const users: number[] = [], banks: number[] = [], entries: number[] = [], closureIds: number[] = [];
let supplierId: number, payableAccountId: number, fundingAccountId: number;
async function login(request: APIRequestContext, role = "admin") {
  expect((await request.post("/api/auth/login", { data: { username: `${prefix}-${role}`, password } })).status()).toBe(200);
}
async function preview(request: APIRequestContext) {
  const response = await request.get(`${endpoint}?month=${month}`);
  expect(response.status()).toBe(200);
  return response.json();
}
test.beforeAll(async () => {
  for (const role of ["admin", "accountant", "viewer"] as const) {
    const [user] = await db.insert(usersTable).values({
      username: `${prefix}-${role}`, normalizedUsername: `${prefix}-${role}`, passwordHash: await hashPassword(password),
      role, menuPaths: ["/cash", "/bank-transactions"],
    }).returning();
    users.push(user.id);
  }
  const [supplier] = await db.insert(inventorySuppliersTable).values({ name: prefix, normalizedName: prefix }).returning();
  supplierId = supplier.id;
  const accounts = await db.select().from(chartOfAccountsTable).where(inArray(chartOfAccountsTable.code, ["1010", "2000"]));
  payableAccountId = accounts.find(row => row.code === "2000")!.id;
  fundingAccountId = accounts.find(row => row.code === "1010")!.id;
  const payableIds: number[] = [];
  for (const [type, amount] of [["income", 100], ["income", 80], ["expense", 180]] as const) {
    const [bank] = await db.insert(bankTransactionsTable).values({
      type, amount, accountId: payableAccountId, transactionAt: new Date(`${date}T09:00:00Z`),
      description: prefix, fingerprint: randomUUID(),
    }).returning();
    banks.push(bank.id);
    const posted = await db.transaction(tx => postJournalEntry(tx, {
      date, description: prefix, sourceType: "bank", sourceId: bank.id, createdBy: users[0],
      lines: type === "income" ? [
        { accountId: fundingAccountId, debit: amount, credit: 0 },
        { accountId: payableAccountId, debit: 0, credit: amount, allocation: { kind: "create", partyType: "supplier", supplierId } },
      ] : [
        { accountId: payableAccountId, debit: 100, credit: 0, allocation: { kind: "settle", payableId: payableIds[0] } },
        { accountId: payableAccountId, debit: 80, credit: 0, allocation: { kind: "settle", payableId: payableIds[1] } },
        { accountId: fundingAccountId, debit: 0, credit: amount },
      ],
    }));
    entries.push(posted.journalEntryId);
    await db.update(bankTransactionsTable).set({ journalEntryId: posted.journalEntryId }).where(eq(bankTransactionsTable.id, bank.id));
    if (type === "income") {
      const [payable] = await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, posted.journalEntryId));
      payableIds.push(payable.id);
    }
  }
  const [closed] = await db.insert(cashClosuresTable).values({ date }).returning();
  closureIds.push(closed.id);
});
test.afterAll(async () => {
  if (closureIds.length) await db.delete(cashClosuresTable).where(inArray(cashClosuresTable.id, closureIds));
  if (banks.length) {
    await db.update(bankTransactionsTable).set({ cashTransactionId: null }).where(inArray(bankTransactionsTable.id, banks));
    await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.bankTransactionId, banks));
    await db.delete(cashTransactionsTable).where(eq(cashTransactionsTable.description, `${prefix}-conflict`));
    await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, banks));
  }
  if (entries.length) {
    await db.delete(payableAllocationsTable).where(inArray(payableAllocationsTable.settlementJournalEntryId, entries));
    await db.delete(payablesTable).where(inArray(payablesTable.journalEntryId, entries));
    await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, entries));
  }
  if (supplierId) await db.delete(inventorySuppliersTable).where(eq(inventorySuppliersTable.id, supplierId));
  if (users.length) await db.delete(usersTable).where(inArray(usersTable.id, users));
  await pool.end();
});
test.beforeEach(async ({ page }) => { await login(page.request); });

test("only an administrator can inspect or apply historical cash backfill", async ({ page }) => {
  for (const role of ["accountant", "viewer"]) {
    await login(page.request, role);
    expect((await page.request.get(endpoint)).status()).toBe(403);
    expect((await page.request.post(endpoint, { data: { previewToken: "a".repeat(64), includeClosedDays: true, month } })).status()).toBe(403);
    await page.goto("/cash");
    await expect(page.getByTestId("button-bank-payable-backfill")).toHaveCount(0);
  }
});
test("preview reports fully paid historical origins and repayments without writing or reopening closed days", async ({ page }) => {
  const report = await preview(page.request);
  expect(report.readyCount).toBe(3);
  expect(report.income).toBe(180);
  expect(report.expense).toBe(180);
  expect(report.closedDates).toEqual([date]);
  expect(report.rows.map((row: { bankTransactionId: number }) => row.bankTransactionId)).toEqual(banks);
  const denied = await page.request.post(endpoint, { data: { previewToken: report.previewToken, includeClosedDays: false, month } });
  expect(denied.status()).toBe(409);
  expect(await db.select().from(cashTransactionsTable).where(inArray(cashTransactionsTable.bankTransactionId, banks))).toHaveLength(0);
  expect(await db.select().from(cashClosuresTable).where(eq(cashClosuresTable.id, closureIds[0]))).toHaveLength(1);
});
test("stale plans and orphan source links cannot create partial or duplicate mirrors", async ({ page }) => {
  const before = await preview(page.request);
  const [orphan] = await db.insert(cashTransactionsTable).values({
    type: "income", category: "Өглөг", date, incomeMonth: month, amount: 100, description: `${prefix}-conflict`,
    sourceType: "bank_payable", sourceKey: `bank-payable:${banks[0]}`,
  }).returning();
  try {
    expect((await page.request.post(endpoint, { data: { previewToken: before.previewToken, includeClosedDays: true, month } })).status()).toBe(409);
    const conflict = await preview(page.request);
    expect(conflict.conflictCount).toBe(1);
    expect((await page.request.post(endpoint, { data: { previewToken: conflict.previewToken, includeClosedDays: true, month } })).status()).toBe(409);
    expect(await db.select().from(cashTransactionsTable).where(inArray(cashTransactionsTable.bankTransactionId, banks))).toHaveLength(0);
  } finally { await db.delete(cashTransactionsTable).where(eq(cashTransactionsTable.id, orphan.id)); }
});
test("phone confirmation backfills one cash per bank transaction and retry changes no debts, journals or closures", async ({ page }) => {
  const debtBefore = await db.select().from(payablesTable).where(inArray(payablesTable.journalEntryId, entries));
  const allocationBefore = await db.select().from(payableAllocationsTable).where(inArray(payableAllocationsTable.settlementJournalEntryId, entries));
  const closureBefore = await db.select().from(cashClosuresTable).where(eq(cashClosuresTable.id, closureIds[0]));
  // Scope the real preview/apply requests to this suite's month, never live historical records.
  await page.route(`**${endpoint}`, async route => {
    const response = await route.fetch({
      url: new URL(`${endpoint}?month=${month}`, route.request().url()).href,
      ...(route.request().method() === "POST" ? { postData: JSON.stringify({ ...route.request().postDataJSON(), month }) } : {}),
    });
    await route.fulfill({ response });
  });
  await page.setViewportSize({ width: 402, height: 874 });
  await page.goto("/cash");
  await page.getByTestId("button-bank-payable-backfill").click();
  await expect(page.getByTestId(`backfill-bank-${banks[0]}`)).toBeVisible();
  await expect(page.getByTestId("button-apply-bank-payable-backfill")).toBeDisabled();
  await page.getByTestId("checkbox-backfill-closed-days").check();
  await page.getByTestId("button-apply-bank-payable-backfill").click();
  await expect(page.getByTestId("bank-payable-backfill-success")).toContainText("3 кассын гүйлгээ");
  expect(await page.evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
  const cash = await db.select().from(cashTransactionsTable).where(inArray(cashTransactionsTable.bankTransactionId, banks));
  expect(cash).toHaveLength(3);
  expect(cash.filter(row => row.type === "expense")).toHaveLength(1);
  expect(cash.every(row => row.category === "Өглөг" && row.sourceType === "bank_payable" && entries.includes(row.journalEntryId!))).toBe(true);
  const report = await preview(page.request);
  expect(report.readyCount).toBe(0);
  expect(report.existingCount).toBe(3);
  const again = await page.request.post(endpoint, { data: { previewToken: report.previewToken, includeClosedDays: true, month } });
  expect(again.status()).toBe(200);
  expect((await again.json()).createdCount).toBe(0);
  expect(await db.select().from(payablesTable).where(inArray(payablesTable.journalEntryId, entries))).toEqual(debtBefore);
  expect(await db.select().from(payableAllocationsTable).where(inArray(payableAllocationsTable.settlementJournalEntryId, entries))).toEqual(allocationBefore);
  expect(await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.createdBy, users[0]))).toHaveLength(3);
  expect(await db.select().from(cashClosuresTable).where(eq(cashClosuresTable.id, closureIds[0]))).toEqual(closureBefore);
});
