import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  db, pool, usersTable, employeesTable, inventorySuppliersTable, chartOfAccountsTable, bankTransactionsTable,
  journalEntriesTable, receivablesTable, payablesTable, receivableAllocationsTable, payableAllocationsTable,
} from "@workspace/db";
import { hashPassword } from "../src/lib/hr-session.js";
import { postJournalEntry } from "../src/lib/journal-posting.js";

const prefix = `bank-settle-ui-${randomUUID()}`;
const password = "Fixture-password-123";
const users: number[] = [], banks: number[] = [];
const account = new Map<string, number>(), targets: Record<string, number> = {};
let employeeId: number, supplierId: number, splitSupplierId: number;

test.beforeAll(async () => {
  for (const role of ["accountant", "viewer"] as const) {
    const [actor] = await db.insert(usersTable).values({
      username: `${prefix}-${role}`, normalizedUsername: `${prefix}-${role}`,
      passwordHash: await hashPassword(password), role, menuPaths: ["/bank-transactions", "/ar-ap"],
    }).returning();
    users.push(actor.id);
  }
  const [employee] = await db.insert(employeesTable).values({ name: prefix, role: "test", baseSalary: 0 }).returning();
  employeeId = employee.id;
  const [supplier] = await db.insert(inventorySuppliersTable).values({ name: prefix, normalizedName: prefix }).returning();
  supplierId = supplier.id;
  const [splitSupplier] = await db.insert(inventorySuppliersTable).values({ name: `${prefix} split`, normalizedName: `${prefix} split` }).returning();
  splitSupplierId = splitSupplier.id;
  for (const row of await db.select().from(chartOfAccountsTable).where(inArray(chartOfAccountsTable.code, ["1010", "1200", "2000"]))) account.set(row.code, row.id);
  for (const [name, payable, amount, date] of [
    ["receivable", false, 100.25, "2099-04-01"],
    ["payable", true, 100.25, "2099-03-01"],
    ["retry", false, 100.25, "2099-04-01"],
    ["little", false, 5.25, "2099-04-01"],
    ["future", false, 100.25, "2099-04-20"],
    ["splitr1", false, 100.25, "2099-04-01"],
    ["splitr2", false, 100.25, "2099-04-01"],
    ["splitp1", true, 100.25, "2099-04-01"],
    ["splitp2", true, 100.25, "2099-03-30"],
  ] as const) {
    const allocation = payable ? { kind: "create" as const, partyType: "supplier" as const, supplierId: name.startsWith("splitp") ? splitSupplierId : supplierId }
      : { kind: "create" as const, partyType: "employee" as const, employeeId };
    const entry = await db.transaction(tx => postJournalEntry(tx, {
      date, description: `${prefix} ${name}`, sourceType: "manual", sourceId: null, createdBy: users[0],
      lines: payable
        ? [{ accountId: account.get("1010")!, debit: amount, credit: 0 }, { accountId: account.get("2000")!, debit: 0, credit: amount, allocation }]
        : [{ accountId: account.get("1200")!, debit: amount, credit: 0, allocation }, { accountId: account.get("1010")!, debit: 0, credit: amount }],
    }));
    const [debt] = payable
      ? await db.select({ id: payablesTable.id }).from(payablesTable).where(eq(payablesTable.journalEntryId, entry.journalEntryId))
      : await db.select({ id: receivablesTable.id }).from(receivablesTable).where(eq(receivablesTable.originJournalEntryId, entry.journalEntryId));
    targets[name] = debt.id;
  }
  for (const [name, amount, date] of [
    ["employeePay1", 100.25, "2099-04-01"],
    ["employeePay2", 100.25, "2099-03-30"],
  ] as const) {
    const entry = await db.transaction(tx => postJournalEntry(tx, {
      date, description: `${prefix} ${name}`, sourceType: "manual", sourceId: null, createdBy: users[0],
      lines: [
        { accountId: account.get("1010")!, debit: amount, credit: 0 },
        { accountId: account.get("2000")!, debit: 0, credit: amount, allocation: { kind: "create", partyType: "employee", employeeId } },
      ],
    }));
    const [debt] = await db.select({ id: payablesTable.id }).from(payablesTable).where(eq(payablesTable.journalEntryId, entry.journalEntryId));
    targets[name] = debt.id;
  }
  for (const [type, amount] of [
    ["income", 40.25], ["expense", 100.25], ["income", 30.25],
    ["income", 10], ["income", 10], ["income", 20],
    ["income", 140.5], ["expense", 140.5], ["expense", 100.25], ["expense", 201.75], ["expense", 140.5],
  ] as const) {
    const [bank] = await db.insert(bankTransactionsTable).values({
      type, amount, transactionAt: new Date("2099-04-13T08:23:00Z"),
      account: prefix, counterparty: prefix, description: `${prefix} bank${banks.length}`, fingerprint: randomUUID(),
    }).returning();
    banks.push(bank.id);
  }
});

test.afterAll(async () => {
  const entries = await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(inArray(journalEntriesTable.createdBy, users));
  const ids = entries.map(e => e.id);
  if (banks.length) await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, banks));
  if (ids.length) {
    await db.delete(receivableAllocationsTable).where(inArray(receivableAllocationsTable.settlementJournalEntryId, ids));
    await db.delete(payableAllocationsTable).where(inArray(payableAllocationsTable.settlementJournalEntryId, ids));
    await db.delete(receivablesTable).where(inArray(receivablesTable.originJournalEntryId, ids));
    await db.delete(payablesTable).where(inArray(payablesTable.journalEntryId, ids));
    await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, ids));
  }
  if (employeeId) await db.delete(employeesTable).where(eq(employeesTable.id, employeeId));
  if (supplierId) await db.delete(inventorySuppliersTable).where(eq(inventorySuppliersTable.id, supplierId));
  if (splitSupplierId) await db.delete(inventorySuppliersTable).where(eq(inventorySuppliersTable.id, splitSupplierId));
  if (users.length) await db.delete(usersTable).where(inArray(usersTable.id, users));
  await pool.end();
});

test.beforeEach(async ({ page }) => {
  expect((await page.request.post("/api/auth/login", { data: { username: `${prefix}-accountant`, password } })).status()).toBe(200);
});

test("AR/AP totals follow the selected counterparty filter", async ({ page }) => {
  const response = await page.request.get("/api/journal/receivables?status=all");
  expect(response.status()).toBe(200);
  const rows = await response.json() as { partyType: string; partyId: number; originalAmount: number; openAmount: number }[];
  const ownRows = rows.filter((item) => item.partyType === "employee" && item.partyId === employeeId);
  const format = (value: number) => `${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)} ₮`;
  await page.goto("/ar-ap");
  await expect(page.getByTestId("section-ar-ap-totals")).toBeVisible();
  await page.getByLabel("Ажилтан / харилцагч").selectOption(`employee:${employeeId}`);
  await expect(page.getByTestId("total-ar-ap-original")).toHaveText(format(ownRows.reduce((sum, item) => sum + item.originalAmount, 0)));
  await expect(page.getByTestId("total-ar-ap-remaining")).toHaveText(format(ownRows.reduce((sum, item) => sum + item.openAmount, 0)));

  const payableResponse = await page.request.get("/api/journal/payables?status=all");
  expect(payableResponse.status()).toBe(200);
  const payableRows = await payableResponse.json() as { partyType: string; partyId: number; originalAmount: number; remainingBalance: number }[];
  const ownPayables = payableRows.filter((item) => item.partyType === "supplier" && item.partyId === supplierId);
  await page.getByTestId("tab-ar-ap-payables").click();
  await page.getByLabel("Ажилтан / харилцагч").selectOption(`supplier:${supplierId}`);
  await expect(page.getByTestId("total-ar-ap-original")).toHaveText(format(ownPayables.reduce((sum, item) => sum + item.originalAmount, 0)));
  await expect(page.getByTestId("total-ar-ap-remaining")).toHaveText(format(ownPayables.reduce((sum, item) => sum + item.remainingBalance, 0)));
});

test("bank list applies income to an existing receivable, persists partial balance and hides the action on reload", async ({ page }) => {
  await page.goto("/bank-transactions");
  await page.locator('input[type="month"]').fill("2099-04");
  await page.getByTestId(`settle-bank-debt-${banks[0]}`).click();
  await expect(page.getByTestId("section-bank-ar-ap-fixed").locator("input")).toHaveCount(0);
  await expect(page.getByTestId("text-bank-ar-ap-amount")).toContainText("40.25");
  await page.getByTestId("input-bank-settlement-search").fill(prefix);
  await page.getByTestId("select-bank-settlement-target").selectOption(String(targets.receivable));
  await expect(page.getByTestId("text-bank-settlement-balance")).toContainText("60 ₮");
  await page.getByTestId("button-submit-bank-settlement").click();
  await expect(page.getByTestId("form-bank-settlement")).toHaveCount(0);
  const [debt] = await db.select().from(receivablesTable).where(eq(receivablesTable.id, targets.receivable));
  expect(Number(debt.openAmount)).toBe(60);
  const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, banks[0]));
  const [entry] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, bank.journalEntryId!));
  expect(entry.date).toBe("2099-04-13");
  expect(bank.cashTransactionId).toBeNull();
  await page.reload();
  await page.locator('input[type="month"]').fill("2099-04");
  await expect(page.getByTestId(`settle-bank-debt-${banks[0]}`)).toHaveCount(0);
});

test("journal review applies expense to a supplier payable and closes it", async ({ page }) => {
  await page.goto("/bank-transactions/journal-review");
  await page.getByTestId(`settle-bank-debt-${banks[1]}`).click();
  await page.getByTestId("select-bank-payable-mode").selectOption("supplier");
  await page.getByTestId("select-bank-settlement-target").selectOption(String(targets.payable));
  await expect(page.getByTestId("text-bank-settlement-balance")).toContainText("0 ₮");
  await expect(page.getByTestId("text-bank-settlement-total")).toContainText("0 ₮");
  await page.getByTestId("button-submit-bank-settlement").click();
  await expect(page.getByTestId("form-bank-settlement")).toHaveCount(0);
  const [debt] = await db.select().from(payablesTable).where(eq(payablesTable.id, targets.payable));
  expect(Number(debt.remainingBalance)).toBe(0);
  expect(debt.status).toBe("closed");
  await page.reload();
  await expect(page.getByTestId(`settle-bank-debt-${banks[1]}`)).toHaveCount(0);
});

test("employee payable API rejects non-FIFO allocations and payments above that employee's balance", async ({ page }) => {
  const wrongOrder = await page.request.post(`/api/bank-transactions/${banks[8]}/post-journal`, {
    data: { accountId: account.get("2000"), settlements: [{ amount: 100.25, payableId: targets.employeePay1 }] },
  });
  expect(wrongOrder.status()).toBe(409);
  const [wrongOrderBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, banks[8]));
  expect(wrongOrderBank.journalEntryId).toBeNull();

  const overpayment = await page.request.post(`/api/bank-transactions/${banks[9]}/post-journal`, {
    data: { accountId: account.get("2000"), settlements: [
      { amount: 100.25, payableId: targets.employeePay2 },
      { amount: 101.5, payableId: targets.employeePay1 },
    ] },
  });
  expect(overpayment.status()).toBe(409);
  const [overpaymentBank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, banks[9]));
  expect(overpaymentBank.journalEntryId).toBeNull();
  const debts = await db.select().from(payablesTable).where(inArray(payablesTable.id, [targets.employeePay1, targets.employeePay2]));
  expect(debts.every((debt) => Number(debt.remainingBalance) === 100.25)).toBe(true);
});

test("over-balance and future-origin targets cannot be submitted", async ({ page }) => {
  await page.goto("/bank-transactions/journal-review");
  await page.getByTestId(`settle-bank-debt-${banks[3]}`).click();
  await expect(page.getByTestId("select-bank-settlement-target").locator(`option[value="${targets.future}"]`)).toBeDisabled();
  await page.getByTestId("select-bank-settlement-target").selectOption(String(targets.little));
  await expect(page.getByTestId("text-bank-settlement-error")).toContainText("их байна");
  await expect(page.getByTestId("button-submit-bank-settlement")).toBeDisabled();
  const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, banks[3]));
  expect(bank.journalEntryId).toBeNull();
});

test("phone retains selected debt on failure, and retry reduces the balance once", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.goto("/bank-transactions/journal-review");
  await page.getByTestId(`settle-bank-debt-${banks[2]}`).click();
  await page.getByTestId("select-bank-settlement-target").selectOption(String(targets.retry));
  const submit = page.getByTestId("button-submit-bank-settlement");
  const box = await submit.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(402);
  const path = `**/api/bank-transactions/${banks[2]}/post-journal`;
  await page.route(path, route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Fixture failure" }) }));
  await submit.click();
  await expect(page.getByTestId("text-bank-settlement-server-error")).toContainText("Fixture failure");
  await expect(page.getByTestId("select-bank-settlement-target")).toHaveValue(String(targets.retry));
  await page.unroute(path);
  await submit.click();
  await expect(page.getByTestId("form-bank-settlement")).toHaveCount(0);
  const [debt] = await db.select().from(receivablesTable).where(eq(receivablesTable.id, targets.retry));
  expect(Number(debt.openAmount)).toBe(70);
});

test("fast reopen hides cached balances until current debt data arrives", async ({ page }) => {
  await page.goto("/bank-transactions/journal-review");
  const open = page.getByTestId(`settle-bank-debt-${banks[4]}`);
  await open.click();
  await page.getByTestId("select-bank-settlement-target").selectOption(String(targets.receivable));
  await expect(page.getByTestId("text-bank-settlement-balance")).toBeVisible();
  await page.getByTestId("button-cancel-bank-settlement").click();
  const paid = await page.request.post(`/api/bank-transactions/${banks[5]}/post-journal`, {
    data: { accountId: account.get("1200"), allocation: { kind: "settle", receivableId: targets.receivable } },
  });
  expect(paid.status()).toBe(200);
  const [debt] = await db.select().from(receivablesTable).where(eq(receivablesTable.id, targets.receivable));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const path = "**/api/journal/receivables**";
  await page.route(path, async route => { await gate; await route.continue(); });
  await open.click();
  await expect(page.getByTestId("select-bank-settlement-target")).toHaveCount(0);
  await expect(page.getByTestId("text-bank-settlement-balance")).toHaveCount(0);
  await expect(page.getByTestId("button-submit-bank-settlement")).toBeDisabled();
  release();
  await page.getByTestId("select-bank-settlement-target").selectOption(String(targets.receivable));
  const current = new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 2 }).format(Number(debt.openAmount));
  await expect(page.getByTestId("text-bank-settlement-balance")).toContainText(`Одоогийн үлдэгдэл: ${current} ₮`);
  await page.unroute(path);
});

test("viewer has no creation or settlement actions on either bank screen", async ({ page }) => {
  expect((await page.request.post("/api/auth/login", { data: { username: `${prefix}-viewer`, password } })).status()).toBe(200);
  for (const path of ["/bank-transactions", "/bank-transactions/journal-review"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('[data-testid^="settle-bank-debt-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="button-create-bank-debt-"]')).toHaveCount(0);
  }
});

test("bank list splits income across two debts, validates totals and duplicates, and persists after reload", async ({ page }) => {
  await page.goto("/bank-transactions");
  await page.locator('input[type="month"]').fill("2099-04");
  await page.getByTestId(`settle-bank-debt-${banks[6]}`).click();
  await page.getByTestId("select-bank-settlement-target").selectOption(String(targets.splitr1));
  await page.getByTestId("input-bank-settlement-amount").fill("100.25");
  await expect(page.getByTestId("button-submit-bank-settlement")).toBeDisabled();
  await expect(page.getByTestId("text-bank-settlement-total")).toContainText("40.25");
  await page.getByTestId("button-add-bank-settlement").click();
  await expect(page.getByTestId("input-bank-settlement-amount-1")).toHaveValue("40.25");
  await expect(page.getByTestId("select-bank-settlement-target-1").locator(`option[value="${targets.splitr1}"]`)).toBeDisabled();
  await page.getByTestId("select-bank-settlement-target-1").selectOption(String(targets.splitr2));
  await expect(page.getByTestId("text-bank-settlement-balance")).toContainText("бүрэн хасагдана");
  await expect(page.getByTestId("text-bank-settlement-balance-1")).toContainText("60 ₮");
  await page.getByTestId("input-bank-settlement-amount-1").fill("40.26");
  await expect(page.getByTestId("button-submit-bank-settlement")).toBeDisabled();
  await page.getByTestId("button-remove-bank-settlement-1").click();
  await expect(page.getByTestId("select-bank-settlement-target-1")).toHaveCount(0);
  await page.getByTestId("button-add-bank-settlement").click();
  await page.getByTestId("select-bank-settlement-target-1").selectOption(String(targets.splitr2));
  const response = page.waitForResponse(r => r.url().endsWith(`/bank-transactions/${banks[6]}/post-journal`) && r.request().method() === "POST");
  await page.getByTestId("button-submit-bank-settlement").click();
  const posted = await response;
  expect(posted.status()).toBe(200);
  expect(posted.request().postDataJSON().settlements).toEqual([
    { amount: 100.25, receivableId: targets.splitr1 }, { amount: 40.25, receivableId: targets.splitr2 },
  ]);
  await expect(page.getByTestId("form-bank-settlement")).toHaveCount(0);
  const debts = await db.select().from(receivablesTable).where(inArray(receivablesTable.id, [targets.splitr1, targets.splitr2]));
  expect(Number(debts.find(d => d.id === targets.splitr1)!.openAmount)).toBe(0);
  expect(Number(debts.find(d => d.id === targets.splitr2)!.openAmount)).toBe(60);
  await page.reload();
  await page.locator('input[type="month"]').fill("2099-04");
  await expect(page.getByTestId(`settle-bank-debt-${banks[6]}`)).toHaveCount(0);
});

test("supplier payable settlement still lets accountants choose debts manually", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.goto("/bank-transactions/journal-review");
  await page.getByTestId(`settle-bank-debt-${banks[7]}`).click();
  await page.getByTestId("select-bank-payable-mode").selectOption("supplier");
  await page.getByTestId("input-bank-settlement-search").fill(prefix);
  await page.getByTestId("select-bank-settlement-target").selectOption(String(targets.splitp1));
  await page.getByTestId("input-bank-settlement-amount").fill("100.25");
  await page.getByTestId("button-add-bank-settlement").click();
  await page.getByTestId("select-bank-settlement-target-1").selectOption(String(targets.splitp2));
  const submit = page.getByTestId("button-submit-bank-settlement");
  await submit.scrollIntoViewIfNeeded();
  const box = await submit.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(402);
  await expect(page.getByTestId("input-bank-settlement-amount-1")).toHaveValue("40.25");
  await submit.click();
  await expect(page.getByTestId("form-bank-settlement")).toHaveCount(0);
  const debts = await db.select().from(payablesTable).where(inArray(payablesTable.id, [targets.splitp1, targets.splitp2]));
  expect(Number(debts.find(d => d.id === targets.splitp1)!.remainingBalance)).toBe(0);
  expect(Number(debts.find(d => d.id === targets.splitp2)!.remainingBalance)).toBe(60);
});

test("employee payable settlement automatically allocates FIFO to the oldest debt", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.goto("/bank-transactions/journal-review");
  await page.getByTestId(`settle-bank-debt-${banks[10]}`).click();
  await page.getByTestId("select-bank-settlement-party").selectOption(`employee:${employeeId}`);
  await expect(page.getByTestId(`bank-fifo-allocation-${targets.employeePay2}`)).toContainText("100.25 ₮");
  await expect(page.getByTestId(`bank-fifo-allocation-${targets.employeePay1}`)).toContainText("40.25 ₮");
  await expect(page.locator('[data-testid^="bank-fifo-allocation-"]')).toHaveCount(2);
  const submit = page.getByTestId("button-submit-bank-settlement");
  await submit.scrollIntoViewIfNeeded();
  const box = await submit.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(402);
  const path = `**/api/bank-transactions/${banks[10]}/post-journal`;
  await page.route(path, route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Split fixture failure" }) }));
  await submit.click();
  await expect(page.getByTestId("text-bank-settlement-server-error")).toContainText("Split fixture failure");
  await expect(page.getByTestId("select-bank-settlement-party")).toHaveValue(`employee:${employeeId}`);
  await expect(page.getByTestId(`bank-fifo-allocation-${targets.employeePay2}`)).toBeVisible();
  await page.unroute(path);
  const response = page.waitForResponse(r => r.url().endsWith(`/bank-transactions/${banks[10]}/post-journal`) && r.request().method() === "POST");
  await submit.click();
  const posted = await response;
  expect(posted.status()).toBe(200);
  expect(posted.request().postDataJSON().settlements).toEqual([
    { payableId: targets.employeePay2, amount: 100.25 },
    { payableId: targets.employeePay1, amount: 40.25 },
  ]);
  await expect(page.getByTestId("form-bank-settlement")).toHaveCount(0);
  const debts = await db.select().from(payablesTable).where(inArray(payablesTable.id, [targets.employeePay1, targets.employeePay2]));
  expect(Number(debts.find(d => d.id === targets.employeePay2)!.remainingBalance)).toBe(0);
  expect(Number(debts.find(d => d.id === targets.employeePay1)!.remainingBalance)).toBe(60);
  await page.reload();
  await expect(page.getByTestId(`settle-bank-debt-${banks[10]}`)).toHaveCount(0);
});
