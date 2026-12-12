import { and, eq, inArray, or } from "drizzle-orm";
import {
  bankTransactionsTable,
  cashTransactionsTable,
  db,
  employeesTable,
  fixedAssetsTable,
  inventoryPurchasePaymentGroupMembersTable,
  inventoryPurchasePaymentGroupsTable,
  inventoryPurchasesTable,
  inventorySuppliersTable,
  journalEntriesTable,
  payableAllocationsTable,
  payablesTable,
  receivableAllocationsTable,
  receivablesTable,
} from "@workspace/db";

export type BankTransactionLinkKind =
  | "cash"
  | "payroll"
  | "inventory_purchase"
  | "fixed_asset"
  | "payable_settlement"
  | "receivable_settlement"
  | "payable_created"
  | "receivable_created"
  | "journal";

export interface BankTransactionLinkSummary {
  kind: BankTransactionLinkKind;
  label: string;
  detail: string;
  journalEntryId: number | null;
  cashTransactionId: number | null;
}

export function isBankTransactionLinked(row: typeof bankTransactionsTable.$inferSelect): boolean {
  return row.cashTransactionId !== null || row.transferredAt !== null || row.journalEntryId !== null;
}

function summarizeList(items: string[], maxShown = 2): string {
  const unique = [...new Set(items.map((item) => item.trim()).filter(Boolean))];
  if (unique.length === 0) return "";
  if (unique.length <= maxShown) return unique.join(", ");
  return `${unique.slice(0, maxShown).join(", ")} (+${unique.length - maxShown})`;
}

export async function loadBankTransactionLinkSummaries(
  rows: Array<typeof bankTransactionsTable.$inferSelect>,
): Promise<Map<number, BankTransactionLinkSummary>> {
  const result = new Map<number, BankTransactionLinkSummary>();
  const linkedRows = rows.filter(isBankTransactionLinked);
  if (linkedRows.length === 0) return result;

  const bankIds = linkedRows.map((row) => row.id);
  const cashIds = [...new Set(linkedRows.flatMap((row) => (row.cashTransactionId !== null ? [row.cashTransactionId] : [])))];
  const journalIds = [...new Set(linkedRows.flatMap((row) => (row.journalEntryId !== null ? [row.journalEntryId] : [])))];

  const [
    cashRows,
    journalRows,
    payableSettlementRows,
    receivableSettlementRows,
    createdPayableRows,
    createdReceivableRows,
    purchaseByJournalRows,
    purchaseGroupRows,
    fixedAssetRows,
  ] = await Promise.all([
    cashIds.length > 0
      ? db.select().from(cashTransactionsTable).where(or(
          inArray(cashTransactionsTable.id, cashIds),
          inArray(cashTransactionsTable.bankTransactionId, bankIds),
        ))
      : db.select().from(cashTransactionsTable).where(inArray(cashTransactionsTable.bankTransactionId, bankIds)),
    journalIds.length > 0
      ? db.select({
          id: journalEntriesTable.id,
          description: journalEntriesTable.description,
          sourceType: journalEntriesTable.sourceType,
        }).from(journalEntriesTable).where(inArray(journalEntriesTable.id, journalIds))
      : Promise.resolve([]),
    journalIds.length > 0
      ? db.select({
          settlementJournalEntryId: payableAllocationsTable.settlementJournalEntryId,
          description: payablesTable.description,
          partyType: payablesTable.partyType,
          employeeName: employeesTable.name,
          supplierName: inventorySuppliersTable.name,
        }).from(payableAllocationsTable)
          .innerJoin(payablesTable, eq(payablesTable.id, payableAllocationsTable.payableId))
          .leftJoin(employeesTable, and(eq(payablesTable.partyType, "employee"), eq(employeesTable.id, payablesTable.partyId)))
          .leftJoin(inventorySuppliersTable, and(eq(payablesTable.partyType, "supplier"), eq(inventorySuppliersTable.id, payablesTable.partyId)))
          .where(inArray(payableAllocationsTable.settlementJournalEntryId, journalIds))
      : Promise.resolve([]),
    journalIds.length > 0
      ? db.select({
          settlementJournalEntryId: receivableAllocationsTable.settlementJournalEntryId,
          employeeName: employeesTable.name,
          supplierName: inventorySuppliersTable.name,
        }).from(receivableAllocationsTable)
          .innerJoin(receivablesTable, eq(receivablesTable.id, receivableAllocationsTable.receivableId))
          .leftJoin(employeesTable, eq(employeesTable.id, receivablesTable.employeeId))
          .leftJoin(inventorySuppliersTable, eq(inventorySuppliersTable.id, receivablesTable.supplierId))
          .where(inArray(receivableAllocationsTable.settlementJournalEntryId, journalIds))
      : Promise.resolve([]),
    journalIds.length > 0
      ? db.select({
          journalEntryId: payablesTable.journalEntryId,
          description: payablesTable.description,
          employeeName: employeesTable.name,
          supplierName: inventorySuppliersTable.name,
        }).from(payablesTable)
          .leftJoin(employeesTable, and(eq(payablesTable.partyType, "employee"), eq(employeesTable.id, payablesTable.partyId)))
          .leftJoin(inventorySuppliersTable, and(eq(payablesTable.partyType, "supplier"), eq(inventorySuppliersTable.id, payablesTable.partyId)))
          .where(inArray(payablesTable.journalEntryId, journalIds))
      : Promise.resolve([]),
    journalIds.length > 0
      ? db.select({
          originJournalEntryId: receivablesTable.originJournalEntryId,
          employeeName: employeesTable.name,
          supplierName: inventorySuppliersTable.name,
        }).from(receivablesTable)
          .leftJoin(employeesTable, eq(employeesTable.id, receivablesTable.employeeId))
          .leftJoin(inventorySuppliersTable, eq(inventorySuppliersTable.id, receivablesTable.supplierId))
          .where(inArray(receivablesTable.originJournalEntryId, journalIds))
      : Promise.resolve([]),
    journalIds.length > 0
      ? db.select({
          id: inventoryPurchasesTable.id,
          documentNumber: inventoryPurchasesTable.documentNumber,
          documentName: inventoryPurchasesTable.documentName,
          journalEntryId: inventoryPurchasesTable.journalEntryId,
        }).from(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.journalEntryId, journalIds))
      : Promise.resolve([]),
    db.select({
      bankTransactionId: inventoryPurchasePaymentGroupsTable.bankTransactionId,
      id: inventoryPurchasesTable.id,
      documentNumber: inventoryPurchasesTable.documentNumber,
      documentName: inventoryPurchasesTable.documentName,
    }).from(inventoryPurchasePaymentGroupsTable)
      .innerJoin(inventoryPurchasePaymentGroupMembersTable, eq(inventoryPurchasePaymentGroupMembersTable.groupId, inventoryPurchasePaymentGroupsTable.id))
      .innerJoin(inventoryPurchasesTable, eq(inventoryPurchasesTable.id, inventoryPurchasePaymentGroupMembersTable.purchaseId))
      .where(and(
        eq(inventoryPurchasePaymentGroupsTable.status, "active"),
        inArray(inventoryPurchasePaymentGroupsTable.bankTransactionId, bankIds),
      )),
    db.select({
      id: fixedAssetsTable.id,
      name: fixedAssetsTable.name,
      bankTransactionId: fixedAssetsTable.bankTransactionId,
    }).from(fixedAssetsTable).where(inArray(fixedAssetsTable.bankTransactionId, bankIds)),
  ]);

  const cashById = new Map(cashRows.map((c) => [c.id, c]));
  const cashByBankId = new Map<number, typeof cashRows[number]>();
  for (const c of cashRows) {
    if (c.bankTransactionId !== null && !cashByBankId.has(c.bankTransactionId)) {
      cashByBankId.set(c.bankTransactionId, c);
    }
  }
  const journalById = new Map(journalRows.map((j) => [j.id, j]));

  const payableSettlementsByJournal = new Map<number, typeof payableSettlementRows>();
  for (const row of payableSettlementRows) {
    const list = payableSettlementsByJournal.get(row.settlementJournalEntryId) ?? [];
    list.push(row);
    payableSettlementsByJournal.set(row.settlementJournalEntryId, list);
  }
  const receivableSettlementsByJournal = new Map<number, typeof receivableSettlementRows>();
  for (const row of receivableSettlementRows) {
    const list = receivableSettlementsByJournal.get(row.settlementJournalEntryId) ?? [];
    list.push(row);
    receivableSettlementsByJournal.set(row.settlementJournalEntryId, list);
  }
  const createdPayablesByJournal = new Map<number, typeof createdPayableRows>();
  for (const row of createdPayableRows) {
    const list = createdPayablesByJournal.get(row.journalEntryId) ?? [];
    list.push(row);
    createdPayablesByJournal.set(row.journalEntryId, list);
  }
  const createdReceivablesByJournal = new Map<number, typeof createdReceivableRows>();
  for (const row of createdReceivableRows) {
    const list = createdReceivablesByJournal.get(row.originJournalEntryId) ?? [];
    list.push(row);
    createdReceivablesByJournal.set(row.originJournalEntryId, list);
  }
  type PurchaseRef = { id: number; documentNumber: string; documentName: string };
  const purchasesByBank = new Map<number, PurchaseRef[]>();
  const purchasesByJournal = new Map<number, PurchaseRef[]>();
  for (const p of purchaseGroupRows) {
    const list = purchasesByBank.get(p.bankTransactionId) ?? [];
    list.push({ id: p.id, documentNumber: p.documentNumber, documentName: p.documentName });
    purchasesByBank.set(p.bankTransactionId, list);
  }
  for (const p of purchaseByJournalRows) {
    if (p.journalEntryId !== null) {
      const list = purchasesByJournal.get(p.journalEntryId) ?? [];
      list.push({ id: p.id, documentNumber: p.documentNumber, documentName: p.documentName });
      purchasesByJournal.set(p.journalEntryId, list);
    }
  }
  const assetsByBank = new Map<number, typeof fixedAssetRows>();
  for (const a of fixedAssetRows) {
    if (a.bankTransactionId !== null) {
      const list = assetsByBank.get(a.bankTransactionId) ?? [];
      list.push(a);
      assetsByBank.set(a.bankTransactionId, list);
    }
  }

  for (const bank of linkedRows) {
    const cash = (bank.cashTransactionId !== null ? cashById.get(bank.cashTransactionId) : undefined)
      ?? cashByBankId.get(bank.id)
      ?? null;
    const journalId = bank.journalEntryId ?? cash?.journalEntryId ?? null;
    const cashId = bank.cashTransactionId ?? cash?.id ?? null;
    const journal = journalId !== null ? journalById.get(journalId) ?? null : null;

    const pSettlements = journalId !== null ? payableSettlementsByJournal.get(journalId) : undefined;
    if (pSettlements && pSettlements.length > 0) {
      const detail = summarizeList(pSettlements.map((s) => {
        const party = s.employeeName ?? s.supplierName ?? "";
        return party && s.description ? `${party} — ${s.description}` : (party || s.description);
      }));
      result.set(bank.id, {
        kind: "payable_settlement",
        label: "Өглөг хаалт",
        detail: detail || journal?.description || "Өглөг хаагдсан",
        journalEntryId: journalId,
        cashTransactionId: cashId,
      });
      continue;
    }

    const rSettlements = journalId !== null ? receivableSettlementsByJournal.get(journalId) : undefined;
    if (rSettlements && rSettlements.length > 0) {
      const detail = summarizeList(rSettlements.map((s) => s.employeeName ?? s.supplierName ?? ""));
      result.set(bank.id, {
        kind: "receivable_settlement",
        label: "Авлага хаалт",
        detail: detail || journal?.description || "Авлага хаагдсан",
        journalEntryId: journalId,
        cashTransactionId: cashId,
      });
      continue;
    }

    const createdPayables = journalId !== null ? createdPayablesByJournal.get(journalId) : undefined;
    if (createdPayables && createdPayables.length > 0) {
      const detail = summarizeList(createdPayables.map((p) => {
        const party = p.employeeName ?? p.supplierName ?? "";
        return party && p.description ? `${party} — ${p.description}` : (party || p.description);
      }));
      result.set(bank.id, {
        kind: "payable_created",
        label: "Өглөг бүртгэл",
        detail: detail || journal?.description || "Өглөг бүртгэгдсэн",
        journalEntryId: journalId,
        cashTransactionId: cashId,
      });
      continue;
    }

    const createdReceivables = journalId !== null ? createdReceivablesByJournal.get(journalId) : undefined;
    if (createdReceivables && createdReceivables.length > 0) {
      const detail = summarizeList(createdReceivables.map((r) => r.employeeName ?? r.supplierName ?? ""));
      result.set(bank.id, {
        kind: "receivable_created",
        label: "Авлага бүртгэл",
        detail: detail || journal?.description || "Авлага бүртгэгдсэн",
        journalEntryId: journalId,
        cashTransactionId: cashId,
      });
      continue;
    }

    const linkedAssets = assetsByBank.get(bank.id) ?? [];
    if (linkedAssets.length > 0 || cash?.sourceType === "fixed_asset_purchase" || cash?.sourceType === "fixed_asset_group") {
      const detail = summarizeList(linkedAssets.map((a) => a.name)) || cash?.description || journal?.description || "Үндсэн хөрөнгө";
      result.set(bank.id, {
        kind: "fixed_asset",
        label: "Үндсэн хөрөнгө",
        detail,
        journalEntryId: journalId,
        cashTransactionId: cashId,
      });
      continue;
    }

    const linkedPurchases = [
      ...(purchasesByBank.get(bank.id) ?? []),
      ...(journalId !== null ? (purchasesByJournal.get(journalId) ?? []) : []),
    ];
    if (linkedPurchases.length > 0 || cash?.sourceType === "inventory_purchase" || cash?.sourceType === "inventory_purchase_group") {
      const uniquePurchases = [...new Map(linkedPurchases.map((p) => [p.id, p])).values()];
      const detail = summarizeList(uniquePurchases.map((p) => `${p.documentName} (${p.documentNumber})`))
        || cash?.description || journal?.description || "Бараа материалын худалдан авалт";
      result.set(bank.id, {
        kind: "inventory_purchase",
        label: "Бараа материал",
        detail,
        journalEntryId: journalId,
        cashTransactionId: cashId,
      });
      continue;
    }

    if (cash?.sourceType === "payroll" || cash?.sourceType === "payroll_advance") {
      result.set(bank.id, {
        kind: "payroll",
        label: cash.sourceType === "payroll_advance" ? "Урьдчилгаа цалин" : "Цалин",
        detail: cash.description || "Цалингийн олголт",
        journalEntryId: journalId,
        cashTransactionId: cashId,
      });
      continue;
    }

    if (cash) {
      result.set(bank.id, {
        kind: "cash",
        label: cash.category || "Касс",
        detail: cash.description || "Кассын гүйлгээ",
        journalEntryId: journalId,
        cashTransactionId: cashId,
      });
      continue;
    }

    if (journal) {
      result.set(bank.id, {
        kind: "journal",
        label: "Журнал",
        detail: journal.description || `Журнал #${journal.id}`,
        journalEntryId: journal.id,
        cashTransactionId: cashId,
      });
      continue;
    }

    result.set(bank.id, {
      kind: "cash",
      label: "Холбогдсон",
      detail: "Бүртгэлтэй холбогдсон",
      journalEntryId: journalId,
      cashTransactionId: cashId,
    });
  }

  return result;
}
