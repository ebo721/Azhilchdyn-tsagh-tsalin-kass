import { Router, type IRouter } from "express";
import { formatInventoryStock } from "../lib/inventory-stock-view.js";
import inventoryOpeningBalancesRouter from "./inventory-opening-balances.js";
import inventoryClosingBalancesRouter from "./inventory-closing-balances.js";
import { inventoryClosingBalancesTable } from "@workspace/db";
import { inventoryCustodianEmployeesTable, usersTable } from "@workspace/db";
import { InventoryCustodianError, inventoryCustodian } from "../lib/inventory-custodian.js";
import { ListInventoryCustodiansResponse } from "@workspace/api-zod";
import { assertNotInternalTransfer, notInternalTransfer } from "../lib/bank-internal-transfer.js";
import {
  ListPendingInventoryPurchasesResponse, RegisterPendingInventoryPurchaseParams,
  RegisterPendingInventoryPurchaseBody, RegisterPendingInventoryPurchaseResponse,
  LinkPendingInventoryPurchasesParams, LinkPendingInventoryPurchasesBody, LinkPendingInventoryPurchasesResponse,
  ListPendingPurchaseSuggestionsParams, ListPendingPurchaseSuggestionsResponse,
  UpdatePendingInventoryPurchaseMaterialTypeParams,
  UpdatePendingInventoryPurchaseMaterialTypeBody,
  UpdatePendingInventoryPurchaseMaterialTypeResponse,
  RevertPendingInventoryPurchaseParams,
  RevertPendingInventoryPurchaseResponse,
  MergeInventorySupplierParams,
  MergeInventorySupplierBody,
  MergeInventorySupplierResponse,
} from "@workspace/api-zod";
import {
  adoptPendingInventoryPayment, pendingInventoryPaymentCondition, listPendingInventoryPurchases,
  pendingPurchaseSuggestions, reclassifyPendingInventoryPurchase, revertPendingInventoryPurchase,
  syncPaidInventoryPurchaseAccounting,
} from "../lib/pending-inventory-purchases.js";
import {
  inventoryPurchaseBankLinks,
  inventoryPurchaseCashCondition,
  inventoryPurchaseCashKeysCondition,
  purchaseBankSourceKey,
} from "../lib/inventory-purchase-bank-links.js";
import { linkBankPurchase, linkBankPurchases } from "../lib/bank-document-linking.js";
import { resolvePurchaseDiscountAndTotal, resolvePurchaseItemTotal } from "../lib/inventory-fifo-helpers.js";
import { linkSettlementJournal } from "../lib/settlement-journal-link.js";
import {
  inventoryReceivableSettlements, inventoryPurchasePaymentView, settleInventoryReceivable,
  assertNoInventoryReceivableSettlement, cancelInventoryReceivableSettlements, InventoryReceivableError,
} from "../lib/inventory-receivable-settlement.js";
import { activeInventoryPurchasePayable, activeInventoryPurchasePayableMap } from "../lib/inventory-purchase-payables.js";
import { lockCashDate } from "../lib/cash-date-lock.js";
import { receivablesTable, payablesTable, journalEntriesTable } from "@workspace/db";
import {
  ListInventoryPurchaseReceivableOptionsParams, ListInventoryPurchaseReceivableOptionsResponse,
  SettleInventoryPurchaseReceivableParams, SettleInventoryPurchaseReceivableBody,
  SettleInventoryPurchaseReceivableResponse,
} from "@workspace/api-zod";
import { inventoryOpeningBalancesTable, inventoryOpeningConsumptionsTable } from "@workspace/db";
import { createServer } from "node:http";
import {
  CreateAttendanceBody,
  CreateShiftBody,
  CreateCashTransactionBody,
  CloseCashDayBody,
  CreateEmployeeBody,
  DeleteAttendanceQueryParams,
  CopyPreviousShiftPlansBody,
  CopyPreviousShiftPlansResponse,
  ApprovePayrollAdvanceBody,
  GetDashboardResponse,
  GetHourBalanceQueryParams,
  GetHourBalanceResponse,
  GetPayrollQueryParams,
  GetPayrollResponse,
  GetPayrollAdvanceQueryParams,
  GetPayrollAdvanceResponse,
  GetCashSummaryResponse,
  ListAttendanceQueryParams,
  ListAttendanceResponse,
  ListShiftPlansQueryParams,
  ListShiftPlansResponse,
  ListShiftsResponse,
  RevertPayrollAdvanceApprovalQueryParams,
  ListCashTransactionsResponse,
  ListCashClosuresResponse,
  CloseCashDayResponse,
  UpdateCashTransactionBody,
  UpdateCashTransactionParams,
  UpdateBankCashTransactionIncomeMonthBody,
  UpdateBankCashTransactionIncomeMonthParams,
  UpdateBankCashTransactionIncomeMonthResponse,
  DeleteCashTransactionParams,
  CreateInventoryPurchaseBody,
  CreateInventoryPurchaseResponse,
  ListInventoryPurchasesQueryParams,
  ListInventoryPurchasesResponse,
  ListInventorySuppliersResponse,
  UpdateInventorySupplierBody,
  UpdateInventorySupplierParams,
  UpdateInventorySupplierResponse,
  DeleteInventorySupplierParams,
  ListInventoryItemsResponse,
  UpdateInventoryItemBody,
  UpdateInventoryItemParams,
  UpdateInventoryItemResponse,
  UpdateInventoryPurchaseBody,
  UpdateInventoryPurchaseParams,
  UpdateInventoryPurchaseResponse,
  DeleteInventoryPurchaseParams,
  ReclassifyInventoryPurchaseAsExpenseParams,
  ReclassifyInventoryPurchaseAsExpenseBody,
  ReclassifyInventoryPurchaseAsExpenseResponse,
  ConfirmInventoryPurchasePaymentBody,
  ConfirmInventoryPurchasePaymentParams,
  ConfirmInventoryPurchasePaymentResponse,
  ListInventoryPurchasePaymentBankSuggestionsParams,
  ListInventoryPurchasePaymentBankSuggestionsResponse,
  CancelInventoryPurchasePaymentParams,
  CancelInventoryPurchasePaymentResponse,
  CreateInventoryIssueBody,
  CreateInventoryIssueResponse,
  ListInventoryIssuesQueryParams,
  ListInventoryIssuesResponse,
  UpdateInventoryIssueBody,
  UpdateInventoryIssueParams,
  UpdateInventoryIssueResponse,
  DeleteInventoryIssueParams,
  CreateOperatingExpenseBody,
  CreateOperatingExpenseResponse,
  ListOperatingExpensesResponse,
  UpdateOperatingExpenseBody,
  UpdateOperatingExpenseParams,
  UpdateOperatingExpenseResponse,
  DeleteOperatingExpenseParams,
  ListOperatingExpensePaymentBankSuggestionsParams,
  ListOperatingExpensePaymentBankSuggestionsResponse,
  ConfirmOperatingExpensePaymentBody,
  ConfirmOperatingExpensePaymentParams,
  ConfirmOperatingExpensePaymentResponse,
  CancelOperatingExpensePaymentParams,
  CancelOperatingExpensePaymentResponse,
  CreateDeletionRequestBody,
  CreateDeletionRequestResponse,
  ListDeletionRequestsResponse,
  ApproveDeletionRequestParams,
  ApproveDeletionRequestResponse,
  CancelDeletionRequestParams,
  CancelDeletionRequestResponse,
  ListEmployeesResponse,
  ListEmployeeSalaryHistoryParams,
  ListEmployeeSalaryHistoryResponse,
  DeleteEmployeeSalaryHistoryParams,
  UpdateEmployeeSalaryHistoryBody,
  UpdateEmployeeSalaryHistoryParams,
  UpdateEmployeeSalaryHistoryResponse,
  DeletePayrollAdjustmentTransactionParams,
  UpsertPayrollAdjustmentBody,
  UpdatePayrollAdvancePaymentBody,
  UpsertAttendanceBody,
  UpsertShiftPlanBody,
  UpdateShiftBody,
  UpdateShiftParams,
  UpdateEmployeeBody,
  UpdateEmployeeParams,
  ListChartOfAccountsResponse,
  GetPayrollScheduleResponse,
  UpdatePayrollScheduleBody,
  UpdatePayrollScheduleResponse,
  CreateChartOfAccountBody,
  CreateChartOfAccountResponse,
  UpdateChartOfAccountBody,
  UpdateChartOfAccountParams,
  UpdateChartOfAccountResponse,
  DeleteChartOfAccountParams,
} from "@workspace/api-zod";
import { and, or, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import {
  attendanceTable,
  cashTransactionsTable,
  cashClosuresTable,
  bankTransactionsTable,
  db,
  employeesTable,
  employeeSalaryHistoryTable,
  employeeShiftPlansTable,
  payrollAdjustmentsTable,
  payrollAdvanceApprovalsTable,
  inventoryPurchasesTable,
  inventoryPurchasePaymentGroupMembersTable,
  inventoryPurchasePaymentGroupsTable,
  inventorySuppliersTable,
  inventoryPurchaseItemsTable,
  inventoryItemsTable,
  inventoryIssuesTable,
  inventoryIssueConsumptionsTable,
  operatingExpensesTable,
  deletionRequestsTable,
  shiftTemplatesTable,
  chartOfAccountsTable,
  payrollScheduleSettingsTable,
} from "@workspace/db";
import { getStaffRole, getStaffSession, type StaffRole } from "../lib/hr-session.js";
import { hasEditAccess } from "../lib/staff-menu-access.js";
import { planPayrollAdvancePayment } from "../lib/payroll-advance-payment.js";
import { planShiftPlanCopy } from "../lib/shift-plan-copy.js";
import { reconcileOperatingExpenses } from "../lib/operating-expense-sync.js";
import { postJournalEntry, voidJournalEntry, JournalValidationError } from "../lib/journal-posting.js";
import { activePurchasePaymentGroup } from "../lib/bank-document-linking.js";
import {
  cashAccountForCategory,
  isCanonicalCashCategory,
  shouldMirrorCashAsOperatingExpense,
} from "../lib/cash-account.js";
import * as shared from "../lib/route-shared.js";
import { bankSuggestionScore } from "../lib/bank-suggestion-score.js";
import type { SalaryHistoryRow, PayrollCalculationData, Tx } from "../lib/route-shared.js";

const router: IRouter = Router();
router.use(inventoryOpeningBalancesRouter);
router.use(inventoryClosingBalancesRouter);
const { dispatchApprovedDeletion, isCashDateClosed, operatingExpenseResponse, operatingExpenseAccountName, inventoryMaterialLabel, defaultChartOfAccounts, operatingExpenseAccountCodes, inventoryPurchaseAccountCodes, reservedAccountTypes, chartOfAccountResponse, ensureDefaultChartOfAccounts, inventoryPurchaseAccount, lockedExpenseAccount, fallbackExpenseAccount, today, currentMonth, money, InventoryBankPaymentConflictError, OperatingExpenseBankPaymentConflictError, calendarDateOffset, descriptionTokens, inventoryBankSuggestionScore, deletionTargetPatterns, roleCanRequestDeletion, deletionRequestResponse, monthlyIncomeTaxRelief, hoursBetween, previousMonth, nextMonth, daysInMonth, isValidCalendarDate, calendarDateText, weekdayCount, monthWeekdays, defaultPayrollSchedule, getPayrollSchedule, scheduleDate, payrollPeriod, selectPayrollScheduleVersion, scheduleVersionAffectsMonth, shiftDailyRate, weekdayDatesBetween, salaryAt, getPayrollSummary, getPayrollAdvanceSummary, calculatePayrollAdvanceLine, InventoryInsufficientStockError, planInventoryFifoConsumption, applyInventoryFifoConsumption, reverseInventoryFifoConsumption, inventoryPurchaseResponse } = shared;

router.get("/inventory/custodians", async (_req, res, next) => {
  try {
    const employees = await db.selectDistinct({ id: employeesTable.id, name: employeesTable.name })
      .from(inventoryCustodianEmployeesTable)
      .innerJoin(employeesTable, eq(employeesTable.id, inventoryCustodianEmployeesTable.employeeId))
      .innerJoin(usersTable, eq(usersTable.id, inventoryCustodianEmployeesTable.userId))
      .where(eq(usersTable.role, "warehouse")).orderBy(employeesTable.name, employeesTable.id);
    res.json(ListInventoryCustodiansResponse.parse(employees));
  } catch (error) { next(error); }
});

router.get("/inventory/pending-purchases", async (_req, res, next) => {
  try {
    res.json(ListPendingInventoryPurchasesResponse.parse(await listPendingInventoryPurchases()));
  } catch (error) { next(error); }
});

router.get("/inventory/pending-purchases/:id/suggestions", async (req, res, next) => {
  try {
    const { id } = ListPendingPurchaseSuggestionsParams.parse(req.params);
    const rows = await pendingPurchaseSuggestions(id);
    if (!rows) return res.status(409).json({ error: "Бүртгэлгүй худалдан авалт өөрчлөгдсөн байна. Дахин ачаална уу." });
    return res.json(ListPendingPurchaseSuggestionsResponse.parse(rows));
  } catch (error) { return next(error); }
});

router.post("/inventory/pending-purchases/:id/revert", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (!hasEditAccess(session, "/inventory", ["admin", "warehouse"], "purchases")) {
      return res.status(403).json({ error: "Хүлээгдэж буй гүйлгээ буцаах эрхгүй" });
    }
    const { id } = RevertPendingInventoryPurchaseParams.parse(req.params);
    const result = await revertPendingInventoryPurchase(id, session?.id ?? null);
    if (result === "missing") return res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
    if (result === "closed") return res.status(409).json({ error: "Өндөрлөсөн өдрийн гүйлгээг буцаах боломжгүй" });
    if (result === "not_pending") return res.status(409).json({ error: "Бүртгэл хүлээгдэж буй гүйлгээ биш эсвэл аль хэдийн өөрчлөгдсөн байна" });
    return res.json(RevertPendingInventoryPurchaseResponse.parse(result));
  } catch (error) {
    return next(error);
  }
});

router.patch("/inventory/pending-purchases/:id/material-type", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (!hasEditAccess(session, "/inventory", ["admin", "warehouse"], "purchases")) {
      return res.status(403).json({ error: "Худалдан авалтын төрөл өөрчлөх эрхгүй" });
    }
    const { id } = UpdatePendingInventoryPurchaseMaterialTypeParams.parse(req.params);
    const { materialType } = UpdatePendingInventoryPurchaseMaterialTypeBody.parse(req.body);
    const result = await reclassifyPendingInventoryPurchase(id, materialType, session?.id ?? null);
    if (result === "missing") return res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
    if (result === "closed") return res.status(409).json({ error: "Өндөрлөсөн өдрийн гүйлгээний төрөл өөрчлөх боломжгүй" });
    if (result === "not_pending") return res.status(409).json({ error: "Бүртгэл хүлээгдэж буй гүйлгээ биш эсвэл аль хэдийн өөрчлөгдсөн байна" });
    return res.json(UpdatePendingInventoryPurchaseMaterialTypeResponse.parse(result));
  } catch (error) {
    return next(error);
  }
});

router.post("/inventory/pending-purchases/:id/link-purchases", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (!hasEditAccess(session, "/inventory", ["admin", "warehouse"], "purchases")) {
      return res.status(403).json({ error: "Худалдан авалт холбох эрхгүй" });
    }
    const { id } = LinkPendingInventoryPurchasesParams.parse(req.params);
    const { inventoryPurchaseIds, allowDifference } = LinkPendingInventoryPurchasesBody.parse(req.body);
    const result = await linkBankPurchases(id, inventoryPurchaseIds, true, session?.id ?? null, Boolean(allowDifference));
    if (typeof result === "string") {
      const status = result === "missing_bank" || result === "missing_purchase" ? 404 : result === "invalid_input" ? 400 : 409;
      return res.status(status).json({
        error:
          result === "missing_bank" ? "Банкны гүйлгээ олдсонгүй"
            : result === "missing_purchase" ? "Сонгосон худалдан авалт олдсонгүй"
            : result === "invalid_input" ? "Хоёр буюу түүнээс дээш ялгаатай худалдан авалт сонгоно уу"
            : result === "closed" ? "Өндөрлөсөн өдөр худалдан авалт холбох боломжгүй"
            : result === "purchase_mixed_material_types" ? "Сонгосон худалдан авалтууд ижил төрөлтэй байх ёстой"
            : result === "purchase_mixed_suppliers" ? "Дүн зөрүүтэй холбоход ижил харилцагчийн худалдан авалтууд сонгоно уу"
            : result === "purchase_conflict" ? "Сонгосон худалдан авалтуудын нийлбэр дүн, огноо эсвэл төрөл банкны гүйлгээтэй тохирохгүй байна"
            : "Бүртгэлгүй худалдан авалт өөрчлөгдсөн эсвэл аль хэдийн холбогдсон байна. Дахин ачаална уу.",
      });
    }
    return res.json(LinkPendingInventoryPurchasesResponse.parse(result));
  } catch (error) {
    return next(error);
  }
});

router.post("/inventory/pending-purchases/:id/register", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (!hasEditAccess(session, "/inventory", ["admin", "warehouse"], "purchases")) {
      return res.status(403).json({ error: "Худалдан авалт бүртгэх эрхгүй" });
    }
    const { id } = RegisterPendingInventoryPurchaseParams.parse(req.params);
    const input = RegisterPendingInventoryPurchaseBody.parse(req.body);
    if (!("inventoryPurchaseId" in input) && !isValidCalendarDate(input.date)) return res.status(400).json({ error: "Хуанлийн огноо буруу байна" });
    const result = await linkBankPurchase(id, input, true, session?.id ?? null);
    if (typeof result === "string") {
      return res.status(result === "missing_bank" ? 404 : 409).json({ error:
        result === "bank_mismatch" ? "Барааны нийлбэр банкны дүнтэй яг тэнцэж, огноо таарах ёстой."
          : result === "closed" ? "Өндөрлөсөн өдөр худалдан авалт бүртгэх боломжгүй."
          : result === "purchase_mixed_suppliers" ? "Дүн зөрүүтэй холбоход ижил харилцагчийн худалдан авалтууд сонгоно уу."
          : result === "purchase_conflict" ? "Бараа материалын төрөл эсвэл дүн банкны данстай тохирохгүй байна."
          : "Бүртгэлгүй худалдан авалт өөрчлөгдсөн эсвэл мэдээлэл зөрсөн байна. Дахин ачаална уу.",
      });
    }
    return res.json(RegisterPendingInventoryPurchaseResponse.parse(result));
  } catch (error) {
    if (error instanceof InventoryCustodianError) return res.status(400).json({ error: error.message });
    return next(error);
  }
});

const normalizeSupplierName = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("mn-MN");

function monthDateRange(month: string) {
  const [year, monthNum] = month.split("-").map(Number);
  const start = `${month}-01`;
  const nextMonth = monthNum === 12
    ? `${year + 1}-01-01`
    : `${year}-${String(monthNum + 1).padStart(2, "0")}-01`;
  return { start, nextMonth };
}

router.get("/inventory/purchases", async (req, res, next) => {
  try {
    const query = ListInventoryPurchasesQueryParams.parse(req.query);
    const conditions = [];
    if (query.month) {
      const { start, nextMonth } = monthDateRange(query.month);
      conditions.push(and(gte(inventoryPurchasesTable.date, start), lt(inventoryPurchasesTable.date, nextMonth)));
    }
    if (query.itemId !== undefined) {
      conditions.push(sql`EXISTS (
        SELECT 1 FROM ${inventoryPurchaseItemsTable} pi
        WHERE pi.purchase_id = ${inventoryPurchasesTable.id} AND pi.inventory_item_id = ${query.itemId}
      )`);
    }
    const normalizedSupplier = query.supplierName !== undefined && query.supplierName.trim() !== ""
      ? normalizeSupplierName(query.supplierName)
      : null;
    const baseQuery = db.select({
      purchase: inventoryPurchasesTable,
      accountCode: chartOfAccountsTable.code,
      accountName: chartOfAccountsTable.name,
    }).from(inventoryPurchasesTable)
      .leftJoin(chartOfAccountsTable, eq(inventoryPurchasesTable.accountId, chartOfAccountsTable.id));
    const fetchedPurchases = await (conditions.length ? baseQuery.where(and(...conditions)) : baseQuery)
      .orderBy(desc(inventoryPurchasesTable.date), desc(inventoryPurchasesTable.id));
    const purchases = normalizedSupplier === null
      ? fetchedPurchases
      : fetchedPurchases.filter((row) => normalizeSupplierName(row.purchase.documentName) === normalizedSupplier);

    if (purchases.length === 0) {
      res.json([]);
      return;
    }

    const purchaseIds = purchases.map((row) => row.purchase.id);
    const purchaseDates = [...new Set(purchases.map((row) => row.purchase.date))];
    const [items, closures, paymentGroups, bankLinks, settlements, payableByPurchase] = await Promise.all([
      db.select().from(inventoryPurchaseItemsTable)
        .where(inArray(inventoryPurchaseItemsTable.purchaseId, purchaseIds))
        .orderBy(inventoryPurchaseItemsTable.id),
      db.select({ date: cashClosuresTable.date }).from(cashClosuresTable)
        .where(inArray(cashClosuresTable.date, purchaseDates)),
      db.select({
        purchaseId: inventoryPurchasePaymentGroupMembersTable.purchaseId,
        bankTransactionId: inventoryPurchasePaymentGroupsTable.bankTransactionId,
      }).from(inventoryPurchasePaymentGroupMembersTable)
        .innerJoin(inventoryPurchasePaymentGroupsTable, eq(
          inventoryPurchasePaymentGroupsTable.id,
          inventoryPurchasePaymentGroupMembersTable.groupId,
        ))
        .where(and(
          eq(inventoryPurchasePaymentGroupsTable.status, "active"),
          inArray(inventoryPurchasePaymentGroupMembersTable.purchaseId, purchaseIds),
        )),
      inventoryPurchaseBankLinks(),
      inventoryReceivableSettlements(db, purchaseIds),
      activeInventoryPurchasePayableMap(purchaseIds),
    ]);
    const closedDates = new Set(closures.map((closure) => closure.date));
    const paymentGroupByPurchase = new Map(paymentGroups.map((group) => [group.purchaseId, group.bankTransactionId]));
    const itemsByPurchase = new Map<number, typeof items>();
    for (const item of items) {
      const list = itemsByPurchase.get(item.purchaseId);
      if (list) list.push(item);
      else itemsByPurchase.set(item.purchaseId, [item]);
    }
    res.json(ListInventoryPurchasesResponse.parse(purchases.map((row) => {
      const receivableSettlements = settlements.filter(s => s.purchaseId === row.purchase.id);
      return ({
      id: row.purchase.id,
      documentNumber: row.purchase.documentNumber,
      materialType: row.purchase.materialType,
      accountId: row.purchase.accountId,
      accountCode: row.accountCode,
      accountName: row.accountName,
      supplierName: row.purchase.documentName,
      responsibleUserId: row.purchase.responsibleUserId,
      responsibleEmployeeId: row.purchase.responsibleEmployeeId,
      responsibleName: row.purchase.responsibleName,
      hasReceipt: row.purchase.hasReceipt,
      date: row.purchase.date,
      discountAmount: Number(row.purchase.discountAmount ?? 0),
      totalAmount: Number(row.purchase.totalAmount),
      ...inventoryPurchasePaymentView(row.purchase, receivableSettlements),
      paymentGroupBankTransactionId: paymentGroupByPurchase.get(row.purchase.id) ?? null,
      payableId: payableByPurchase.get(row.purchase.id) ?? null,
      bankConnection: (bankLinks.get(row.purchase.id) ?? [])[0] ?? null,
      bankConnections: bankLinks.get(row.purchase.id) ?? [],
      createdAt: row.purchase.createdAt.toISOString(),
      editable: !closedDates.has(row.purchase.date) && receivableSettlements.length === 0 && !payableByPurchase.has(row.purchase.id),
      items: (itemsByPurchase.get(row.purchase.id) ?? [])
        .map((item) => ({
          id: item.id,
          inventoryItemId: item.inventoryItemId,
          name: item.name,
          category: item.category,
          unit: item.unit,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice),
          totalAmount: Number(item.totalAmount),
        })),
    }); })));
  } catch (error) {
    next(error);
  }
});

router.get("/inventory/suppliers", async (_req, res, next) => {
  try {
    const [suppliers, purchases, purchaseItems, settlements] = await Promise.all([
      db.select().from(inventorySuppliersTable).orderBy(inventorySuppliersTable.name),
      db.select().from(inventoryPurchasesTable),
      db.select().from(inventoryPurchaseItemsTable),
      inventoryReceivableSettlements(),
    ]);
    res.json(ListInventorySuppliersResponse.parse(suppliers.map((supplier) => {
      const supplierPurchases = purchases.filter((purchase) => normalizeSupplierName(purchase.documentName) === supplier.normalizedName);
      const purchaseIds = new Set(supplierPurchases.map((purchase) => purchase.id));
      const groupedItems = new Map<string, { name: string; unit: string; quantity: number; totalAmount: number }>();
      for (const item of purchaseItems) {
        if (!purchaseIds.has(item.purchaseId)) continue;
        const key = `${item.name.trim().toLocaleLowerCase("mn-MN")}\u0000${item.unit}`;
        const existing = groupedItems.get(key);
        if (existing) {
          existing.quantity += Number(item.quantity);
          existing.totalAmount += Number(item.totalAmount);
        } else {
          groupedItems.set(key, { name: item.name, unit: item.unit, quantity: Number(item.quantity), totalAmount: Number(item.totalAmount) });
        }
      }
      return {
        id: supplier.id,
        name: supplier.name,
        purchaseCount: supplierPurchases.length,
        totalAmount: money(supplierPurchases.reduce((total, purchase) => total + Number(purchase.totalAmount), 0)),
        unpaidAmount: money(supplierPurchases.reduce((total, purchase) => total + Number(purchase.totalAmount) - Number(purchase.paymentAmount ?? 0), 0)
          - settlements.filter(s => s.purchaseId !== null && purchaseIds.has(s.purchaseId)).reduce((sum, s) => sum + Number(s.amount), 0)),
        items: [...groupedItems.values()].map((item) => ({ ...item, totalAmount: money(item.totalAmount) })),
      };
    })));
  } catch (error) {
    next(error);
  }
});

async function buildInventorySupplierSummary(supplier: { id: number; name: string; normalizedName: string }) {
  const allPurchases = await db.select().from(inventoryPurchasesTable);
  const matchingPurchases = allPurchases.filter((purchase) =>
    purchase.documentName.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("mn-MN") === supplier.normalizedName,
  );
  const purchaseIds = matchingPurchases.map((purchase) => purchase.id);
  const purchaseItems = purchaseIds.length > 0
    ? await db.select().from(inventoryPurchaseItemsTable).where(inArray(inventoryPurchaseItemsTable.purchaseId, purchaseIds))
    : [];
  const groupedItems = new Map<string, { name: string; unit: string; quantity: number; totalAmount: number }>();
  for (const item of purchaseItems) {
    const key = `${item.name.trim().toLocaleLowerCase("mn-MN")}\u0000${item.unit}`;
    const grouped = groupedItems.get(key);
    if (grouped) {
      grouped.quantity += Number(item.quantity);
      grouped.totalAmount += Number(item.totalAmount);
    } else {
      groupedItems.set(key, { name: item.name, unit: item.unit, quantity: Number(item.quantity), totalAmount: Number(item.totalAmount) });
    }
  }
  return {
    id: supplier.id,
    name: supplier.name,
    purchaseCount: matchingPurchases.length,
    totalAmount: money(matchingPurchases.reduce((total, purchase) => total + Number(purchase.totalAmount), 0)),
    unpaidAmount: money(matchingPurchases.filter((purchase) => purchase.paymentDate === null).reduce((total, purchase) => total + Number(purchase.totalAmount), 0)),
    items: [...groupedItems.values()].map((item) => ({ ...item, totalAmount: money(item.totalAmount) })),
  };
}

router.post("/inventory/suppliers/:id/merge", async (req, res, next) => {
  try {
    const { id } = MergeInventorySupplierParams.parse(req.params);
    const { targetSupplierId } = MergeInventorySupplierBody.parse(req.body);
    if (id === targetSupplierId) {
      res.status(400).json({ error: "Ижил харилцагчийг өөртэй нь нэгтгэх боломжгүй" });
      return;
    }
    const outcome = await db.transaction(async (tx) => {
      const pairIds = [id, targetSupplierId].sort((a, b) => a - b);
      const locked = await tx.select().from(inventorySuppliersTable)
        .where(inArray(inventorySuppliersTable.id, pairIds))
        .orderBy(inventorySuppliersTable.id)
        .for("update");
      const source = locked.find((row) => row.id === id);
      const target = locked.find((row) => row.id === targetSupplierId);
      if (!source || !target) return { kind: "missing" as const };

      const allPurchases = await tx.select().from(inventoryPurchasesTable);
      const sourcePurchaseIds = allPurchases
        .filter((purchase) =>
          purchase.documentName.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("mn-MN") === source.normalizedName,
        )
        .map((purchase) => purchase.id)
        .sort((a, b) => a - b);

      if (sourcePurchaseIds.length > 0) {
        await tx.select({ id: inventoryPurchasesTable.id })
          .from(inventoryPurchasesTable)
          .where(inArray(inventoryPurchasesTable.id, sourcePurchaseIds))
          .orderBy(inventoryPurchasesTable.id)
          .for("update");
        await tx.update(inventoryPurchasesTable)
          .set({ documentName: target.name })
          .where(inArray(inventoryPurchasesTable.id, sourcePurchaseIds));
        await tx.update(cashTransactionsTable)
          .set({ description: target.name })
          .where(inventoryPurchaseCashKeysCondition(sourcePurchaseIds));
      }

      await tx.update(receivablesTable)
        .set({ supplierId: target.id })
        .where(eq(receivablesTable.supplierId, source.id));
      await tx.update(payablesTable)
        .set({ partyId: target.id })
        .where(and(eq(payablesTable.partyType, "supplier"), eq(payablesTable.partyId, source.id)));
      await tx.delete(inventorySuppliersTable).where(eq(inventorySuppliersTable.id, source.id));
      return { kind: "merged" as const, target };
    });

    if (outcome.kind === "missing") {
      res.status(404).json({ error: "Харилцагч олдсонгүй" });
      return;
    }
    res.json(MergeInventorySupplierResponse.parse(await buildInventorySupplierSummary(outcome.target)));
  } catch (error) {
    next(error);
  }
});

router.put("/inventory/suppliers/:id", async (req, res, next) => {
  try {
    const { id } = UpdateInventorySupplierParams.parse(req.params);
    const input = UpdateInventorySupplierBody.parse(req.body);
    const name = input.name.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!name) {
      res.status(400).json({ error: "Харилцагчийн нэр хоосон байж болохгүй" });
      return;
    }
    const normalizedName = name.toLocaleLowerCase("mn-MN");
    const [supplier] = await db.select().from(inventorySuppliersTable).where(eq(inventorySuppliersTable.id, id));
    if (!supplier) {
      res.status(404).json({ error: "Харилцагч олдсонгүй" });
      return;
    }
    const [duplicate] = await db.select({ id: inventorySuppliersTable.id })
      .from(inventorySuppliersTable)
      .where(eq(inventorySuppliersTable.normalizedName, normalizedName));
    if (duplicate && duplicate.id !== id) {
      res.status(409).json({ error: "Ийм нэртэй харилцагч аль хэдийн байна" });
      return;
    }
    const allPurchases = await db.select().from(inventoryPurchasesTable);
    const matchingPurchases = allPurchases.filter((purchase) =>
      purchase.documentName.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("mn-MN") === supplier.normalizedName
    );
    const purchaseIds = matchingPurchases.map((purchase) => purchase.id);
    const updatedSupplier = await db.transaction(async (tx) => {
      if (purchaseIds.length > 0) {
        await tx.select({ id: inventoryPurchasesTable.id })
          .from(inventoryPurchasesTable)
          .where(inArray(inventoryPurchasesTable.id, purchaseIds))
          .orderBy(inventoryPurchasesTable.id)
          .for("update");
      }
      const [updated] = await tx.update(inventorySuppliersTable)
        .set({ name, normalizedName })
        .where(eq(inventorySuppliersTable.id, id))
        .returning();
      if (purchaseIds.length > 0) {
        await tx.update(inventoryPurchasesTable)
          .set({ documentName: name })
          .where(inArray(inventoryPurchasesTable.id, purchaseIds));
        await tx.update(cashTransactionsTable)
          .set({ description: name })
          .where(inventoryPurchaseCashKeysCondition(purchaseIds));
      }
      return updated;
    });
    res.json(UpdateInventorySupplierResponse.parse(await buildInventorySupplierSummary(updatedSupplier)));
  } catch (error) {
    next(error);
  }
});

router.delete("/inventory/suppliers/:id", async (req, res, next) => {
  try {
    const { id } = DeleteInventorySupplierParams.parse(req.params);
    const [supplier] = await db.select({ id: inventorySuppliersTable.id })
      .from(inventorySuppliersTable)
      .where(eq(inventorySuppliersTable.id, id));
    if (!supplier) {
      res.status(404).json({ error: "Харилцагч олдсонгүй" });
      return;
    }
    await db.delete(inventorySuppliersTable).where(eq(inventorySuppliersTable.id, id));
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

router.get("/inventory/items", async (_req, res, next) => {
  try {
    const [items, lots, openingLots] = await Promise.all([
      db.select().from(inventoryItemsTable).orderBy(inventoryItemsTable.category, inventoryItemsTable.name),
      db.select({
        inventoryItemId: inventoryPurchaseItemsTable.inventoryItemId,
        remainingQuantity: inventoryPurchaseItemsTable.remainingQuantity,
        unitPrice: inventoryPurchaseItemsTable.unitPrice,
        documentNumber: inventoryPurchasesTable.documentNumber,
      }).from(inventoryPurchaseItemsTable)
        .innerJoin(inventoryPurchasesTable, eq(inventoryPurchasesTable.id, inventoryPurchaseItemsTable.purchaseId)),
      db.select().from(inventoryOpeningBalancesTable),
    ]);
    res.json(ListInventoryItemsResponse.parse(formatInventoryStock(items, lots, openingLots)));
  } catch (error) {
    next(error);
  }
});

router.put("/inventory/items/:id", async (req, res, next) => {
  try {
    const { id } = UpdateInventoryItemParams.parse(req.params);
    const input = UpdateInventoryItemBody.parse(req.body);
    const name = input.name.normalize("NFKC").trim().replace(/\s+/g, " ");
    const normalizedName = name.toLocaleLowerCase("mn-MN");
    const category = input.category.trim();
    if (!name || !category) {
      res.status(400).json({ error: "Барааны нэр болон ангилал хоосон байж болохгүй" });
      return;
    }
    const [duplicate] = await db.select({ id: inventoryItemsTable.id })
      .from(inventoryItemsTable)
      .where(eq(inventoryItemsTable.normalizedName, normalizedName));
    if (duplicate && duplicate.id !== id) {
      res.status(409).json({ error: "Ийм нэртэй бараа материал аль хэдийн байна" });
      return;
    }
    const item = await db.transaction(async (tx) => {
      const [updatedItem] = await tx.update(inventoryItemsTable)
        .set({ name, normalizedName, category })
        .where(eq(inventoryItemsTable.id, id))
        .returning();
      if (updatedItem) {
        await tx.update(inventoryPurchaseItemsTable)
          .set({ name, category })
          .where(eq(inventoryPurchaseItemsTable.inventoryItemId, id));
      }
      return updatedItem;
    });
    if (!item) {
      res.status(404).json({ error: "Бараа материал олдсонгүй" });
      return;
    }
    const [lots, openingLots] = await Promise.all([
      db.select({
        inventoryItemId: inventoryPurchaseItemsTable.inventoryItemId,
        remainingQuantity: inventoryPurchaseItemsTable.remainingQuantity,
        unitPrice: inventoryPurchaseItemsTable.unitPrice,
        documentNumber: inventoryPurchasesTable.documentNumber,
      }).from(inventoryPurchaseItemsTable)
        .innerJoin(inventoryPurchasesTable, eq(inventoryPurchasesTable.id, inventoryPurchaseItemsTable.purchaseId))
        .where(eq(inventoryPurchaseItemsTable.inventoryItemId, id)),
      db.select().from(inventoryOpeningBalancesTable).where(eq(inventoryOpeningBalancesTable.inventoryItemId, id)),
    ]);
    res.json(UpdateInventoryItemResponse.parse(formatInventoryStock([item], lots, openingLots)[0]));
  } catch (error) {
    next(error);
  }
});

router.get("/inventory/issues", async (req, res, next) => {
  try {
    const query = ListInventoryIssuesQueryParams.parse(req.query);
    const conditions = [];
    if (query.month) {
      const { start, nextMonth } = monthDateRange(query.month);
      conditions.push(and(gte(inventoryIssuesTable.date, start), lt(inventoryIssuesTable.date, nextMonth)));
    }
    const baseQuery = db
      .select({
        id: inventoryIssuesTable.id,
        inventoryItemId: inventoryIssuesTable.inventoryItemId,
        materialType: inventoryItemsTable.materialType,
        itemName: inventoryItemsTable.name,
        unit: inventoryItemsTable.unit,
        date: inventoryIssuesTable.date,
        quantity: inventoryIssuesTable.quantity,
        purpose: inventoryIssuesTable.purpose,
        closingBalanceId: inventoryClosingBalancesTable.id,
        closingApprovedAt: inventoryClosingBalancesTable.approvedAt,
        closingUnitPrice: inventoryClosingBalancesTable.unitPrice,
        responsibleUserId: inventoryIssuesTable.responsibleUserId,
        responsibleEmployeeId: inventoryIssuesTable.responsibleEmployeeId,
        responsibleName: inventoryIssuesTable.responsibleName,
        createdAt: inventoryIssuesTable.createdAt,
      })
      .from(inventoryIssuesTable)
      .innerJoin(inventoryItemsTable, eq(inventoryIssuesTable.inventoryItemId, inventoryItemsTable.id))
      .leftJoin(inventoryClosingBalancesTable, eq(inventoryClosingBalancesTable.issueId, inventoryIssuesTable.id));
    const rows = await (conditions.length ? baseQuery.where(and(...conditions)) : baseQuery)
      .orderBy(desc(inventoryIssuesTable.date), desc(inventoryIssuesTable.id));
    if (rows.length === 0) {
      res.json([]);
      return;
    }
    const issueIds = rows.map((row) => row.id);
    const [consumptions, openingConsumptions] = await Promise.all([
      db.select({
        issueId: inventoryIssueConsumptionsTable.issueId,
        quantity: inventoryIssueConsumptionsTable.quantity,
        unitPrice: inventoryIssueConsumptionsTable.unitPrice,
      }).from(inventoryIssueConsumptionsTable).where(inArray(inventoryIssueConsumptionsTable.issueId, issueIds)),
      db.select().from(inventoryOpeningConsumptionsTable).where(inArray(inventoryOpeningConsumptionsTable.issueId, issueIds)),
    ]);
    const costByIssue = new Map<number, number>();
    for (const consumption of [...consumptions, ...openingConsumptions]) {
      const current = costByIssue.get(consumption.issueId) ?? 0;
      costByIssue.set(consumption.issueId, current + Number(consumption.quantity) * Number(consumption.unitPrice));
    }
    res.json(ListInventoryIssuesResponse.parse(rows.map((row) => ({
      ...row,
      quantity: Number(row.quantity),
      status: row.closingBalanceId !== null && row.closingApprovedAt === null ? "pending" : "confirmed",
      totalCost: row.closingBalanceId !== null && row.closingApprovedAt === null
        ? money(Number(row.quantity) * Number(row.closingUnitPrice)) : money(costByIssue.get(row.id) ?? 0),
      createdAt: row.createdAt.toISOString(),
    }))));
  } catch (error) {
    next(error);
  }
});

router.post("/inventory/issues", async (req, res, next) => {
  try {
    const input = CreateInventoryIssueBody.parse(req.body);
    if (!isValidCalendarDate(input.date)) {
      res.status(400).json({ error: "Хуанлийн огноо буруу байна" });
      return;
    }
    const purpose = input.purpose.trim();
    if (!purpose) {
      res.status(400).json({ error: "Зориулалт хоосон байж болохгүй" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [item] = await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, input.inventoryItemId));
      if (!item) return { status: "not-found" as const };
      // Plan first (read-only) so an insufficient-stock case never leaves a
      // half-written issue behind: nothing is written until the plan succeeds.
      const plan = await planInventoryFifoConsumption(tx, input.inventoryItemId, input.quantity);
      if (!plan) return { status: "insufficient" as const };
      const responsible = await inventoryCustodian(tx, input.responsibleUserId, undefined, input.responsibleEmployeeId);
      const [issue] = await tx.insert(inventoryIssuesTable).values({
        ...responsible,
        inventoryItemId: input.inventoryItemId,
        date: input.date,
        quantity: input.quantity,
        purpose,
      }).returning();
      const totalCost = await applyInventoryFifoConsumption(tx, issue.id, input.inventoryItemId, plan);
      return { status: "created" as const, item, issue, totalCost };
    });
    if (result.status === "not-found") {
      res.status(404).json({ error: "Бараа материал олдсонгүй" });
      return;
    }
    if (result.status === "insufficient") {
      res.status(409).json({ error: "Барааны үлдэгдэл хүрэлцэхгүй байна" });
      return;
    }
    res.status(201).json(CreateInventoryIssueResponse.parse({
      id: result.issue.id,
      inventoryItemId: result.issue.inventoryItemId,
      materialType: result.item.materialType,
      itemName: result.item.name,
      unit: result.item.unit,
      date: result.issue.date,
      quantity: Number(result.issue.quantity),
      totalCost: result.totalCost,
      purpose: result.issue.purpose,
      responsibleUserId: result.issue.responsibleUserId,
      responsibleEmployeeId: result.issue.responsibleEmployeeId,
      responsibleName: result.issue.responsibleName,
      createdAt: result.issue.createdAt.toISOString(),
    }));
  } catch (error) {
    next(error);
  }
});

router.put("/inventory/issues/:id", async (req, res, next) => {
  try {
    const { id } = UpdateInventoryIssueParams.parse(req.params);
    const input = UpdateInventoryIssueBody.parse(req.body);
    if (!isValidCalendarDate(input.date)) {
      res.status(400).json({ error: "Хуанлийн огноо буруу байна" });
      return;
    }
    const purpose = input.purpose.trim();
    if (!purpose) {
      res.status(400).json({ error: "Зориулалт хоосон байж болохгүй" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(inventoryIssuesTable).where(eq(inventoryIssuesTable.id, id)).for("update");
      if (!existing) return { status: "not-found" as const };
      const [closing] = await tx.select({ id: inventoryClosingBalancesTable.id }).from(inventoryClosingBalancesTable)
        .where(eq(inventoryClosingBalancesTable.issueId, id));
      if (closing) return { status: "closing-linked" as const };
      await tx.select({ id: inventoryItemsTable.id }).from(inventoryItemsTable)
        .where(inArray(inventoryItemsTable.id, [existing.inventoryItemId, input.inventoryItemId]))
        .orderBy(inventoryItemsTable.id).for("update");
      const [newItem] = await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, input.inventoryItemId));
      if (!newItem) return { status: "item-not-found" as const };
      // Reverse the old consumption so its lots are free again, then re-plan
      // for the new item/quantity. If the re-plan comes up short, throw so the
      // whole transaction (including the reversal) rolls back -- returning a
      // status here instead would still commit the reversal with nothing to
      // replace it, silently conjuring stock that was never actually returned.
      await reverseInventoryFifoConsumption(tx, existing.id, existing.inventoryItemId);
      const plan = await planInventoryFifoConsumption(tx, input.inventoryItemId, input.quantity);
      if (!plan) throw new InventoryInsufficientStockError();
      const responsible = await inventoryCustodian(tx, input.responsibleUserId, existing, input.responsibleEmployeeId);
      const [issue] = await tx.update(inventoryIssuesTable).set({
        ...responsible,
        inventoryItemId: input.inventoryItemId,
        date: input.date,
        quantity: input.quantity,
        purpose,
      }).where(eq(inventoryIssuesTable.id, id)).returning();
      const totalCost = await applyInventoryFifoConsumption(tx, issue.id, input.inventoryItemId, plan);
      return { status: "updated" as const, issue, item: newItem, totalCost };
    });
    if (result.status === "not-found") {
      res.status(404).json({ error: "Зарлагын бүртгэл олдсонгүй" });
      return;
    }
    if (result.status === "closing-linked") {
      res.status(409).json({ error: "Эцсийн үлдэгдлийн зөрүүг зарлагаас шууд засахгүй. Эцсийн үлдэгдлийн бүртгэлийг засна уу." });
      return;
    }
    if (result.status === "item-not-found") {
      res.status(404).json({ error: "Бараа материал олдсонгүй" });
      return;
    }
    res.json(UpdateInventoryIssueResponse.parse({
      id: result.issue.id,
      inventoryItemId: result.issue.inventoryItemId,
      materialType: result.item.materialType,
      itemName: result.item.name,
      unit: result.item.unit,
      date: result.issue.date,
      quantity: Number(result.issue.quantity),
      totalCost: result.totalCost,
      purpose: result.issue.purpose,
      responsibleUserId: result.issue.responsibleUserId,
      responsibleEmployeeId: result.issue.responsibleEmployeeId,
      responsibleName: result.issue.responsibleName,
      createdAt: result.issue.createdAt.toISOString(),
    }));
  } catch (error) {
    if (error instanceof InventoryInsufficientStockError) {
      res.status(409).json({ error: "Барааны үлдэгдэл хүрэлцэхгүй байна" });
      return;
    }
    next(error);
  }
});

router.delete("/inventory/issues/:id", async (req, res, next) => {
  try {
    const { id } = DeleteInventoryIssueParams.parse(req.params);
    const deleted = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(inventoryIssuesTable).where(eq(inventoryIssuesTable.id, id)).for("update");
      if (!existing) return false;
      const [closing] = await tx.select({ id: inventoryClosingBalancesTable.id }).from(inventoryClosingBalancesTable)
        .where(eq(inventoryClosingBalancesTable.issueId, id));
      if (closing) return "closing-linked" as const;
      await reverseInventoryFifoConsumption(tx, existing.id, existing.inventoryItemId);
      await tx.delete(inventoryIssuesTable).where(eq(inventoryIssuesTable.id, id));
      return true;
    });
    if (deleted === "closing-linked") {
      res.status(409).json({ error: "Эцсийн үлдэгдлийн зөрүүг шууд устгахгүй. Баталгаажаагүй эцсийн үлдэгдлийн бүртгэлийг устгана уу." });
      return;
    }
    if (!deleted) {
      res.status(404).json({ error: "Зарлагын бүртгэл олдсонгүй" });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

router.post("/inventory/purchases", async (req, res, next) => {
  try {
    const input = CreateInventoryPurchaseBody.parse(req.body);
    const supplierName = input.supplierName.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!supplierName) {
      res.status(400).json({ error: "Харилцагчийн нэр хоосон байж болохгүй" });
      return;
    }
    if (!isValidCalendarDate(input.date)) {
      res.status(400).json({ error: "Хуанлийн огноо буруу байна" });
      return;
    }
    if (await isCashDateClosed(input.date)) {
      res.status(409).json({ error: "Өндөрлөсөн өдөр худалдан авалт бүртгэх боломжгүй" });
      return;
    }
    const normalizedItems = input.items.map((item) => ({
      ...item,
      name: item.name.trim(),
      category: item.category.trim(),
      totalAmount: resolvePurchaseItemTotal(item.quantity, item.unitPrice, item.totalAmount),
    }));
    if (normalizedItems.some((item) => !item.name || !item.category)) {
      res.status(400).json({ error: "Барааны нэр болон ангилал хоосон байж болохгүй" });
      return;
    }
    const subtotal = money(normalizedItems.reduce((total, item) => total + item.totalAmount, 0));
    const priced = resolvePurchaseDiscountAndTotal(subtotal, input.discountAmount);
    if (!priced.ok) {
      res.status(400).json({ error: priced.error });
      return;
    }
    const { discountAmount, totalAmount } = priced;
    const result = await db.transaction(async (tx) => {
      const account = await inventoryPurchaseAccount(tx, input.materialType);
      const responsible = await inventoryCustodian(tx, input.responsibleUserId, undefined, input.responsibleEmployeeId);
      const normalizedSupplierName = supplierName.toLocaleLowerCase("mn-MN");
      let [supplier] = await tx.select().from(inventorySuppliersTable)
        .where(eq(inventorySuppliersTable.normalizedName, normalizedSupplierName));
      if (!supplier) {
        [supplier] = await tx.insert(inventorySuppliersTable).values({
          name: supplierName,
          normalizedName: normalizedSupplierName,
        }).onConflictDoNothing().returning();
        if (!supplier) {
          [supplier] = await tx.select().from(inventorySuppliersTable)
            .where(eq(inventorySuppliersTable.normalizedName, normalizedSupplierName));
        }
      }
      const [purchase] = await tx
        .insert(inventoryPurchasesTable)
        .values({ ...responsible, materialType: input.materialType, accountId: account.id, documentName: supplier.name, hasReceipt: input.hasReceipt, date: input.date, discountAmount, totalAmount })
        .returning();
      const purchaseLines = [];
      for (const item of normalizedItems) {
        const normalizedName = item.name.toLocaleLowerCase("mn-MN");
        let [catalogItem] = item.inventoryItemId
          ? await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, item.inventoryItemId))
          : await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.normalizedName, normalizedName));
        if (!catalogItem) {
          [catalogItem] = await tx.insert(inventoryItemsTable).values({
            materialType: input.materialType,
            name: item.name,
            normalizedName,
            category: item.category,
            unit: item.unit,
            quantity: 0,
          }).returning();
        }
        await tx.update(inventoryItemsTable)
          .set({ materialType: input.materialType, quantity: sql`${inventoryItemsTable.quantity} + ${item.quantity}` })
          .where(eq(inventoryItemsTable.id, catalogItem.id));
        purchaseLines.push({
          purchaseId: purchase.id,
          inventoryItemId: catalogItem.id,
          name: catalogItem.name,
          category: catalogItem.category,
          unit: catalogItem.unit,
          quantity: item.quantity,
          remainingQuantity: item.quantity,
          unitPrice: item.unitPrice,
          totalAmount: item.totalAmount,
        });
      }
      const savedItems = await tx.insert(inventoryPurchaseItemsTable).values(purchaseLines).returning();
      return { purchase, savedItems, account };
    });
    res.status(201).json(CreateInventoryPurchaseResponse.parse({
      id: result.purchase.id,
      documentNumber: result.purchase.documentNumber,
      materialType: result.purchase.materialType,
      accountId: result.purchase.accountId,
      accountCode: result.account.code,
      accountName: result.account.name,
      supplierName: result.purchase.documentName,
      responsibleUserId: result.purchase.responsibleUserId,
      responsibleEmployeeId: result.purchase.responsibleEmployeeId,
      responsibleName: result.purchase.responsibleName,
      hasReceipt: result.purchase.hasReceipt,
      date: result.purchase.date,
      discountAmount: Number(result.purchase.discountAmount ?? 0),
      totalAmount: Number(result.purchase.totalAmount),
      paid: false,
      paymentDate: null,
      paymentAmount: null,
      paymentGroupBankTransactionId: null,
      createdAt: result.purchase.createdAt.toISOString(),
      editable: true,
      items: result.savedItems.map((item) => ({
        id: item.id,
        inventoryItemId: item.inventoryItemId,
        name: item.name,
        category: item.category,
        unit: item.unit,
        quantity: Number(item.quantity),
        unitPrice: Number(item.unitPrice),
        totalAmount: Number(item.totalAmount),
      })),
    }));
  } catch (error) {
    next(error);
  }
});

router.put("/inventory/purchases/:id", async (req, res, next) => {
  try {
    const { id } = UpdateInventoryPurchaseParams.parse(req.params);
    const input = UpdateInventoryPurchaseBody.parse(req.body);
    const supplierName = input.supplierName.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!supplierName) {
      res.status(400).json({ error: "Харилцагчийн нэр хоосон байж болохгүй" });
      return;
    }
    const [existing] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    if (!isValidCalendarDate(input.date)) {
      res.status(400).json({ error: "Хуанлийн огноо буруу байна" });
      return;
    }
    if (await isCashDateClosed(existing.date) || await isCashDateClosed(input.date)) {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн худалдан авалтыг засах боломжгүй" });
      return;
    }
    const normalizedItems = input.items.map((item) => ({
      ...item,
      name: item.name.trim(),
      category: item.category.trim(),
      totalAmount: resolvePurchaseItemTotal(item.quantity, item.unitPrice, item.totalAmount),
    }));
    if (normalizedItems.some((item) => !item.name || !item.category)) {
      res.status(400).json({ error: "Барааны нэр болон ангилал хоосон байж болохгүй" });
      return;
    }
    const subtotal = money(normalizedItems.reduce((total, item) => total + item.totalAmount, 0));
    const priced = resolvePurchaseDiscountAndTotal(subtotal, input.discountAmount);
    if (!priced.ok) {
      res.status(400).json({ error: priced.error });
      return;
    }
    const { discountAmount, totalAmount } = priced;
    const result = await db.transaction(async (tx) => {
      const [lockedPurchase] = await tx.select().from(inventoryPurchasesTable)
        .where(eq(inventoryPurchasesTable.id, id)).for("update");
      if (!lockedPurchase) return { kind: "missing" as const };
      if (await activePurchasePaymentGroup(tx, id)) return { kind: "grouped" as const };
      if (await activeInventoryPurchasePayable(tx, id)) return { kind: "payable" as const };
      await assertNoInventoryReceivableSettlement(tx, id);
      const responsible = await inventoryCustodian(tx, input.responsibleUserId, lockedPurchase, input.responsibleEmployeeId);
      const account = await inventoryPurchaseAccount(tx, input.materialType);
      const normalizedSupplierName = supplierName.toLocaleLowerCase("mn-MN");
      let [supplier] = await tx.select().from(inventorySuppliersTable)
        .where(eq(inventorySuppliersTable.normalizedName, normalizedSupplierName));
      if (!supplier) {
        [supplier] = await tx.insert(inventorySuppliersTable).values({
          name: supplierName,
          normalizedName: normalizedSupplierName,
        }).onConflictDoNothing().returning();
        if (!supplier) {
          [supplier] = await tx.select().from(inventorySuppliersTable)
            .where(eq(inventorySuppliersTable.normalizedName, normalizedSupplierName));
        }
      }
      const oldLines = await tx.select().from(inventoryPurchaseItemsTable).where(eq(inventoryPurchaseItemsTable.purchaseId, id));
      // A lot that's already been (partially) consumed by a FIFO issue can't be
      // silently replaced -- the issue's consumption record would point at a
      // deleted row. Block the edit instead of corrupting the ledger.
      const consumedLine = oldLines.find((line) => Number(line.remainingQuantity) < Number(line.quantity));
      if (consumedLine) {
        return { kind: "consumed" as const };
      }
      // Match creation's lock order: daily document counter before item stock.
      // Otherwise a date edit and a new purchase can deadlock on the same item.
      const [purchase] = await tx.update(inventoryPurchasesTable).set({
        materialType: input.materialType,
        accountId: account.id,
        documentName: supplier.name,
        ...responsible,
        hasReceipt: input.hasReceipt,
        date: input.date,
        discountAmount,
        totalAmount,
      }).where(eq(inventoryPurchasesTable.id, id)).returning();
      for (const oldLine of oldLines) {
        if (oldLine.inventoryItemId) {
          await tx.update(inventoryItemsTable)
            .set({ quantity: sql`${inventoryItemsTable.quantity} - ${oldLine.quantity}` })
            .where(eq(inventoryItemsTable.id, oldLine.inventoryItemId));
        }
      }
      await tx.delete(inventoryPurchaseItemsTable).where(eq(inventoryPurchaseItemsTable.purchaseId, id));
      const purchaseLines = [];
      for (const item of normalizedItems) {
        const normalizedName = item.name.toLocaleLowerCase("mn-MN");
        let [catalogItem] = item.inventoryItemId
          ? await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, item.inventoryItemId))
          : await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.normalizedName, normalizedName));
        if (!catalogItem) {
          [catalogItem] = await tx.insert(inventoryItemsTable).values({
            materialType: input.materialType,
            name: item.name,
            normalizedName,
            category: item.category,
            unit: item.unit,
            quantity: 0,
          }).returning();
        }
        await tx.update(inventoryItemsTable)
          .set({ materialType: input.materialType, quantity: sql`${inventoryItemsTable.quantity} + ${item.quantity}` })
          .where(eq(inventoryItemsTable.id, catalogItem.id));
        purchaseLines.push({
          purchaseId: id,
          inventoryItemId: catalogItem.id,
          name: catalogItem.name,
          category: catalogItem.category,
          unit: catalogItem.unit,
          quantity: item.quantity,
          remainingQuantity: item.quantity,
          unitPrice: item.unitPrice,
          totalAmount: item.totalAmount,
        });
      }
      const savedItems = await tx.insert(inventoryPurchaseItemsTable).values(purchaseLines).returning();
      if (existing.paymentDate) {
        const session = await getStaffSession(req);
        const syncStatus = await syncPaidInventoryPurchaseAccounting(tx, {
          purchaseId: id,
          materialType: input.materialType,
          materialTypeChanged: lockedPurchase.materialType !== input.materialType,
          account,
          description: supplier.name,
          userId: session?.id ?? null,
        });
        if (syncStatus === "closed") throw new Error("CLOSED_CASH_DATE");
      }
      return { kind: "updated" as const, purchase, savedItems, account };
    });
    if (result.kind === "consumed") {
      res.status(409).json({ error: "Энэ худалдан авалтын бараа аль хэдийн зарлагдсан тул засах боломжгүй" });
      return;
    }
    if (result.kind === "grouped") {
      res.status(409).json({ error: "Энэ худалдан авалт бүлэг төлбөрт холбогдсон байна. Эхлээд банкны бүлэг төлбөрийг цуцална уу" });
      return;
    }
    if (result.kind === "payable") {
      res.status(409).json({ error: "Энэ худалдан авалт өглөгтэй холбогдсон байна. Эхлээд холбогдох өглөгийн журналыг буцаана уу" });
      return;
    }
    if (result.kind === "missing") {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    res.json(UpdateInventoryPurchaseResponse.parse({
      id: result.purchase.id,
      documentNumber: result.purchase.documentNumber,
      materialType: result.purchase.materialType,
      accountId: result.purchase.accountId,
      accountCode: result.account.code,
      accountName: result.account.name,
      supplierName: result.purchase.documentName,
      responsibleUserId: result.purchase.responsibleUserId,
      responsibleEmployeeId: result.purchase.responsibleEmployeeId,
      responsibleName: result.purchase.responsibleName,
      hasReceipt: result.purchase.hasReceipt,
      date: result.purchase.date,
      discountAmount: Number(result.purchase.discountAmount ?? 0),
      totalAmount: Number(result.purchase.totalAmount),
      paid: result.purchase.paymentDate !== null,
      paymentDate: result.purchase.paymentDate,
      paymentAmount: result.purchase.paymentAmount === null ? null : Number(result.purchase.paymentAmount),
      paymentGroupBankTransactionId: null,
      createdAt: result.purchase.createdAt.toISOString(),
      editable: true,
      items: result.savedItems.map((item) => ({
        id: item.id,
        inventoryItemId: item.inventoryItemId,
        name: item.name,
        category: item.category,
        unit: item.unit,
        quantity: Number(item.quantity),
        unitPrice: Number(item.unitPrice),
        totalAmount: Number(item.totalAmount),
      })),
    }));
  } catch (error) {
    if (error instanceof Error && error.message === "CLOSED_CASH_DATE") {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн төлбөртэй худалдан авалтын төрөл өөрчлөх боломжгүй" });
      return;
    }
    next(error);
  }
});

router.get("/inventory/purchases/:id/receivable-options", async (req, res, next) => {
  try {
    const { id } = ListInventoryPurchaseReceivableOptionsParams.parse(req.params);
    const [purchase] = await db.select({ id: inventoryPurchasesTable.id }).from(inventoryPurchasesTable)
      .where(eq(inventoryPurchasesTable.id, id));
    if (!purchase) { res.status(404).json({ error: "Худалдан авалт олдсонгүй" }); return; }
    const rows = await db.select({
      id: receivablesTable.id, employeeId: employeesTable.id, employeeName: employeesTable.name,
      date: journalEntriesTable.date, description: journalEntriesTable.description, openAmount: receivablesTable.openAmount,
    }).from(receivablesTable)
      .innerJoin(employeesTable, eq(employeesTable.id, receivablesTable.employeeId))
      .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, receivablesTable.originJournalEntryId))
      .where(and(eq(receivablesTable.status, "open"), gt(receivablesTable.openAmount, 0)))
      .orderBy(employeesTable.name, journalEntriesTable.date, receivablesTable.id);
    res.json(ListInventoryPurchaseReceivableOptionsResponse.parse(rows));
  } catch (error) { next(error); }
});

router.post("/inventory/purchases/:id/receivable-payment", async (req, res, next) => {
  try {
    const { id } = SettleInventoryPurchaseReceivableParams.parse(req.params);
    const input = SettleInventoryPurchaseReceivableBody.parse(req.body);
    if (!isValidCalendarDate(input.date)) {
      res.status(400).json({ error: "Хуанлийн огноо буруу байна" }); return;
    }
    const session = await getStaffSession(req);
    await settleInventoryReceivable({ ...input, purchaseId: id, createdBy: session?.id ?? null });
    res.json(SettleInventoryPurchaseReceivableResponse.parse(await inventoryPurchaseResponse(id)));
  } catch (error) { next(error); }
});

router.get("/inventory/purchases/:id/payment-bank-suggestions", async (req, res, next) => {
  try {
    const { id } = ListInventoryPurchasePaymentBankSuggestionsParams.parse(req.params);
    const [purchase] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, id));
    if (!purchase) {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    const settlements = await inventoryReceivableSettlements(db, [id]);
    const remaining = money(Number(purchase.totalAmount) - Number(purchase.paymentAmount ?? 0)
      - settlements.reduce((sum, row) => sum + Number(row.amount), 0));
    const candidates = remaining <= 0 || purchase.paymentDate ? [] : await db.select().from(bankTransactionsTable).where(and(
      notInternalTransfer,
      eq(bankTransactionsTable.type, "expense"),
      inArray(bankTransactionsTable.accountId, db.select({ id: chartOfAccountsTable.id })
        .from(chartOfAccountsTable).where(inArray(chartOfAccountsTable.code, [...inventoryPurchaseAccountCodes]))),
      or(
        and(isNull(bankTransactionsTable.cashTransactionId), isNull(bankTransactionsTable.transferredAt), isNull(bankTransactionsTable.journalEntryId)),
        pendingInventoryPaymentCondition,
      ),
      isNull(bankTransactionsTable.unclearAt),
    ));
    const suggestions = candidates
      .map((bank) => ({ bank, score: bankSuggestionScore(bank, {
        date: purchase.date,
        amount: remaining,
        description: purchase.documentName,
      }) }))
      .sort((a, b) => b.score - a.score)
      .map(({ bank, score }) => ({
        id: bank.id,
        transactionAt: bank.transactionAt.toISOString(),
        amount: Number(bank.amount),
        description: bank.description,
        score,
      }));
    res.json(ListInventoryPurchasePaymentBankSuggestionsResponse.parse(suggestions));
  } catch (error) {
    next(error);
  }
});

router.put("/inventory/purchases/:id/payment", async (req, res, next) => {
  try {
    const { id } = ConfirmInventoryPurchasePaymentParams.parse(req.params);
    const parsed = ConfirmInventoryPurchasePaymentBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Төлбөр батлахын тулд банкны гүйлгээ, төлбөрийн огноо, дүнг зөв сонгоно уу" });
      return;
    }
    const input = parsed.data;
    const rawBankIds = input.bankTransactionIds?.length
      ? input.bankTransactionIds
      : input.bankTransactionId !== undefined
        ? [input.bankTransactionId]
        : [];
    const bankIds = [...new Set(rawBankIds)].sort((a, b) => a - b);
    if (bankIds.length === 0 || bankIds.length !== rawBankIds.length) {
      res.status(400).json({ error: "Төлбөр батлахын тулд давхцаагүй нэг буюу хэд хэдэн банкны гүйлгээ сонгоно уу" });
      return;
    }
    if (!isValidCalendarDate(input.date)) {
      res.status(400).json({ error: "Хуанлийн огноо буруу байна" });
      return;
    }
    const [existing] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    if ((existing.paymentDate && await isCashDateClosed(existing.paymentDate)) || await isCashDateClosed(input.date)) {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн төлбөрийг өөрчлөх боломжгүй" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [currentPurchase] = await tx.select().from(inventoryPurchasesTable)
        .where(eq(inventoryPurchasesTable.id, id))
        .for("update");
      if (!currentPurchase) return "purchase_missing" as const;
      if (currentPurchase.paymentDate !== null) return "already_paid" as const;
      if (await activePurchasePaymentGroup(tx, id)) return "grouped" as const;
      const existingCashRows = await tx.select().from(cashTransactionsTable)
        .where(inventoryPurchaseCashCondition(id));
      if (existingCashRows.length > 0) return "bank_conflict" as const;
      const banks: Array<typeof bankTransactionsTable.$inferSelect> = [];
      for (const bankId of bankIds) {
        const [bank] = await tx.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId)).for("update");
        if (!bank) return "bank_missing" as const;
        await assertNotInternalTransfer(tx, bank.id);
        banks.push(bank);
      }
      const bankDates = banks.map((bank) => bank.transactionAt.toISOString().slice(0, 10));
      const allDates = [...new Set([input.date, ...bankDates])].sort();
      for (const date of allDates) await lockCashDate(tx, date);
      const closures = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable)
        .where(inArray(cashClosuresTable.date, allDates));
      if (closures.length > 0) return "cash_closed" as const;
      const latestBankDate = [...bankDates].sort().at(-1)!;
      const selectedTotal = money(banks.reduce((sum, bank) => sum + Number(bank.amount), 0));
      const settlements = await inventoryReceivableSettlements(tx, [id]);
      const remaining = money(Number(currentPurchase.totalAmount) - settlements.reduce((sum, row) => sum + Number(row.amount), 0));
      if (remaining <= 0 || money(input.amount) !== remaining || selectedTotal !== remaining) return "bank_mismatch" as const;
      if (latestBankDate !== input.date) return "bank_mismatch" as const;
      for (let i = 0; i < banks.length; i++) {
        const bank = banks[i];
        const bankDate = bankDates[i];
        if (bank.type !== "expense" || bank.unclearAt !== null || currentPurchase.date > bankDate) {
          return "bank_mismatch" as const;
        }
      }
      const verifiedAt = new Date();
      const cashCategory = inventoryMaterialLabel(currentPurchase.materialType);
      const cashAccount = await cashAccountForCategory(tx, cashCategory);
      if (currentPurchase.accountId === null) {
        throw new Error("Inventory purchase account is missing");
      }
      const [inventoryAccount] = await tx.select().from(chartOfAccountsTable).where(and(
        eq(chartOfAccountsTable.id, currentPurchase.accountId),
        eq(chartOfAccountsTable.isActive, true),
      ));
      if (!inventoryAccount) {
        throw new Error("Inventory purchase account is missing or inactive");
      }
      const creditCode = "1010";
      const [creditAccount] = await tx.select().from(chartOfAccountsTable).where(and(
        eq(chartOfAccountsTable.code, creditCode),
        eq(chartOfAccountsTable.isActive, true),
      ));
      if (!creditAccount) {
        throw new Error(`Settlement account ${creditCode} is missing or inactive`);
      }
      for (let i = 0; i < banks.length; i++) {
        const bank = banks[i];
        const bankDate = bankDates[i];
        const bankAmount = money(Number(bank.amount));
        const sourceKey = purchaseBankSourceKey(id, bank.id, banks.length);
        const adopted = await adoptPendingInventoryPayment(tx, bank, currentPurchase, {
          sourceKey,
          skipPurchaseUpdate: true,
        });
        if (adopted) continue;
        if (bank.journalEntryId !== null || bank.cashTransactionId !== null || bank.transferredAt !== null) {
          throw new InventoryBankPaymentConflictError();
        }
        const [cash] = await tx.insert(cashTransactionsTable).values({
          type: "expense",
          category: cashCategory,
          accountId: cashAccount?.id ?? null,
          description: currentPurchase.documentName,
          amount: bankAmount,
          date: bankDate,
          sourceType: "inventory_purchase",
          sourceKey,
          bankTransactionId: bank.id,
          bankVerifiedAt: verifiedAt,
        }).returning({ id: cashTransactionsTable.id });
        const [updatedBank] = await tx.update(bankTransactionsTable)
          .set({ cashTransactionId: cash!.id, transferredAt: verifiedAt })
          .where(and(
            eq(bankTransactionsTable.id, bank.id),
            isNull(bankTransactionsTable.cashTransactionId),
            isNull(bankTransactionsTable.transferredAt),
          ))
          .returning({ id: bankTransactionsTable.id });
        if (!updatedBank) throw new InventoryBankPaymentConflictError();
        const posting = await postJournalEntry(tx, {
          date: bankDate,
          description: currentPurchase.documentName,
          sourceType: "inventory_purchase",
          sourceId: currentPurchase.id,
          createdBy: null,
          lines: [
            { accountId: inventoryAccount.id, debit: bankAmount, credit: 0 },
            { accountId: creditAccount.id, debit: 0, credit: bankAmount },
          ],
        });
        if (posting.status !== "posted") {
          throw new Error("Inventory purchase journal entry must be balanced");
        }
        await linkSettlementJournal(tx, cash!.id, posting.journalEntryId);
      }
      await tx.update(inventoryPurchasesTable)
        .set({ paymentDate: latestBankDate, paymentAmount: selectedTotal })
        .where(eq(inventoryPurchasesTable.id, id));
      return "paid" as const;
    });
    if (result === "purchase_missing") {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    if (result === "already_paid") {
      res.status(409).json({ error: "Энэ худалдан авалтын төлбөр аль хэдийн батлагдсан байна" });
      return;
    }
    if (result === "grouped") {
      res.status(409).json({ error: "Энэ худалдан авалт бүлэг төлбөрт холбогдсон байна. Эхлээд банкны бүлэг төлбөрийг цуцална уу" });
      return;
    }
    if (result === "cash_closed") {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн төлбөрийг өөрчлөх боломжгүй" });
      return;
    }
    if (result === "bank_missing") {
      res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
      return;
    }
    if (result === "bank_mismatch") {
      res.status(409).json({ error: "Сонгосон банкны гүйлгээний төрөл, огноо эсвэл дүн тохирохгүй байна" });
      return;
    }
    if (result === "bank_conflict") {
      res.status(409).json({ error: "Банкны гүйлгээ өөр кассын бүртгэлтэй аль хэдийн холбогдсон байна" });
      return;
    }
    const response = await inventoryPurchaseResponse(id);
    res.json(ConfirmInventoryPurchasePaymentResponse.parse(response));
  } catch (error) {
    const databaseCode = (error as { code?: string; cause?: { code?: string } }).code
      ?? (error as { cause?: { code?: string } }).cause?.code;
    if (error instanceof InventoryBankPaymentConflictError || databaseCode === "23505") {
      res.status(409).json({ error: "Банкны гүйлгээ өөр кассын бүртгэлтэй аль хэдийн холбогдсон байна" });
      return;
    }
    next(error);
  }
});

router.delete("/inventory/purchases/:id/payment", async (req, res, next) => {
  try {
    const { id } = CancelInventoryPurchasePaymentParams.parse(req.params);
    const [existing] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    if (existing.paymentDate && await isCashDateClosed(existing.paymentDate)) {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн төлбөрийг цуцлах боломжгүй" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const before = await inventoryReceivableSettlements(tx, [id]);
      const beforeCash = await tx.select().from(cashTransactionsTable)
        .where(inventoryPurchaseCashCondition(id));
      const dates = new Set([
        existing.paymentDate,
        ...before.map(s => s.date),
        ...beforeCash.map(c => c.date),
      ].filter((d): d is string => !!d));
      for (const date of [...dates].sort()) await lockCashDate(tx, date);
      const [currentPurchase] = await tx.select().from(inventoryPurchasesTable)
        .where(eq(inventoryPurchasesTable.id, id))
        .for("update");
      if (!currentPurchase) return "missing" as const;
      const currentSettlements = await inventoryReceivableSettlements(tx, [id]);
      const cashRows = await tx.select().from(cashTransactionsTable)
        .where(inventoryPurchaseCashCondition(id));
      if ((currentPurchase.paymentDate && !dates.has(currentPurchase.paymentDate))
        || currentSettlements.some(s => !dates.has(s.date))
        || cashRows.some(c => !dates.has(c.date))) {
        throw new InventoryReceivableError("Төлбөрийн мэдээлэл өөрчлөгдсөн байна. Шинэчлээд дахин оролдоно уу");
      }
      if (await activePurchasePaymentGroup(tx, id)) return "grouped" as const;
      if (await activeInventoryPurchasePayable(tx, id)) return "payable" as const;
      if (dates.size > 0) {
        const closures = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable)
          .where(inArray(cashClosuresTable.date, [...dates]));
        if (closures.length > 0) return "closed" as const;
      }
      await cancelInventoryReceivableSettlements(tx, id);
      for (const cash of cashRows) {
        if (cash.bankTransactionId) {
          await tx.update(bankTransactionsTable)
            .set({ cashTransactionId: null, transferredAt: null, journalEntryId: null })
            .where(and(
              eq(bankTransactionsTable.id, cash.bankTransactionId),
              eq(bankTransactionsTable.cashTransactionId, cash.id),
            ));
        }
        if (cash.journalEntryId) {
          await voidJournalEntry(tx, { journalEntryId: cash.journalEntryId, voidedBy: null });
        }
      }
      await tx.update(inventoryPurchasesTable)
        .set({ paymentDate: null, paymentAmount: null, journalEntryId: null })
        .where(eq(inventoryPurchasesTable.id, id));
      await tx.delete(cashTransactionsTable).where(inventoryPurchaseCashCondition(id));
      return "cancelled" as const;
    });
    if (result === "missing") {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    if (result === "closed") {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн төлбөрийг цуцлах боломжгүй" });
      return;
    }
    if (result === "grouped") {
      res.status(409).json({ error: "Энэ худалдан авалт бүлэг төлбөрт холбогдсон байна. Банкны бүлэг төлбөрийг бүхэлд нь цуцална уу" });
      return;
    }
    if (result === "payable") {
      res.status(409).json({ error: "Энэ худалдан авалтын төлбөр өглөгтэй холбогдсон байна. Өглөгийн журналыг буцааж цуцална уу" });
      return;
    }
    const response = await inventoryPurchaseResponse(id);
    res.json(CancelInventoryPurchasePaymentResponse.parse(response));
  } catch (error) {
    next(error);
  }
});

router.delete("/inventory/purchases/:id", async (req, res, next) => {
  try {
    const { id } = DeleteInventoryPurchaseParams.parse(req.params);
    const [existing] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    if (await isCashDateClosed(existing.date) || (existing.paymentDate && await isCashDateClosed(existing.paymentDate))) {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн худалдан авалтыг устгах боломжгүй" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [lockedPurchase] = await tx.select().from(inventoryPurchasesTable)
        .where(eq(inventoryPurchasesTable.id, id)).for("update");
      if (!lockedPurchase) return { kind: "missing" as const };
      if (await activePurchasePaymentGroup(tx, id)) return { kind: "grouped" as const };
      if (await activeInventoryPurchasePayable(tx, id)) return { kind: "payable" as const };
      await assertNoInventoryReceivableSettlement(tx, id);
      const cashRows = await tx.select().from(cashTransactionsTable)
        .where(inventoryPurchaseCashCondition(id));
      const cashDates = [...new Set(cashRows.map((c) => c.date))];
      if (cashDates.length > 0) {
        const closures = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable)
          .where(inArray(cashClosuresTable.date, cashDates));
        if (closures.length > 0) return { kind: "closed" as const };
      }
      const lines = await tx.select().from(inventoryPurchaseItemsTable).where(eq(inventoryPurchaseItemsTable.purchaseId, id));
      const consumedLine = lines.find((line) => Number(line.remainingQuantity) < Number(line.quantity));
      if (consumedLine) {
        return { kind: "consumed" as const };
      }
      for (const cash of cashRows) {
        if (cash.journalEntryId) {
          await voidJournalEntry(tx, { journalEntryId: cash.journalEntryId, voidedBy: null });
        }
        if (cash.bankTransactionId) {
          await tx.update(bankTransactionsTable)
            .set({ cashTransactionId: null, transferredAt: null, journalEntryId: null })
            .where(and(
              eq(bankTransactionsTable.id, cash.bankTransactionId),
              eq(bankTransactionsTable.cashTransactionId, cash.id),
            ));
        }
      }
      for (const line of lines) {
        if (line.inventoryItemId) {
          await tx.update(inventoryItemsTable)
            .set({ quantity: sql`${inventoryItemsTable.quantity} - ${line.quantity}` })
            .where(eq(inventoryItemsTable.id, line.inventoryItemId));
        }
      }
      await tx.delete(cashTransactionsTable).where(inventoryPurchaseCashCondition(id));
      await tx.delete(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, id));
      return { kind: "deleted" as const };
    });
    if (result.kind === "closed") {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн худалдан авалтыг устгах боломжгүй" });
      return;
    }
    if (result.kind === "consumed") {
      res.status(409).json({ error: "Энэ худалдан авалтын бараа аль хэдийн зарлагдсан тул устгах боломжгүй" });
      return;
    }
    if (result.kind === "grouped") {
      res.status(409).json({ error: "Энэ худалдан авалт бүлэг төлбөрт холбогдсон байна. Эхлээд банкны бүлэг төлбөрийг цуцална уу" });
      return;
    }
    if (result.kind === "payable") {
      res.status(409).json({ error: "Энэ худалдан авалт өглөгтэй холбогдсон байна. Эхлээд холбогдох өглөгийн журналыг буцаана уу" });
      return;
    }
    if (result.kind === "missing") {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

router.post("/inventory/purchases/:id/reclassify-as-expense", async (req, res, next) => {
  try {
    const { id } = ReclassifyInventoryPurchaseAsExpenseParams.parse(req.params);
    const input = ReclassifyInventoryPurchaseAsExpenseBody.parse(req.body);
    const [existing] = await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    if (await isCashDateClosed(existing.date) || (existing.paymentDate && await isCashDateClosed(existing.paymentDate))) {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн худалдан авалтыг шилжүүлэх боломжгүй" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [lockedPurchase] = await tx.select().from(inventoryPurchasesTable)
        .where(eq(inventoryPurchasesTable.id, id)).for("update");
      if (!lockedPurchase) return { kind: "missing" as const };
      if (await activePurchasePaymentGroup(tx, id)) return { kind: "grouped" as const };
      if (await activeInventoryPurchasePayable(tx, id)) return { kind: "payable" as const };
      await assertNoInventoryReceivableSettlement(tx, id);
      const account = await lockedExpenseAccount(tx, input.accountId);
      if (!account) return { kind: "invalid_account" as const };
      const lines = await tx.select().from(inventoryPurchaseItemsTable).where(eq(inventoryPurchaseItemsTable.purchaseId, id));
      const consumedLine = lines.find((line) => Number(line.remainingQuantity) < Number(line.quantity));
      if (consumedLine) {
        return { kind: "consumed" as const };
      }
      // Reverse the stock this purchase added -- once reclassified it's not
      // inventory anymore.
      for (const line of lines) {
        if (line.inventoryItemId) {
          await tx.update(inventoryItemsTable)
            .set({ quantity: sql`${inventoryItemsTable.quantity} - ${line.quantity}` })
            .where(eq(inventoryItemsTable.id, line.inventoryItemId));
        }
      }
      const [newExpense] = await tx.insert(operatingExpensesTable).values({
        description: existing.documentName,
        accountId: account.id,
        date: existing.date,
        amount: existing.totalAmount,
        paymentDate: existing.paymentDate,
        paymentAmount: existing.paymentAmount,
      }).returning();
      // If this purchase was already paid, retarget its existing cash
      // transaction at the new expense (in place) instead of deleting and
      // recreating one -- that keeps an existing bank-statement link intact
      // rather than having to re-verify it.
      const [cash] = await tx.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "inventory_purchase"),
        eq(cashTransactionsTable.sourceKey, `purchase:${id}`),
      ));
      if (cash) {
        const cashAccount = await cashAccountForCategory(tx, "Үйл ажиллагааны зардал");
        await tx.update(cashTransactionsTable).set({
          category: "Үйл ажиллагааны зардал",
          accountId: cashAccount?.id ?? null,
          description: existing.documentName,
          sourceType: "operating_expense",
          sourceKey: `expense:${newExpense.id}`,
        }).where(eq(cashTransactionsTable.id, cash.id));
        await tx.update(operatingExpensesTable).set({
          bankTransactionId: cash.bankTransactionId,
          cashTransactionId: cash.id,
        }).where(eq(operatingExpensesTable.id, newExpense.id));
      }
      await tx.delete(inventoryPurchaseItemsTable).where(eq(inventoryPurchaseItemsTable.purchaseId, id));
      await tx.delete(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id, id));
      const [savedExpense] = await tx.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id, newExpense.id));
      return { kind: "reclassified" as const, expense: savedExpense, accountName: account.name };
    });
    if (result.kind === "consumed") {
      res.status(409).json({ error: "Энэ худалдан авалтын бараа аль хэдийн зарлагдсан тул шилжүүлэх боломжгүй" });
      return;
    }
    if (result.kind === "grouped") {
      res.status(409).json({ error: "Энэ худалдан авалт бүлэг төлбөрт холбогдсон байна. Эхлээд банкны бүлэг төлбөрийг цуцална уу" });
      return;
    }
    if (result.kind === "payable") {
      res.status(409).json({ error: "Энэ худалдан авалт өглөгтэй холбогдсон байна. Эхлээд холбогдох өглөгийн журналыг буцаана уу" });
      return;
    }
    if (result.kind === "missing") {
      res.status(404).json({ error: "Худалдан авалт олдсонгүй" });
      return;
    }
    if (result.kind === "invalid_account") {
      res.status(400).json({ error: "Зардлын хүчинтэй данс сонгоно уу" });
      return;
    }
    res.status(201).json(ReclassifyInventoryPurchaseAsExpenseResponse.parse(operatingExpenseResponse(result.expense, result.accountName)));
  } catch (error) {
    next(error);
  }
});

router.use((error: unknown, _req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => {
  if (error instanceof InventoryReceivableError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof JournalValidationError) {
    res.status(400).json({ error: error.message });
    return;
  }
  if (error instanceof InventoryCustodianError) {
    res.status(400).json({ error: error.message });
    return;
  }
  next(error);
});

export default router;
