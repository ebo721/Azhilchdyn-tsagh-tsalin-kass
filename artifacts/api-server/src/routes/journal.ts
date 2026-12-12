import { Router, type IRouter } from "express";
import {
  CreateJournalEntryBody, CreateJournalEntryResponse, GetJournalEntryParams, GetJournalEntryResponse,
  ListJournalEntriesQueryParams, ListJournalEntriesResponse, UpdateJournalEntryBody, UpdateJournalEntryParams,
  UpdateJournalEntryResponse, VoidJournalEntryParams, VoidJournalEntryResponse, DeleteJournalEntryParams,
  GetJournalAccountLedgerParams, GetJournalAccountLedgerResponse, GetJournalTrialBalanceResponse,
  ListJournalReceivablesQueryParams, ListJournalReceivablesResponse, ListJournalPayablesQueryParams,
  ListJournalPayablesResponse, ListJournalSuppliersResponse, CreateJournalSupplierBody, CreateJournalSupplierResponse,
  CreateEmployeeReceivableBody, CreateEmployeeReceivableResponse,
  CreateEmployeePayableBody, CreateEmployeePayableResponse, GetPayrollPayablesResponse,
  GetJournalPayableDetailParams, GetJournalPayableDetailResponse,
} from "@workspace/api-zod";
import { and, asc, desc, eq, gte, lte, inArray, sql } from "drizzle-orm";
import { db, bankTransactionsTable, cashTransactionsTable, chartOfAccountsTable, fixedAssetsTable, inventoryPurchasesTable, journalEntriesTable, journalLinesTable, receivablesTable, receivableAllocationsTable, payablesTable, payableAllocationsTable, employeesTable, inventorySuppliersTable, type JournalEntry, type JournalLine } from "@workspace/db";
import { getStaffSession } from "../lib/hr-session.js";
import { hasEditAccess } from "../lib/staff-menu-access.js";
import {
  JournalValidationError, postJournalEntry, voidJournalEntry,
} from "../lib/journal-posting.js";
import { money, type Tx } from "../lib/route-shared.js";
import { readPayrollPayables } from "../lib/payroll-payables.js";
import { PayrollBalancesNotReadyError } from "../lib/payroll-balance-store.js";
import { inventoryReceivableSettlements, inventoryReceivableSource } from "../lib/inventory-receivable-settlement.js";
import { fixedAssetDetails } from "../lib/fixed-asset-details.js";
import { activeFixedAssetPayable, fixedAssetPayableSource } from "../lib/fixed-asset-payables.js";
import { activeInventoryPurchasePayable, inventoryPurchasePayableSource } from "../lib/inventory-purchase-payables.js";
import { activePurchasePaymentGroup } from "../lib/bank-document-linking.js";
import { inventoryPurchaseCashCondition } from "../lib/inventory-purchase-bank-links.js";

const router: IRouter = Router();

router.get("/journal/payables/payroll-balances", async (_req, res, next) => {
  try {
    res.json(GetPayrollPayablesResponse.parse(await readPayrollPayables()));
  } catch (error) {
    if (error instanceof PayrollBalancesNotReadyError) { res.status(409).json({ error: error.message }); return; }
    next(error);
  }
});

class PayableConflictError extends Error {}

// Both employee balance forms use the same journal posting/allocation lifecycle.
function registerEmployeeBalance(kind: "receivable" | "payable") {
  return async (req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => {
    const payableParsed = kind === "payable" ? CreateEmployeePayableBody.safeParse(req.body) : null;
    const receivableParsed = kind === "receivable" ? CreateEmployeeReceivableBody.safeParse(req.body) : null;
    const parsed = payableParsed ?? receivableParsed!;
    if (!parsed.success) return res.status(400).json({ error: "Ажилтан, огноо, дүн, тайлбар болон харгалзах дансыг зөв оруулна уу" });
    try {
      const input = parsed.data;
      const fixedAssetId = payableParsed?.success ? payableParsed.data.fixedAssetId : undefined;
      const fixedAssetInput = payableParsed?.success ? payableParsed.data.fixedAsset : undefined;
      const inventoryPurchaseIds = payableParsed?.success ? payableParsed.data.inventoryPurchaseIds : undefined;
      if (Number(input.amount.toFixed(2)) !== input.amount || !input.description.trim()) {
        throw new JournalValidationError("Дүнг хоёр хүртэл бутархай оронтой, тайлбарыг хоосон биш оруулна уу");
      }
      if (fixedAssetId !== undefined && fixedAssetInput !== undefined) {
        throw new JournalValidationError("Бүртгэлтэй хөрөнгө сонгох ба шинэ хөрөнгө үүсгэхийг зэрэг илгээх боломжгүй");
      }
      if (inventoryPurchaseIds !== undefined && new Set(inventoryPurchaseIds).size !== inventoryPurchaseIds.length) {
        throw new JournalValidationError("Давхардсан бараа материалын худалдан авалт сонгох боломжгүй");
      }
      let date = journalDate(input.date);
      const session = await getStaffSession(req);
      if (!session || !(hasEditAccess(session, "/ar-ap", ["admin", "accountant"]) || hasEditAccess(session, "/journal", ["admin", "accountant"]))) {
        return res.status(403).json({ error: "Бүртгэл үүсгэх эрхгүй" });
      }
      const record = await db.transaction(async tx => {
        const [employee] = await tx.select({ id: employeesTable.id, name: employeesTable.name })
          .from(employeesTable).where(and(eq(employeesTable.id, input.employeeId), eq(employeesTable.status, "active"))).for("share");
        if (!employee) throw new JournalValidationError("Идэвхтэй ажилтан сонгоно уу");
        const code = kind === "receivable" ? "1200" : "2000";
        const [account] = await tx.select().from(chartOfAccountsTable)
          .where(and(eq(chartOfAccountsTable.code, code), eq(chartOfAccountsTable.isActive, true))).for("share");
        if (!account) throw new JournalValidationError(`${code} данс идэвхгүй эсвэл олдсонгүй`);
        const [counter] = await tx.select().from(chartOfAccountsTable)
          .where(and(eq(chartOfAccountsTable.id, input.counterAccountId), eq(chartOfAccountsTable.isActive, true))).for("share");
        if (!counter || counter.code === "1200" || counter.code === "2000") {
          throw new JournalValidationError("Авлага, өглөгийн данснаас өөр идэвхтэй харгалзах данс сонгоно уу");
        }
        const description = input.description.trim();
        const receivable = kind === "receivable";
        let sourceType: string = "manual";
        let sourceId: number | null = null;
        if (!receivable && counter.code === "1800") {
          if (fixedAssetId === undefined && fixedAssetInput === undefined) {
            throw new JournalValidationError("1800 Үндсэн хөрөнгө дансаар өглөг бүртгэхэд холбох эд хөрөнгө сонгох эсвэл шинээр бүртгэнэ үү");
          }
          if (fixedAssetId !== undefined) {
            const [asset] = await tx.select().from(fixedAssetsTable)
              .where(eq(fixedAssetsTable.id, fixedAssetId)).for("update");
            if (!asset) throw new JournalValidationError("Сонгосон эд хөрөнгө олдсонгүй");
            const [existingCash] = await tx.select({ id: cashTransactionsTable.id })
              .from(cashTransactionsTable)
              .where(and(
                eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
                eq(cashTransactionsTable.sourceKey, `fixed-asset:${asset.id}`),
              )).limit(1);
            const existingPayable = await activeFixedAssetPayable(tx, asset.id);
            if (asset.purchased || existingCash || existingPayable) {
              throw new PayableConflictError("Энэ эд хөрөнгө аль хэдийн худалдан авалт эсвэл өглөгтэй холбогдсон байна");
            }
            const assetTotal = money(Number(asset.unitPrice) * Number(asset.quantity));
            if (assetTotal !== money(input.amount)) {
              throw new JournalValidationError("Сонгосон эд хөрөнгийн нийт дүн өглөгийн дүнтэй таарах ёстой");
            }
            date = String(asset.date);
            await tx.update(fixedAssetsTable).set({ purchased: true }).where(eq(fixedAssetsTable.id, asset.id));
            sourceType = fixedAssetPayableSource;
            sourceId = asset.id;
          } else if (fixedAssetInput !== undefined) {
            const assetName = fixedAssetInput.name.trim();
            if (!assetName) throw new JournalValidationError("Хөрөнгийн нэр хоосон байж болохгүй");
            if (money(fixedAssetInput.unitPrice) !== fixedAssetInput.unitPrice) {
              throw new JournalValidationError("Хөрөнгийн нэгж үнэ 2 орны нарийвчлалтай байх ёстой");
            }
            const assetTotal = money(fixedAssetInput.unitPrice * fixedAssetInput.quantity);
            if (assetTotal !== money(input.amount)) {
              throw new JournalValidationError("Шинэ эд хөрөнгийн нийт дүн өглөгийн дүнтэй таарах ёстой");
            }
            const details = await fixedAssetDetails(tx, fixedAssetInput.details, assetTotal);
            const [created] = await tx.insert(fixedAssetsTable).values({
              name: assetName,
              unitPrice: fixedAssetInput.unitPrice,
              quantity: fixedAssetInput.quantity,
              date,
              purchased: true,
              details,
            }).returning({ id: fixedAssetsTable.id });
            sourceType = fixedAssetPayableSource;
            sourceId = created.id;
          }
        } else if (fixedAssetId !== undefined || fixedAssetInput !== undefined) {
          throw new JournalValidationError("Эд хөрөнгийн холбоосыг зөвхөн 1800 Үндсэн хөрөнгө данстай өглөг дээр ашиглана");
        }
        let linkedPurchases: Array<typeof inventoryPurchasesTable.$inferSelect> = [];
        const isInventoryAccount = counter.code === "1500" || counter.code === "1510";
        if (!receivable && isInventoryAccount) {
          if (!inventoryPurchaseIds || inventoryPurchaseIds.length === 0) {
            throw new JournalValidationError(`${counter.code} дансаар өглөг бүртгэхэд 1 буюу түүнээс дээш бараа материалын худалдан авалт сонгоно уу`);
          }
          const ids = [...inventoryPurchaseIds].sort((a, b) => a - b);
          linkedPurchases = await tx.select().from(inventoryPurchasesTable)
            .where(inArray(inventoryPurchasesTable.id, ids))
            .orderBy(inventoryPurchasesTable.id)
            .for("update");
          if (linkedPurchases.length !== ids.length) {
            throw new JournalValidationError("Сонгосон бараа материалын худалдан авалт олдсонгүй");
          }
          if ((await inventoryReceivableSettlements(tx, ids)).length > 0) {
            throw new PayableConflictError("Сонгосон худалдан авалт авлагаас хэсэгчлэн эсвэл бүрэн хаагдсан байна");
          }
          let totalCents = 0n;
          for (const purchase of linkedPurchases) {
            if (purchase.accountId !== counter.id) {
              throw new JournalValidationError(`Сонгосон худалдан авалт (${purchase.documentNumber}) ${counter.code} дансанд харьяалагдахгүй байна`);
            }
            if (purchase.paymentDate !== null || purchase.paymentAmount !== null || purchase.journalEntryId !== null) {
              throw new PayableConflictError("Сонгосон худалдан авалт аль хэдийн төлбөр эсвэл өглөгтэй холбогдсон байна");
            }
            if (await activePurchasePaymentGroup(tx, purchase.id) || await activeInventoryPurchasePayable(tx, purchase.id)) {
              throw new PayableConflictError("Сонгосон худалдан авалт аль хэдийн төлбөр эсвэл өглөгтэй холбогдсон байна");
            }
            const [priorCash] = await tx.select({ id: cashTransactionsTable.id })
              .from(cashTransactionsTable)
              .where(inventoryPurchaseCashCondition(purchase.id))
              .limit(1);
            if (priorCash) {
              throw new PayableConflictError("Сонгосон худалдан авалт аль хэдийн касс эсвэл банкны төлбөртэй холбогдсон байна");
            }
            totalCents += cents(Number(purchase.totalAmount));
          }
          if (totalCents !== cents(input.amount)) {
            throw new JournalValidationError("Сонгосон худалдан авалтуудын нийт дүн өглөгийн дүнтэй таарах ёстой");
          }
          date = linkedPurchases.reduce((max, p) => (String(p.date) > max ? String(p.date) : max), String(linkedPurchases[0].date));
          sourceType = inventoryPurchasePayableSource;
          sourceId = linkedPurchases.length === 1 ? linkedPurchases[0].id : null;
        } else if (inventoryPurchaseIds !== undefined) {
          throw new JournalValidationError("Бараа материалын холбоосыг зөвхөн 1500, 1510 данстай өглөг дээр ашиглана");
        }
        const counterLines = linkedPurchases.length > 0
          ? linkedPurchases.map((purchase) => ({
              accountId: counter.id,
              debit: Number(purchase.totalAmount),
              credit: 0,
              memo: `${purchase.documentNumber} ${purchase.documentName}`.trim() || description,
            }))
          : [{ accountId: counter.id, debit: receivable ? 0 : input.amount, credit: receivable ? input.amount : 0, memo: description }];
        const result = await postJournalEntry(tx, {
          date, description, sourceType, sourceId, createdBy: session.id,
          lines: [
            { accountId: account.id, debit: receivable ? input.amount : 0, credit: receivable ? 0 : input.amount,
              memo: description, allocation: { kind: "create", partyType: "employee", employeeId: employee.id } },
            ...counterLines,
          ],
        });
        if (result.status !== "posted") throw new JournalValidationError("Журнал тэнцэж батлагдсангүй");
        for (const purchase of linkedPurchases) {
          await tx.update(inventoryPurchasesTable).set({
            paymentDate: date,
            paymentAmount: Number(purchase.totalAmount),
            journalEntryId: result.journalEntryId,
          }).where(eq(inventoryPurchasesTable.id, purchase.id));
        }
        if (receivable) {
          const [row] = await tx.select({ record: receivablesTable }).from(receivablesTable)
            .innerJoin(journalLinesTable, eq(journalLinesTable.id, receivablesTable.originJournalLineId))
            .where(eq(journalLinesTable.journalEntryId, result.journalEntryId));
          return CreateEmployeeReceivableResponse.parse({
            ...row.record, partyType: "employee", partyId: employee.id, partyLabel: employee.name, date, description,
          });
        }
        const [row] = await tx.select().from(payablesTable).where(eq(payablesTable.journalEntryId, result.journalEntryId));
        return CreateEmployeePayableResponse.parse({ ...row, partyLabel: employee.name, date });
      });
      return res.status(201).json(record);
    } catch (error) {
      if (error instanceof PayableConflictError) return res.status(409).json({ error: error.message });
      if (error instanceof JournalValidationError) return res.status(400).json({ error: error.message });
      return next(error);
    }
  };
}
router.post("/journal/receivables", registerEmployeeBalance("receivable"));
router.post("/journal/payables", registerEmployeeBalance("payable"));

async function isFixedAssetJournal(tx: Tx, entry: { sourceType: string; sourceId: number | null }): Promise<boolean> {
  if (entry.sourceType === "fixed_asset" || entry.sourceType === "fixed_asset_group") return true;
  if (entry.sourceType !== "reversal" || entry.sourceId === null) return false;
  const [original] = await tx.select({ sourceType: journalEntriesTable.sourceType })
    .from(journalEntriesTable).where(eq(journalEntriesTable.id, entry.sourceId));
  return original?.sourceType === "fixed_asset" || original?.sourceType === "fixed_asset_group";
}
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Invalid journal entry";
function journalDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new JournalValidationError("Journal date must use YYYY-MM-DD");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new JournalValidationError("Journal date is not a valid calendar date");
  }
  return value;
}
type JournalEntryWithLines = JournalEntry & { lines: JournalLine[]; totalDebit: number; totalCredit: number };
function entryWithLines(entry: JournalEntry, lines: JournalLine[]): JournalEntryWithLines {
  return {
    ...entry,
    lines,
    totalDebit: lines.reduce((sum, line) => sum + Number(line.debit), 0),
    totalCredit: lines.reduce((sum, line) => sum + Number(line.credit), 0),
  };
}
async function loadEntry(id: number): Promise<JournalEntryWithLines | null> {
  const [entry] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, id));
  if (!entry) return null;
  const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, id)).orderBy(journalLinesTable.id);
  return entryWithLines(entry, lines);
}

router.get("/journal/entries", async (req, res, next) => {
  try {
    const raw = ListJournalEntriesQueryParams.parse(req.query);
    const filters = [];
    if (raw.dateFrom) filters.push(gte(journalEntriesTable.date, journalDate(raw.dateFrom)));
    if (raw.dateTo) filters.push(lte(journalEntriesTable.date, journalDate(raw.dateTo)));
    if (raw.sourceType) filters.push(eq(journalEntriesTable.sourceType, raw.sourceType));
    if (raw.status) filters.push(eq(journalEntriesTable.status, raw.status));
    if (raw.accountId) {
      const ids = await db.select({ id: journalLinesTable.journalEntryId }).from(journalLinesTable).where(eq(journalLinesTable.accountId, raw.accountId));
      filters.push(inArray(journalEntriesTable.id, ids.map((row) => row.id)));
    }
    const rows = await db.select().from(journalEntriesTable).where(filters.length ? and(...filters) : undefined).orderBy(desc(journalEntriesTable.date), desc(journalEntriesTable.id));
    const totals = rows.length
      ? await db.select({
        journalEntryId: journalLinesTable.journalEntryId,
        totalDebit: sql<number>`coalesce(sum(${journalLinesTable.debit}), 0)::double precision`,
        totalCredit: sql<number>`coalesce(sum(${journalLinesTable.credit}), 0)::double precision`,
      }).from(journalLinesTable)
        .where(inArray(journalLinesTable.journalEntryId, rows.map((row) => row.id)))
        .groupBy(journalLinesTable.journalEntryId)
      : [];
    const totalByEntry = new Map(totals.map((total) => [total.journalEntryId, total]));
    res.json(ListJournalEntriesResponse.parse(rows.map((row) => ({
      ...row,
      totalDebit: Number(totalByEntry.get(row.id)?.totalDebit ?? 0),
      totalCredit: Number(totalByEntry.get(row.id)?.totalCredit ?? 0),
    }))));
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) return res.status(Number(error.status)).json({ error: errorMessage(error) });
    if (error instanceof JournalValidationError) return res.status(400).json({ error: error.message });
    return next(error);
  }
});

router.get("/journal/receivables", async (req, res, next) => {
  try {
    const { status = "open" } = ListJournalReceivablesQueryParams.parse(req.query);
    const filters = status === "all" ? undefined : eq(receivablesTable.status, status);
    const rows = await db.select({
      id: receivablesTable.id,
      originJournalEntryId: receivablesTable.originJournalEntryId,
      originJournalLineId: receivablesTable.originJournalLineId,
      employeeId: receivablesTable.employeeId,
      supplierId: receivablesTable.supplierId,
      originalAmount: receivablesTable.originalAmount,
      openAmount: receivablesTable.openAmount,
      status: receivablesTable.status,
      createdAt: receivablesTable.createdAt,
      date: journalEntriesTable.date,
      description: sql<string>`coalesce(${journalLinesTable.memo}, ${journalEntriesTable.description})`,
      employeeName: employeesTable.name,
      supplierName: inventorySuppliersTable.name,
    }).from(receivablesTable)
      .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, receivablesTable.originJournalEntryId))
      .innerJoin(journalLinesTable, eq(journalLinesTable.id, receivablesTable.originJournalLineId))
      .leftJoin(employeesTable, eq(employeesTable.id, receivablesTable.employeeId))
      .leftJoin(inventorySuppliersTable, eq(inventorySuppliersTable.id, receivablesTable.supplierId))
      .where(filters).orderBy(desc(receivablesTable.createdAt));
    return res.json(ListJournalReceivablesResponse.parse(rows.map((row) => ({
      ...row,
      partyType: row.employeeId ? "employee" : "supplier",
      partyId: row.employeeId ?? row.supplierId!,
      partyLabel: row.employeeName ?? row.supplierName!,
    }))));
  } catch (error) { return next(error); }
});

router.get("/journal/payables", async (req, res, next) => {
  try {
    const query = ListJournalPayablesQueryParams.safeParse(req.query);
    if (!query.success) return res.status(400).json({ error: "Invalid payable status" });
    const { status = "open" } = query.data;
    const rows = await db.select({
      id: payablesTable.id,
      journalEntryId: payablesTable.journalEntryId,
      description: payablesTable.description,
      partyType: payablesTable.partyType,
      partyId: payablesTable.partyId,
      originalAmount: payablesTable.originalAmount,
      remainingBalance: payablesTable.remainingBalance,
      status: payablesTable.status,
      createdAt: payablesTable.createdAt,
      date: journalEntriesTable.date,
      employeeName: employeesTable.name,
      supplierName: inventorySuppliersTable.name,
    }).from(payablesTable)
      .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, payablesTable.journalEntryId))
      .leftJoin(employeesTable, and(eq(payablesTable.partyType, "employee"), eq(employeesTable.id, payablesTable.partyId)))
      .leftJoin(inventorySuppliersTable, and(eq(payablesTable.partyType, "supplier"), eq(inventorySuppliersTable.id, payablesTable.partyId)))
      .where(status === "all" ? undefined : eq(payablesTable.status, status))
      .orderBy(desc(journalEntriesTable.date), desc(payablesTable.createdAt), desc(payablesTable.id));
    return res.json(ListJournalPayablesResponse.parse(rows.map((row) => ({
      id: row.id,
      journalEntryId: row.journalEntryId,
      description: row.description,
      partyType: row.partyType,
      partyId: row.partyId,
      partyLabel: row.employeeName ?? row.supplierName
        ?? `${row.partyType === "employee" ? "Ажилтан" : "Нийлүүлэгч"} #${row.partyId} (устгагдсан)`,
      originalAmount: row.originalAmount,
      remainingBalance: row.remainingBalance,
      status: row.status,
      createdAt: row.createdAt,
      date: row.date,
    }))));
  } catch (error) { return next(error); }
});

router.get("/journal/payables/:id", async (req, res, next) => {
  try {
    const parsed = GetJournalPayableDetailParams.safeParse(req.params);
    if (!parsed.success) return res.status(400).json({ error: "Өглөгийн дугаар буруу байна" });
    const { id } = parsed.data;
    const [row] = await db.select({
      id: payablesTable.id,
      journalEntryId: payablesTable.journalEntryId,
      description: payablesTable.description,
      partyType: payablesTable.partyType,
      partyId: payablesTable.partyId,
      originalAmount: payablesTable.originalAmount,
      remainingBalance: payablesTable.remainingBalance,
      status: payablesTable.status,
      createdAt: payablesTable.createdAt,
      date: journalEntriesTable.date,
      sourceType: journalEntriesTable.sourceType,
      sourceId: journalEntriesTable.sourceId,
      employeeName: employeesTable.name,
      supplierName: inventorySuppliersTable.name,
    }).from(payablesTable)
      .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, payablesTable.journalEntryId))
      .leftJoin(employeesTable, and(eq(payablesTable.partyType, "employee"), eq(employeesTable.id, payablesTable.partyId)))
      .leftJoin(inventorySuppliersTable, and(eq(payablesTable.partyType, "supplier"), eq(inventorySuppliersTable.id, payablesTable.partyId)))
      .where(eq(payablesTable.id, id))
      .limit(1);
    if (!row) return res.status(404).json({ error: "Өглөг олдсонгүй" });

    let linkedFixedAsset: {
      id: number; name: string; date: string; quantity: number; unitPrice: number; totalAmount: number;
    } | null = null;
    if (row.sourceType === fixedAssetPayableSource && row.sourceId !== null) {
      const [asset] = await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.id, row.sourceId)).limit(1);
      if (asset) {
        linkedFixedAsset = {
          id: asset.id,
          name: asset.name,
          date: String(asset.date),
          quantity: Number(asset.quantity),
          unitPrice: Number(asset.unitPrice),
          totalAmount: money(Number(asset.unitPrice) * Number(asset.quantity)),
        };
      }
    }

    const linkedInventoryPurchases = row.sourceType === inventoryPurchasePayableSource
      ? (await db.select().from(inventoryPurchasesTable)
          .where(eq(inventoryPurchasesTable.journalEntryId, row.journalEntryId))
          .orderBy(asc(inventoryPurchasesTable.date), asc(inventoryPurchasesTable.id)))
          .map((p) => ({
            id: p.id,
            documentNumber: p.documentNumber,
            supplierName: p.documentName,
            date: String(p.date),
            totalAmount: Number(p.totalAmount),
            materialType: p.materialType,
          }))
      : [];

    const allocationRows = await db.select({
      allocationId: payableAllocationsTable.id,
      settlementJournalEntryId: payableAllocationsTable.settlementJournalEntryId,
      amount: payableAllocationsTable.amount,
      date: journalEntriesTable.date,
      description: journalEntriesTable.description,
      sourceType: journalEntriesTable.sourceType,
      sourceId: journalEntriesTable.sourceId,
    }).from(payableAllocationsTable)
      .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, payableAllocationsTable.settlementJournalEntryId))
      .where(and(
        eq(payableAllocationsTable.payableId, id),
        eq(journalEntriesTable.status, "posted"),
      ))
      .orderBy(asc(journalEntriesTable.date), asc(payableAllocationsTable.id));

    const settlementJournalIds = [...new Set(allocationRows.map((a) => a.settlementJournalEntryId))];
    const bankSourceIds = [...new Set(allocationRows
      .filter((a) => a.sourceType === "bank_transaction" && a.sourceId !== null)
      .map((a) => a.sourceId!))];

    const [banksByJournal, banksById] = await Promise.all([
      settlementJournalIds.length
        ? db.select().from(bankTransactionsTable).where(inArray(bankTransactionsTable.journalEntryId, settlementJournalIds))
        : Promise.resolve([]),
      bankSourceIds.length
        ? db.select().from(bankTransactionsTable).where(inArray(bankTransactionsTable.id, bankSourceIds))
        : Promise.resolve([]),
    ]);
    const bankByJournalMap = new Map(banksByJournal.map((b) => [b.journalEntryId!, b]));
    const bankByIdMap = new Map(banksById.map((b) => [b.id, b]));

    const settlements = allocationRows.map((a) => {
      const bank = bankByJournalMap.get(a.settlementJournalEntryId)
        ?? (a.sourceType === "bank_transaction" && a.sourceId !== null ? bankByIdMap.get(a.sourceId) : undefined)
        ?? null;
      return {
        allocationId: a.allocationId,
        settlementJournalEntryId: a.settlementJournalEntryId,
        date: String(a.date),
        amount: Number(a.amount),
        description: a.description,
        bankTransaction: bank ? {
          id: bank.id,
          transactionAt: bank.transactionAt.toISOString(),
          bankName: bank.bankName ?? null,
          bankAccountNumber: bank.bankAccountNumber ?? null,
          counterparty: bank.counterparty,
          description: bank.description,
          amount: Number(bank.amount),
        } : null,
      };
    });

    return res.json(GetJournalPayableDetailResponse.parse({
      payable: {
        id: row.id,
        journalEntryId: row.journalEntryId,
        description: row.description,
        partyType: row.partyType,
        partyId: row.partyId,
        partyLabel: row.employeeName ?? row.supplierName
          ?? `${row.partyType === "employee" ? "Ажилтан" : "Нийлүүлэгч"} #${row.partyId} (устгагдсан)`,
        originalAmount: Number(row.originalAmount),
        remainingBalance: Number(row.remainingBalance),
        status: row.status,
        createdAt: row.createdAt,
        date: String(row.date),
      },
      linkedFixedAsset,
      linkedInventoryPurchases,
      settlements,
    }));
  } catch (error) { return next(error); }
});

router.post("/journal/suppliers", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (!session || !(hasEditAccess(session, "/journal", ["admin", "accountant"]) || hasEditAccess(session, "/bank-transactions", ["admin", "accountant"]))) {
      return res.status(403).json({ error: "Харилцагч бүртгэх эрхгүй" });
    }
    const parsed = CreateJournalSupplierBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Харилцагч / хувь хүний нэрийг 1–200 тэмдэгтээр оруулна уу" });
    const name = parsed.data.name.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!name || name.length > 200) return res.status(400).json({ error: "Харилцагч / хувь хүний нэрийг 1–200 тэмдэгтээр оруулна уу" });
    const normalizedName = name.toLocaleLowerCase("mn-MN");
    // Use the existing non-employee counterparty registry and its unique key.
    // Retrying or concurrently submitting the same name must not create duplicates.
    const [created] = await db.insert(inventorySuppliersTable).values({ name, normalizedName })
      .onConflictDoNothing({ target: inventorySuppliersTable.normalizedName }).returning();
    const existing = created ? undefined : (await db.select().from(inventorySuppliersTable)
      .where(eq(inventorySuppliersTable.normalizedName, normalizedName)))[0];
    const party = created ?? existing;
    if (!party) throw new Error("Registered counterparty could not be loaded");
    return res.status(created ? 201 : 200).json(CreateJournalSupplierResponse.parse({ id: party.id, name: party.name }));
  } catch (error) { return next(error); }
});

router.get("/journal/suppliers", async (_req, res, next) => {
  try {
    const rows = await db.select({ id: inventorySuppliersTable.id, name: inventorySuppliersTable.name })
      .from(inventorySuppliersTable).orderBy(asc(inventorySuppliersTable.name));
    return res.json(ListJournalSuppliersResponse.parse(rows));
  } catch (error) { return next(error); }
});

router.get("/journal/entries/:id", async (req, res, next) => {
  try {
    const { id } = GetJournalEntryParams.parse(req.params);
    const result = await loadEntry(id);
    if (!result) return res.status(404).json({ error: "Journal entry not found" });
    return res.json(GetJournalEntryResponse.parse(result));
  } catch (error) { return next(error); }
});

router.post("/journal/entries", async (req, res, next) => {
  try {
    const body = CreateJournalEntryBody.parse(req.body);
    const session = await getStaffSession(req);
    const result = await db.transaction((tx) => postJournalEntry(tx, {
      date: journalDate(body.date), description: body.description, sourceType: "manual", sourceId: null,
      createdBy: session?.id ?? null, lines: body.lines,
    }));
    const entry = await loadEntry(result.journalEntryId);
    return res.status(201).json(CreateJournalEntryResponse.parse(entry));
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) return res.status(Number(error.status)).json({ error: errorMessage(error) });
    if (error instanceof JournalValidationError) return res.status(400).json({ error: error.message });
    return next(error);
  }
});

router.put("/journal/entries/:id", async (req, res, next) => {
  try {
    const { id } = UpdateJournalEntryParams.parse(req.params);
    const body = UpdateJournalEntryBody.parse(req.body);
    await db.transaction(async (tx) => {
      const [entry] = await tx.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, id)).for("update");
      if (!entry) throw Object.assign(new Error("Journal entry not found"), { status: 404 });
      if (entry.status !== "draft") throw Object.assign(new Error("Only draft journal entries can be updated"), { status: 409 });
      return postJournalEntry(tx, {
        journalEntryId: id,
        date: entry.date,
        description: entry.description,
        sourceType: entry.sourceType,
        sourceId: entry.sourceId,
        createdBy: entry.createdBy,
        lines: body.lines,
      });
    });
    const entry = await loadEntry(id);
    return res.json(UpdateJournalEntryResponse.parse(entry));
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) return res.status(Number(error.status)).json({ error: errorMessage(error) });
    if (error instanceof JournalValidationError) return res.status(400).json({ error: error.message });
    return next(error);
  }
});

router.delete("/journal/entries/:id", async (req, res, next) => {
  try {
    const { id } = DeleteJournalEntryParams.parse(req.params);
    const result = await db.transaction(async (tx) => {
      const [entry] = await tx.select({
        id: journalEntriesTable.id,
        sourceType: journalEntriesTable.sourceType,
        sourceId: journalEntriesTable.sourceId,
      })
        .from(journalEntriesTable)
        .where(eq(journalEntriesTable.id, id))
        .for("update");
      if (!entry) return "missing" as const;
      if (entry.sourceType === inventoryReceivableSource) return "inventory_receivable_owned" as const;
      if (entry.sourceType === "reversal" && entry.sourceId !== null) {
        const [original] = await tx.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, entry.sourceId));
        if (original?.sourceType === inventoryReceivableSource) return "inventory_receivable_owned" as const;
      }
      if (await isFixedAssetJournal(tx, entry)) return "fixed_asset_owned" as const;
      const [link] = await tx.select({ linked: sql<boolean>`
        EXISTS (SELECT 1 FROM ${receivablesTable} WHERE ${receivablesTable.originJournalEntryId} = ${id})
        OR EXISTS (SELECT 1 FROM ${receivableAllocationsTable} WHERE ${receivableAllocationsTable.settlementJournalEntryId} = ${id})
        OR EXISTS (SELECT 1 FROM ${payablesTable} WHERE ${payablesTable.journalEntryId} = ${id})
        OR EXISTS (SELECT 1 FROM ${payableAllocationsTable} WHERE ${payableAllocationsTable.settlementJournalEntryId} = ${id})
      ` }).from(journalEntriesTable).where(eq(journalEntriesTable.id, id));
      if (link.linked) return "allocation_linked" as const;
      await tx.delete(journalEntriesTable).where(eq(journalEntriesTable.id, id));
      return "deleted" as const;
    });
    if (result === "missing") return res.status(404).json({ error: "Journal entry not found" });
    if (result === "inventory_receivable_owned") {
      return res.status(409).json({ error: "Авлагын хаалтыг худалдан авалтын төлбөр хэсгээс цуцална уу" });
    }
    if (result === "fixed_asset_owned") {
      return res.status(409).json({ error: "Эд хөрөнгийн журналыг шууд устгахгүй. Эд хөрөнгийн бүртгэлээс засна уу" });
    }
    if (result === "allocation_linked") {
      return res.status(409).json({ error: "Авлага эсвэл өглөгтэй холбоотой журналыг шууд устгах боломжгүй" });
    }
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

router.post("/journal/entries/:id/void", async (req, res, next) => {
  try {
    const { id } = VoidJournalEntryParams.parse(req.params);
    const [[bankOwner], [cashOwner]] = await Promise.all([
      db.select({ id: bankTransactionsTable.id }).from(bankTransactionsTable).where(eq(bankTransactionsTable.journalEntryId, id)).limit(1),
      db.select({ id: cashTransactionsTable.id }).from(cashTransactionsTable).where(eq(cashTransactionsTable.journalEntryId, id)).limit(1),
    ]);
    if (bankOwner || cashOwner) {
      return res.status(409).json({ error: "Энэ журнал банк эсвэл кассын гүйлгээтэй холбоотой тул эх үүсвэр цэснээс өөрчилнө үү" });
    }
    const session = await getStaffSession(req);
    const result = await db.transaction(async (tx) => {
      const [entry] = await tx.select({
        sourceType: journalEntriesTable.sourceType,
        sourceId: journalEntriesTable.sourceId,
      }).from(journalEntriesTable).where(eq(journalEntriesTable.id, id)).for("update");
      if (entry && await isFixedAssetJournal(tx, entry)) return "fixed_asset_owned" as const;
      if (entry?.sourceType === inventoryReceivableSource) return "inventory_receivable_owned" as const;
      if (entry?.sourceType === "payroll_advance_receivable") return "advance_receivable_owned" as const;
      if (entry?.sourceType === "reversal" && entry.sourceId !== null) {
        const [original] = await tx.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, entry.sourceId));
        if (original?.sourceType === "payroll_advance_receivable") return "advance_receivable_owned" as const;
        if (original?.sourceType === inventoryReceivableSource) return "inventory_receivable_owned" as const;
      }
      const voided = await voidJournalEntry(tx, { journalEntryId: id, voidedBy: session?.id ?? null });
      if (entry?.sourceType === fixedAssetPayableSource && entry.sourceId !== null) {
        await tx.update(fixedAssetsTable)
          .set({ purchased: false })
          .where(eq(fixedAssetsTable.id, entry.sourceId));
      }
      if (entry?.sourceType === inventoryPurchasePayableSource) {
        await tx.update(inventoryPurchasesTable)
          .set({ paymentDate: null, paymentAmount: null, journalEntryId: null })
          .where(eq(inventoryPurchasesTable.journalEntryId, id));
      }
      return voided;
    });
    if (result === "fixed_asset_owned") {
      return res.status(409).json({ error: "Эд хөрөнгийн журналыг шууд буцаахгүй. Эд хөрөнгийн бүртгэлээс засна уу" });
    }
    if (result === "inventory_receivable_owned") {
      return res.status(409).json({ error: "Авлагын хаалтыг худалдан авалтын төлбөр хэсгээс цуцална уу" });
    }
    if (result === "advance_receivable_owned") {
      return res.status(409).json({ error: "Урьдчилгааны авлагын суутгалыг цалингийн цэснээс буцаана уу" });
    }
    return res.json(VoidJournalEntryResponse.parse(result));
  } catch (error) {
    const message = errorMessage(error);
    if (error && typeof error === "object" && "status" in error) {
      return res.status(Number(error.status)).json({ error: message });
    }
    if (message === "Journal entry not found") return res.status(404).json({ error: message });
    if (message === "Only a posted journal entry can be voided") return res.status(409).json({ error: message });
    return next(error);
  }
});

const cents = (value: number) => BigInt(Math.round(value * 100));
const amount = (value: bigint) => Number(value) / 100;

router.get("/journal/accounts/:id/ledger", async (req, res, next) => {
  try {
    const { id } = GetJournalAccountLedgerParams.parse(req.params);
    const [account] = await db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.id, id));
    if (!account) return res.status(404).json({ error: "Account not found" });
    const rows = await db.select({
      date: journalEntriesTable.date,
      createdAt: journalEntriesTable.createdAt,
      journalEntryId: journalEntriesTable.id,
      description: journalEntriesTable.description,
      sourceType: journalEntriesTable.sourceType,
      sourceId: journalEntriesTable.sourceId,
      status: journalEntriesTable.status,
      lineId: journalLinesTable.id,
      memo: journalLinesTable.memo,
      debit: journalLinesTable.debit,
      credit: journalLinesTable.credit,
    }).from(journalLinesTable)
      .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, journalLinesTable.journalEntryId))
      .where(and(eq(journalLinesTable.accountId, id), inArray(journalEntriesTable.status, ["posted", "void"])))
      .orderBy(asc(journalEntriesTable.date), asc(journalEntriesTable.id), asc(journalLinesTable.id));
    const grouped = new Map<number, {
      date: string;
      createdAt: Date;
      journalEntryId: number;
      description: string;
      memos: Set<string>;
      sourceType: string;
      sourceId: number | null;
      status: "posted" | "void";
      debit: bigint;
      credit: bigint;
    }>();
    for (const row of rows) {
      const current = grouped.get(row.journalEntryId);
      const cleanMemo = row.memo?.trim();
      if (current) {
        current.debit += cents(row.debit);
        current.credit += cents(row.credit);
        if (cleanMemo && cleanMemo !== current.description.trim()) current.memos.add(cleanMemo);
      } else {
        const memos = new Set<string>();
        if (cleanMemo && cleanMemo !== row.description.trim()) memos.add(cleanMemo);
        grouped.set(row.journalEntryId, {
          date: row.date,
          createdAt: row.createdAt,
          journalEntryId: row.journalEntryId,
          description: row.description,
          memos,
          sourceType: row.sourceType,
          sourceId: row.sourceId,
          status: row.status as "posted" | "void",
          debit: cents(row.debit),
          credit: cents(row.credit),
        });
      }
    }
    const entryIds = [...grouped.keys()];
    const [bankRows, cashRows] = entryIds.length > 0
      ? await Promise.all([
          db.select({
            id: bankTransactionsTable.id,
            journalEntryId: bankTransactionsTable.journalEntryId,
            transactionAt: bankTransactionsTable.transactionAt,
          }).from(bankTransactionsTable).where(inArray(bankTransactionsTable.journalEntryId, entryIds)),
          db.select({
            id: cashTransactionsTable.id,
            journalEntryId: cashTransactionsTable.journalEntryId,
            bankTransactionId: cashTransactionsTable.bankTransactionId,
          }).from(cashTransactionsTable).where(inArray(cashTransactionsTable.journalEntryId, entryIds)),
        ])
      : [[], []];
    const bankByJournal = new Map<number, { id: number; transactionAt: Date }>();
    for (const b of bankRows) {
      if (b.journalEntryId !== null && !bankByJournal.has(b.journalEntryId)) {
        bankByJournal.set(b.journalEntryId, { id: b.id, transactionAt: b.transactionAt });
      }
    }
    const cashByJournal = new Map<number, { id: number; bankTransactionId: number | null }>();
    for (const c of cashRows) {
      if (c.journalEntryId !== null && !cashByJournal.has(c.journalEntryId)) {
        cashByJournal.set(c.journalEntryId, { id: c.id, bankTransactionId: c.bankTransactionId });
      }
    }
    let running = 0n;
    const entries = [...grouped.values()].map((row) => {
      running += account.normalBalance === "credit" ? row.credit - row.debit : row.debit - row.credit;
      const bank = bankByJournal.get(row.journalEntryId);
      const cash = cashByJournal.get(row.journalEntryId);
      const bankTransactionId = bank?.id
        ?? cash?.bankTransactionId
        ?? ((row.sourceType === "bank_transaction" || row.sourceType === "bank" || row.sourceType === "fixed_asset_group") ? row.sourceId : null);
      const cashTransactionId = cash?.id ?? (row.sourceType === "cash" ? row.sourceId : null);
      const timestamp = bank?.transactionAt ?? row.createdAt;
      return {
        date: row.date,
        createdAt: timestamp instanceof Date ? timestamp.toISOString() : String(timestamp),
        journalEntryId: row.journalEntryId,
        description: row.description,
        memo: row.memos.size > 0 ? [...row.memos].join(" · ") : null,
        sourceType: row.sourceType,
        status: row.status,
        bankTransactionId,
        cashTransactionId,
        debit: amount(row.debit),
        credit: amount(row.credit),
        balance: amount(running),
      };
    });
    return res.json(GetJournalAccountLedgerResponse.parse({
      accountId: id, code: account.code, name: account.name, normalBalance: account.normalBalance, entries,
    }));
  } catch (error) { return next(error); }
});

router.get("/journal/trial-balance", async (_req, res, next) => {
  try {
    const rows = await db.select({
      accountId: chartOfAccountsTable.id, code: chartOfAccountsTable.code, name: chartOfAccountsTable.name,
      type: chartOfAccountsTable.type,
      normalBalance: chartOfAccountsTable.normalBalance, debit: journalLinesTable.debit, credit: journalLinesTable.credit,
    }).from(journalLinesTable)
      .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, journalLinesTable.journalEntryId))
      .innerJoin(chartOfAccountsTable, eq(chartOfAccountsTable.id, journalLinesTable.accountId))
      .where(inArray(journalEntriesTable.status, ["posted", "void"]));
    const totals = new Map<number, { accountId: number; code: string; name: string; type: string; normalBalance: string; debit: bigint; credit: bigint }>();
    for (const row of rows) {
      const current = totals.get(row.accountId) ?? {
        accountId: row.accountId, code: row.code, name: row.name, type: row.type, normalBalance: row.normalBalance, debit: 0n, credit: 0n,
      };
      current.debit += cents(row.debit); current.credit += cents(row.credit); totals.set(row.accountId, current);
    }
    const accountTotals = [...totals.values()].sort((a, b) => a.code.localeCompare(b.code) || a.accountId - b.accountId);
    const totalDebit = accountTotals.reduce((sum, row) => sum + row.debit, 0n);
    const totalCredit = accountTotals.reduce((sum, row) => sum + row.credit, 0n);
    const accounts = accountTotals.map((row) => ({
      accountId: row.accountId, code: row.code, name: row.name, type: row.type, normalBalance: row.normalBalance,
      debit: amount(row.debit), credit: amount(row.credit),
      balance: amount(row.normalBalance === "credit" ? row.credit - row.debit : row.debit - row.credit),
    }));
    return res.json(GetJournalTrialBalanceResponse.parse({
      balanced: totalDebit === totalCredit, totalDebit: amount(totalDebit), totalCredit: amount(totalCredit), accounts,
    }));
  } catch (error) { return next(error); }
});

export default router;