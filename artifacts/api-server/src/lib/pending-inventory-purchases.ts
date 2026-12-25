import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { bankTransactionsTable, cashClosuresTable, cashTransactionsTable, chartOfAccountsTable, db, inventoryPurchasesTable, journalEntriesTable } from "@workspace/db";
import { lockCashDate } from "./cash-date-lock.js";
import { postBankCashJournal } from "./bank-cash-lifecycle.js";
import { inventoryMaterialLabel, inventoryPurchaseAccount, inventoryPurchaseAccountCodes, money, type Tx } from "./route-shared.js";
import { JournalValidationError, postJournalEntry, reassignJournalSource, voidJournalEntry } from "./journal-posting.js";
import { linkSettlementJournal } from "./settlement-journal-link.js";
import { inventoryPurchaseCashCondition } from "./inventory-purchase-bank-links.js";
import { notInternalTransfer } from "./bank-internal-transfer.js";

export const pendingPurchaseKey = (id: number) => `pending-purchase:${id}`;

/** A posted payment awaiting item registration is not a payment used by another purchase. */
export const pendingInventoryPaymentCondition = sql`EXISTS (
  SELECT 1 FROM cash_transactions c JOIN journal_entries j ON j.id = c.journal_entry_id
  WHERE c.id = ${bankTransactionsTable.cashTransactionId}
    AND c.bank_transaction_id = ${bankTransactionsTable.id}
    AND c.source_type = 'bank_transaction'
    AND c.source_key = 'pending-purchase:' || ${bankTransactionsTable.id}::text
    AND c.type = 'expense' AND c.bank_verified_at IS NOT NULL
    AND ${bankTransactionsTable.transferredAt} IS NOT NULL
    AND c.account_id = ${bankTransactionsTable.accountId}
    AND c.amount = ${bankTransactionsTable.amount}
    AND c.journal_entry_id = ${bankTransactionsTable.journalEntryId}
    AND j.status = 'posted' AND j.source_type = 'bank_transaction'
    AND j.source_id = ${bankTransactionsTable.id}
)`;

/** An inventory/supply bank expense that has no cash or journal entry yet. */
export const unpostedInventoryPaymentCondition = and(
  isNull(bankTransactionsTable.cashTransactionId),
  isNull(bankTransactionsTable.transferredAt),
  isNull(bankTransactionsTable.journalEntryId),
);

/** Reuse the pending cash and journal; the caller holds purchase, bank and date locks. */
export async function adoptPendingInventoryPayment(
  tx: Tx, bank: typeof bankTransactionsTable.$inferSelect,
  purchase: typeof inventoryPurchasesTable.$inferSelect,
  options?: { sourceKey?: string; skipPurchaseUpdate?: boolean },
) {
  if (!bank.cashTransactionId || !bank.journalEntryId || !bank.transferredAt || bank.unclearAt || bank.type !== "expense") return false;
  const [cash] = await tx.select().from(cashTransactionsTable)
    .where(eq(cashTransactionsTable.id, bank.cashTransactionId)).for("update");
  const date = bank.transactionAt.toISOString().slice(0, 10);
  if (!cash || cash.sourceType !== "bank_transaction" || cash.sourceKey !== pendingPurchaseKey(bank.id)
    || cash.bankTransactionId !== bank.id || !cash.bankVerifiedAt || cash.type !== "expense"
    || cash.accountId !== bank.accountId || cash.journalEntryId !== bank.journalEntryId
    || money(Number(cash.amount)) !== money(Number(bank.amount)) || cash.date !== date) return false;
  const account = await inventoryPurchaseAccount(tx, purchase.materialType);
  if (account.id !== bank.accountId || purchase.accountId !== account.id) return false;
  const [journal] = await tx.select().from(journalEntriesTable)
    .where(eq(journalEntriesTable.id, bank.journalEntryId)).for("update");
  if (!journal || journal.status !== "posted" || journal.sourceType !== "bank_transaction" || journal.sourceId !== bank.id) return false;
  await tx.update(cashTransactionsTable).set({
    sourceType: "inventory_purchase",
    sourceKey: options?.sourceKey ?? `purchase:${purchase.id}`,
    description: purchase.documentName,
  }).where(eq(cashTransactionsTable.id, cash.id));
  await reassignJournalSource(tx, { journalEntryId: bank.journalEntryId, sourceType: "inventory_purchase", sourceId: purchase.id });
  await linkSettlementJournal(tx, cash.id, bank.journalEntryId);
  if (!options?.skipPurchaseUpdate) {
    await tx.update(inventoryPurchasesTable).set({ paymentDate: date, paymentAmount: money(Number(bank.amount)) })
      .where(eq(inventoryPurchasesTable.id, purchase.id));
  }
  return true;
}

export async function pendingPurchaseSuggestions(id: number) {
  const pending = (await listPendingInventoryPurchases()).find(row => row.id === id && row.posted);
  if (!pending) return null;
  const result = await db.execute(sql`
    SELECT p.id, p.document_name, p.date::text AS date, p.material_type, p.total_amount
    FROM inventory_purchases p
    WHERE p.payment_date IS NULL
      AND p.date <= ${pending.date}
      AND NOT EXISTS (SELECT 1 FROM cash_transactions c
        WHERE c.source_type = 'inventory_purchase'
          AND (c.source_key = 'purchase:' || p.id::text OR c.source_key LIKE 'purchase:' || p.id::text || ':bank:%'))
      AND NOT EXISTS (SELECT 1 FROM inventory_purchase_payment_group_members m
        JOIN inventory_purchase_payment_groups g ON g.id = m.group_id
        WHERE m.purchase_id = p.id AND g.status = 'active')
    ORDER BY (p.total_amount = ${pending.amount}) DESC,
      (p.material_type = ${pending.materialType}) DESC, p.date DESC, p.id DESC
  `);
  return result.rows.map(row => {
    const sameAmount = Math.round(Number(row.total_amount) * 100) === Math.round(pending.amount * 100);
    const sameType = row.material_type === pending.materialType;
    return {
      id: Number(row.id), documentName: String(row.document_name), date: String(row.date).slice(0, 10),
      materialType: row.material_type, totalAmount: Number(row.total_amount),
      sameAmount, sameType, linkable: sameAmount && sameType,
    };
  });
}

/** No invented supplier or stock line: the bank row (with its cash pair once posted) is the pending document. */
export async function listPendingInventoryPurchases() {
  const posted = await db.select({ bank: bankTransactionsTable, account: chartOfAccountsTable })
    .from(bankTransactionsTable)
    .innerJoin(cashTransactionsTable, and(
      eq(bankTransactionsTable.cashTransactionId, cashTransactionsTable.id),
      eq(cashTransactionsTable.bankTransactionId, bankTransactionsTable.id),
      eq(cashTransactionsTable.sourceType, "bank_transaction"),
      sql`${cashTransactionsTable.sourceKey} = 'pending-purchase:' || ${bankTransactionsTable.id}::text`,
    ))
    .innerJoin(chartOfAccountsTable, eq(chartOfAccountsTable.id, bankTransactionsTable.accountId));
  const unposted = await db.select({ bank: bankTransactionsTable, account: chartOfAccountsTable })
    .from(bankTransactionsTable)
    .innerJoin(chartOfAccountsTable, eq(chartOfAccountsTable.id, bankTransactionsTable.accountId))
    .where(and(
      notInternalTransfer,
      eq(bankTransactionsTable.type, "expense"),
      inArray(chartOfAccountsTable.code, [...inventoryPurchaseAccountCodes]),
      unpostedInventoryPaymentCondition,
      isNull(bankTransactionsTable.unclearAt),
    ));
  return [...posted.map(row => ({ ...row, posted: true })), ...unposted.map(row => ({ ...row, posted: false }))]
    .sort((a, b) => b.bank.transactionAt.getTime() - a.bank.transactionAt.getTime() || b.bank.id - a.bank.id)
    .map(({ bank, account, posted }) => ({
      id: bank.id, date: bank.transactionAt.toISOString().slice(0, 10),
      amount: Number(bank.amount), description: bank.description, bankAccount: bank.account,
      accountId: account.id, accountCode: account.code, accountName: account.name,
      materialType: account.code === "1510" ? "supply" : "food",
      posted,
    }));
}

export async function postPendingInventoryPurchase(
  tx: Tx,
  bank: typeof bankTransactionsTable.$inferSelect,
  account: typeof chartOfAccountsTable.$inferSelect,
) {
  const date = bank.transactionAt.toISOString().slice(0, 10);
  await lockCashDate(tx, date);
  const [closed] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable).where(eq(cashClosuresTable.date, date));
  if (closed) throw new JournalValidationError("Өндөрлөсөн өдөр худалдан авалт бүртгэх боломжгүй");
  const category = inventoryMaterialLabel(account.code === "1510" ? "supply" : "food");
  const [cash] = await tx.insert(cashTransactionsTable).values({
    type: "expense", category, accountId: account.id,
    description: bank.description, amount: Number(bank.amount), date,
    sourceType: "bank_transaction", sourceKey: pendingPurchaseKey(bank.id),
    bankTransactionId: bank.id, bankVerifiedAt: new Date(),
  }).returning();
  const journalEntryId = await postBankCashJournal(tx, bank, cash, account);
  await tx.update(cashTransactionsTable).set({ journalEntryId }).where(eq(cashTransactionsTable.id, cash.id));
  await tx.update(bankTransactionsTable).set({
    cashTransactionId: cash.id, transferredAt: new Date(), accountId: account.id, journalEntryId,
  }).where(eq(bankTransactionsTable.id, bank.id));
  return { id: bank.id, journalEntryId };
}

export type ReclassifyPendingResult =
  | {
    id: number; date: string; amount: number; description: string;
    bankAccount: string; accountId: number; accountCode: string; accountName: string;
    materialType: "food" | "supply"; posted: boolean;
  }
  | "missing"
  | "not_pending"
  | "closed";

export type RevertPendingResult =
  | {
    bankTransactionId: number;
    deletedCashTransactionId: number;
    voidedJournalEntryId: number;
    reversalJournalEntryId: number;
  }
  | "missing"
  | "not_pending"
  | "closed";

async function lockPendingPurchasePair(tx: Tx, id: number) {
  const [bank] = await tx.select().from(bankTransactionsTable)
    .where(eq(bankTransactionsTable.id, id)).for("update");
  if (!bank) return { status: "missing" as const };
  if (!bank.cashTransactionId || !bank.journalEntryId || !bank.transferredAt || bank.unclearAt || bank.type !== "expense") {
    return { status: "not_pending" as const };
  }
  const [cash] = await tx.select().from(cashTransactionsTable)
    .where(eq(cashTransactionsTable.id, bank.cashTransactionId)).for("update");
  const date = bank.transactionAt.toISOString().slice(0, 10);
  if (!cash || cash.sourceType !== "bank_transaction" || cash.sourceKey !== pendingPurchaseKey(bank.id)
    || cash.bankTransactionId !== bank.id || !cash.bankVerifiedAt || cash.type !== "expense"
    || cash.accountId !== bank.accountId || cash.journalEntryId !== bank.journalEntryId
    || money(Number(cash.amount)) !== money(Number(bank.amount)) || cash.date !== date) {
    return { status: "not_pending" as const };
  }
  const [journal] = await tx.select().from(journalEntriesTable)
    .where(eq(journalEntriesTable.id, bank.journalEntryId)).for("update");
  if (!journal || journal.status !== "posted" || journal.sourceType !== "bank_transaction" || journal.sourceId !== bank.id) {
    return { status: "not_pending" as const };
  }
  await lockCashDate(tx, date);
  const [closed] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable)
    .where(eq(cashClosuresTable.date, date));
  if (closed) return { status: "closed" as const };
  return { status: "ok" as const, bank, cash, journal, date };
}

/** Atomically revert a pending bank purchase: void journal, unlink bank transaction, and delete pending cash row. */
export async function revertPendingInventoryPurchase(
  id: number,
  userId: number | null,
): Promise<RevertPendingResult> {
  return db.transaction(async (tx) => {
    const locked = await lockPendingPurchasePair(tx, id);
    if (locked.status !== "ok") return locked.status;
    const { bank, cash, journal } = locked;
    const { reversalEntryId } = await voidJournalEntry(tx, { journalEntryId: journal.id, voidedBy: userId });
    await tx.update(bankTransactionsTable).set({
      cashTransactionId: null,
      transferredAt: null,
      journalEntryId: null,
    }).where(eq(bankTransactionsTable.id, bank.id));
    await tx.delete(cashTransactionsTable).where(eq(cashTransactionsTable.id, cash.id));
    return {
      bankTransactionId: bank.id,
      deletedCashTransactionId: cash.id,
      voidedJournalEntryId: journal.id,
      reversalJournalEntryId: reversalEntryId,
    };
  });
}

/** Atomically switch a pending bank purchase between 1500 (food) and 1510 (supply), syncing bank, cash, and journal. */
export async function reclassifyPendingInventoryPurchase(
  id: number,
  materialType: "food" | "supply",
  userId: number | null,
): Promise<ReclassifyPendingResult> {
  return db.transaction(async (tx) => {
    const locked = await lockPendingPurchasePair(tx, id);
    if (locked.status !== "ok") return locked.status;
    const { bank, cash, journal, date } = locked;

    const targetAccount = await inventoryPurchaseAccount(tx, materialType);
    if (bank.accountId !== targetAccount.id) {
      await voidJournalEntry(tx, { journalEntryId: journal.id, voidedBy: userId });
      const category = inventoryMaterialLabel(materialType);
      const [updatedCash] = await tx.update(cashTransactionsTable).set({
        category,
        accountId: targetAccount.id,
      }).where(eq(cashTransactionsTable.id, cash.id)).returning();
      const newJournalEntryId = await postBankCashJournal(
        tx,
        { ...bank, accountId: targetAccount.id },
        updatedCash ?? { ...cash, category, accountId: targetAccount.id },
        targetAccount,
      );
      await tx.update(cashTransactionsTable).set({ journalEntryId: newJournalEntryId })
        .where(eq(cashTransactionsTable.id, cash.id));
      await tx.update(bankTransactionsTable).set({
        accountId: targetAccount.id,
        journalEntryId: newJournalEntryId,
      }).where(eq(bankTransactionsTable.id, bank.id));
    }
    return {
      id: bank.id,
      date,
      amount: Number(bank.amount),
      description: bank.description,
      bankAccount: bank.account,
      accountId: targetAccount.id,
      accountCode: targetAccount.code,
      accountName: targetAccount.name,
      materialType: targetAccount.code === "1510" ? "supply" : "food",
      posted: true,
    };
  });
}

/** Sync cash, bank, and journal entries when an already-paid inventory purchase changes material type or description. */
export async function syncPaidInventoryPurchaseAccounting(
  tx: Tx,
  params: {
    purchaseId: number;
    materialType: "food" | "supply";
    materialTypeChanged: boolean;
    account: typeof chartOfAccountsTable.$inferSelect;
    description: string;
    userId: number | null;
  },
): Promise<"ok" | "closed"> {
  const cashRows = await tx.select().from(cashTransactionsTable)
    .where(inventoryPurchaseCashCondition(params.purchaseId))
    .for("update");
  if (cashRows.length === 0) return "ok";
  const cashCategory = inventoryMaterialLabel(params.materialType);
  if (!params.materialTypeChanged) {
    await tx.update(cashTransactionsTable)
      .set({ category: cashCategory, accountId: params.account.id, description: params.description })
      .where(inventoryPurchaseCashCondition(params.purchaseId));
    return "ok";
  }

  const dates = [...new Set(cashRows.map((c) => c.date))].sort();
  for (const date of dates) await lockCashDate(tx, date);
  const closures = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable)
    .where(inArray(cashClosuresTable.date, dates));
  if (closures.length > 0) return "closed";

  for (const cash of cashRows) {
    await tx.update(cashTransactionsTable)
      .set({ category: cashCategory, accountId: params.account.id, description: params.description })
      .where(eq(cashTransactionsTable.id, cash.id));

    if (cash.bankTransactionId) {
      await tx.select({ id: bankTransactionsTable.id }).from(bankTransactionsTable)
        .where(eq(bankTransactionsTable.id, cash.bankTransactionId)).for("update");
      await tx.update(bankTransactionsTable)
        .set({ accountId: params.account.id })
        .where(eq(bankTransactionsTable.id, cash.bankTransactionId));
    }

    if (cash.journalEntryId) {
      const [journal] = await tx.select().from(journalEntriesTable)
        .where(eq(journalEntriesTable.id, cash.journalEntryId)).for("update");
      if (journal && journal.status === "posted") {
        await voidJournalEntry(tx, { journalEntryId: journal.id, voidedBy: params.userId });
        const creditCode = cash.bankTransactionId ? "1010" : "1000";
        const [creditAccount] = await tx.select().from(chartOfAccountsTable).where(and(
          eq(chartOfAccountsTable.code, creditCode),
          eq(chartOfAccountsTable.isActive, true),
        ));
        if (!creditAccount) {
          throw new Error(`Settlement account ${creditCode} is missing or inactive`);
        }
        const amount = money(Number(cash.amount));
        const posting = await postJournalEntry(tx, {
          date: cash.date,
          description: params.description,
          sourceType: "inventory_purchase",
          sourceId: params.purchaseId,
          createdBy: params.userId,
          lines: [
            { accountId: params.account.id, debit: amount, credit: 0 },
            { accountId: creditAccount.id, debit: 0, credit: amount },
          ],
        });
        if (posting.status !== "posted") {
          throw new Error("Inventory purchase journal entry must be balanced");
        }
        await tx.update(cashTransactionsTable)
          .set({ journalEntryId: posting.journalEntryId })
          .where(eq(cashTransactionsTable.id, cash.id));
        if (cash.bankTransactionId) {
          await tx.update(bankTransactionsTable)
            .set({ journalEntryId: posting.journalEntryId })
            .where(eq(bankTransactionsTable.id, cash.bankTransactionId));
        }
        await linkSettlementJournal(tx, cash.id, posting.journalEntryId);
      }
    }
  }
  return "ok";
}
