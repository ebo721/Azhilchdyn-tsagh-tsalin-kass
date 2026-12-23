import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  bankTransactionsTable, cashClosuresTable, cashTransactionsTable,
  chartOfAccountsTable, db, fixedAssetsTable, inventoryItemsTable, inventoryPurchaseItemsTable,
  inventoryPurchasePaymentGroupMembersTable, inventoryPurchasePaymentGroupsTable,
  inventoryPurchasesTable, inventorySuppliersTable, journalEntriesTable, journalLinesTable, operatingExpensesTable,
} from "@workspace/db";
import { cashAccountForCategory } from "./cash-account.js";
import { checkBankLinkEligibility } from "./bank-link-eligibility.js";
import { lockCashDate } from "./cash-date-lock.js";
import { inventoryMaterialLabel, inventoryPurchaseAccount, money } from "./route-shared.js";
import { postJournalEntry, voidJournalEntry } from "./journal-posting.js";
import { adoptPendingInventoryPayment, pendingPurchaseKey } from "./pending-inventory-purchases.js";
import { inventoryCustodian } from "./inventory-custodian.js";
import type { CreateFixedAssetBody } from "@workspace/api-zod";
import { fixedAssetDetails } from "./fixed-asset-details.js";
import { activeFixedAssetPayable } from "./fixed-asset-payables.js";
import { linkSettlementJournal } from "./settlement-journal-link.js";
import { inventoryReceivableSettlements } from "./inventory-receivable-settlement.js";
import { inventoryPurchaseCashCondition } from "./inventory-purchase-bank-links.js";
import { resolvePurchaseDiscountAndTotal, resolvePurchaseItemTotal } from "./inventory-fifo-helpers.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type PurchaseInput = { inventoryPurchaseId: number; allowDifference?: boolean } | {
  materialType: "food" | "supply"; supplierName: string; hasReceipt: boolean; date: string;
  discountAmount?: number;
  responsibleUserId?: number | null; responsibleEmployeeId?: number | null;
  items: Array<{ inventoryItemId?: number; name: string; category: string; unit: string; quantity: number; unitPrice: number; totalAmount?: number }>;
};
type ExpenseInput = { operatingExpenseId: number } | { description: string; accountId: number; date: string; amount: number };
type FixedAssetDetails = { name: string; unitPrice: number; quantity: number; date: string;
  details?: ReturnType<typeof CreateFixedAssetBody.parse>["details"] };
type FixedAssetInput = { fixedAssetId: number; assetUpdate?: FixedAssetDetails } | FixedAssetDetails;
export type LinkResult = { bankTransactionId: number; inventoryPurchaseId: number; cashTransactionId: number; journalEntryId: number }
  | { bankTransactionId: number; operatingExpenseId: number; cashTransactionId: number; journalEntryId: number }
  | { bankTransactionId: number; fixedAssetId: number; cashTransactionId: number; journalEntryId: number };
const cents = (value: number) => Math.round(value * 100);
const normalizeSupplierKey = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("mn-MN");

async function buildSupplierDifferenceLine(
  tx: Tx,
  purchases: Array<{ documentName: string }>,
  bankAmountCents: number,
  purchaseTotalCents: number,
) {
  const diffCents = bankAmountCents - purchaseTotalCents;
  if (diffCents === 0) return { ok: true as const, line: null };
  const normalizedNames = new Set(purchases.map((p) => normalizeSupplierKey(p.documentName)));
  if (normalizedNames.size !== 1) return { ok: false as const, error: "purchase_mixed_suppliers" as const };
  const displayName = purchases[0].documentName.normalize("NFKC").trim().replace(/\s+/g, " ");
  const normalized = [...normalizedNames][0];
  let [supplier] = await tx.select().from(inventorySuppliersTable)
    .where(eq(inventorySuppliersTable.normalizedName, normalized));
  if (!supplier) {
    [supplier] = await tx.insert(inventorySuppliersTable)
      .values({ name: displayName, normalizedName: normalized })
      .onConflictDoNothing()
      .returning();
  }
  if (!supplier) {
    [supplier] = await tx.select().from(inventorySuppliersTable)
      .where(eq(inventorySuppliersTable.normalizedName, normalized));
  }
  if (!supplier) return { ok: false as const, error: "purchase_conflict" as const };

  if (diffCents > 0) {
    const [receivableAccount] = await tx.select().from(chartOfAccountsTable).where(and(
      eq(chartOfAccountsTable.code, "1200"),
      eq(chartOfAccountsTable.type, "asset"),
      eq(chartOfAccountsTable.isActive, true),
    ));
    if (!receivableAccount) throw new Error("Receivable account 1200 is missing or inactive");
    return {
      ok: true as const,
      line: {
        accountId: receivableAccount.id,
        debit: diffCents / 100,
        credit: 0,
        memo: `${supplier.name} — илүү төлөлт (авлага)`,
        allocation: { kind: "create" as const, partyType: "supplier" as const, supplierId: supplier.id },
      },
    };
  }
  const [payableAccount] = await tx.select().from(chartOfAccountsTable).where(and(
    eq(chartOfAccountsTable.code, "2000"),
    eq(chartOfAccountsTable.type, "liability"),
    eq(chartOfAccountsTable.isActive, true),
  ));
  if (!payableAccount) throw new Error("Payable account 2000 is missing or inactive");
  return {
    ok: true as const,
    line: {
      accountId: payableAccount.id,
      debit: 0,
      credit: -diffCents / 100,
      memo: `${supplier.name} — дутуу төлөлт (өглөг)`,
      allocation: { kind: "create" as const, partyType: "supplier" as const, supplierId: supplier.id },
    },
  };
}

export async function activePurchasePaymentGroup(tx: Tx, purchaseId: number) {
  const [row] = await tx.select({
    groupId: inventoryPurchasePaymentGroupsTable.id,
    bankTransactionId: inventoryPurchasePaymentGroupsTable.bankTransactionId,
  }).from(inventoryPurchasePaymentGroupMembersTable)
    .innerJoin(inventoryPurchasePaymentGroupsTable, eq(
      inventoryPurchasePaymentGroupsTable.id,
      inventoryPurchasePaymentGroupMembersTable.groupId,
    ))
    .where(and(
      eq(inventoryPurchasePaymentGroupMembersTable.purchaseId, purchaseId),
      eq(inventoryPurchasePaymentGroupsTable.status, "active"),
    )).limit(1);
  return row ?? null;
}

export async function linkBankPurchases(
  id: number,
  purchaseIds: number[],
  completePending = false,
  userId: number | null = null,
  allowDifference = false,
) {
  if (purchaseIds.length < 2 || new Set(purchaseIds).size !== purchaseIds.length) return "invalid_input";
  return db.transaction(async (tx) => {
    const ids = [...purchaseIds].sort((a, b) => a - b);
    // Existing one-purchase payment flows lock the purchase before claiming a
    // bank row. Keep that order and sort IDs so overlapping groups serialize.
    const purchases = await tx.select().from(inventoryPurchasesTable)
      .where(inArray(inventoryPurchasesTable.id, ids))
      .orderBy(inventoryPurchasesTable.id)
      .for("update");
    if (purchases.length !== ids.length) return "missing_purchase";
    const [bank] = await tx.select().from(bankTransactionsTable)
      .where(eq(bankTransactionsTable.id, id)).for("update");
    if (!bank) return "missing_bank";
    const [pendingCash] = completePending && bank.cashTransactionId
      ? await tx.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, bank.cashTransactionId)).for("update")
      : [];
    const date = bank.transactionAt.toISOString().slice(0, 10);
    if (completePending) {
      // Idempotent retry when a previous group-link response was lost.
      if (pendingCash?.sourceType === "inventory_purchase_group"
        && pendingCash.sourceKey === `bank-purchase-group:${id}`
        && pendingCash.bankTransactionId === id
        && pendingCash.journalEntryId) {
        const [activeGroup] = await tx.select({ id: inventoryPurchasePaymentGroupsTable.id })
          .from(inventoryPurchasePaymentGroupsTable)
          .where(and(
            eq(inventoryPurchasePaymentGroupsTable.bankTransactionId, id),
            eq(inventoryPurchasePaymentGroupsTable.status, "active"),
          ));
        if (!activeGroup) return "purchase_conflict";
        const members = await tx.select({ purchaseId: inventoryPurchasePaymentGroupMembersTable.purchaseId })
          .from(inventoryPurchasePaymentGroupMembersTable)
          .where(eq(inventoryPurchasePaymentGroupMembersTable.groupId, activeGroup.id))
          .orderBy(inventoryPurchasePaymentGroupMembersTable.purchaseId);
        const memberIds = members.map((m) => m.purchaseId);
        if (memberIds.length !== ids.length || memberIds.some((mid, idx) => mid !== ids[idx])) return "purchase_conflict";
        return {
          bankTransactionId: id,
          inventoryPurchaseIds: ids,
          cashTransactionId: pendingCash.id,
          journalEntryId: pendingCash.journalEntryId,
        };
      }
      if (!pendingCash || bank.type !== "expense"
        || bank.unclearAt || !bank.transferredAt || !pendingCash.bankVerifiedAt
        || pendingCash.bankTransactionId !== id || pendingCash.sourceType !== "bank_transaction"
        || pendingCash.sourceKey !== pendingPurchaseKey(id)
        || !bank.journalEntryId || bank.journalEntryId !== pendingCash.journalEntryId
        || pendingCash.accountId !== bank.accountId || cents(Number(pendingCash.amount)) !== cents(Number(bank.amount))
        || pendingCash.date !== date) return "bank_resolved";
      const [pendingJournal] = await tx.select().from(journalEntriesTable)
        .where(eq(journalEntriesTable.id, bank.journalEntryId)).for("update");
      if (!pendingJournal || pendingJournal.status !== "posted"
        || pendingJournal.sourceType !== "bank_transaction" || pendingJournal.sourceId !== id) return "bank_resolved";
      await lockCashDate(tx, date);
      const [closure] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable)
        .where(eq(cashClosuresTable.date, date));
      if (closure) return "closed";
    } else {
      const eligibility = await checkBankLinkEligibility(tx, bank, "purchase");
      if (eligibility.issue) return eligibility.issue;
      if (eligibility.closed) return "closed";
    }
    // Mixed receivable/bank payments are completed from the purchase's remaining-balance flow.
    if ((await inventoryReceivableSettlements(tx, ids)).length) return "purchase_conflict";
    const totalCents = purchases.reduce((sum, purchase) => sum + cents(Number(purchase.totalAmount)), 0);
    const bankCents = cents(Number(bank.amount));
    if (purchases.some((purchase) => purchase.paymentDate !== null || purchase.journalEntryId !== null || purchase.date > date)
      || (totalCents !== bankCents && !allowDifference)) return "purchase_conflict";
    const diffLineResult = await buildSupplierDifferenceLine(tx, purchases, bankCents, totalCents);
    if (!diffLineResult.ok) return diffLineResult.error;
    const materialTypes = new Set(purchases.map((purchase) => purchase.materialType));
    const isMixed = materialTypes.size > 1;
    for (const purchase of purchases) {
      if (await activePurchasePaymentGroup(tx, purchase.id)) return "purchase_conflict";
      const [priorCash] = await tx.select({ id: cashTransactionsTable.id }).from(cashTransactionsTable)
        .where(inventoryPurchaseCashCondition(purchase.id));
      if (priorCash) return "purchase_conflict";
    }

    const accountByPurchase = new Map<number, number>();
    for (const purchase of purchases) {
      const canonical = await inventoryPurchaseAccount(tx, purchase.materialType);
      if (purchase.accountId !== canonical.id) return "purchase_conflict";
      const [account] = await tx.select().from(chartOfAccountsTable).where(and(
        eq(chartOfAccountsTable.id, purchase.accountId),
        eq(chartOfAccountsTable.isActive, true),
      ));
      if (!account) return "purchase_conflict";
      accountByPurchase.set(purchase.id, account.id);
    }
    const [settlement] = await tx.select().from(chartOfAccountsTable).where(and(
      eq(chartOfAccountsTable.code, "1010"),
      eq(chartOfAccountsTable.type, "asset"),
      eq(chartOfAccountsTable.isActive, true),
    ));
    if (!settlement) throw new Error("Inventory or bank account is missing or inactive");

    const amount = cents(Number(bank.amount)) / 100;
    const primaryMaterialType = isMixed ? "food" : purchases[0].materialType;
    const pendingBankAccount = completePending && isMixed && bank.accountId
      ? (await tx.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.id, bank.accountId)))[0]
      : undefined;
    const cashAccount = pendingBankAccount ?? await inventoryPurchaseAccount(tx, primaryMaterialType);
    const category = isMixed ? "Бараа материал, хангамж" : inventoryMaterialLabel(primaryMaterialType);
    const description = isMixed
      ? `Бараа материал, хангамжийн бүлэг худалдан авалт (${purchases.length})`
      : `${category}ын бүлэг худалдан авалт (${purchases.length})`;

    let cashId: number;
    if (completePending && pendingCash && bank.journalEntryId) {
      await voidJournalEntry(tx, { journalEntryId: bank.journalEntryId, voidedBy: userId });
      await tx.update(cashTransactionsTable).set({
        category,
        accountId: cashAccount.id,
        sourceType: "inventory_purchase_group",
        sourceKey: `bank-purchase-group:${id}`,
        description,
      }).where(eq(cashTransactionsTable.id, pendingCash.id));
      cashId = pendingCash.id;
    } else {
      const verifiedAt = new Date();
      const [cash] = await tx.insert(cashTransactionsTable).values({
        type: "expense",
        category,
        accountId: cashAccount.id,
        description,
        amount,
        date,
        sourceType: "inventory_purchase_group",
        sourceKey: `bank-purchase-group:${id}`,
        bankTransactionId: id,
        bankVerifiedAt: verifiedAt,
      }).returning();
      const [claimed] = await tx.update(bankTransactionsTable)
        .set({ cashTransactionId: cash.id, transferredAt: verifiedAt })
        .where(and(
          eq(bankTransactionsTable.id, id),
          isNull(bankTransactionsTable.cashTransactionId),
          isNull(bankTransactionsTable.transferredAt),
        )).returning();
      if (!claimed) throw new Error("Bank transaction was claimed concurrently");
      cashId = cash.id;
    }

    const lines: Array<{
      accountId: number;
      debit: number;
      credit: number;
      memo: string;
      allocation?: { kind: "create"; partyType: "supplier"; supplierId: number };
    }> = purchases.map((purchase) => ({
      accountId: accountByPurchase.get(purchase.id)!,
      debit: cents(Number(purchase.totalAmount)) / 100,
      credit: 0,
      memo: purchase.documentName,
    }));
    lines.push({ accountId: settlement.id, debit: 0, credit: amount, memo: "Банкны гүйлгээ" });
    if (diffLineResult.line) lines.push(diffLineResult.line);
    const posting = await postJournalEntry(tx, {
      date,
      description,
      sourceType: "inventory_purchase_group",
      sourceId: id,
      createdBy: userId,
      lines,
    });
    if (posting.status !== "posted") throw new Error("Grouped inventory purchase journal entry must be balanced");
    if (completePending) {
      await tx.update(cashTransactionsTable)
        .set({ journalEntryId: posting.journalEntryId })
        .where(eq(cashTransactionsTable.id, cashId));
      await tx.update(bankTransactionsTable)
        .set({ accountId: cashAccount.id, journalEntryId: posting.journalEntryId })
        .where(eq(bankTransactionsTable.id, id));
    }
    await linkSettlementJournal(tx, cashId, posting.journalEntryId);
    const [group] = await tx.insert(inventoryPurchasePaymentGroupsTable).values({
      bankTransactionId: id,
      cashTransactionId: cashId,
      journalEntryId: posting.journalEntryId,
    }).returning({ id: inventoryPurchasePaymentGroupsTable.id });
    await tx.insert(inventoryPurchasePaymentGroupMembersTable).values(ids.map((purchaseId) => ({
      groupId: group.id,
      purchaseId,
    })));
    for (const purchase of purchases) {
      await tx.update(inventoryPurchasesTable).set({
        paymentDate: date,
        paymentAmount: cents(Number(purchase.totalAmount)) / 100,
      }).where(eq(inventoryPurchasesTable.id, purchase.id));
    }
    return {
      bankTransactionId: id,
      inventoryPurchaseIds: ids,
      cashTransactionId: cashId,
      journalEntryId: posting.journalEntryId,
    };
  });
}

export async function cancelBankPurchaseGroup(id: number, cancelledBy: number | null) {
  return db.transaction(async (tx) => {
    const [groupRef] = await tx.select({ id: inventoryPurchasePaymentGroupsTable.id })
      .from(inventoryPurchasePaymentGroupsTable)
      .where(and(
        eq(inventoryPurchasePaymentGroupsTable.bankTransactionId, id),
        eq(inventoryPurchasePaymentGroupsTable.status, "active"),
      ));
    if (!groupRef) return "missing_group";
    const members = await tx.select({ purchaseId: inventoryPurchasePaymentGroupMembersTable.purchaseId })
      .from(inventoryPurchasePaymentGroupMembersTable)
      .where(eq(inventoryPurchasePaymentGroupMembersTable.groupId, groupRef.id))
      .orderBy(inventoryPurchasePaymentGroupMembersTable.purchaseId);
    const purchaseIds = members.map((member) => member.purchaseId);
    if (purchaseIds.length < 2 || new Set(purchaseIds).size !== purchaseIds.length) return "group_conflict";
    // Match the forward-link and single-payment lock order before touching the
    // bank claim so cancellation cannot deadlock against those workflows.
    const purchases = await tx.select().from(inventoryPurchasesTable)
      .where(inArray(inventoryPurchasesTable.id, purchaseIds))
      .orderBy(inventoryPurchasesTable.id)
      .for("update");
    if (purchases.length !== purchaseIds.length) return "group_conflict";
    const [bank] = await tx.select().from(bankTransactionsTable)
      .where(eq(bankTransactionsTable.id, id)).for("update");
    if (!bank) return "missing_bank";
    const [group] = await tx.select().from(inventoryPurchasePaymentGroupsTable)
      .where(eq(inventoryPurchasePaymentGroupsTable.id, groupRef.id)).for("update");
    if (!group || group.status !== "active" || group.bankTransactionId !== id) return "missing_group";
    const date = bank.transactionAt.toISOString().slice(0, 10);
    const [closed] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable)
      .where(eq(cashClosuresTable.date, date));
    if (closed) return "closed";
    if (bank.type !== "expense"
      || bank.unclearAt !== null
      || bank.cashTransactionId !== group.cashTransactionId
      || bank.journalEntryId !== group.journalEntryId
      || bank.transferredAt === null) return "group_conflict";
    const [cash] = group.cashTransactionId === null ? [] : await tx.select().from(cashTransactionsTable)
      .where(eq(cashTransactionsTable.id, group.cashTransactionId)).for("update");
    if (!cash
      || cash.bankTransactionId !== bank.id
      || cash.journalEntryId !== group.journalEntryId
      || cash.sourceType !== "inventory_purchase_group"
      || cash.sourceKey !== `bank-purchase-group:${id}`
      || cash.type !== "expense"
      || cash.date !== date
      || cash.bankVerifiedAt === null) return "group_conflict";
    const purchaseTotalCents = purchases.reduce((sum, purchase) => sum + cents(Number(purchase.totalAmount)), 0);
    if (purchases.some((purchase) => purchase.date > date
      || purchase.paymentDate !== date
      || purchase.paymentAmount === null
      || cents(Number(purchase.paymentAmount)) !== cents(Number(purchase.totalAmount)))
      || cents(Number(cash.amount)) !== cents(Number(bank.amount))) return "group_conflict";

    const expectedDebits: Array<{ accountId: number; amount: number }> = [];
    for (const purchase of purchases) {
      const canonicalAccount = await inventoryPurchaseAccount(tx, purchase.materialType);
      if (purchase.accountId !== canonicalAccount.id) return "group_conflict";
      expectedDebits.push({ accountId: canonicalAccount.id, amount: cents(Number(purchase.totalAmount)) });
    }
    const [journal] = await tx.select().from(journalEntriesTable)
      .where(eq(journalEntriesTable.id, group.journalEntryId))
      .for("update");
    if (!journal
      || journal.status !== "posted"
      || journal.sourceType !== "inventory_purchase_group"
      || journal.sourceId !== bank.id
      || journal.date !== date) return "group_conflict";
    const journalLines = await tx.select().from(journalLinesTable)
      .where(eq(journalLinesTable.journalEntryId, journal.id));
    const [bankAccount] = await tx.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(and(
        eq(chartOfAccountsTable.code, "1010"),
        eq(chartOfAccountsTable.type, "asset"),
      ));
    const trackedAccounts = await tx.select({ id: chartOfAccountsTable.id, code: chartOfAccountsTable.code })
      .from(chartOfAccountsTable)
      .where(inArray(chartOfAccountsTable.code, ["1200", "2000"]));
    const receivableAccountId = trackedAccounts.find((a) => a.code === "1200")?.id;
    const payableAccountId = trackedAccounts.find((a) => a.code === "2000")?.id;
    const bankAmountCents = cents(Number(bank.amount));
    const diffCents = bankAmountCents - purchaseTotalCents;
    const expectedLineCount = purchases.length + (diffCents === 0 ? 1 : 2);
    if (!bankAccount || journalLines.length !== expectedLineCount) return "group_conflict";
    const actualDebits = journalLines
      .filter((line) => cents(Number(line.debit)) > 0 && cents(Number(line.credit)) === 0)
      .map((line) => ({ accountId: line.accountId, amount: cents(Number(line.debit)) }))
      .sort((left, right) => left.accountId - right.accountId || left.amount - right.amount);
    if (diffCents > 0) {
      if (!receivableAccountId) return "group_conflict";
      expectedDebits.push({ accountId: receivableAccountId, amount: diffCents });
    }
    expectedDebits.sort((left, right) => left.accountId - right.accountId || left.amount - right.amount);
    if (JSON.stringify(actualDebits) !== JSON.stringify(expectedDebits)) return "group_conflict";
    const actualCredits = journalLines
      .filter((line) => cents(Number(line.credit)) > 0 && cents(Number(line.debit)) === 0)
      .map((line) => ({ accountId: line.accountId, amount: cents(Number(line.credit)) }))
      .sort((left, right) => left.accountId - right.accountId || left.amount - right.amount);
    const expectedCredits = [{ accountId: bankAccount.id, amount: bankAmountCents }];
    if (diffCents < 0) {
      if (!payableAccountId) return "group_conflict";
      expectedCredits.push({ accountId: payableAccountId, amount: -diffCents });
    }
    expectedCredits.sort((left, right) => left.accountId - right.accountId || left.amount - right.amount);
    if (JSON.stringify(actualCredits) !== JSON.stringify(expectedCredits)) return "group_conflict";
    await voidJournalEntry(tx, { journalEntryId: group.journalEntryId, voidedBy: cancelledBy });
    await tx.update(bankTransactionsTable).set({
      cashTransactionId: null,
      transferredAt: null,
      journalEntryId: null,
    }).where(eq(bankTransactionsTable.id, bank.id));
    await tx.update(inventoryPurchasePaymentGroupsTable).set({
      status: "cancelled",
      cancelledAt: new Date(),
    }).where(eq(inventoryPurchasePaymentGroupsTable.id, group.id));
    await tx.delete(cashTransactionsTable).where(eq(cashTransactionsTable.id, cash.id));
    await tx.update(inventoryPurchasesTable).set({
      paymentDate: null,
      paymentAmount: null,
    }).where(inArray(inventoryPurchasesTable.id, purchaseIds));
    return { bankTransactionId: id, inventoryPurchaseIds: purchaseIds, cancelled: true as const };
  });
}

export async function linkBankPurchase(
  id: number,
  input: PurchaseInput,
  completePending = false,
  userId: number | null = null,
): Promise<LinkResult | string> {
  return db.transaction(async (tx) => {
    let purchase: any = null;
    if ("inventoryPurchaseId" in input) {
      [purchase] = await tx.select().from(inventoryPurchasesTable)
        .where(eq(inventoryPurchasesTable.id, input.inventoryPurchaseId))
        .for("update");
      if (!purchase) return "missing_purchase";
    }
    const [bank] = await tx.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id)).for("update");
    if (!bank) return "missing_bank";
    const [pendingCash] = completePending && bank.cashTransactionId
      ? await tx.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, bank.cashTransactionId)).for("update") : [];
    if (completePending) {
      // A lost success response can be retried without creating stock a second time.
      if (pendingCash?.sourceType === "inventory_purchase" && pendingCash.sourceKey?.startsWith("purchase:")
        && pendingCash.bankTransactionId === id && pendingCash.journalEntryId) {
        if ("inventoryPurchaseId" in input && Number(pendingCash.sourceKey.slice(9)) !== input.inventoryPurchaseId) return "purchase_conflict";
        return { bankTransactionId: id, inventoryPurchaseId: Number(pendingCash.sourceKey.slice(9)), cashTransactionId: pendingCash.id, journalEntryId: pendingCash.journalEntryId };
      }
      if (!pendingCash || bank.type !== "expense"
        || bank.unclearAt || !bank.transferredAt || !pendingCash.bankVerifiedAt
        || pendingCash.bankTransactionId !== id || pendingCash.sourceType !== "bank_transaction"
        || pendingCash.sourceKey !== pendingPurchaseKey(id)
        || !bank.journalEntryId || bank.journalEntryId !== pendingCash.journalEntryId
        || pendingCash.accountId !== bank.accountId || cents(Number(pendingCash.amount)) !== cents(Number(bank.amount))
        || pendingCash.date !== bank.transactionAt.toISOString().slice(0, 10)) return "bank_resolved";
      const account = await inventoryPurchaseAccount(tx, "materialType" in input ? input.materialType : purchase.materialType);
      if (account.id !== bank.accountId) return "purchase_conflict";
      const [journal] = await tx.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, bank.journalEntryId)).for("update");
      if (!journal || journal.status !== "posted" || journal.sourceType !== "bank_transaction" || journal.sourceId !== id) return "bank_resolved";
      await lockCashDate(tx, pendingCash.date);
      const [closure] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable).where(eq(cashClosuresTable.date, pendingCash.date));
      if (closure) return "closed";
    } else {
      const eligibility = await checkBankLinkEligibility(tx, bank, "purchase");
      if (eligibility.issue) return eligibility.issue;
      if (eligibility.closed) return "closed";
    }
    const date = bank.transactionAt.toISOString().slice(0, 10);
    if ("inventoryPurchaseId" in input) {
      if ((await inventoryReceivableSettlements(tx, [purchase.id])).length) return "purchase_conflict";
      const allowDifference = Boolean(input.allowDifference);
      if (purchase.paymentDate !== null || purchase.date > date
        || (money(Number(purchase.totalAmount)) !== money(Number(bank.amount)) && !allowDifference)) return "purchase_conflict";
      const [cashLink] = await tx.select({ id: cashTransactionsTable.id }).from(cashTransactionsTable)
        .where(inventoryPurchaseCashCondition(purchase.id));
      const [groupLink] = await tx.select({ purchaseId: inventoryPurchasePaymentGroupMembersTable.purchaseId })
        .from(inventoryPurchasePaymentGroupMembersTable)
        .innerJoin(inventoryPurchasePaymentGroupsTable, eq(inventoryPurchasePaymentGroupsTable.id, inventoryPurchasePaymentGroupMembersTable.groupId))
        .where(and(eq(inventoryPurchasePaymentGroupMembersTable.purchaseId, purchase.id), eq(inventoryPurchasePaymentGroupsTable.status, "active")));
      if (cashLink || groupLink) return "purchase_conflict";
      const account = await inventoryPurchaseAccount(tx, purchase.materialType);
      if (purchase.accountId !== account.id || (completePending && account.id !== bank.accountId)) return "purchase_conflict";
    } else {
      const supplier = input.supplierName.normalize("NFKC").trim().replace(/\s+/g, " ");
      const items = input.items.map((item) => ({ ...item, name: item.name.trim(), category: item.category.trim(), totalAmount: resolvePurchaseItemTotal(item.quantity, item.unitPrice, item.totalAmount) }));
      const subtotal = money(items.reduce((sum, item) => sum + item.totalAmount, 0));
      const priced = resolvePurchaseDiscountAndTotal(subtotal, input.discountAmount);
      if (!supplier || items.some((item) => !item.name || !item.category) || !priced.ok) return "invalid_input";
      const { discountAmount, totalAmount: total } = priced;
      if (input.date !== date || money(total) !== money(Number(bank.amount))) return "bank_mismatch";
      const account = await inventoryPurchaseAccount(tx, input.materialType);
      const resolvedCatalogItems = [];
      for (const item of items) {
        const normalizedName = item.name.toLocaleLowerCase("mn-MN");
        const [catalog] = item.inventoryItemId
          ? await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, item.inventoryItemId))
          : await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.normalizedName, normalizedName));
        if (item.inventoryItemId && !catalog) return "invalid_input";
        if (catalog && catalog.materialType !== input.materialType) return "inventory_item_conflict";
        resolvedCatalogItems.push({ item, normalizedName, catalog });
      }
      const normalized = supplier.toLocaleLowerCase("mn-MN");
      let [vendor] = await tx.select().from(inventorySuppliersTable).where(eq(inventorySuppliersTable.normalizedName, normalized));
      if (!vendor) [vendor] = await tx.insert(inventorySuppliersTable).values({ name: supplier, normalizedName: normalized }).onConflictDoNothing().returning();
      if (!vendor) [vendor] = await tx.select().from(inventorySuppliersTable).where(eq(inventorySuppliersTable.normalizedName, normalized));
      const responsible = await inventoryCustodian(tx, input.responsibleUserId, undefined, input.responsibleEmployeeId);
      [purchase] = await tx.insert(inventoryPurchasesTable).values({ ...responsible, materialType: input.materialType, accountId: account.id, documentName: vendor.name, hasReceipt: input.hasReceipt, date, discountAmount, totalAmount: money(total) }).returning();
      const lines: any[] = [];
      for (const resolved of resolvedCatalogItems) {
        const { item, normalizedName } = resolved;
        let { catalog } = resolved;
        if (!catalog) [catalog] = await tx.insert(inventoryItemsTable).values({ materialType: input.materialType, name: item.name, normalizedName, category: item.category, unit: item.unit, quantity: 0 }).returning();
        await tx.update(inventoryItemsTable).set({ quantity: sql`${inventoryItemsTable.quantity} + ${item.quantity}` }).where(eq(inventoryItemsTable.id, catalog.id));
        lines.push({ purchaseId: purchase.id, inventoryItemId: catalog.id, name: catalog.name, category: catalog.category, unit: catalog.unit, quantity: item.quantity, remainingQuantity: item.quantity, unitPrice: money(item.unitPrice), totalAmount: money(item.totalAmount) });
      }
      await tx.insert(inventoryPurchaseItemsTable).values(lines);
    }
    const amount = money(Number(bank.amount));
    if (completePending && pendingCash) {
      const bankCents = cents(Number(bank.amount));
      const purchaseCents = cents(Number(purchase.totalAmount));
      if (bankCents === purchaseCents) {
        if (!await adoptPendingInventoryPayment(tx, bank, purchase)) throw new Error("Pending inventory payment changed while linking");
        return { bankTransactionId: id, inventoryPurchaseId: purchase.id, cashTransactionId: pendingCash.id, journalEntryId: pendingCash.journalEntryId! };
      }
      const diffLineResult = await buildSupplierDifferenceLine(tx, [purchase], bankCents, purchaseCents);
      if (!diffLineResult.ok || !diffLineResult.line) return diffLineResult.ok ? "purchase_conflict" : diffLineResult.error;
      const [settlement] = await tx.select().from(chartOfAccountsTable).where(and(
        eq(chartOfAccountsTable.code, "1010"),
        eq(chartOfAccountsTable.type, "asset"),
        eq(chartOfAccountsTable.isActive, true),
      ));
      const [inventory] = await tx.select().from(chartOfAccountsTable).where(and(
        eq(chartOfAccountsTable.id, purchase.accountId),
        eq(chartOfAccountsTable.isActive, true),
      ));
      if (!settlement || !inventory) throw new Error("Inventory or bank account is missing or inactive");
      await voidJournalEntry(tx, { journalEntryId: bank.journalEntryId!, voidedBy: userId });
      await tx.update(cashTransactionsTable).set({
        sourceType: "inventory_purchase",
        sourceKey: `purchase:${purchase.id}`,
        description: purchase.documentName,
      }).where(eq(cashTransactionsTable.id, pendingCash.id));
      const posting = await postJournalEntry(tx, {
        date,
        description: purchase.documentName,
        sourceType: "inventory_purchase",
        sourceId: purchase.id,
        createdBy: userId,
        lines: [
          { accountId: inventory.id, debit: purchaseCents / 100, credit: 0, memo: purchase.documentName },
          { accountId: settlement.id, debit: 0, credit: bankCents / 100, memo: "Банкны гүйлгээ" },
          diffLineResult.line,
        ],
      });
      if (posting.status !== "posted") throw new Error("Inventory purchase journal entry must be balanced");
      await tx.update(cashTransactionsTable).set({ journalEntryId: posting.journalEntryId })
        .where(eq(cashTransactionsTable.id, pendingCash.id));
      await tx.update(bankTransactionsTable).set({ journalEntryId: posting.journalEntryId })
        .where(eq(bankTransactionsTable.id, id));
      await linkSettlementJournal(tx, pendingCash.id, posting.journalEntryId);
      await tx.update(inventoryPurchasesTable).set({
        paymentDate: date,
        paymentAmount: purchaseCents / 100,
        journalEntryId: posting.journalEntryId,
      }).where(eq(inventoryPurchasesTable.id, purchase.id));
      return { bankTransactionId: id, inventoryPurchaseId: purchase.id, cashTransactionId: pendingCash.id, journalEntryId: posting.journalEntryId };
    }
    const canonicalPurchaseAccount = await inventoryPurchaseAccount(tx, purchase.materialType);
    if (purchase.accountId !== canonicalPurchaseAccount.id) return "purchase_conflict";
    const bankCents = cents(Number(bank.amount));
    const purchaseCents = cents(Number(purchase.totalAmount));
    const diffLineResult = await buildSupplierDifferenceLine(tx, [purchase], bankCents, purchaseCents);
    if (!diffLineResult.ok) return diffLineResult.error;
    const category = inventoryMaterialLabel(purchase.materialType);
    const cashAccount = await cashAccountForCategory(tx, category);
    const [cash] = await tx.insert(cashTransactionsTable).values({ type: "expense", category, accountId: cashAccount?.id ?? null, description: purchase.documentName, amount, date, sourceType: "inventory_purchase", sourceKey: `purchase:${purchase.id}`, bankTransactionId: id, bankVerifiedAt: new Date() }).returning();
    const [claimed] = await tx.update(bankTransactionsTable).set({ cashTransactionId: cash.id, transferredAt: new Date() }).where(and(eq(bankTransactionsTable.id, id), isNull(bankTransactionsTable.cashTransactionId), isNull(bankTransactionsTable.transferredAt))).returning();
    if (!claimed) throw new Error("Bank transaction was claimed concurrently");
    const [settlement] = await tx.select().from(chartOfAccountsTable).where(and(eq(chartOfAccountsTable.code, "1010"), eq(chartOfAccountsTable.type, "asset"), eq(chartOfAccountsTable.isActive, true)));
    const [inventory] = await tx.select().from(chartOfAccountsTable).where(and(eq(chartOfAccountsTable.id, purchase.accountId), eq(chartOfAccountsTable.isActive, true)));
    if (!settlement || !inventory) throw new Error("Inventory or bank account is missing or inactive");
    const journalLines: Array<{
      accountId: number;
      debit: number;
      credit: number;
      memo?: string;
      allocation?: { kind: "create"; partyType: "supplier"; supplierId: number };
    }> = [
      { accountId: inventory.id, debit: purchaseCents / 100, credit: 0, memo: purchase.documentName },
      { accountId: settlement.id, debit: 0, credit: bankCents / 100, memo: "Банкны гүйлгээ" },
    ];
    if (diffLineResult.line) journalLines.push(diffLineResult.line);
    const posting = await postJournalEntry(tx, { date, description: purchase.documentName, sourceType: "inventory_purchase", sourceId: purchase.id, createdBy: userId, lines: journalLines });
    if (posting.status !== "posted") throw new Error("Inventory purchase journal entry must be balanced");
    await linkSettlementJournal(tx, cash.id, posting.journalEntryId);
    await tx.update(inventoryPurchasesTable).set({ paymentDate: date, paymentAmount: purchaseCents / 100 }).where(eq(inventoryPurchasesTable.id, purchase.id));
    return { bankTransactionId: id, inventoryPurchaseId: purchase.id, cashTransactionId: cash.id, journalEntryId: posting.journalEntryId };
  });
}

export async function linkBankExpense(id: number, input: ExpenseInput): Promise<LinkResult | string> {
  return db.transaction(async (tx) => {
    let expense: any = null;
    if ("operatingExpenseId" in input) {
      [expense] = await tx.select().from(operatingExpensesTable)
        .where(eq(operatingExpensesTable.id, input.operatingExpenseId))
        .for("update");
      if (!expense) return "missing_expense";
    }
    const [bank] = await tx.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id)).for("update");
    if (!bank) return "missing_bank";
    const eligibility = await checkBankLinkEligibility(tx, bank, "expense");
    if (eligibility.issue) return eligibility.issue;
    if (eligibility.closed) return "closed";
    const date = bank.transactionAt.toISOString().slice(0, 10);
    if ("operatingExpenseId" in input) {
      if (expense.paymentDate !== null || expense.date !== date || money(Number(expense.amount)) !== money(Number(bank.amount))) return "expense_conflict";
    } else {
      if (input.date !== date || money(input.amount) !== money(Number(bank.amount))) return "bank_mismatch";
      const [account] = await tx.select().from(chartOfAccountsTable).where(and(eq(chartOfAccountsTable.id, input.accountId), eq(chartOfAccountsTable.type, "expense"), eq(chartOfAccountsTable.isActive, true))).for("update");
      if (!account) return "invalid_account";
      [expense] = await tx.insert(operatingExpensesTable).values({ description: input.description.trim(), accountId: account.id, date, amount: money(Number(bank.amount)) }).returning();
    }
    const [expenseAccount] = await tx.select().from(chartOfAccountsTable).where(and(eq(chartOfAccountsTable.id, expense.accountId), eq(chartOfAccountsTable.type, "expense"), eq(chartOfAccountsTable.isActive, true)));
    const settlement = await tx.select().from(chartOfAccountsTable).where(and(eq(chartOfAccountsTable.code, "1010"), eq(chartOfAccountsTable.type, "asset"), eq(chartOfAccountsTable.isActive, true)));
    if (!expenseAccount || !settlement[0]) throw new Error("Operating expense or bank account is missing or inactive");
    const amount = money(Number(bank.amount));
    const cashAccount = await cashAccountForCategory(tx, "Үйл ажиллагааны зардал");
    const [cash] = await tx.insert(cashTransactionsTable).values({ type: "expense", category: "Үйл ажиллагааны зардал", accountId: cashAccount?.id ?? null, description: expense.description, amount, date, sourceType: "operating_expense", sourceKey: `expense:${expense.id}`, bankTransactionId: id, bankVerifiedAt: new Date() }).returning();
    const [claimed] = await tx.update(bankTransactionsTable).set({ cashTransactionId: cash.id, transferredAt: new Date() }).where(and(eq(bankTransactionsTable.id, id), isNull(bankTransactionsTable.cashTransactionId), isNull(bankTransactionsTable.transferredAt))).returning();
    if (!claimed) throw new Error("Bank transaction was claimed concurrently");
    const posting = await postJournalEntry(tx, { date, description: expense.description, sourceType: "cash", sourceId: cash.id, createdBy: null, lines: [{ accountId: expenseAccount.id, debit: amount, credit: 0 }, { accountId: settlement[0].id, debit: 0, credit: amount }] });
    if (posting.status !== "posted") throw new Error("Operating expense journal entry must be balanced");
    await linkSettlementJournal(tx, cash.id, posting.journalEntryId);
    await tx.update(operatingExpensesTable).set({ paymentDate: date, paymentAmount: amount, bankTransactionId: id, cashTransactionId: cash.id }).where(eq(operatingExpensesTable.id, expense.id));
    return { bankTransactionId: id, operatingExpenseId: expense.id, cashTransactionId: cash.id, journalEntryId: posting.journalEntryId };
  });
}

export async function linkBankFixedAsset(id: number, input: FixedAssetInput): Promise<LinkResult | string> {
  return db.transaction(async (tx) => {
    const [snapshot] = await tx.select({ transactionAt: bankTransactionsTable.transactionAt })
      .from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id));
    if (!snapshot) return "missing_bank";
    const snapshotDate = snapshot.transactionAt.toISOString().slice(0, 10);
    const [previousCash] = "fixedAssetId" in input
      ? await tx.select({ date: cashTransactionsTable.date }).from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
        eq(cashTransactionsTable.sourceKey, `fixed-asset:${input.fixedAssetId}`),
      ))
      : [];
    for (const cashDate of [...new Set([snapshotDate, ...(previousCash ? [String(previousCash.date)] : [])])].sort()) {
      await lockCashDate(tx, cashDate);
    }
    const [bank] = await tx.select().from(bankTransactionsTable)
      .where(eq(bankTransactionsTable.id, id))
      .for("update");
    if (!bank) return "missing_bank";
    if (bank.transactionAt.toISOString().slice(0, 10) !== snapshotDate) return "bank_resolved";
    const eligibility = await checkBankLinkEligibility(tx, bank, "fixed_asset");
    if (eligibility.issue) return eligibility.issue;
    if (eligibility.closed) return "closed";
    const date = bank.transactionAt.toISOString().slice(0, 10);
    const amount = money(Number(bank.amount));

    let asset: typeof fixedAssetsTable.$inferSelect;
    const assetUpdate = "fixedAssetId" in input ? input.assetUpdate : undefined;
    if ("fixedAssetId" in input) {
      [asset] = await tx.select().from(fixedAssetsTable)
        .where(eq(fixedAssetsTable.id, input.fixedAssetId))
        .for("update");
      if (!asset) return "missing_fixed_asset";
      if (asset.bankTransactionId !== null && asset.bankTransactionId !== id) return "fixed_asset_conflict";
      if (await activeFixedAssetPayable(tx, asset.id)) return "fixed_asset_conflict";
      if (assetUpdate && (!assetUpdate.name.trim() || money(assetUpdate.unitPrice) !== assetUpdate.unitPrice)) {
        return "invalid_fixed_asset";
      }
      if ((assetUpdate?.date ?? asset.date) > date
        || money((assetUpdate?.unitPrice ?? Number(asset.unitPrice)) * (assetUpdate?.quantity ?? asset.quantity)) !== amount) {
        return "fixed_asset_conflict";
      }
    } else {
      const name = input.name.trim();
      if (money(input.unitPrice) !== input.unitPrice) return "invalid_unit_price";
      const total = money(input.unitPrice * input.quantity);
      if (!name || input.date > date || total !== amount) return "bank_mismatch";
      [asset] = await tx.insert(fixedAssetsTable).values({
        details: await fixedAssetDetails(tx, input.details, total),
        name,
        unitPrice: money(input.unitPrice),
        quantity: input.quantity,
        date: input.date,
        purchased: true,
        bankTransactionId: id,
      }).returning();
    }

    const sourceKey = `fixed-asset:${asset.id}`;
    const [existingCash] = await tx.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
      eq(cashTransactionsTable.sourceKey, sourceKey),
    )).for("update");
    if ("fixedAssetId" in input && (existingCash?.date ?? null) !== (previousCash?.date ?? null)) {
      return "fixed_asset_conflict";
    }
    if (existingCash?.bankTransactionId && existingCash.bankTransactionId !== id) return "fixed_asset_conflict";
    if (existingCash) {
      const [oldDateClosed] = await tx.select({ date: cashClosuresTable.date }).from(cashClosuresTable)
        .where(eq(cashClosuresTable.date, String(existingCash.date)));
      if (oldDateClosed) return "closed";
    }

    const [fixedAssetAccount] = await tx.select().from(chartOfAccountsTable).where(and(
      eq(chartOfAccountsTable.code, "1800"),
      eq(chartOfAccountsTable.type, "asset"),
      eq(chartOfAccountsTable.isActive, true),
    ));
    const [bankAccount] = await tx.select().from(chartOfAccountsTable).where(and(
      eq(chartOfAccountsTable.code, "1010"),
      eq(chartOfAccountsTable.type, "asset"),
      eq(chartOfAccountsTable.isActive, true),
    ));
    if (!fixedAssetAccount || !bankAccount) throw new Error("Fixed asset or bank account is missing or inactive");

    if (assetUpdate) {
      [asset] = await tx.update(fixedAssetsTable).set({
        details: await fixedAssetDetails(tx, assetUpdate.details, amount, asset.details),
        name: assetUpdate.name.trim(),
        unitPrice: money(assetUpdate.unitPrice),
        quantity: assetUpdate.quantity,
        date: assetUpdate.date,
        purchased: true,
        bankTransactionId: id,
      }).where(eq(fixedAssetsTable.id, asset.id)).returning();
    } else if ("fixedAssetId" in input) {
      [asset] = await tx.update(fixedAssetsTable).set({
        purchased: true,
        bankTransactionId: id,
      }).where(eq(fixedAssetsTable.id, asset.id)).returning();
    }
    const description = `${asset.name} (${asset.quantity} ширхэг)`;
    const categoryAccount = await cashAccountForCategory(tx, "Эд хөрөнгө");
    let cash = existingCash;
    const verifiedAt = new Date();
    if (cash) {
      if (cash.journalEntryId) {
        await voidJournalEntry(tx, { journalEntryId: cash.journalEntryId, voidedBy: null });
      }
      [cash] = await tx.update(cashTransactionsTable).set({
        category: "Эд хөрөнгө",
        accountId: categoryAccount?.id ?? null,
        description,
        amount,
        date,
        bankTransactionId: id,
        bankVerifiedAt: verifiedAt,
      }).where(eq(cashTransactionsTable.id, cash.id)).returning();
    } else {
      [cash] = await tx.insert(cashTransactionsTable).values({
        type: "expense",
        category: "Эд хөрөнгө",
        accountId: categoryAccount?.id ?? null,
        description,
        amount,
        date,
        sourceType: "fixed_asset_purchase",
        sourceKey,
        bankTransactionId: id,
        bankVerifiedAt: verifiedAt,
      }).returning();
    }

    const [claimed] = await tx.update(bankTransactionsTable)
      .set({ accountId: fixedAssetAccount.id, cashTransactionId: cash.id, transferredAt: verifiedAt })
      .where(and(
        eq(bankTransactionsTable.id, id),
        isNull(bankTransactionsTable.cashTransactionId),
        isNull(bankTransactionsTable.transferredAt),
      ))
      .returning();
    if (!claimed) throw new Error("Bank transaction was claimed concurrently");

    const posting = await postJournalEntry(tx, {
      date,
      description,
      sourceType: "fixed_asset",
      sourceId: asset.id,
      createdBy: null,
      lines: [
        { accountId: fixedAssetAccount.id, debit: amount, credit: 0 },
        { accountId: bankAccount.id, debit: 0, credit: amount },
      ],
    });
    if (posting.status !== "posted") throw new Error("Fixed asset bank journal entry must be balanced");
    await linkSettlementJournal(tx, cash.id, posting.journalEntryId);
    if (!asset.purchased) {
      await tx.update(fixedAssetsTable).set({ purchased: true }).where(eq(fixedAssetsTable.id, asset.id));
    }
    return {
      bankTransactionId: id,
      fixedAssetId: asset.id,
      cashTransactionId: cash.id,
      journalEntryId: posting.journalEntryId,
    };
  });
}

export async function linkBankFixedAssets(id: number, fixedAssetIds: number[]) {
  if (fixedAssetIds.length < 2 || new Set(fixedAssetIds).size !== fixedAssetIds.length) return "invalid_input";
  return db.transaction(async (tx) => {
    const ids = [...fixedAssetIds].sort((a, b) => a - b);
    const [snapshot] = await tx.select({ transactionAt: bankTransactionsTable.transactionAt })
      .from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id));
    if (!snapshot) return "missing_bank";
    const snapshotDate = snapshot.transactionAt.toISOString().slice(0, 10);
    const sourceKeys = ids.map((assetId) => `fixed-asset:${assetId}`);
    const priorCashRows = await tx.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
      inArray(cashTransactionsTable.sourceKey, sourceKeys),
    ));
    for (const cashDate of [...new Set([snapshotDate, ...priorCashRows.map((row) => String(row.date))])].sort()) {
      await lockCashDate(tx, cashDate);
    }
    const assets = await tx.select().from(fixedAssetsTable)
      .where(inArray(fixedAssetsTable.id, ids))
      .orderBy(fixedAssetsTable.id)
      .for("update");
    if (assets.length !== ids.length) return "missing_fixed_asset";

    const [bank] = await tx.select().from(bankTransactionsTable)
      .where(eq(bankTransactionsTable.id, id))
      .for("update");
    if (!bank) return "missing_bank";
    if (bank.transactionAt.toISOString().slice(0, 10) !== snapshotDate) return "bank_resolved";
    const eligibility = await checkBankLinkEligibility(tx, bank, "fixed_asset");
    if (eligibility.issue) return eligibility.issue;
    if (eligibility.closed) return "closed";
    const date = bank.transactionAt.toISOString().slice(0, 10);
    const bankAmountCents = cents(Number(bank.amount));
    const totalCents = assets.reduce(
      (sum, asset) => sum + cents(money(Number(asset.unitPrice) * Number(asset.quantity))),
      0,
    );
    if (assets.some((asset) => asset.date > date || asset.bankTransactionId !== null) || totalCents !== bankAmountCents) {
      return "fixed_asset_conflict";
    }
    for (const asset of assets) {
      if (await activeFixedAssetPayable(tx, asset.id)) return "fixed_asset_conflict";
    }

    const lockedCashRows = await tx.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
      inArray(cashTransactionsTable.sourceKey, sourceKeys),
    )).for("update");
    if (lockedCashRows.some((cash) => cash.bankTransactionId !== null)) return "fixed_asset_conflict";
    if (lockedCashRows.length) {
      const closedDates = await tx.select({ date: cashClosuresTable.date }).from(cashClosuresTable)
        .where(inArray(cashClosuresTable.date, [...new Set(lockedCashRows.map((cash) => String(cash.date)))]));
      if (closedDates.length) return "closed";
    }

    const [fixedAssetAccount] = await tx.select().from(chartOfAccountsTable).where(and(
      eq(chartOfAccountsTable.code, "1800"),
      eq(chartOfAccountsTable.type, "asset"),
      eq(chartOfAccountsTable.isActive, true),
    ));
    const [bankAccount] = await tx.select().from(chartOfAccountsTable).where(and(
      eq(chartOfAccountsTable.code, "1010"),
      eq(chartOfAccountsTable.type, "asset"),
      eq(chartOfAccountsTable.isActive, true),
    ));
    if (!fixedAssetAccount || !bankAccount) throw new Error("Fixed asset or bank account is missing or inactive");

    for (const oldCash of lockedCashRows) {
      if (oldCash.journalEntryId) {
        await voidJournalEntry(tx, { journalEntryId: oldCash.journalEntryId, voidedBy: null });
      }
      await tx.delete(cashTransactionsTable).where(eq(cashTransactionsTable.id, oldCash.id));
    }

    const amount = bankAmountCents / 100;
    const categoryAccount = await cashAccountForCategory(tx, "Эд хөрөнгө");
    const verifiedAt = new Date();
    const description = `Эд хөрөнгийн бүлэг худалдан авалт (${assets.length})`;
    const [cash] = await tx.insert(cashTransactionsTable).values({
      type: "expense",
      category: "Эд хөрөнгө",
      accountId: categoryAccount?.id ?? fixedAssetAccount.id,
      description,
      amount,
      date,
      sourceType: "fixed_asset_group",
      sourceKey: `bank-fixed-asset-group:${id}`,
      bankTransactionId: id,
      bankVerifiedAt: verifiedAt,
    }).returning();

    const [claimed] = await tx.update(bankTransactionsTable)
      .set({ accountId: fixedAssetAccount.id, cashTransactionId: cash.id, transferredAt: verifiedAt })
      .where(and(
        eq(bankTransactionsTable.id, id),
        isNull(bankTransactionsTable.cashTransactionId),
        isNull(bankTransactionsTable.transferredAt),
      ))
      .returning();
    if (!claimed) throw new Error("Bank transaction was claimed concurrently");

    await tx.update(fixedAssetsTable)
      .set({ purchased: true, bankTransactionId: id })
      .where(inArray(fixedAssetsTable.id, ids));

    const lines = assets.map((asset) => ({
      accountId: fixedAssetAccount.id,
      debit: money(Number(asset.unitPrice) * Number(asset.quantity)),
      credit: 0,
      memo: `${asset.name} (${asset.quantity} ширхэг)`,
    }));
    lines.push({ accountId: bankAccount.id, debit: 0, credit: amount, memo: "Банкны гүйлгээ" });
    const posting = await postJournalEntry(tx, {
      date,
      description,
      sourceType: "fixed_asset_group",
      sourceId: id,
      createdBy: null,
      lines,
    });
    if (posting.status !== "posted") throw new Error("Grouped fixed asset journal entry must be balanced");
    await linkSettlementJournal(tx, cash.id, posting.journalEntryId);
    return {
      bankTransactionId: id,
      fixedAssetIds: ids,
      cashTransactionId: cash.id,
      journalEntryId: posting.journalEntryId,
    };
  });
}