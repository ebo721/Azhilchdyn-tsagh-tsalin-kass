import { desc, eq, inArray, isNull } from "drizzle-orm";
import { bankTransactionsTable, cashClosuresTable, chartOfAccountsTable, db, operatingExpenseEtaxReceiptsTable, operatingExpensesTable } from "@workspace/db";
import { operatingExpenseAccountingStatuses, type ExpenseAccountingStatus } from "./operating-expense-accounting.js";

export type OperatingExpenseEtaxReceiptSummary = {
  id: number;
  operatingExpenseId: number | null;
  ddtd: string;
  receiptDate: string;
  vendorName: string;
  vendorTin: string;
  vatAmount: number;
  totalAmount: number;
  taxType: string;
  source: string;
  status: string;
  matchType: "auto" | "manual" | "created" | "unlinked";
  confirmedAt: string;
};

export function formatOperatingExpenseEtaxReceipt(
  row: typeof operatingExpenseEtaxReceiptsTable.$inferSelect,
): OperatingExpenseEtaxReceiptSummary {
  const matchType = row.matchType === "manual" || row.matchType === "created" || row.matchType === "unlinked"
    ? row.matchType
    : "auto";
  return {
    id: row.id,
    operatingExpenseId: row.operatingExpenseId ?? null,
    ddtd: row.ddtd,
    receiptDate: String(row.receiptDate),
    vendorName: row.vendorName,
    vendorTin: row.vendorTin,
    vatAmount: Number(row.vatAmount),
    totalAmount: Number(row.totalAmount),
    taxType: row.taxType,
    source: row.source,
    status: row.status,
    matchType,
    confirmedAt: row.confirmedAt instanceof Date ? row.confirmedAt.toISOString() : String(row.confirmedAt),
  };
}

export async function listUnlinkedOperatingExpenseEtaxReceipts(): Promise<OperatingExpenseEtaxReceiptSummary[]> {
  const rows = await db
    .select()
    .from(operatingExpenseEtaxReceiptsTable)
    .where(isNull(operatingExpenseEtaxReceiptsTable.operatingExpenseId))
    .orderBy(desc(operatingExpenseEtaxReceiptsTable.receiptDate), desc(operatingExpenseEtaxReceiptsTable.id));
  return rows.map(formatOperatingExpenseEtaxReceipt);
}

export async function operatingExpenseEtaxReceipts(expenseIds: number[]): Promise<Map<number, OperatingExpenseEtaxReceiptSummary[]>> {
  const uniqueIds = [...new Set(expenseIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (uniqueIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(operatingExpenseEtaxReceiptsTable)
    .where(inArray(operatingExpenseEtaxReceiptsTable.operatingExpenseId, uniqueIds))
    .orderBy(desc(operatingExpenseEtaxReceiptsTable.receiptDate), desc(operatingExpenseEtaxReceiptsTable.id));
  const map = new Map<number, OperatingExpenseEtaxReceiptSummary[]>();
  for (const row of rows) {
    if (row.operatingExpenseId === null) continue;
    const entry = formatOperatingExpenseEtaxReceipt(row);
    const list = map.get(row.operatingExpenseId);
    if (list) list.push(entry);
    else map.set(row.operatingExpenseId, [entry]);
  }
  return map;
}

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
  etaxReceipts?: OperatingExpenseEtaxReceiptSummary[],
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
    etaxReceipts: etaxReceipts ?? [],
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