import {
  db, inventoryPurchasesTable, journalEntriesTable, journalLinesTable,
  receivableAllocationsTable, receivablesTable, employeesTable, chartOfAccountsTable,
  cashClosuresTable,
} from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";
import { postJournalEntry, voidJournalEntry } from "./journal-posting.js";
import { lockCashDate } from "./cash-date-lock.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const inventoryReceivableSource = "inventory_purchase_receivable";
const cents = (n: number) => Math.round(n * 100);
export class InventoryReceivableError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const conflict = (message: string) => new InventoryReceivableError(message);

/** Posted source-backed journals are the settlement ledger; reversals are excluded. */
export async function inventoryReceivableSettlements(executor: Tx | typeof db = db, purchaseIds?: number[]) {
  if (purchaseIds?.length === 0) return [];
  return executor.select({
    purchaseId: journalEntriesTable.sourceId,
    journalEntryId: journalEntriesTable.id,
    date: journalEntriesTable.date,
    amount: receivableAllocationsTable.amount,
    receivableId: receivablesTable.id,
    employeeId: employeesTable.id,
    employeeName: employeesTable.name,
  }).from(journalEntriesTable)
    .innerJoin(receivableAllocationsTable, eq(receivableAllocationsTable.settlementJournalEntryId, journalEntriesTable.id))
    .innerJoin(receivablesTable, eq(receivablesTable.id, receivableAllocationsTable.receivableId))
    .innerJoin(employeesTable, eq(employeesTable.id, receivablesTable.employeeId))
    .where(and(
      eq(journalEntriesTable.sourceType, inventoryReceivableSource),
      eq(journalEntriesTable.status, "posted"),
      purchaseIds ? inArray(journalEntriesTable.sourceId, purchaseIds) : undefined,
    )).orderBy(journalEntriesTable.id);
}

export function inventoryPurchasePaymentView(
  purchase: { totalAmount: number; paymentAmount: number | null; paymentDate: string | null },
  settlements: Awaited<ReturnType<typeof inventoryReceivableSettlements>>,
) {
  const paymentAmount = (cents(Number(purchase.paymentAmount ?? 0)) + settlements.reduce((sum, row) => sum + cents(Number(row.amount)), 0)) / 100;
  const remainingAmount = Math.max(0, (cents(Number(purchase.totalAmount)) - cents(paymentAmount)) / 100);
  return {
    paymentAmount: paymentAmount || null, remainingAmount, paid: paymentAmount > 0 && remainingAmount === 0,
    paymentDate: [purchase.paymentDate, ...settlements.map(s => s.date)].filter((d): d is string => !!d).sort().at(-1) ?? null,
    receivableSettlements: settlements,
  };
}

export async function assertNoInventoryReceivableSettlement(tx: Tx, purchaseId: number) {
  if ((await inventoryReceivableSettlements(tx, [purchaseId])).length) {
    throw conflict("Энэ худалдан авалтыг авлагаас хаасан байна. Эхлээд худалдан авалтын төлбөрийг цуцална уу");
  }
}

export async function settleInventoryReceivable(input: {
  purchaseId: number; employeeId: number; receivableId: number; amount: number; date: string; createdBy: number | null; requestKey: string;
}) {
  return db.transaction(async (tx) => {
    await lockCashDate(tx, input.date);
    const [purchase] = await tx.select().from(inventoryPurchasesTable)
      .where(eq(inventoryPurchasesTable.id, input.purchaseId)).for("update");
    if (!purchase) throw new InventoryReceivableError("Худалдан авалт олдсонгүй", 404);
    const memo = `inventory-receivable:${input.requestKey}`;
    const [retry] = await tx.select({ entry: journalEntriesTable, line: journalLinesTable })
      .from(journalEntriesTable).innerJoin(journalLinesTable, eq(journalLinesTable.journalEntryId, journalEntriesTable.id))
      .where(and(eq(journalEntriesTable.sourceType, inventoryReceivableSource), eq(journalEntriesTable.sourceId, purchase.id),
        eq(journalLinesTable.memo, memo)));
    if (retry) {
      const allocation = retry.line.allocation as { kind: string; receivableId?: number } | null;
      const [party] = await tx.select({ employeeId: receivablesTable.employeeId }).from(receivablesTable)
        .where(eq(receivablesTable.id, input.receivableId));
      if (retry.entry.status !== "posted" || retry.entry.date !== input.date
        || cents(Number(retry.line.credit)) !== cents(input.amount) || allocation?.receivableId !== input.receivableId
        || party?.employeeId !== input.employeeId) throw conflict("Давтан хүсэлтийн мэдээлэл өмнөх хаалттай тохирохгүй байна");
      return { journalEntryId: retry.entry.id, status: "posted" as const };
    }
    const existing = await inventoryReceivableSettlements(tx, [purchase.id]);
    const remaining = cents(Number(purchase.totalAmount)) - cents(Number(purchase.paymentAmount ?? 0))
      - existing.reduce((sum, row) => sum + cents(Number(row.amount)), 0);
    const amount = cents(input.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0 || Math.abs(input.amount * 100 - amount) > 0.00001) {
      throw new InventoryReceivableError("Хаах дүнг 0-ээс их, хоёр хүртэл орны нарийвчлалтай оруулна уу", 400);
    }
    if (amount > remaining) throw conflict("Хаах дүн худалдан авалтын үлдэгдэл төлбөрөөс их байна");
    if (input.date < purchase.date) throw conflict("Хаах огноо худалдан авалтын огнооноос өмнө байж болохгүй");
    const [closed] = await tx.select().from(cashClosuresTable).where(eq(cashClosuresTable.date, input.date));
    if (closed) throw conflict("Өндөрлөсөн өдөр авлагаас хаах боломжгүй");
    // Lock before validating the party and balance; the posting engine locks the same row.
    const [receivable] = await tx.select({ receivable: receivablesTable, date: journalEntriesTable.date })
      .from(receivablesTable)
      .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, receivablesTable.originJournalEntryId))
      .where(eq(receivablesTable.id, input.receivableId)).for("update", { of: receivablesTable });
    if (!receivable || receivable.receivable.employeeId !== input.employeeId) {
      throw conflict("Сонгосон авлага тухайн ажилтанд хамаарахгүй байна");
    }
    if (input.date < receivable.date) throw conflict("Хаах огноо авлага үүссэн огнооноос өмнө байж болохгүй");
    if (receivable.receivable.status !== "open" || amount > cents(Number(receivable.receivable.openAmount))) {
      throw conflict("Хаах дүн авлагын үлдэгдлээс их байна");
    }
    const [account] = await tx.select().from(chartOfAccountsTable)
      .where(and(eq(chartOfAccountsTable.code, "1200"), eq(chartOfAccountsTable.isActive, true)));
    if (!account || !purchase.accountId) throw conflict("Бараа материал эсвэл авлагын данс тохируулаагүй байна");
    const posting = await postJournalEntry(tx, {
      date: input.date, description: `${purchase.documentNumber} · ${purchase.documentName} · Авлагаас хаалт`,
      sourceType: inventoryReceivableSource, sourceId: purchase.id, createdBy: input.createdBy,
      lines: [
        { accountId: purchase.accountId, debit: amount / 100, credit: 0 },
        { accountId: account.id, debit: 0, credit: amount / 100, memo, allocation: { kind: "settle", receivableId: input.receivableId } },
      ],
    });
    if (posting.status !== "posted") throw new Error("Unbalanced inventory receivable settlement");
    return posting;
  });
}

/** Caller holds the purchase lock. All dates are checked before any reversal. */
export async function cancelInventoryReceivableSettlements(tx: Tx, purchaseId: number) {
  const rows = await inventoryReceivableSettlements(tx, [purchaseId]);
  if (rows.length) {
    const [closed] = await tx.select().from(cashClosuresTable)
      .where(inArray(cashClosuresTable.date, rows.map(row => row.date))).limit(1);
    if (closed) throw conflict("Өндөрлөсөн өдрийн авлагын хаалтыг цуцлах боломжгүй");
    // Purchases can involve multiple receivables. Lock them in a consistent
    // order before reversing entries to avoid cross-purchase cancellation deadlocks.
    await tx.select({ id: receivablesTable.id }).from(receivablesTable)
      .where(inArray(receivablesTable.id, [...new Set(rows.map(row => row.receivableId))]))
      .orderBy(receivablesTable.id).for("update");
    for (const row of rows) {
      await voidJournalEntry(tx, { journalEntryId: row.journalEntryId, voidedBy: null });
    }
  }
}
