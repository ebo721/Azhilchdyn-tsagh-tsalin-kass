import { and, eq } from "drizzle-orm";
import { db, journalEntriesTable, payablesTable } from "@workspace/db";
import type { Tx } from "./route-shared.js";

export const fixedAssetPayableSource = "fixed_asset_payable" as const;

export async function activeFixedAssetPayable(tx: Tx, assetId: number) {
  const [row] = await tx.select({
    journalEntryId: journalEntriesTable.id,
    date: journalEntriesTable.date,
    payableId: payablesTable.id,
    originalAmount: payablesTable.originalAmount,
  })
    .from(journalEntriesTable)
    .innerJoin(payablesTable, eq(payablesTable.journalEntryId, journalEntriesTable.id))
    .where(and(
      eq(journalEntriesTable.sourceType, fixedAssetPayableSource),
      eq(journalEntriesTable.sourceId, assetId),
      eq(journalEntriesTable.status, "posted"),
    ))
    .limit(1);
  return row ?? null;
}

export async function activeFixedAssetPayableMap() {
  const rows = await db.select({
    assetId: journalEntriesTable.sourceId,
    payableId: payablesTable.id,
  })
    .from(journalEntriesTable)
    .innerJoin(payablesTable, eq(payablesTable.journalEntryId, journalEntriesTable.id))
    .where(and(
      eq(journalEntriesTable.sourceType, fixedAssetPayableSource),
      eq(journalEntriesTable.status, "posted"),
    ));
  const map = new Map<number, number>();
  for (const row of rows) {
    if (row.assetId !== null) map.set(row.assetId, row.payableId);
  }
  return map;
}
