import { and, desc, eq, sql } from "drizzle-orm";
import {
  bankTransactionsTable,
  cashClosuresTable,
  cashTransactionsTable,
  chartOfAccountsTable,
  db,
  fixedAssetsTable,
  journalEntriesTable,
} from "@workspace/db";
import type { FixedAssetDetailsInput } from "@workspace/api-zod";
import { lockCashDate } from "./cash-date-lock.js";
import { postBankCashJournal } from "./bank-cash-lifecycle.js";
import { fixedAssetDetails } from "./fixed-asset-details.js";
import { activeFixedAssetPayable, fixedAssetPayableSource } from "./fixed-asset-payables.js";
import { JournalValidationError, reassignJournalSource, voidJournalEntry } from "./journal-posting.js";
import { money, type Tx } from "./route-shared.js";
import { linkSettlementJournal } from "./settlement-journal-link.js";

export const pendingFixedAssetKey = (id: number) => `pending-fixed-asset:${id}`;

type FixedAssetCreateInput = {
  name: string;
  unitPrice: number;
  quantity: number;
  date: string;
  details?: FixedAssetDetailsInput;
};
type FixedAssetLinkInput =
  | { fixedAssetId: number; assetUpdate?: FixedAssetCreateInput }
  | FixedAssetCreateInput;

export async function postPendingFixedAsset(
  tx: Tx,
  bank: typeof bankTransactionsTable.$inferSelect,
  account: typeof chartOfAccountsTable.$inferSelect,
) {
  const date = bank.transactionAt.toISOString().slice(0, 10);
  await lockCashDate(tx, date);
  const [closed] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable).where(eq(cashClosuresTable.date, date));
  if (closed) throw new JournalValidationError("Өндөрлөсөн өдөр эд хөрөнгө бүртгэх боломжгүй");
  const [cash] = await tx.insert(cashTransactionsTable).values({
    type: "expense",
    category: "Эд хөрөнгө",
    accountId: account.id,
    description: bank.description,
    amount: Number(bank.amount),
    date,
    sourceType: "bank_transaction",
    sourceKey: pendingFixedAssetKey(bank.id),
    bankTransactionId: bank.id,
    bankVerifiedAt: new Date(),
  }).returning();
  const journalEntryId = await postBankCashJournal(tx, bank, cash, account);
  await tx.update(cashTransactionsTable).set({ journalEntryId }).where(eq(cashTransactionsTable.id, cash.id));
  await tx.update(bankTransactionsTable).set({
    cashTransactionId: cash.id,
    transferredAt: new Date(),
    accountId: account.id,
    journalEntryId,
  }).where(eq(bankTransactionsTable.id, bank.id));
  return { id: bank.id, journalEntryId };
}

export async function listPendingFixedAssets() {
  const rows = await db.select({ bank: bankTransactionsTable, account: chartOfAccountsTable })
    .from(bankTransactionsTable)
    .innerJoin(cashTransactionsTable, and(
      eq(bankTransactionsTable.cashTransactionId, cashTransactionsTable.id),
      eq(cashTransactionsTable.bankTransactionId, bankTransactionsTable.id),
      eq(cashTransactionsTable.sourceType, "bank_transaction"),
      sql`${cashTransactionsTable.sourceKey} = 'pending-fixed-asset:' || ${bankTransactionsTable.id}::text`,
    ))
    .innerJoin(chartOfAccountsTable, eq(chartOfAccountsTable.id, bankTransactionsTable.accountId))
    .orderBy(desc(bankTransactionsTable.transactionAt), desc(bankTransactionsTable.id));
  return rows.map(({ bank, account }) => ({
    id: bank.id,
    date: bank.transactionAt.toISOString().slice(0, 10),
    amount: Number(bank.amount),
    description: bank.description,
    bankAccount: bank.account,
    accountCode: account.code,
    accountName: account.name,
  }));
}

export async function pendingFixedAssetSuggestions(id: number) {
  const pending = (await listPendingFixedAssets()).find((row) => row.id === id);
  if (!pending) return null;
  const result = await db.execute(sql`
    SELECT f.id, f.name, f.date::text AS date, f.unit_price, f.quantity, f.purchased
    FROM fixed_assets f
    WHERE f.bank_transaction_id IS NULL
      AND NOT EXISTS (
      SELECT 1 FROM cash_transactions c
      WHERE c.source_type = 'fixed_asset_purchase'
        AND c.source_key = 'fixed-asset:' || f.id::text
        AND c.bank_transaction_id IS NOT NULL
    )
      AND NOT EXISTS (
        SELECT 1 FROM journal_entries j
        WHERE j.source_type = ${fixedAssetPayableSource}
          AND j.source_id = f.id
          AND j.status = 'posted'
      )
    ORDER BY
      (ROUND(f.unit_price * f.quantity * 100) = ROUND(${pending.amount} * 100) AND f.date::text = ${pending.date}) DESC,
      (ROUND(f.unit_price * f.quantity * 100) = ROUND(${pending.amount} * 100)) DESC,
      (f.date::text = ${pending.date}) DESC,
      f.date DESC,
      f.id DESC
  `);
  return result.rows.map((row) => {
    const unitPrice = Number(row.unit_price);
    const quantity = Number(row.quantity);
    const totalAmount = money(unitPrice * quantity);
    const date = String(row.date).slice(0, 10);
    const sameAmount = Math.round(totalAmount * 100) === Math.round(pending.amount * 100);
    const sameDate = date <= pending.date;
    return {
      id: Number(row.id),
      name: String(row.name),
      date,
      unitPrice,
      quantity,
      totalAmount,
      purchased: Boolean(row.purchased),
      sameAmount,
      sameDate,
      linkable: sameAmount && sameDate,
    };
  });
}

export async function registerPendingFixedAsset(id: number, input: FixedAssetLinkInput) {
  return db.transaction(async (tx) => {
    const [bank] = await tx.select().from(bankTransactionsTable)
      .where(eq(bankTransactionsTable.id, id))
      .for("update");
    if (!bank || !bank.cashTransactionId || !bank.journalEntryId || !bank.transferredAt || bank.unclearAt || bank.type !== "expense") {
      return "missing" as const;
    }
    const [cash] = await tx.select().from(cashTransactionsTable)
      .where(eq(cashTransactionsTable.id, bank.cashTransactionId))
      .for("update");
    const date = bank.transactionAt.toISOString().slice(0, 10);
    const amount = money(Number(bank.amount));
    if (!cash || cash.sourceType !== "bank_transaction" || cash.sourceKey !== pendingFixedAssetKey(bank.id)
      || cash.bankTransactionId !== bank.id || !cash.bankVerifiedAt || cash.type !== "expense"
      || cash.accountId !== bank.accountId || cash.journalEntryId !== bank.journalEntryId
      || money(Number(cash.amount)) !== amount || String(cash.date) !== date) {
      return "missing" as const;
    }
    const [journal] = await tx.select().from(journalEntriesTable)
      .where(eq(journalEntriesTable.id, bank.journalEntryId))
      .for("update");
    if (!journal || journal.status !== "posted" || journal.sourceType !== "bank_transaction" || journal.sourceId !== bank.id) {
      return "missing" as const;
    }

    let asset: typeof fixedAssetsTable.$inferSelect;
    if ("fixedAssetId" in input) {
      [asset] = await tx.select().from(fixedAssetsTable)
        .where(eq(fixedAssetsTable.id, input.fixedAssetId))
        .for("update");
      if (!asset) return "missing_fixed_asset" as const;
      if (asset.bankTransactionId !== null) return "conflict" as const;
      if (await activeFixedAssetPayable(tx, asset.id)) return "conflict" as const;
      const assetUpdate = input.assetUpdate;
      if (assetUpdate && (!assetUpdate.name.trim() || money(assetUpdate.unitPrice) !== assetUpdate.unitPrice)) {
        return "invalid" as const;
      }
      const nextDate = assetUpdate?.date ?? asset.date;
      const nextTotal = money((assetUpdate?.unitPrice ?? Number(asset.unitPrice)) * (assetUpdate?.quantity ?? asset.quantity));
      if (nextDate > date || nextTotal !== amount) return "conflict" as const;

      const [existingAssetCash] = await tx.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
        eq(cashTransactionsTable.sourceKey, `fixed-asset:${asset.id}`),
      )).for("update");
      if (existingAssetCash?.bankTransactionId) return "conflict" as const;
      if (existingAssetCash) {
        const oldDate = String(existingAssetCash.date);
        await lockCashDate(tx, oldDate);
        const [oldClosed] = await tx.select({ date: cashClosuresTable.date }).from(cashClosuresTable)
          .where(eq(cashClosuresTable.date, oldDate));
        if (oldClosed) return "closed" as const;
        if (existingAssetCash.journalEntryId) {
          await voidJournalEntry(tx, { journalEntryId: existingAssetCash.journalEntryId, voidedBy: null });
        }
        await tx.delete(cashTransactionsTable).where(eq(cashTransactionsTable.id, existingAssetCash.id));
      }

      [asset] = await tx.update(fixedAssetsTable).set({
        ...(assetUpdate ? {
          details: await fixedAssetDetails(tx, assetUpdate.details, amount, asset.details),
          name: assetUpdate.name.trim(),
          unitPrice: money(assetUpdate.unitPrice),
          quantity: assetUpdate.quantity,
          date: assetUpdate.date,
        } : {}),
        purchased: true,
        bankTransactionId: bank.id,
      }).where(eq(fixedAssetsTable.id, asset.id)).returning();
    } else {
      const name = input.name.trim();
      if (money(input.unitPrice) !== input.unitPrice) return "invalid" as const;
      const total = money(input.unitPrice * input.quantity);
      if (!name || input.date > date || total !== amount) return "mismatch" as const;
      [asset] = await tx.insert(fixedAssetsTable).values({
        details: await fixedAssetDetails(tx, input.details, total),
        name,
        unitPrice: money(input.unitPrice),
        quantity: input.quantity,
        date: input.date,
        purchased: true,
        bankTransactionId: bank.id,
      }).returning();
    }

    await tx.update(cashTransactionsTable).set({
      sourceType: "fixed_asset_purchase",
      sourceKey: `fixed-asset:${asset.id}`,
      description: `${asset.name} (${asset.quantity} ширхэг)`,
    }).where(eq(cashTransactionsTable.id, cash.id));
    await reassignJournalSource(tx, { journalEntryId: bank.journalEntryId, sourceType: "fixed_asset", sourceId: asset.id });
    await linkSettlementJournal(tx, cash.id, bank.journalEntryId);

    return {
      bankTransactionId: bank.id,
      cashTransactionId: cash.id,
      journalEntryId: bank.journalEntryId,
      fixedAssetId: asset.id,
    };
  });
}
