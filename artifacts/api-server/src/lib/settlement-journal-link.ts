import { and, eq, isNotNull } from "drizzle-orm";
import { bankTransactionsTable, cashTransactionsTable, inventoryPurchasesTable, journalEntriesTable } from "@workspace/db";
import type { Tx } from "./route-shared.js";

/** Caller owns the source/date locks. All pointers commit with the posting. */
export async function linkSettlementJournal(tx: Tx, cashId: number, journalEntryId: number) {
  const [journal] = await tx.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, journalEntryId));
  if (journal?.status !== "posted") throw new Error("Settlement journal must be posted");
  const [cash] = await tx.update(cashTransactionsTable).set({ journalEntryId })
    .where(eq(cashTransactionsTable.id, cashId)).returning();
  if (!cash) throw new Error("Settlement cash row is missing");
  if (cash.bankTransactionId !== null) {
    const [priorBank] = await tx.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id,cash.bankTransactionId)).for("update");
    if(priorBank?.journalEntryId!==null && priorBank?.journalEntryId!==undefined && priorBank.journalEntryId!==journalEntryId){
      const [prior] = await tx.select().from(journalEntriesTable).where(eq(journalEntriesTable.id,priorBank.journalEntryId));
      if(prior?.status==="posted")throw new Error("Bank already owns another posted journal");
    }
    const [bank] = await tx.update(bankTransactionsTable).set({ journalEntryId })
      .where(and(eq(bankTransactionsTable.id, cash.bankTransactionId),
        eq(bankTransactionsTable.cashTransactionId, cash.id), isNotNull(bankTransactionsTable.transferredAt))).returning();
    if (!bank || !cash.bankVerifiedAt) throw new Error("Settlement bank/cash claim is incomplete");
  }
  if (cash.sourceType === "inventory_purchase" && /^purchase:[1-9]\d*$/.test(cash.sourceKey ?? "")) {
    const purchaseId = Number(cash.sourceKey!.slice(9));
    const [purchase] = await tx.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, purchaseId));
    if (!purchase) throw new Error("Settlement purchase is missing");
    if (purchase.journalEntryId !== null && purchase.journalEntryId !== journalEntryId) {
      const [prior] = await tx.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, purchase.journalEntryId));
      if (prior?.status === "posted") throw new Error("Purchase already owns another posted journal");
    }
    await tx.update(inventoryPurchasesTable).set({ journalEntryId }).where(eq(inventoryPurchasesTable.id, purchaseId));
  }
  return cash;
}
