import { and, asc, eq, like, or, sql } from "drizzle-orm";
import {
  db, bankTransactionsTable, cashTransactionsTable,
  inventoryPurchasePaymentGroupsTable, inventoryPurchasePaymentGroupMembersTable,
} from "@workspace/db";

export type PurchaseBankLink = {
  id: number;
  transactionAt: string;
  amount: number;
  description: string;
  account: string;
  kind: "single" | "group";
};

const PURCHASE_SOURCE_KEY_RE = /^purchase:(\d+)(?::bank:\d+)?$/;

export function parseInventoryPurchaseIdFromSourceKey(sourceKey: string | null | undefined): number | null {
  if (!sourceKey) return null;
  const match = PURCHASE_SOURCE_KEY_RE.exec(sourceKey);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function purchaseBankSourceKey(purchaseId: number, bankId: number, totalSelected: number): string {
  return totalSelected === 1 ? `purchase:${purchaseId}` : `purchase:${purchaseId}:bank:${bankId}`;
}

export function inventoryPurchaseCashCondition(purchaseId: number) {
  return and(
    eq(cashTransactionsTable.sourceType, "inventory_purchase"),
    or(
      eq(cashTransactionsTable.sourceKey, `purchase:${purchaseId}`),
      like(cashTransactionsTable.sourceKey, `purchase:${purchaseId}:bank:%`),
    ),
  );
}

export function inventoryPurchaseCashKeysCondition(purchaseIds: number[]) {
  const uniqueIds = [...new Set(purchaseIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
  if (uniqueIds.length === 0) return sql`FALSE`;
  return and(
    eq(cashTransactionsTable.sourceType, "inventory_purchase"),
    or(...uniqueIds.map((id) => or(
      eq(cashTransactionsTable.sourceKey, `purchase:${id}`),
      like(cashTransactionsTable.sourceKey, `purchase:${id}:bank:%`),
    ))),
  );
}

/** Read current reciprocal links, never infer bank funding from a payment date. */
export async function inventoryPurchaseBankLinks(purchaseId?: number): Promise<Map<number, PurchaseBankLink[]>> {
  const [single, grouped] = await Promise.all([
    db.select({ sourceKey: cashTransactionsTable.sourceKey, bank: bankTransactionsTable })
      .from(cashTransactionsTable)
      .innerJoin(bankTransactionsTable, and(
        eq(bankTransactionsTable.id, cashTransactionsTable.bankTransactionId),
        eq(bankTransactionsTable.cashTransactionId, cashTransactionsTable.id),
      ))
      .where(and(
        eq(cashTransactionsTable.sourceType, "inventory_purchase"),
        purchaseId !== undefined
          ? or(
            eq(cashTransactionsTable.sourceKey, `purchase:${purchaseId}`),
            like(cashTransactionsTable.sourceKey, `purchase:${purchaseId}:bank:%`),
          )
          : sql`${cashTransactionsTable.sourceKey} ~ '^purchase:[0-9]+(:bank:[0-9]+)?$'`,
      ))
      .orderBy(asc(bankTransactionsTable.transactionAt), asc(bankTransactionsTable.id)),
    db.select({ purchaseId: inventoryPurchasePaymentGroupMembersTable.purchaseId, bank: bankTransactionsTable })
      .from(inventoryPurchasePaymentGroupMembersTable)
      .innerJoin(inventoryPurchasePaymentGroupsTable, eq(inventoryPurchasePaymentGroupsTable.id, inventoryPurchasePaymentGroupMembersTable.groupId))
      .innerJoin(bankTransactionsTable, and(
        eq(bankTransactionsTable.id, inventoryPurchasePaymentGroupsTable.bankTransactionId),
        eq(bankTransactionsTable.cashTransactionId, inventoryPurchasePaymentGroupsTable.cashTransactionId),
      ))
      .where(and(
        eq(inventoryPurchasePaymentGroupsTable.status, "active"),
        purchaseId !== undefined ? eq(inventoryPurchasePaymentGroupMembersTable.purchaseId, purchaseId) : undefined,
      ))
      .orderBy(asc(bankTransactionsTable.transactionAt), asc(bankTransactionsTable.id)),
  ]);
  const connection = (bank: typeof bankTransactionsTable.$inferSelect, kind: "single" | "group"): PurchaseBankLink => ({
    id: bank.id, transactionAt: bank.transactionAt.toISOString(), amount: Number(bank.amount),
    description: bank.description, account: bank.account, kind,
  });
  const byPurchase = new Map<number, PurchaseBankLink[]>();
  const add = (id: number | null, link: PurchaseBankLink) => {
    if (!id) return;
    const list = byPurchase.get(id) ?? [];
    list.push(link);
    byPurchase.set(id, list);
  };
  for (const row of single) {
    add(parseInventoryPurchaseIdFromSourceKey(row.sourceKey), connection(row.bank, "single"));
  }
  for (const row of grouped) {
    add(row.purchaseId, connection(row.bank, "group"));
  }
  return byPurchase;
}
