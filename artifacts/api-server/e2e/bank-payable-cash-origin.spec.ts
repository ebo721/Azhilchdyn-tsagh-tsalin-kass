import { test, expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  db, pool, usersTable, bankTransactionsTable, inventorySuppliersTable, chartOfAccountsTable,
  cashTransactionsTable, cashClosuresTable, journalEntriesTable, journalLinesTable,
  payablesTable, payableAllocationsTable, operatingExpensesTable,
} from "@workspace/db";
import { hashPassword } from "../src/lib/hr-session.js";
import { postJournalEntry } from "../src/lib/journal-posting.js";

const prefix = `bank-payable-cash-${randomUUID()}`;
const password = "Fixture-password-123";
const users: number[] = [], banks: number[] = [], closureIds: number[] = [];
let supplierId: number, payableAccountId: number, fundingAccountId: number;
const month = "2097-03";

async function newBank(type: "income" | "expense" = "income", amount = 83.45, date = "2097-03-12") {
  const [bank] = await db.insert(bankTransactionsTable).values({
    type, amount, transactionAt: new Date(`${date}T08:23:00Z`), accountId: payableAccountId,
    counterparty: prefix, account: prefix, description: `${prefix} ${banks.length}`, fingerprint: randomUUID(),
  }).returning();
  banks.push(bank.id);
  return bank;
}
const input = () => ({ accountId: payableAccountId, allocation: { kind: "create", partyType: "supplier", supplierId } });
async function login(request: APIRequestContext, role: string) {
  expect((await request.post("/api/auth/login", { data: { username: `${prefix}-${role}`, password } })).status()).toBe(200);
}
test.beforeAll(async () => {
  for (const role of ["accountant", "admin", "viewer"] as const) {
    const [user] = await db.insert(usersTable).values({
      username: `${prefix}-${role}`, normalizedUsername: `${prefix}-${role}`, role,
      menuPaths: role === "viewer" ? ["/cash"] : ["/cash", "/bank-transactions", "/ar-ap", "/operating-expenses"],
      passwordHash: await hashPassword(password),
    }).returning();
    users.push(user.id);
  }
  const [supplier] = await db.insert(inventorySuppliersTable).values({ name: prefix, normalizedName: prefix }).returning();
  supplierId = supplier.id;
  const accounts = await db.select().from(chartOfAccountsTable).where(inArray(chartOfAccountsTable.code, ["1010", "2000"]));
  payableAccountId = accounts.find(a => a.code === "2000")!.id;
  fundingAccountId = accounts.find(a => a.code === "1010")!.id;
});
test.afterAll(async () => {
  const entries = users.length ? await db.select().from(journalEntriesTable).where(inArray(journalEntriesTable.createdBy, users)) : [];
  const ids = entries.map(row => row.id);
  if (closureIds.length) await db.delete(cashClosuresTable).where(inArray(cashClosuresTable.id, closureIds));
  if (banks.length) {
    await db.update(bankTransactionsTable).set({ cashTransactionId: null }).where(inArray(bankTransactionsTable.id, banks));
    await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.bankTransactionId, banks));
    await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, banks));
  }
  if (ids.length) {
    await db.delete(payableAllocationsTable).where(inArray(payableAllocationsTable.settlementJournalEntryId, ids));
    await db.delete(payablesTable).where(inArray(payablesTable.journalEntryId, ids));
    await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, ids));
  }
  if (supplierId) await db.delete(inventorySuppliersTable).where(eq(inventorySuppliersTable.id, supplierId));
  if (users.length) await db.delete(usersTable).where(inArray(usersTable.id, users));
  await pool.end();
});
test.beforeEach(async ({ page }) => { await login(page.request, "accountant"); });

test("bank payable creation and concurrent retry create one linked cash income and one payable journal", async ({ page }) => {
  const bank = await newBank();
  const responses = await Promise.all([1, 2].map(() => page.request.post(`/api/bank-transactions/${bank.id}/post-journal`, { data: input() })));
  expect(responses.map(r => r.status())).toEqual([200, 200]);
  const [posted] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bank.id));
  const cash = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bank.id));
  expect(cash).toHaveLength(1);
  expect(cash[0]).toMatchObject({
    type: "income", category: "Өглөг", amount: 83.45, date: "2097-03-12", incomeMonth: month,
    sourceType: "bank_payable", sourceKey: `bank-payable:${bank.id}`, journalEntryId: posted.journalEntryId,
  });
  expect(posted.cashTransactionId).toBe(cash[0].id);
  expect(posted.transferredAt).not.toBeNull();
  expect((await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, posted.journalEntryId!)))).toHaveLength(1);
  const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, posted.journalEntryId!));
  expect(lines).toHaveLength(2);
  expect(lines.find(line => line.accountId === fundingAccountId)?.debit).toBe(83.45);
  expect(lines.find(line => line.accountId === payableAccountId)?.credit).toBe(83.45);
  expect(await db.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.bankTransactionId, bank.id))).toHaveLength(0);
  const projection = await page.request.get(`/api/cash/payable-settlements?month=${month}`);
  expect(projection.status()).toBe(200);
  expect((await projection.json()).some((row: { bankTransaction: { id: number } }) => row.bankTransaction.id === bank.id)).toBe(false);
  await login(page.request, "viewer");
  const detail = await page.request.get(`/api/cash/transactions/${cash[0].id}`);
  expect(detail.status()).toBe(200);
  expect((await detail.json()).cashTransaction.transactionKind).toBe("bank_payable");
  await page.goto("/cash");
  await page.getByTestId("input-cash-filter-month").fill(month);
  await page.getByTestId("select-cash-filter-category").selectOption("Өглөг");
  await expect(page.getByTestId(`row-cash-${cash[0].id}`)).toBeVisible();
  await expect(page.getByTestId(`row-cash-payable-${bank.id}`)).toHaveCount(0);
  await page.getByTestId(`button-view-cash-${cash[0].id}`).click();
  await expect(page.getByTestId("cash-transaction-detail")).toContainText("Банкны өглөг");
});

test("closed-day or conflicting cash insertion rolls back the payable and journal", async ({ page }) => {
  const [closure] = await db.insert(cashClosuresTable).values({ date: "2097-03-14" }).returning();
  closureIds.push(closure.id);
  const closedBank = await newBank("income", 83.45, "2097-03-14");
  const closedResponse = await page.request.post(`/api/bank-transactions/${closedBank.id}/post-journal`, { data: input() });
  expect(closedResponse.status()).toBe(409);
  expect((await closedResponse.json()).error).toContain("Өндөрлөсөн");
  const origin = await newBank();
  expect((await page.request.post(`/api/bank-transactions/${origin.id}/post-journal`, { data: input() })).status()).toBe(200);
  const [originBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, origin.id));
  const [originDebt] = await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, originBank.journalEntryId!));
  const closedPayment = await newBank("expense", 10, "2097-03-14");
  expect((await page.request.post(`/api/bank-transactions/${closedPayment.id}/post-journal`, {
    data: { accountId: payableAccountId, allocation: { kind: "settle", payableId: originDebt.id } },
  })).status()).toBe(409);
  const [unchanged] = await db.select().from(payablesTable).where(eq(payablesTable.id, originDebt.id));
  expect(unchanged.remainingBalance).toBe(83.45);
  const conflictBank = await newBank();
  await db.insert(cashTransactionsTable).values({
    type: "income", category: "Өглөг", amount: 83.45, date: "2097-03-12", incomeMonth: month,
    description: prefix, bankTransactionId: conflictBank.id,
  });
  expect((await page.request.post(`/api/bank-transactions/${conflictBank.id}/post-journal`, { data: input() })).status()).toBe(409);
  for (const id of [closedBank.id, conflictBank.id]) {
    const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id));
    expect(bank.journalEntryId).toBeNull();
    expect(bank.cashTransactionId).toBeNull();
    const entries = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.sourceId, id));
    expect(entries.filter(entry => entry.sourceType === "bank")).toHaveLength(0);
  }
});

test("origin cancellation removes the cash mirror atomically and blocks detached cash or rewritten journals", async ({ page }) => {
  const bank = await newBank();
  expect((await page.request.post(`/api/bank-transactions/${bank.id}/post-journal`, { data: input() })).status()).toBe(200);
  const [posted] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bank.id));
  expect((await page.request.post(`/api/bank-transactions/${bank.id}/unlink-cash`)).status()).toBe(409);
  expect((await page.request.post(`/api/bank-transactions/${bank.id}/restore-cash-journal`, { data: { accountId: payableAccountId } })).status()).toBe(409);
  await login(page.request, "admin");
  expect((await page.request.delete(`/api/bank-transactions/${bank.id}/journal`)).status()).toBe(200);
  expect(await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, posted.cashTransactionId!))).toHaveLength(0);
  expect(await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, posted.journalEntryId!))).toHaveLength(0);
  const [entry] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, posted.journalEntryId!));
  expect(entry.status).toBe("void");
  const [cancelled] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bank.id));
  expect(cancelled.cashTransactionId).toBeNull();
  expect(cancelled.journalEntryId).toBeNull();
});

test("a payable with repayments cannot lose its originating cash or journal", async ({ page }) => {
  const bank = await newBank();
  expect((await page.request.post(`/api/bank-transactions/${bank.id}/post-journal`, { data: input() })).status()).toBe(200);
  const [posted] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bank.id));
  const [debt] = await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, posted.journalEntryId!));
  const outgoing = await newBank("expense", 30);
  expect((await page.request.post(`/api/bank-transactions/${outgoing.id}/post-journal`, {
    data: { accountId: payableAccountId, settlements: [{ payableId: debt.id, amount: 30 }] },
  })).status()).toBe(200);
  const retry = await page.request.post(`/api/bank-transactions/${outgoing.id}/post-journal`, {
    data: { accountId: payableAccountId, settlements: [{ payableId: debt.id, amount: 30 }] },
  });
  expect(retry.status()).toBe(200);
  const outgoingCash = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, outgoing.id));
  expect(outgoingCash).toHaveLength(1);
  expect(outgoingCash[0]).toMatchObject({ type: "expense", category: "Өглөг", amount: 30, incomeMonth: null });
  expect((await page.request.get("/api/operating-expenses")).status()).toBe(200);
  expect(await db.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.bankTransactionId, outgoing.id))).toHaveLength(0);
  const installment = await newBank("expense", 30);
  expect((await page.request.post(`/api/bank-transactions/${installment.id}/post-journal`, {
    data: { accountId: payableAccountId, allocation: { kind: "settle", payableId: debt.id } },
  })).status()).toBe(200);
  expect(await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, installment.id))).toHaveLength(1);
  await login(page.request, "admin");
  expect((await page.request.delete(`/api/bank-transactions/${bank.id}/journal`)).status()).toBe(409);
  expect(await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, posted.cashTransactionId!))).toHaveLength(1);
  const [entry] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, posted.journalEntryId!));
  expect(entry.status).toBe("posted");
  const [remaining] = await db.select().from(payablesTable).where(eq(payablesTable.id, debt.id));
  expect(Number(remaining.remainingBalance)).toBe(23.45);
  expect((await page.request.delete(`/api/bank-transactions/${installment.id}/journal`)).status()).toBe(200);
  expect(await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, installment.id))).toHaveLength(0);
  const [restored] = await db.select().from(payablesTable).where(eq(payablesTable.id, debt.id));
  expect(Number(restored.remainingBalance)).toBe(53.45);
});

test("one bank payment across several payables creates one cash expense, not one per allocation", async ({ page }) => {
  const payableIds: number[] = [];
  for (let i = 0; i < 2; i++) {
    const bank = await newBank();
    const response = await page.request.post(`/api/bank-transactions/${bank.id}/post-journal`, { data: input() });
    expect(response.status()).toBe(200);
    const { journalEntryId } = await response.json();
    const [debt] = await db.select().from(payablesTable).where(eq(payablesTable.journalEntryId, journalEntryId));
    payableIds.push(debt.id);
  }
  const outgoing = await newBank("expense", 100);
  const data = { accountId: payableAccountId, settlements: payableIds.map(payableId => ({ payableId, amount: 50 })) };
  expect((await page.request.post(`/api/bank-transactions/${outgoing.id}/post-journal`, { data })).status()).toBe(200);
  expect((await page.request.post(`/api/bank-transactions/${outgoing.id}/post-journal`, { data })).status()).toBe(200);
  const cash = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, outgoing.id));
  expect(cash).toHaveLength(1);
  expect(cash[0].amount).toBe(100);
  expect(await db.select().from(payableAllocationsTable).where(eq(payableAllocationsTable.settlementJournalEntryId, cash[0].journalEntryId!))).toHaveLength(2);
});

test("historical unmirrored bank payable origins are visible as income without backfill", async ({ page }) => {
  const bank = await newBank();
  const posted = await db.transaction(tx => postJournalEntry(tx, {
    date: "2097-03-12", description: bank.description, sourceType: "bank", sourceId: bank.id, createdBy: users[0],
    lines: [
      { accountId: fundingAccountId, debit: 83.45, credit: 0 },
      { accountId: payableAccountId, debit: 0, credit: 83.45, allocation: { kind: "create", partyType: "supplier", supplierId } },
    ],
  }));
  await db.update(bankTransactionsTable).set({ journalEntryId: posted.journalEntryId }).where(eq(bankTransactionsTable.id, bank.id));
  const response = await page.request.get(`/api/cash/payable-settlements?month=${month}`);
  expect(response.status()).toBe(200);
  expect((await response.json()).find((row: { bankTransaction: { id: number } }) => row.bankTransaction.id === bank.id)?.bankTransaction.type).toBe("income");
  await page.setViewportSize({ width: 402, height: 874 });
  await page.goto("/cash");
  await page.getByTestId("input-cash-filter-month").fill(month);
  await page.getByTestId("select-cash-filter-category").selectOption("Өглөг");
  await page.getByTestId("select-cash-filter-type").selectOption("income");
  await expect(page.getByTestId(`row-cash-payable-${bank.id}`)).toBeVisible();
  await expect(page.getByTestId(`row-cash-payable-${bank.id}`)).toContainText("Өглөг үүсгэсэн орлого");
  await page.getByTestId(`button-view-cash-payable-${bank.id}`).click();
  await expect(page.getByTestId("cash-payable-detail")).toContainText("Орлого · Өглөг үүсгэсэн");
  expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
  expect(await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bank.id))).toHaveLength(0);
});
