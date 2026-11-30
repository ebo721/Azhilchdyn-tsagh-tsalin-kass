import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import {
  db, pool, usersTable, employeesTable, inventoryPurchasesTable, bankTransactionsTable,
  chartOfAccountsTable, receivablesTable, receivableAllocationsTable, journalEntriesTable,
  journalLinesTable, cashTransactionsTable,
} from "@workspace/db";
import { hashPassword } from "../src/lib/hr-session.js";
import { postJournalEntry } from "../src/lib/journal-posting.js";

const prefix = `inventory-ar-ui-${randomUUID()}`, password = "Test-inventory-ar-123";
let userId: number, employeeId: number, purchaseId: number, receivableId: number, bankId: number;
test.beforeAll(async () => {
  const [u] = await db.insert(usersTable).values({
    username: prefix, normalizedUsername: prefix, passwordHash: await hashPassword(password), role: "admin",
    menuPaths: ["/users", "/inventory?section=purchases", "/bank-transactions"],
  }).returning();
  userId = u.id;
  const [employee] = await db.insert(employeesTable).values({ name: prefix, role: "test", baseSalary: 0 }).returning();
  employeeId = employee.id;
  const accounts = await db.select().from(chartOfAccountsTable);
  const account = (code: string) => accounts.find(a => a.code === code)!.id;
  const origin = await db.transaction(tx => postJournalEntry(tx, {
    date: "2097-08-17", description: prefix, sourceType: prefix, sourceId: null, createdBy: null,
    lines: [
      { accountId: account("1200"), debit: 1_000_000, credit: 0, allocation: { kind: "create", partyType: "employee", employeeId } },
      { accountId: account("1010"), debit: 0, credit: 1_000_000 },
    ],
  }));
  const [r] = await db.select().from(receivablesTable).where(eq(receivablesTable.originJournalEntryId, origin.journalEntryId));
  receivableId = r.id;
  const [p] = await db.insert(inventoryPurchasesTable).values({
    materialType: "supply", documentName: prefix, date: "2097-08-18", totalAmount: 700_000, accountId: account("1510"),
  }).returning();
  purchaseId = p.id;
  const [bank] = await db.insert(bankTransactionsTable).values({
    description: prefix, fingerprint: prefix, account: "test", type: "expense", amount: 300_000,
    accountId: account("1510"),
    transactionAt: new Date("2097-08-18T10:00:00Z"),
  }).returning();
  bankId = bank.id;
});
test.afterAll(async () => {
  if (bankId) {
    await db.update(bankTransactionsTable).set({ cashTransactionId: null, journalEntryId: null, transferredAt: null }).where(eq(bankTransactionsTable.id, bankId));
    await db.delete(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bankId));
  }
  if (purchaseId) {
    await db.delete(cashTransactionsTable).where(and(eq(cashTransactionsTable.sourceType, "inventory_purchase"), eq(cashTransactionsTable.sourceKey, `purchase:${purchaseId}`)));
    await db.delete(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, purchaseId));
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
  if (employeeId) await db.delete(employeesTable).where(eq(employeesTable.id, employeeId));
  if (userId) await db.delete(usersTable).where(eq(usersTable.id, userId));
  await pool.end();
});
for (const width of [1440, 390]) {
  test(`${width}px: partial receivable payment, reopen, pending bank payment reuse and cancellation`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 950 });
    const login = await page.request.post("/api/auth/login", { data: { username: prefix, password } });
    expect(login.status()).toBe(200);
    const [initialBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    const posted = await page.request.post(`/api/bank-transactions/${bankId}/post-journal`, { data: { accountId: initialBank.accountId } });
    expect(posted.status()).toBe(200);
    const [pendingBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    await page.goto("/inventory?section=purchases");
    await page.getByTestId("tab-inventory-material-supply").click();
    await page.getByTestId("input-inventory-purchase-month").fill("2097-08");
    const row = page.getByTestId(`inventory-purchase-${width < 768 ? "mobile-" : ""}${purchaseId}`);
    await expect(row).toBeVisible();
    await row.getByTestId(`checkbox-inventory-payment-${purchaseId}`).click();
    await page.getByTestId("button-payment-method-receivable").click();
    await page.getByTestId("select-inventory-payment-employee").selectOption(String(employeeId));
    await page.getByTestId("select-inventory-payment-receivable").selectOption(String(receivableId));
    await page.getByTestId("input-inventory-receivable-date").fill("2097-08-18");
    await page.getByTestId("input-inventory-receivable-amount").fill("400000");
    expect(await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")).toBe(false);
    await page.screenshot({ path: test.info().outputPath("receivable-form.png") });
    const result = page.waitForResponse(r => r.url().endsWith(`/purchases/${purchaseId}/receivable-payment`) && r.request().method() === "POST");
    await page.getByTestId("button-confirm-inventory-payment").click();
    expect((await result).status()).toBe(200);
    await expect(page.getByTestId("form-inventory-payment")).toBeHidden();
    await expect(row.getByTestId(`status-inventory-payment-${purchaseId}`)).toContainText("Хэсэгчлэн");
    await row.getByTestId(`checkbox-inventory-payment-${purchaseId}`).click();
    await expect(page.getByTestId("inventory-receivable-history")).toContainText(prefix);
    await expect(page.getByTestId("inventory-payment-balances")).toContainText(/300.?000/);
    await page.getByTestId("button-cancel-inventory-payment").click();
    await page.reload();
    await page.getByTestId("tab-inventory-material-supply").click();
    await page.getByTestId("input-inventory-purchase-month").fill("2097-08");
    await expect(row.getByTestId(`status-inventory-payment-${purchaseId}`)).toContainText("Хэсэгчлэн");
    await row.getByTestId(`checkbox-inventory-payment-${purchaseId}`).click();
    await page.getByTestId(`button-select-inventory-bank-${bankId}`).click();
    const bankResult = page.waitForResponse(r => r.url().endsWith(`/purchases/${purchaseId}/payment`) && r.request().method() === "PUT");
    await page.getByTestId("button-confirm-inventory-payment").click();
    expect((await bankResult).status()).toBe(200);
    const [paidBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    expect(paidBank.cashTransactionId).toBe(pendingBank.cashTransactionId);
    expect(paidBank.journalEntryId).toBe(pendingBank.journalEntryId);
    expect((await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.bankTransactionId, bankId))).length).toBe(1);
    await expect(page.getByTestId("form-inventory-payment")).toBeHidden();
    await expect(row.getByTestId(`status-inventory-payment-${purchaseId}`)).toHaveText("Төлсөн");
    await row.getByTestId(`checkbox-inventory-payment-${purchaseId}`).click();
    await expect(page.getByTestId("inventory-receivable-history")).toContainText(prefix);
    expect(await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")).toBe(false);
    page.once("dialog", dialog => dialog.accept());
    const cancelled = page.waitForResponse(r => r.url().endsWith(`/purchases/${purchaseId}/payment`) && r.request().method() === "DELETE");
    await page.getByTestId("button-cancel-all-inventory-payments").click();
    expect((await cancelled).status()).toBe(200);
    await expect(page.getByTestId("form-inventory-payment")).toBeHidden();
    await expect(row.getByTestId(`status-inventory-payment-${purchaseId}`)).toHaveText("Төлөөгүй");
    const [r] = await db.select().from(receivablesTable).where(eq(receivablesTable.id, receivableId));
    expect(r.openAmount).toBe(1_000_000);
  });
}
