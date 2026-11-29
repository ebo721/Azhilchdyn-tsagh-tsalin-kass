import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, inArray, or } from "drizzle-orm";
import {
  db, pool, bankTransactionsTable, cashTransactionsTable, employeesTable, payrollAdjustmentsTable,
  journalEntriesTable, journalLinesTable, receivablesTable, receivableAllocationsTable,
  chartOfAccountsTable, usersTable, cashClosuresTable, operatingExpensesTable,
} from "@workspace/db";
import app from "../app.js";
import { createStaffSession, hrCookie } from "../lib/hr-session.js";
import { postJournalEntry } from "../lib/journal-posting.js";

const dev = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
const prod = process.env.PRODUCTION_DATABASE_URL && new URL(process.env.PRODUCTION_DATABASE_URL);
if (!dev || (prod && dev.hostname === prod.hostname && dev.pathname === prod.pathname)) throw new Error("Development database required");

describe("explicit bank salary overpayment to employee receivable", () => {
  const prefix = `salary-excess-${randomUUID()}`;
  const bankIds: number[] = [], employeeIds: number[] = [], userIds: number[] = [], closureIds: number[] = [];
  const accounts = new Map<string, number>();
  const cookies = new Map<string, string>();
  let server: Server, base: string;
  const call = (path: string, method = "GET", body?: unknown, role = "accountant") =>
    fetch(base + path, { method, headers: { cookie: cookies.get(role)!, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body) });
  const fixture = async (amount = 3186000) => {
    const [employee] = await db.insert(employeesTable).values({ name: `${prefix} ${employeeIds.length}`, role: "test", baseSalary: 2500000 }).returning();
    employeeIds.push(employee.id);
    const [adjustment] = await db.insert(payrollAdjustmentsTable).values({
      employeeId: employee.id, month: "2098-07", paidAmount: 2500000, paymentDate: "2098-07-21",
    }).returning();
    const [cash] = await db.insert(cashTransactionsTable).values({
      type: "expense", category: "Цалин", amount: 2500000, date: "2098-07-21",
      sourceType: "payroll", sourceKey: `2098-07:${employee.id}`, description: `${employee.name} · 2098-07 сарын цалин`,
    }).returning();
    const [bank] = await db.insert(bankTransactionsTable).values({
      type: "expense", amount, accountId: accounts.get("6000"), transactionAt: new Date("2098-07-20T12:00:00Z"),
      description: `${employee.name} цалин`, counterparty: employee.name, fingerprint: randomUUID(),
    }).returning();
    bankIds.push(bank.id);
    return { bank, cash, employee, adjustment };
  };
  const link = (bank: { id: number }, cash: { id: number }, confirmed = true, role = "accountant") =>
    call(`/bank-transactions/${bank.id}/link-cash`, "POST", { cashTransactionId: cash.id, overpaymentToReceivable: confirmed }, role);
  const state = async (bankId: number, cashId: number) => {
    const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
    const [cash] = await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, cashId));
    const extras = await db.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "payroll_overpayment"), eq(cashTransactionsTable.sourceKey, `bank:${bankId}`),
    ));
    const debts = bank.journalEntryId === null ? [] : await db.select().from(receivablesTable)
      .where(eq(receivablesTable.originJournalEntryId, bank.journalEntryId));
    return { bank, cash, extras, debts };
  };
  before(async () => {
    process.env.SESSION_SECRET = "salary-overpayment-integration";
    for (const role of ["admin", "accountant", "hr"]) {
      const username = `${prefix}-${role}`;
      const [user] = await db.insert(usersTable).values({ username, normalizedUsername: username, role, passwordHash: "test" }).returning();
      userIds.push(user.id);
      cookies.set(role, `${hrCookie.name}=${createStaffSession(user)}`);
    }
    for (const row of await db.select().from(chartOfAccountsTable).where(inArray(chartOfAccountsTable.code, ["6000", "1200", "1010", "6900"]))) {
      assert.ok(row.isActive); accounts.set(row.code, row.id);
    }
    assert.equal(accounts.size, 4);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });
  after(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (closureIds.length) await db.delete(cashClosuresTable).where(inArray(cashClosuresTable.id, closureIds));
    const entries = bankIds.length ? await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(or(
      and(eq(journalEntriesTable.sourceType, "bank_transaction"), inArray(journalEntriesTable.sourceId, bankIds)),
      eq(journalEntriesTable.sourceType, prefix),
      // Reversals retain the original source ID.
      and(eq(journalEntriesTable.sourceType, "reversal"), inArray(journalEntriesTable.sourceId, bankIds)),
    )) : [];
    const ids = entries.map(e => e.id);
    const reversalEntries = ids.length ? await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable)
      .where(and(eq(journalEntriesTable.sourceType, "reversal"), inArray(journalEntriesTable.sourceId, ids))) : [];
    ids.push(...reversalEntries.map(e => e.id));
    if (bankIds.length) await db.update(bankTransactionsTable).set({ cashTransactionId: null, journalEntryId: null }).where(inArray(bankTransactionsTable.id, bankIds));
    if (ids.length) {
      await db.delete(receivableAllocationsTable).where(inArray(receivableAllocationsTable.settlementJournalEntryId, ids));
      await db.delete(receivablesTable).where(inArray(receivablesTable.originJournalEntryId, ids));
    }
    const ownedCash = await db.select({ id: cashTransactionsTable.id }).from(cashTransactionsTable)
      .where(or(eq(cashTransactionsTable.sourceType, prefix),
        inArray(cashTransactionsTable.sourceKey, bankIds.map(id => `bank:${id}`)),
        inArray(cashTransactionsTable.sourceKey, employeeIds.map(id => `2098-07:${id}`))));
    if (ownedCash.length) {
      const cashIds = ownedCash.map(c => c.id);
      await db.delete(operatingExpensesTable).where(inArray(operatingExpensesTable.cashTransactionId, cashIds));
      await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.id, cashIds));
    }
    if (bankIds.length) await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, bankIds));
    if (ids.length) {
      await db.delete(journalLinesTable).where(inArray(journalLinesTable.journalEntryId, ids));
      await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, ids));
    }
    if (employeeIds.length) {
      await db.delete(payrollAdjustmentsTable).where(inArray(payrollAdjustmentsTable.employeeId, employeeIds));
      await db.delete(employeesTable).where(inArray(employeesTable.id, employeeIds));
    }
    if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    await pool.end();
  });
  it("requires explicit confirmation; then links once with salary/receivable/bank journal and unchanged payroll", async () => {
    const { bank, cash, employee, adjustment } = await fixture();
    assert.equal((await link(bank, cash, false)).status, 409);
    assert.equal((await state(bank.id, cash.id)).bank.journalEntryId, null);
    const suggestions = await call(`/bank-transactions/${bank.id}/cash-suggestions`);
    assert.equal(suggestions.status, 200);
    const suggestion = (await suggestions.json() as Array<{ id: number; overpaymentAmount: number }>).find(r => r.id === cash.id);
    assert.equal(suggestion?.overpaymentAmount, 686000);
    const responses = await Promise.all([link(bank, cash), link(bank, cash)]);
    for (const response of responses) assert.equal(response.status, 200, await response.clone().text());
    const s = await state(bank.id, cash.id);
    assert.equal(Number(s.cash.amount), 2500000);
    assert.equal(s.cash.sourceKey, cash.sourceKey);
    assert.equal(s.cash.date, cash.date);
    assert.equal(s.cash.bankTransactionId, bank.id);
    assert.equal(s.extras.length, 1);
    assert.equal(Number(s.extras[0].amount), 686000);
    assert.equal(s.debts.length, 1);
    assert.equal(s.debts[0].employeeId, employee.id);
    assert.equal(Number(s.debts[0].openAmount), 686000);
    const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, s.bank.journalEntryId!));
    assert.equal(lines.length, 3);
    for (const [code, debit, credit] of [["6000", 2500000, 0], ["1200", 686000, 0], ["1010", 0, 3186000]] as const) {
      const line = lines.find(l => l.accountId === accounts.get(code));
      assert.equal(Number(line?.debit), debit); assert.equal(Number(line?.credit), credit);
    }
    const [saved] = await db.select().from(payrollAdjustmentsTable).where(eq(payrollAdjustmentsTable.id, adjustment.id));
    assert.equal(Number(saved.paidAmount), 2500000);
    assert.deepEqual(saved.additionalPayments, []);
    const restore = await call(`/bank-transactions/${bank.id}/restore-cash-journal`, "POST", { accountId: accounts.get("6000") });
    assert.equal(restore.status, 200, await restore.clone().text());
    const entries = await db.select().from(journalEntriesTable).where(and(
      eq(journalEntriesTable.sourceType, "bank_transaction"), eq(journalEntriesTable.sourceId, bank.id),
    ));
    assert.equal(entries.length, 1);
    const detail = await call(`/cash/transactions/${s.extras[0].id}`, "GET", undefined, "admin");
    assert.equal(detail.status, 200, await detail.clone().text());
    const view = await detail.json() as { cashTransaction: { category: string; amount: number; editable: boolean }; bankTransaction: { id: number } };
    assert.equal(view.cashTransaction.category, "Авлага");
    assert.equal(view.cashTransaction.editable, false);
    assert.equal(view.bankTransaction.id, bank.id);
    assert.equal(Number(s.cash.amount) + Number(s.extras[0].amount), Number(bank.amount));
    assert.equal((await call(`/cash/transactions/${s.extras[0].id}`, "DELETE", undefined, "admin")).status, 409);
    for (const [source, id] of [["cash", s.extras[0].id], ["cash", cash.id], ["bank", bank.id]] as const) {
      assert.equal((await call(`/unclear-transactions/${source}/${id}`, "POST", {}, "admin")).status, 409);
    }
  });
  it("unlinks and relinks without losing the original salary or duplicating open receivables", async () => {
    const { bank, cash } = await fixture();
    assert.equal((await link(bank, cash)).status, 200);
    const old = await state(bank.id, cash.id);
    const response = await call(`/bank-transactions/${bank.id}/unlink-cash`, "POST", {}, "admin");
    assert.equal(response.status, 200, await response.clone().text());
    const unlinked = await state(bank.id, cash.id);
    assert.equal(unlinked.cash.bankTransactionId, null);
    assert.equal(Number(unlinked.cash.amount), 2500000);
    assert.equal(unlinked.extras.length, 0);
    assert.equal((await db.select().from(receivablesTable).where(eq(receivablesTable.id, old.debts[0].id))).length, 0);
    assert.equal((await link(bank, cash)).status, 200);
    const relinked = await state(bank.id, cash.id);
    assert.equal(relinked.extras.length, 1); assert.equal(relinked.debts.length, 1);
    assert.notEqual(relinked.bank.journalEntryId, old.bank.journalEntryId);
  });
  it("blocks unlink atomically after a receivable repayment", async () => {
    const { bank, cash } = await fixture();
    assert.equal((await link(bank, cash)).status, 200);
    const s = await state(bank.id, cash.id);
    await db.transaction(tx => postJournalEntry(tx, { date: "2098-07-22", description: prefix, sourceType: prefix, sourceId: bank.id,
      createdBy: null, lines: [
        { accountId: accounts.get("1010")!, debit: 100, credit: 0 },
        { accountId: accounts.get("1200")!, debit: 0, credit: 100, allocation: { kind: "settle", receivableId: s.debts[0].id } },
      ] }));
    assert.equal((await call(`/bank-transactions/${bank.id}/unlink-cash`, "POST", {}, "admin")).status, 409);
    const after = await state(bank.id, cash.id);
    assert.equal(after.bank.journalEntryId, s.bank.journalEntryId);
    assert.equal(after.extras.length, 1);
    assert.equal(Number(after.debts[0].openAmount), 685900);
  });
  it("rejects overpayment on a non-salary account or stale recorded payment without partial writes", async () => {
    const { bank, cash, employee, adjustment } = await fixture();
    await db.update(bankTransactionsTable).set({ accountId: accounts.get("6900") }).where(eq(bankTransactionsTable.id, bank.id));
    assert.equal((await link(bank, cash)).status, 409);
    const response = await call(`/bank-transactions/${bank.id}/cash-suggestions`);
    assert.equal((await response.json() as Array<{ id: number }>).some(r => r.id === cash.id), false);
    await db.update(bankTransactionsTable).set({ accountId: accounts.get("6000") }).where(eq(bankTransactionsTable.id, bank.id));
    await db.update(payrollAdjustmentsTable).set({ paidAmount: 2400000 }).where(eq(payrollAdjustmentsTable.id, adjustment.id));
    assert.equal((await link(bank, cash)).status, 409);
    assert.equal((await state(bank.id, cash.id)).bank.journalEntryId, null);
    assert.equal((await state(bank.id, cash.id)).extras.length, 0);
    await db.update(payrollAdjustmentsTable).set({ paidAmount: 2500000 }).where(eq(payrollAdjustmentsTable.id, adjustment.id));
    await db.update(employeesTable).set({ status: "inactive" }).where(eq(employeesTable.id, employee.id));
    assert.equal((await link(bank, cash)).status, 409);
    await db.update(employeesTable).set({ status: "active" }).where(eq(employeesTable.id, employee.id));
    await db.update(cashTransactionsTable).set({ sourceType: null }).where(eq(cashTransactionsTable.id, cash.id));
    assert.equal((await link(bank, cash)).status, 409);
  });
  it("protects both the bank day and original cash day", async () => {
    const { bank, cash } = await fixture();
    for (const date of ["2098-07-20", "2098-07-21"]) {
      const [closed] = await db.insert(cashClosuresTable).values({ date }).returning();
      closureIds.push(closed.id);
      assert.equal((await link(bank, cash)).status, 409);
      assert.equal((await state(bank.id, cash.id)).bank.journalEntryId, null);
      await db.delete(cashClosuresTable).where(eq(cashClosuresTable.id, closed.id));
    }
  });
  it("retains equal-amount linking and denies unauthorized linking", async () => {
    const { bank, cash } = await fixture(2500000);
    assert.equal((await link(bank, cash, false, "hr")).status, 403);
    assert.equal((await link(bank, cash, false)).status, 200);
    const s = await state(bank.id, cash.id);
    assert.equal(s.extras.length, 0); assert.equal(s.debts.length, 0);
    assert.equal((await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, s.bank.journalEntryId!))).length, 2);
  });
});
