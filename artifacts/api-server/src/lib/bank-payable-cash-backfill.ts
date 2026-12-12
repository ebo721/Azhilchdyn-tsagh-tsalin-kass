import { createHash } from "node:crypto";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { bankTransactionsTable, cashClosuresTable, cashTransactionsTable, db } from "@workspace/db";
import type { BankPayableCashBackfillPreview } from "@workspace/api-zod";
import type { Tx } from "./route-shared.js";
import { loadBankPayableCashRows } from "./cash-payable-settlements.js";
import { BankPayableCashConflictError, createBankPayableCash } from "./bank-payable-cash.js";
import { lockCashDate } from "./cash-date-lock.js";

type Executor = Pick<typeof db, "select">;

/** Read persisted origin/repayment evidence, never infer debt from the GL code alone. */
export async function previewBankPayableCashBackfill(executor: Executor = db, month?: string) {
  const candidates = (await loadBankPayableCashRows(executor, { includeMirrored: true, month })).sort((a, b) => a.bank.id - b.bank.id);
  const bankIds = candidates.map(row => row.bank.id), journals = candidates.map(row => row.journalEntryId);
  const [cash, closures] = await Promise.all([
    bankIds.length ? executor.select().from(cashTransactionsTable).where(or(
      inArray(cashTransactionsTable.bankTransactionId, bankIds),
      inArray(cashTransactionsTable.id, candidates.flatMap(row => row.bank.cashTransactionId === null ? [] : [row.bank.cashTransactionId])),
      inArray(cashTransactionsTable.journalEntryId, journals),
      and(eq(cashTransactionsTable.sourceType, "bank_payable"), inArray(cashTransactionsTable.sourceKey, bankIds.map(id => `bank-payable:${id}`))),
    )).orderBy(asc(cashTransactionsTable.id)) : Promise.resolve([] as Array<typeof cashTransactionsTable.$inferSelect>),
    executor.select().from(cashClosuresTable).orderBy(asc(cashClosuresTable.date)),
  ]);
  const closedDates = new Set(closures.map(row => row.date));
  const rows: BankPayableCashBackfillPreview["rows"] = candidates.map(({ bank, date, accountCode, journalEntryId }) => {
    const links = cash.filter(c => c.bankTransactionId === bank.id || c.id === bank.cashTransactionId || c.journalEntryId === journalEntryId
      || (c.sourceType === "bank_payable" && c.sourceKey === `bank-payable:${bank.id}`));
    const c = links[0];
    const complete = links.length === 1 && c.id === bank.cashTransactionId && c.bankTransactionId === bank.id
      && c.bankVerifiedAt !== null && bank.transferredAt !== null && c.unclearAt === null
      && c.journalEntryId === journalEntryId && c.type === bank.type && c.date === date
      && Number(c.amount) === Number(bank.amount);
    const clean = !links.length && bank.cashTransactionId === null && bank.transferredAt === null
      && date === bank.transactionAt.toISOString().slice(0, 10) && accountCode === "2000";
    return {
      bankTransactionId: bank.id, date, type: bank.type as "income" | "expense", amount: Number(bank.amount),
      status: complete ? "existing" : clean ? "ready" : "conflict", closed: closedDates.has(date),
      reason: complete ? "Кассын бүртгэлтэй" : clean ? "Нөхөх боломжтой" : "Банк, касс, огноо эсвэл өглөгийн дансны холбоосыг шалгана уу",
    };
  });
  const ready = rows.filter(row => row.status === "ready");
  const sum = (type: string) => Math.round(ready.filter(row => row.type === type).reduce((a, row) => a + row.amount, 0) * 100) / 100;
  const report: BankPayableCashBackfillPreview = {
    previewToken: createHash("sha256").update(JSON.stringify({ month, candidates, cash, closures })).digest("hex"),
    rows, readyCount: ready.length, existingCount: rows.filter(row => row.status === "existing").length,
    conflictCount: rows.filter(row => row.status === "conflict").length,
    income: sum("income"), expense: sum("expense"),
    closedDates: [...new Set(ready.filter(row => row.closed).map(row => row.date))].sort(),
  };
  return { report, candidates };
}

/** No journal/debt writes. Explicit admin-only repair is the sole closed-date exception. */
export async function applyBankPayableCashBackfill(previewToken: string, includeClosedDays: boolean, month?: string) {
  return db.transaction(async (tx: Tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
    const first = await previewBankPayableCashBackfill(tx, month);
    for (const date of [...new Set(first.candidates.map(row => row.date))].sort()) await lockCashDate(tx, date);
    const ids = first.candidates.map(row => row.bank.id);
    if (ids.length) await tx.select({ id: bankTransactionsTable.id }).from(bankTransactionsTable)
      .where(inArray(bankTransactionsTable.id, ids)).orderBy(asc(bankTransactionsTable.id)).for("update");
    const { report, candidates } = await previewBankPayableCashBackfill(tx, month);
    if (report.previewToken !== previewToken) throw new BankPayableCashConflictError("Мэдээлэл өөрчлөгдсөн байна. Нөхөн бүртгэлийн шалгалтыг дахин хийнэ үү.");
    if (report.conflictCount) throw new BankPayableCashConflictError("Зөрүүтэй банк–кассын холбоос байна. Зөрүүг шийдсэний дараа бүх бүртгэлийг нөхнө.");
    if (report.closedDates.length && !includeClosedDays) throw new BankPayableCashConflictError("Өндөрлөсөн өдрийн тайлангийн дүн өөрчлөгдөнө. Тусгай зөвшөөрлийг баталгаажуулна уу.");
    let createdCount = 0;
    for (const row of report.rows.filter(row => row.status === "ready")) {
      const source = candidates.find(candidate => candidate.bank.id === row.bankTransactionId)!;
      const links = await createBankPayableCash(tx, source.bank, source.bank.accountId!, source.journalEntryId, { allowClosedDays: includeClosedDays });
      await tx.update(bankTransactionsTable).set(links).where(eq(bankTransactionsTable.id, source.bank.id));
      createdCount++;
    }
    return { createdCount };
  });
}
