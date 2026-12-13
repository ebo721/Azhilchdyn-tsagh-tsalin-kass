import { eq, inArray } from "drizzle-orm";
import { bankTransactionsTable, cashClosuresTable, chartOfAccountsTable, db, operatingExpensesTable } from "@workspace/db";
import { operatingExpenseAccountingStatuses, type ExpenseAccountingStatus } from "./operating-expense-accounting.js";

export type OperatingExpenseBankSummary = {
  id: number;
  transactionAt: string;
  amount: number;
  counterparty: string;
  description: string;
  journalEntryId: number | null;
};

export async function operatingExpenseBankSummaries(bankIds: number[]): Promise<Map<number, OperatingExpenseBankSummary>> {
  const uniqueIds = [...new Set(bankIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (uniqueIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: bankTransactionsTable.id,
      transactionAt: bankTransactionsTable.transactionAt,
      amount: bankTransactionsTable.amount,
      counterparty: bankTransactionsTable.counterparty,
      description: bankTransactionsTable.description,
      journalEntryId: bankTransactionsTable.journalEntryId,
    })
    .from(bankTransactionsTable)
    .where(inArray(bankTransactionsTable.id, uniqueIds));
  return new Map(rows.map((row) => [row.id, {
    id: row.id,
    transactionAt: row.transactionAt instanceof Date ? row.transactionAt.toISOString() : String(row.transactionAt),
    amount: Number(row.amount),
    counterparty: row.counterparty ?? "",
    description: row.description ?? "",
    journalEntryId: row.journalEntryId ?? null,
  }]));
}

export async function isCashDateClosed(date: string) {
  const [closure] = await db
    .select({ id: cashClosuresTable.id })
    .from(cashClosuresTable)
    .where(eq(cashClosuresTable.date, date));
  return Boolean(closure);
}

export async function operatingExpenseResponse(
  row: typeof operatingExpensesTable.$inferSelect,
  category: string,
  status?: ExpenseAccountingStatus,
  bankTransaction?: OperatingExpenseBankSummary | null,
) {
  const accountingStatus = status ?? (await operatingExpenseAccountingStatuses([row.id])).get(row.id);
  if (!accountingStatus) throw new Error(`Operating expense ${row.id} accounting status is missing`);
  const resolvedBank = bankTransaction !== undefined
    ? bankTransaction
    : (row.bankTransactionId !== null
      ? (await operatingExpenseBankSummaries([row.bankTransactionId])).get(row.bankTransactionId) ?? null
      : null);
  return {
    ...row,
    category,
    accountingStatus,
    date: String(row.date),
    amount: Number(row.amount),
    paymentDate: row.paymentDate ? String(row.paymentDate) : null,
    paymentAmount: row.paymentAmount === null ? null : Number(row.paymentAmount),
    bankTransactionId: row.bankTransactionId,
    bankTransaction: resolvedBank,
    cashTransactionId: row.cashTransactionId,
    createdAt: String(row.createdAt),
  };
}

export async function operatingExpenseAccountName(accountId: number) {
  const [account] = await db
    .select({ name: chartOfAccountsTable.name })
    .from(chartOfAccountsTable)
    .where(eq(chartOfAccountsTable.id, accountId));
  if (!account) throw new Error(`Operating expense account ${accountId} is missing`);
  return account.name;
}