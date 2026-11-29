import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  db, pool, usersTable, inventorySuppliersTable, chartOfAccountsTable, bankTransactionsTable,
  cashTransactionsTable, journalEntriesTable, payablesTable, payableAllocationsTable,
} from "@workspace/db";
import { hashPassword } from "../src/lib/hr-session.js";
import { postJournalEntry, voidJournalEntry } from "../src/lib/journal-posting.js";

const prefix = `cash-payable-${randomUUID()}`;
const password = "Fixture-password-123";
const users: number[] = [], banks: number[] = [], debts: number[] = [];
const entries: number[] = [], cashIds: number[] = [];
const month = "2098-07";
let supplierId: number, bankAccountId: number, payableAccountId: number;
let partialBankId: number, splitBankId: number, splitEntryId: number;

async function payment(amount: number, date: string, settlements: { payableId: number; amount: number }[]) {
  const [bank] = await db.insert(bankTransactionsTable).values({
    type: "expense", amount, transactionAt: new Date(`${date}T09:00:00Z`),
    accountId: payableAccountId, account: prefix, counterparty: prefix,
    description: `${prefix} ${banks.length}`, fingerprint: randomUUID(),
  }).returning();
  banks.push(bank.id);
  const entry = await db.transaction(tx => postJournalEntry(tx, {
    date, description: bank.description, sourceType: "bank", sourceId: bank.id, createdBy: users[0],
    lines: [
      ...settlements.map(item => ({
        accountId: payableAccountId, debit: item.amount, credit: 0,
        allocation: { kind: "settle" as const, payableId: item.payableId },
      })),
      { accountId: bankAccountId, debit: 0, credit: amount },
    ],
  }));
  entries.push(entry.journalEntryId);
  await db.update(bankTransactionsTable).set({ journalEntryId: entry.journalEntryId }).where(eq(bankTransactionsTable.id, bank.id));
  return { bankId: bank.id, entryId: entry.journalEntryId };
}

test.beforeAll(async () => {
  for (const [role, menuPaths] of [
    ["accountant", ["/cash", "/bank-transactions", "/ar-ap"]],
    ["viewer", ["/cash"]],
    ["viewer", ["/bank-transactions"]],
    ["admin", ["/cash", "/bank-transactions", "/ar-ap"]],
  ] as const) {
    const username = `${prefix}-${users.length}`;
    const [user] = await db.insert(usersTable).values({
      username, normalizedUsername: username, role, menuPaths: [...menuPaths], passwordHash: await hashPassword(password),
    }).returning();
    users.push(user.id);
  }
  const [supplier] = await db.insert(inventorySuppliersTable).values({ name: prefix, normalizedName: prefix }).returning();
  supplierId = supplier.id;
  const accounts = await db.select().from(chartOfAccountsTable).where(inArray(chartOfAccountsTable.code, ["1010", "2000"]));
  bankAccountId = accounts.find(a => a.code === "1010")!.id;
  payableAccountId = accounts.find(a => a.code === "2000")!.id;
  for (let i = 0; i < 3; i++) {
    const origin = await db.transaction(tx => postJournalEntry(tx, {
      date: "2098-06-01", description: prefix, sourceType: "manual", sourceId: null, createdBy: users[0],
      lines: [
        { accountId: bankAccountId, debit: 100, credit: 0 },
        { accountId: payableAccountId, debit: 0, credit: 100, allocation: { kind: "create", partyType: "supplier", supplierId } },
      ],
    }));
    entries.push(origin.journalEntryId);
    const [debt] = await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, origin.journalEntryId));
    debts.push(debt.id);
  }
  partialBankId = (await payment(40, "2098-07-10", [{ payableId: debts[0], amount: 40 }])).bankId;
  const split = await payment(100, "2098-07-11", [{ payableId: debts[0], amount: 20 }, { payableId: debts[1], amount: 80 }]);
  splitBankId = split.bankId;
  splitEntryId = split.entryId;
  const voided = await payment(10, "2098-07-12", [{ payableId: debts[0], amount: 10 }]);
  const reversal = await db.transaction(tx => voidJournalEntry(tx, { journalEntryId: voided.entryId, voidedBy: users[0] }));
  entries.push(reversal.reversalEntryId);
  await payment(20, "2098-08-01", [{ payableId: debts[2], amount: 20 }]);
  // Merely assigning 2000, without a posted allocation, must never qualify.
  const [unposted] = await db.insert(bankTransactionsTable).values({
    type: "expense", amount: 7, transactionAt: new Date("2098-07-15T09:00:00Z"),
    accountId: payableAccountId, description: prefix, fingerprint: randomUUID(),
  }).returning();
  banks.push(unposted.id);
});

test.afterAll(async () => {
  if (banks.length) await db.update(bankTransactionsTable).set({ cashTransactionId: null }).where(inArray(bankTransactionsTable.id, banks));
  if (banks.length) await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.bankTransactionId, banks));
  if (cashIds.length) await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.id, cashIds));
  if (banks.length) await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, banks));
  if (entries.length) await db.delete(payableAllocationsTable).where(inArray(payableAllocationsTable.settlementJournalEntryId, entries));
  if (debts.length) await db.delete(payablesTable).where(inArray(payablesTable.id, debts));
  if (entries.length) await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, entries));
  if (supplierId) await db.delete(inventorySuppliersTable).where(eq(inventorySuppliersTable.id, supplierId));
  if (users.length) await db.delete(usersTable).where(inArray(usersTable.id, users));
  await pool.end();
});

test.beforeEach(async ({ page }) => {
  expect((await page.request.post("/api/auth/login", { data: { username: `${prefix}-0`, password } })).status()).toBe(200);
});

test("historical partial and multi-payable payments appear once without writes, excluding voids and other months", async ({ page }) => {
  const balancesBefore = await db.select().from(payablesTable).where(inArray(payablesTable.id, debts));
  const allocationsBefore = await db.select().from(payableAllocationsTable).where(inArray(payableAllocationsTable.payableId, debts));
  for (let i = 0; i < 2; i++) {
    const response = await page.request.get(`/api/cash/payable-settlements?month=${month}`);
    expect(response.status()).toBe(200);
    const rows = (await response.json()).filter((r: { bankTransaction: { id: number } }) => banks.includes(r.bankTransaction.id));
    expect(rows.map((r: { bankTransaction: { id: number } }) => r.bankTransaction.id)).toEqual([splitBankId, partialBankId]);
    expect(rows.map((r: { bankTransaction: { amount: number } }) => r.bankTransaction.amount)).toEqual([100, 40]);
  }
  expect(await db.select().from(payablesTable).where(inArray(payablesTable.id, debts))).toEqual(balancesBefore);
  expect(await db.select().from(payableAllocationsTable).where(inArray(payableAllocationsTable.payableId, debts))).toEqual(allocationsBefore);
  expect(await db.select().from(cashTransactionsTable).where(inArray(cashTransactionsTable.bankTransactionId, banks))).toHaveLength(0);
  expect((await page.request.get("/api/cash/payable-settlements?month=2098-13")).status()).toBe(400);
  expect((await page.request.get("/api/cash/payable-settlements")).status()).toBe(400);
});

test("existing cash links, shared journals, and unclear records cannot be counted twice", async ({ page }) => {
  const assertHidden = async (id: number) => {
    const response = await page.request.get(`/api/cash/payable-settlements?month=${month}`);
    expect(response.status()).toBe(200);
    expect((await response.json()).some((r: { bankTransaction: { id: number } }) => r.bankTransaction.id === id)).toBe(false);
  };
  for (const link of ["bank", "journal"] as const) {
    const [cash] = await db.insert(cashTransactionsTable).values({
      type: "expense", category: "Өглөг", description: prefix, amount: 100, date: "2098-07-11",
      bankTransactionId: link === "bank" ? splitBankId : null, journalEntryId: link === "journal" ? splitEntryId : null,
    }).returning();
    cashIds.push(cash.id);
    await assertHidden(splitBankId);
    await db.delete(cashTransactionsTable).where(eq(cashTransactionsTable.id, cash.id));
  }
  await db.update(bankTransactionsTable).set({ unclearAt: new Date() }).where(eq(bankTransactionsTable.id, partialBankId));
  await assertHidden(partialBankId);
  await db.update(bankTransactionsTable).set({ unclearAt: null }).where(eq(bankTransactionsTable.id, partialBankId));
});

test("cash-only viewer sees historical payments, filters, totals and read-only details after reload", async ({ page }) => {
  expect((await page.request.post("/api/auth/login", { data: { username: `${prefix}-1`, password } })).status()).toBe(200);
  expect((await page.request.get(`/api/cash/payable-settlements?month=${month}`)).status()).toBe(200);
  expect((await page.request.get("/api/bank-transactions")).status()).toBe(403);
  await page.setViewportSize({ width: 402, height: 874 });
  await page.goto("/cash");
  await page.getByTestId("input-cash-filter-month").fill(month);
  await page.getByTestId("select-cash-filter-category").selectOption("Өглөг");
  await expect(page.getByTestId(`row-cash-payable-${partialBankId}`)).toBeVisible();
  await expect(page.getByTestId(`row-cash-payable-${splitBankId}`)).toBeVisible();
  await expect(page.getByTestId("value-filtered-cash-expense")).toContainText("140");
  await page.getByTestId(`button-view-cash-payable-${partialBankId}`).click();
  await expect(page.getByTestId("cash-payable-detail")).toContainText(`#${partialBankId}`);
  await expect(page.getByTestId("cash-payable-detail")).toContainText(prefix);
  expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
  await page.getByRole("button", { name: "Хаах", exact: true }).click();
  await page.getByTestId("select-cash-filter-type").selectOption("income");
  await expect(page.getByTestId(`row-cash-payable-${partialBankId}`)).toHaveCount(0);
  await page.reload();
  await page.getByTestId("input-cash-filter-month").fill(month);
  await expect(page.getByTestId(`row-cash-payable-${partialBankId}`)).toBeVisible();
  expect((await page.request.post("/api/auth/login", { data: { username: `${prefix}-2`, password } })).status()).toBe(200);
  expect((await page.request.get(`/api/cash/payable-settlements?month=${month}`)).status()).toBe(403);
});

test("a new bank repayment creates one real cash posting and cancellation removes it", async ({ page }) => {
  const [bank] = await db.insert(bankTransactionsTable).values({
    type: "expense", amount: 5, transactionAt: new Date("2098-07-20T09:00:00Z"),
    accountId: payableAccountId, description: `${prefix} new`, fingerprint: randomUUID(),
  }).returning();
  banks.push(bank.id);
  const response = await page.request.post(`/api/bank-transactions/${bank.id}/post-journal`, {
    data: { accountId: payableAccountId, settlements: [{ payableId: debts[0], amount: 5 }] },
  });
  expect(response.status()).toBe(200);
  const { journalEntryId } = await response.json();
  entries.push(journalEntryId);
  const visible = await page.request.get(`/api/cash/payable-settlements?month=${month}`);
  expect(visible.status()).toBe(200);
  expect((await visible.json()).some((r: { bankTransaction: { id: number } }) => r.bankTransaction.id === bank.id)).toBe(false);
  const [debt] = await db.select().from(payablesTable).where(eq(payablesTable.id, debts[0]));
  expect(Number(debt.remainingBalance)).toBe(35);
  const cash = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bank.id));
  expect(cash).toHaveLength(1);
  expect(cash[0]).toMatchObject({ type: "expense", category: "Өглөг", amount: 5, journalEntryId });
  // Exercise the actual cancellation lifecycle rather than removing projection data.
  expect((await page.request.delete(`/api/bank-transactions/${bank.id}/journal`)).status()).toBe(403);
  expect((await page.request.post("/api/auth/login", { data: { username: `${prefix}-3`, password } })).status()).toBe(200);
  const cancelled = await page.request.delete(`/api/bank-transactions/${bank.id}/journal`);
  expect(cancelled.status()).toBe(200);
  const { reversalJournalEntryId } = await cancelled.json();
  entries.push(reversalJournalEntryId);
  const after = await page.request.get(`/api/cash/payable-settlements?month=${month}`);
  expect(after.status()).toBe(200);
  expect((await after.json()).some((r: { bankTransaction: { id: number } }) => r.bankTransaction.id === bank.id)).toBe(false);
  const [restored] = await db.select().from(payablesTable).where(eq(payablesTable.id, debts[0]));
  expect(Number(restored.remainingBalance)).toBe(40);
});
