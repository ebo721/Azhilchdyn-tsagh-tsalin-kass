import { and, eq, inArray } from "drizzle-orm";
import { db, inventoryPurchasesTable, journalEntriesTable, payablesTable } from "@workspace/db";
import type { Tx } from "./route-shared.js";

export const inventoryPurchasePayableSource = "inventory_purchase_payable" as const;

export async function activeInventoryPurchasePayable(tx: Tx, purchaseId: number) {
  const [row] = await tx.select({
    journalEntryId: journalEntriesTable.id,
    date: journalEntriesTable.date,
    payableId: payablesTable.id,
    originalAmount: payablesTable.originalAmount,
  })
    .from(inventoryPurchasesTable)
    .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, inventoryPurchasesTable.journalEntryId))
    .innerJoin(payablesTable, eq(payablesTable.journalEntryId, journalEntriesTable.id))
    .where(and(
      eq(inventoryPurchasesTable.id, purchaseId),
      eq(journalEntriesTable.sourceType, inventoryPurchasePayableSource),
      eq(journalEntriesTable.status, "posted"),
    ))
    .limit(1);
  return row ?? null;
}

export async function activeInventoryPurchasePayableMap(purchaseIds?: number[]) {
  if (purchaseIds && purchaseIds.length === 0) return new Map<number, number>();
  const rows = await db.select({
    purchaseId: inventoryPurchasesTable.id,
    payableId: payablesTable.id,
  })
    .from(inventoryPurchasesTable)
    .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, inventoryPurchasesTable.journalEntryId))
    .innerJoin(payablesTable, eq(payablesTable.journalEntryId, journalEntriesTable.id))
    .where(and(
      eq(journalEntriesTable.sourceType, inventoryPurchasePayableSource),
      eq(journalEntriesTable.status, "posted"),
      purchaseIds ? inArray(inventoryPurchasesTable.id, purchaseIds) : undefined,
    ));
  const map = new Map<number, number>();
  for (const row of rows) {
    map.set(row.purchaseId, row.payableId);
  }
  return map;
}
