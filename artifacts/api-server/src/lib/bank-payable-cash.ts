import { eq, sql } from "drizzle-orm";
import { bankTransactionsTable, cashClosuresTable, cashTransactionsTable } from "@workspace/db";
import { lockCashDate } from "./cash-date-lock.js";
import type { Tx } from "./route-shared.js";

export class BankPayableCashConflictError extends Error {
  readonly status = 409;
}

/** Keep the global -> cash date -> bank row lock order used by bank cancellation. */
export async function lockBankPayableCashDate(tx: Tx, bankId: number) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
  const [snapshot] = await tx.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId));
  if (!snapshot) return null;
  const date = snapshot.transactionAt.toISOString().slice(0, 10);
  await lockCashDate(tx, date);
  return date;
}

/** The caller reuses its single posted journal and holds the bank/date locks. */
export async function createBankPayableCash(
  tx: Tx, bank: typeof bankTransactionsTable.$inferSelect, accountId: number, journalEntryId: number,
  options: { allowClosedDays?: boolean } = {},
) {
  const date = bank.transactionAt.toISOString().slice(0, 10);
  const [closed] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable).where(eq(cashClosuresTable.date, date));
  if (closed && !options.allowClosedDays) throw new BankPayableCashConflictError("Өндөрлөсөн өдрийн касст өглөгийн гүйлгээ нэмэх боломжгүй.");
  const [existing] = await tx.select({ id: cashTransactionsTable.id }).from(cashTransactionsTable)
    .where(eq(cashTransactionsTable.bankTransactionId, bank.id));
  if (existing) throw new BankPayableCashConflictError("Банкны гүйлгээ кассын бүртгэлтэй аль хэдийн холбогдсон байна.");
  const verifiedAt = new Date();
  const [cash] = await tx.insert(cashTransactionsTable).values({
    type: bank.type, category: "Өглөг", accountId, amount: bank.amount,
    description: bank.description.trim() || bank.counterparty.trim() || "Банкны өглөг",
    date, incomeMonth: bank.type === "income" ? date.slice(0, 7) : null,
    sourceType: "bank_payable", sourceKey: `bank-payable:${bank.id}`,
    bankTransactionId: bank.id, bankVerifiedAt: verifiedAt, journalEntryId,
  }).returning();
  return { cashTransactionId: cash.id, transferredAt: verifiedAt };
}
