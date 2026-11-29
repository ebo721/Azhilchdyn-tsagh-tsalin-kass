import { and, desc, eq, gte, isNull, lt, notExists, or, sql } from "drizzle-orm";
import {
  bankTransactionsTable, cashTransactionsTable, chartOfAccountsTable, db,
  journalEntriesTable, payableAllocationsTable, payablesTable,
} from "@workspace/db";
import { notInternalTransfer } from "./bank-internal-transfer.js";
import { bankTransactionResponse } from "./bank-transaction-response.js";

/** A read-only projection, not a second payment, cash posting, or journal. */
export async function loadCashPayableSettlements(month: string) {
  const from = new Date(`${month}-01T00:00:00Z`);
  const until = new Date(from);
  until.setUTCMonth(until.getUTCMonth() + 1);
  const rows = await db.select({
    bank: bankTransactionsTable,
    journalEntryId: journalEntriesTable.id,
    date: journalEntriesTable.date,
    accountCode: chartOfAccountsTable.code,
    accountName: chartOfAccountsTable.name,
  }).from(bankTransactionsTable)
    .innerJoin(journalEntriesTable, and(
      eq(journalEntriesTable.id, bankTransactionsTable.journalEntryId),
      eq(journalEntriesTable.sourceType, "bank"),
      eq(journalEntriesTable.sourceId, bankTransactionsTable.id),
      eq(journalEntriesTable.status, "posted"),
      isNull(journalEntriesTable.voidedAt),
    ))
    .leftJoin(chartOfAccountsTable, eq(chartOfAccountsTable.id, bankTransactionsTable.accountId))
    .where(and(
      gte(bankTransactionsTable.transactionAt, from),
      lt(bankTransactionsTable.transactionAt, until),
      isNull(bankTransactionsTable.unclearAt),
      isNull(bankTransactionsTable.cashTransactionId),
      isNull(bankTransactionsTable.transferredAt),
      notInternalTransfer,
      // Full, persisted allocation evidence, not merely a 2000 GL classification.
      // A multi-payable bank payment still appears exactly once.
      or(
        and(eq(bankTransactionsTable.type, "expense"),
          sql`(select sum(${payableAllocationsTable.amount}) from ${payableAllocationsTable}
            where ${payableAllocationsTable.settlementJournalEntryId} = ${journalEntriesTable.id})
            = ${bankTransactionsTable.amount}`),
        and(eq(bankTransactionsTable.type, "income"),
          sql`(select sum(${payablesTable.originalAmount}) from ${payablesTable}
            where ${payablesTable.journalEntryId} = ${journalEntriesTable.id})
            = ${bankTransactionsTable.amount}`),
      ),
      // Also guard one-sided/legacy links and cash rows sharing the same journal.
      notExists(db.select({ id: cashTransactionsTable.id }).from(cashTransactionsTable).where(or(
        eq(cashTransactionsTable.bankTransactionId, bankTransactionsTable.id),
        eq(cashTransactionsTable.journalEntryId, journalEntriesTable.id),
      ))),
    ))
    .orderBy(desc(bankTransactionsTable.transactionAt), desc(bankTransactionsTable.id));
  return rows.map(({ bank, journalEntryId, date, accountCode, accountName }) => ({
    bankTransaction: bankTransactionResponse(bank, accountCode, accountName),
    journalEntryId,
    date,
  }));
}
