import { Router, type IRouter } from "express";
import { UpdatePayrollAdvanceReceivableBody } from "@workspace/api-zod";
import { updateAdvanceReceivable } from "../lib/payroll-advance-receivable.js";
import { advanceNetAmount, advanceSettledAmount } from "../lib/payroll-advance-installments.js";
import { payrollPayments, payrollPaymentSourceKey } from "../lib/payroll-payments.js";
import { settlePayrollReceivables } from "../lib/payroll-receivable-posting.js";
import { DownloadPayrollWorkbookQueryParams, DownloadSocialInsuranceReportQueryParams } from "@workspace/api-zod";
import { buildInsuranceWorkbook, InsuranceReportValidationError } from "../lib/social-insurance-report.js";
import { buildPayrollWorkbook, PayrollWorkbookError } from "../lib/payroll-workbook.js";
import { holidaysBetween } from "../lib/public-holidays.js";
import { readPayrollRegister } from "../lib/payroll-register.js";
import { readPayrollAdvanceRegister } from "../lib/payroll-advance-register.js";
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
  ListInventoryIssuesResponse,
  UpdateInventoryIssueBody,
  UpdateInventoryIssueParams,
  UpdateInventoryIssueResponse,
  DeleteInventoryIssueParams,
  CreateFixedAssetBody,
  CreateFixedAssetResponse,
  UpdateFixedAssetBody,
  UpdateFixedAssetParams,
  UpdateFixedAssetResponse,
  DeleteFixedAssetParams,
  ListFixedAssetsResponse,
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
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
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
  payrollMonthClosuresTable,
  journalEntriesTable,
  journalLinesTable,
  inventoryPurchasesTable,
  inventorySuppliersTable,
  inventoryPurchaseItemsTable,
  inventoryItemsTable,
  inventoryIssuesTable,
  inventoryIssueConsumptionsTable,
  fixedAssetsTable,
  operatingExpensesTable,
  deletionRequestsTable,
  shiftTemplatesTable,
  chartOfAccountsTable,
  receivablesTable,
  payrollScheduleSettingsTable,
} from "@workspace/db";
import { getStaffRole, getStaffSession, type StaffRole } from "../lib/hr-session.js";
import { hasEditAccess } from "../lib/staff-menu-access.js";
import { planPayrollAdvancePayment } from "../lib/payroll-advance-payment.js";
import { advancePaidAmount, advancePayments } from "../lib/payroll-advance-installments.js";
import { DeletePayrollAdvanceInstallmentParams } from "@workspace/api-zod";
import { postJournalEntry, voidJournalEntry } from "../lib/journal-posting.js";
import { planShiftPlanCopy } from "../lib/shift-plan-copy.js";
import { reconcileOperatingExpenses } from "../lib/operating-expense-sync.js";
import {
  cashAccountForCategory,
  isCanonicalCashCategory,
  shouldMirrorCashAsOperatingExpense,
} from "../lib/cash-account.js";
import * as shared from "../lib/route-shared.js";
import type { SalaryHistoryRow, PayrollCalculationData, Tx } from "../lib/route-shared.js";
import { RebuildPayrollBalancesQueryParams, RebuildPayrollBalancesResponse } from "@workspace/api-zod";
import { rebuildPayrollBalances } from "../lib/payroll-balance-store.js";
import { readSavedPayroll, pullPayrollAttendance } from "../lib/payroll-attendance-snapshot.js";
import { RefreshEmployeePayrollParams, RefreshEmployeePayrollResponse, GetPayrollOpeningBalancesQueryParams,
  GetPayrollOpeningBalancesResponse, ConfirmPayrollOpeningBalancesBody } from "@workspace/api-zod";
import { payrollOpeningDraft, confirmPayrollOpening } from "../lib/payroll-opening.js";
import { refreshEmployeePayroll } from "../lib/payroll-employee-refresh.js";
import { closePayrollMonth, reopenPayrollMonth } from "../lib/payroll-month-close.js";
import { ClosePayrollMonthParams, ReopenPayrollMonthParams } from "@workspace/api-zod";
import { PullPayrollAttendanceBody, PullPayrollAttendanceResponse } from "@workspace/api-zod";

const router: IRouter = Router();
const { dispatchApprovedDeletion, isCashDateClosed, operatingExpenseResponse, operatingExpenseAccountName, inventoryMaterialLabel, defaultChartOfAccounts, operatingExpenseAccountCodes, inventoryPurchaseAccountCodes, reservedAccountTypes, chartOfAccountResponse, ensureDefaultChartOfAccounts, inventoryPurchaseAccount, lockedExpenseAccount, fallbackExpenseAccount, today, currentMonth, money, InventoryBankPaymentConflictError, OperatingExpenseBankPaymentConflictError, calendarDateOffset, descriptionTokens, inventoryBankSuggestionScore, deletionTargetPatterns, roleCanRequestDeletion, deletionRequestResponse, monthlyIncomeTaxRelief, hoursBetween, previousMonth, nextMonth, daysInMonth, isValidCalendarDate, calendarDateText, weekdayCount, monthWeekdays, defaultPayrollSchedule, getPayrollSchedule, scheduleDate, payrollPeriod, selectPayrollScheduleVersion, scheduleVersionAffectsMonth, shiftDailyRate, weekdayDatesBetween, salaryAt, getPayrollSummary, getPayrollAdvanceSummary, calculatePayrollAdvanceLine, InventoryInsufficientStockError, planInventoryFifoConsumption, applyInventoryFifoConsumption, reverseInventoryFifoConsumption, inventoryPurchaseResponse } = shared;

async function lockCashDate(tx: any, date: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cash-date:${date}`}))`);
}

async function replacePayrollCashJournal(tx: any, cash: any, next: { amount: number; date: string; description: string }) {
  if (!cash.journalEntryId) return null;
  const [entry, cashAccount, lines] = await Promise.all([
    tx.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, cash.journalEntryId)).then((rows: any[]) => rows[0]),
    tx.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.code, "1000")).then((rows: any[]) => rows[0]),
    tx.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, cash.journalEntryId)),
  ]);
  if (!entry || !cashAccount) {
    throw Object.assign(new Error("Цалингийн кассын журналын дансны мэдээлэл дутуу байна"), { status: 409 });
  }
  const counterLines = lines.filter((line: any) => line.accountId !== cashAccount.id);
  if (counterLines.length !== 1) {
    throw Object.assign(new Error("Цалингийн кассын журналын эсрэг дансыг тодорхойлох боломжгүй"), { status: 409 });
  }
  await voidJournalEntry(tx, { journalEntryId: cash.journalEntryId, voidedBy: null });
  const posting = await postJournalEntry(tx, {
    date: next.date,
    description: next.description,
    sourceType: "cash",
    sourceId: cash.id,
    createdBy: entry.createdBy,
    lines: [
      { accountId: counterLines[0].accountId, debit: next.amount, credit: 0 },
      { accountId: cashAccount.id, debit: 0, credit: next.amount },
    ],
  });
  if (posting.status !== "posted") {
    throw Object.assign(new Error("Цалингийн кассын журнал тэнцээгүй байна"), { status: 409 });
  }
  return posting.journalEntryId;
}



router.get("/payroll-schedule", async (_req, res, next) => {
  try {
    const schedule = await getPayrollSchedule();
    res.json(GetPayrollScheduleResponse.parse(schedule));
  } catch (error) {
    next(error);
  }
});

router.put("/payroll-schedule", async (req, res, next) => {
  try {
    const input = UpdatePayrollScheduleBody.parse(req.body);
    const effectiveFromMonth = currentMonth();
    const spansPreviousMonth = input.periodStartDay > input.periodEndDay;
    if (!spansPreviousMonth
      && (input.advanceCutoffDay < input.periodStartDay || input.advanceCutoffDay > input.periodEndDay)) {
      res.status(400).json({ error: "Урьдчилгааны таслах өдөр цалингийн хугацааны дотор байх ёстой" });
      return;
    }
    if (spansPreviousMonth && input.advanceCutoffDay > input.periodEndDay && input.advanceCutoffDay < input.periodStartDay) {
      res.status(400).json({ error: "Урьдчилгааны таслах өдөр цалингийн хугацааны дотор байх ёстой" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const [nextVersion] = await tx.select({
        effectiveFromMonth: payrollScheduleSettingsTable.effectiveFromMonth,
      }).from(payrollScheduleSettingsTable)
        .where(gt(payrollScheduleSettingsTable.effectiveFromMonth, effectiveFromMonth))
        .orderBy(asc(payrollScheduleSettingsTable.effectiveFromMonth))
        .limit(1);
      const [approvedMonths, paidMonths] = await Promise.all([
        tx.select({ month: payrollAdvanceApprovalsTable.month })
          .from(payrollAdvanceApprovalsTable)
          .where(gte(payrollAdvanceApprovalsTable.month, effectiveFromMonth)),
        tx.select({ month: payrollAdjustmentsTable.month })
          .from(payrollAdjustmentsTable).where(and(
          gte(payrollAdjustmentsTable.month, effectiveFromMonth),
          sql`(${payrollAdjustmentsTable.paidAmount} > 0 OR ${payrollAdjustmentsTable.secondPaidAmount} > 0 OR jsonb_array_length(${payrollAdjustmentsTable.additionalPayments}) > 0)`,
        )),
      ]);
      const protectedMonth = [...approvedMonths, ...paidMonths].find((row) =>
        scheduleVersionAffectsMonth(
          row.month,
          effectiveFromMonth,
          nextVersion?.effectiveFromMonth,
        )
      );
      if (protectedMonth) return { protectedMonth: protectedMonth.month, saved: null };
      const [saved] = await tx.insert(payrollScheduleSettingsTable)
        .values({ ...input, effectiveFromMonth })
        .onConflictDoUpdate({
          target: payrollScheduleSettingsTable.effectiveFromMonth,
          set: { ...input, updatedAt: new Date() },
        }).returning();
      return { protectedMonth: null, saved };
    });
    if (result.protectedMonth) {
      res.status(409).json({ error: `${result.protectedMonth} сарын цалин батлагдсан эсвэл олгогдсон тул энэ үечлэлийн тохиргоог өөрчлөх боломжгүй` });
      return;
    }
    res.json(UpdatePayrollScheduleResponse.parse(result.saved));
  } catch (error) {
    next(error);
  }
});

router.get("/payroll/export", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (!session || !["admin", "accountant"].includes(session.role)) {
      res.status(403).json({ error: "Цалингийн хүснэгтийг зөвхөн админ, нягтлан татна." });
      return;
    }
    const { month } = DownloadPayrollWorkbookQueryParams.parse(req.query);
    const summary = await readPayrollRegister(month);
    const [employees, history] = await Promise.all([
      db.select().from(employeesTable),
      db.select().from(employeeSalaryHistoryTable),
    ]);
    const holidays = await holidaysBetween(summary.periodStart, summary.periodEnd);
    const workbook = await buildPayrollWorkbook(summary, employees, history, holidays);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="Payroll-${month}.xlsx"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(workbook);
  } catch (error) {
    if (error instanceof PayrollWorkbookError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    next(error);
  }
});

router.get("/payroll/social-insurance-report", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (!session || !["admin", "accountant"].includes(session.role)) {
      res.status(403).json({ error: "НДШ тайланг зөвхөн админ, нягтлан татна." });
      return;
    }
    const { month } = DownloadSocialInsuranceReportQueryParams.parse(req.query);
    const summary = await readSavedPayroll(month);
    const employees = await db.select().from(employeesTable);
    const workbook = await buildInsuranceWorkbook(summary.lines, employees);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="NDSH-${month}.xlsx"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(workbook);
  } catch (error) {
    if (error instanceof InsuranceReportValidationError) {
      res.status(422).json({ error: error.message });
      return;
    }
    next(error);
  }
});

router.get("/payroll", async (req, res, next) => {
  try {
    const { month } = GetPayrollQueryParams.parse(req.query);
    res.json(GetPayrollResponse.parse(await readPayrollRegister(month ?? currentMonth())));
  } catch (error) {
    next(error);
  }
});

router.post("/payroll/:month/close", async (req, res, next): Promise<void> => {
  try {
    const session = await getStaffSession(req);
    if (!session || session.role !== "admin") {
      res.status(403).json({ error: "Зөвхөн админ сар хаана." }); return;
    }
    const { month } = ClosePayrollMonthParams.parse(req.params);
    res.json(await closePayrollMonth(month, session.id));
  } catch (error) { next(error); }
});

router.post("/payroll/:month/reopen", async (req, res, next): Promise<void> => {
  try {
    const session = await getStaffSession(req);
    if (!session || session.role !== "admin") {
      res.status(403).json({ error: "Зөвхөн админ хаасан сарыг дахин нээнэ." }); return;
    }
    const { month } = ReopenPayrollMonthParams.parse(req.params);
    res.json(await reopenPayrollMonth(month));
  } catch (error) { next(error); }
});

router.post("/payroll/pull-attendance", async (req, res, next): Promise<void> => {
  try {
    const session = await getStaffSession(req);
    if (!hasEditAccess(session, "/payroll", ["admin", "accountant", "hr"], "final")) {
      res.status(403).json({ error: "Цаг татах эрхгүй." });
      return;
    }
    const { month } = PullPayrollAttendanceBody.parse(req.body);
    if (month.startsWith("0000")) {
      res.status(400).json({ error: "Бодит сар сонгоно уу." });
      return;
    }
    const pulled = await pullPayrollAttendance(month);
    res.json(PullPayrollAttendanceResponse.parse({
      ...pulled,
      payroll: await readPayrollRegister(month),
    }));
  } catch (error) { next(error); }
});

router.get("/payroll/opening-balances", async (req, res, next): Promise<void> => {
  try {
    const session = await getStaffSession(req);
    if (!session || !["admin", "accountant"].includes(session.role)) {
      res.status(403).json({ error: "Эхний үлдэгдэл харах эрхгүй." }); return;
    }
    const { month } = GetPayrollOpeningBalancesQueryParams.parse(req.query);
    res.json(GetPayrollOpeningBalancesResponse.parse(await payrollOpeningDraft(month)));
  } catch (error) { next(error); }
});

router.post("/payroll/opening-balances", async (req, res, next): Promise<void> => {
  try {
    const session = await getStaffSession(req);
    if (!session || session.role !== "admin") {
      res.status(403).json({ error: "Зөвхөн админ эхний үлдэгдэл батална." }); return;
    }
    const input = ConfirmPayrollOpeningBalancesBody.parse(req.body);
    res.json(GetPayrollOpeningBalancesResponse.parse(await confirmPayrollOpening(input, session.id)));
  } catch (error) { next(error); }
});

router.post("/payroll/:month/employees/:employeeId/refresh", async (req, res, next): Promise<void> => {
  try {
    const session = await getStaffSession(req);
    if (!hasEditAccess(session, "/payroll", ["admin", "accountant", "hr"], "final")) {
      res.status(403).json({ error: "Цалингийн бодолт шинэчлэх эрхгүй." }); return;
    }
    const { month, employeeId } = RefreshEmployeePayrollParams.parse(req.params);
    res.json(RefreshEmployeePayrollResponse.parse(await refreshEmployeePayroll(month, employeeId)));
  } catch (error) { next(error); }
});

router.post("/payroll/balances/recalculate", async (req, res, next): Promise<void> => {
  try {
    const { month } = RebuildPayrollBalancesQueryParams.parse(req.query);
    if (month.startsWith("0000")) {
      res.status(400).json({ error: "Бодит сар сонгоно уу." });
      return;
    }
    res.json(RebuildPayrollBalancesResponse.parse(await rebuildPayrollBalances(previousMonth(month))));
  } catch (error) {
    next(error);
  }
});

router.put("/payroll-adjustments", async (req, res, next) => {
  try {
    const input = UpsertPayrollAdjustmentBody.parse(req.body);
    if (input.paidAmount > 0 && (!input.paymentDate || !isValidCalendarDate(input.paymentDate))) {
      res.status(400).json({ error: "Цалин олгосон огноог зөв оруулна уу" });
      return;
    }
    if (input.secondPaidAmount > 0 && (!input.secondPaymentDate || !isValidCalendarDate(input.secondPaymentDate))) {
      res.status(400).json({ error: "Хоёр дахь цалин олгосон огноог зөв оруулна уу" });
      return;
    }
    const extraPayments = input.additionalPayments;
    if (extraPayments && (
      new Set(extraPayments.map(payment => payment.sequence)).size !== extraPayments.length
      || extraPayments.some(payment => !isValidCalendarDate(payment.date)
        || Math.abs(Math.round(payment.amount * 100) - payment.amount * 100) > 0.0001)
    )) {
      res.status(400).json({ error: "Нэмэлт олголтын дугаар давхардахгүй, огноо зөв, дүн хоёр орны нарийвчлалтай байна" });
      return;
    }
    const [employee] = await db.select().from(employeesTable).where(eq(employeesTable.id, input.employeeId));
    if (!employee) {
      res.status(404).json({ error: "Ажилтан олдсонгүй" });
      return;
    }
    const sourceType = "payroll";
    const adjustment = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const [existingAdjustment] = await tx.select().from(payrollAdjustmentsTable).where(and(
        eq(payrollAdjustmentsTable.employeeId, input.employeeId),
        eq(payrollAdjustmentsTable.month, input.month),
      )).for("update");
      let selectedReceivableId = input.receivableId ?? null;
      const automaticSettlement = input.settleReceivables === true && input.manualDeduction > 0;
      if (automaticSettlement) selectedReceivableId = existingAdjustment?.receivableId ?? null;
      // Old callers omitting the new field must not erase saved payments.
      const additionalPayments = extraPayments ?? existingAdjustment?.additionalPayments ?? [];
      const oldPayments = payrollPayments(existingAdjustment);
      const nextPayments = payrollPayments({ ...input, additionalPayments });
      const protectedDates = new Set([...oldPayments, ...nextPayments]
        .filter(payment => payment.amount > 0 && payment.date)
        .map(payment => payment.date!));
      for (const date of [...protectedDates].sort()) {
        await lockCashDate(tx, date);
        const [closure] = await tx.select({ id: cashClosuresTable.id })
          .from(cashClosuresTable)
          .where(eq(cashClosuresTable.date, date));
        if (closure) {
          throw Object.assign(new Error(`${date} өдрийн касс өндөрлөсөн тул цалингийн гүйлгээг засах боломжгүй`), { status: 409 });
        }
      }
      const paymentInputs = [...new Set([...oldPayments, ...nextPayments].map(payment => payment.sequence))]
        .map(sequence => ({
          ...(nextPayments.find(payment => payment.sequence === sequence) ?? { sequence, amount: 0, date: null }),
          key: payrollPaymentSourceKey(input.month, input.employeeId, sequence),
        }));
      const existingCashRows = await tx.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, sourceType),
        inArray(cashTransactionsTable.sourceKey, paymentInputs.map(payment => payment.key)),
      )).for("update");
      const cashBySourceKey = new Map(existingCashRows.map((cash) => [cash.sourceKey, cash]));
      for (const payment of paymentInputs) {
        const existingCash = cashBySourceKey.get(payment.key);
        const paymentChanged = !existingCash
          || Number(existingCash.amount) !== payment.amount
          || String(existingCash.date) !== payment.date;
        // An unchanged, already-recorded payment is not a new bank duplicate.
        // Another employee can legitimately have the same payment date and amount.
        if (paymentChanged && payment.amount > 0 && payment.date) {
          const [bankCash] = await tx.select({ id: cashTransactionsTable.id })
            .from(cashTransactionsTable)
            .where(and(
              eq(cashTransactionsTable.type, "expense"),
              eq(cashTransactionsTable.category, "Цалин"),
              eq(cashTransactionsTable.amount, payment.amount),
              eq(cashTransactionsTable.date, payment.date),
              eq(cashTransactionsTable.sourceType, "bank_transaction"),
              isNotNull(cashTransactionsTable.bankTransactionId),
            ))
            .limit(1);
          if (bankCash) {
            throw Object.assign(new Error("Ижил огноо, дүнтэй банкны цалингийн гүйлгээ байна. Банкны мөрийг устгаад цалинг хадгалсны дараа кассын мөртэй холбоно уу"), { status: 409 });
          }
        }
        if (existingCash
          && (existingCash.bankTransactionId !== null || existingCash.bankVerifiedAt !== null)
          && (Number(existingCash.amount) !== payment.amount || String(existingCash.date) !== payment.date)) {
          throw Object.assign(new Error("Банкны хуулгаар баталгаажсан цалингийн гүйлгээний дүн, огноог өөрчлөх боломжгүй"), { status: 409 });
        }
      }
      const [oldSettlement] = existingAdjustment?.journalEntryId
        ? await tx.select({ date: journalEntriesTable.date }).from(journalEntriesTable)
          .where(eq(journalEntriesTable.id, existingAdjustment.journalEntryId)) : [];
      const settlementDate = nextPayments.find(payment => payment.amount > 0)?.date
        ?? (automaticSettlement ? oldSettlement?.date ?? today() : null);
      const postingChanged = (!automaticSettlement && existingAdjustment?.receivableId !== selectedReceivableId)
        || Number(existingAdjustment?.manualDeduction ?? 0) !== input.manualDeduction
        || (oldSettlement?.date ?? oldPayments.find(payment => payment.amount > 0)?.date ?? null) !== settlementDate;
      let journalEntryId = existingAdjustment?.journalEntryId ?? null;

      if ((postingChanged && journalEntryId) || ((!journalEntryId) && (automaticSettlement || selectedReceivableId !== null))) {
        for (const date of [...new Set([oldSettlement?.date, settlementDate].filter((d): d is string => Boolean(d)))].sort()) {
          await lockCashDate(tx, date);
          if ((await tx.select().from(cashClosuresTable).where(eq(cashClosuresTable.date, date))).length) {
            throw Object.assign(new Error("Касс өндөрлөсөн өдрийн авлагын суутгалыг өөрчлөх боломжгүй"), { status: 409 });
          }
        }
      }
      if (journalEntryId && postingChanged) {
        await voidJournalEntry(tx, { journalEntryId, voidedBy: null });
        journalEntryId = null;
      }

      if (automaticSettlement || selectedReceivableId !== null) {
        const settlement = await settlePayrollReceivables(tx, {
          employeeId: input.employeeId, employeeName: employee.name, month: input.month,
          amount: input.manualDeduction, receivableId: automaticSettlement ? undefined : selectedReceivableId!,
          date: settlementDate,
          adjustmentId: existingAdjustment?.id ?? null, journalEntryId,
        });
        journalEntryId = settlement.journalEntryId;
        // The anchor preserves compatibility with old saved payrolls. The journal
        // owns the complete list of allocations, including fully settled debts.
        selectedReceivableId = selectedReceivableId && !postingChanged && journalEntryId
          ? selectedReceivableId : settlement.receivableId;
      } else if (journalEntryId) {
        await voidJournalEntry(tx, { journalEntryId, voidedBy: null });
        journalEntryId = null;
      }

      const [savedAdjustment] = await tx
        .insert(payrollAdjustmentsTable)
        .values({
          employeeId: input.employeeId, month: input.month, manualDeduction: input.manualDeduction,
          paidAmount: input.paidAmount, paymentDate: input.paymentDate,
          secondPaidAmount: input.secondPaidAmount, secondPaymentDate: input.secondPaymentDate,
          additionalPayments, receivableId: selectedReceivableId, journalEntryId,
        })
        .onConflictDoUpdate({
          target: [payrollAdjustmentsTable.employeeId, payrollAdjustmentsTable.month],
          set: {
            manualDeduction: input.manualDeduction,
            receivableId: selectedReceivableId,
            paidAmount: input.paidAmount,
            paymentDate: input.paidAmount > 0 ? input.paymentDate : null,
            secondPaidAmount: input.secondPaidAmount,
            secondPaymentDate: input.secondPaidAmount > 0 ? input.secondPaymentDate : null,
            additionalPayments,
            journalEntryId,
            updatedAt: new Date(),
          },
        })
        .returning();

      const account = await cashAccountForCategory(tx, "Цалин");
      const cashPayments = paymentInputs.map(payment => ({
        ...payment,
        description: `${employee.name} · ${input.month} сарын цалин${payment.sequence === 1 ? "" : ` · ${payment.sequence}-р олголт`}`,
      }));
      for (const payment of cashPayments) {
        const existingCash = cashBySourceKey.get(payment.key);
        if (payment.amount > 0 && payment.date) {
          let journalEntryId = existingCash?.journalEntryId ?? null;
          const journalChanged = existingCash
            && existingCash.bankTransactionId === null
            && existingCash.bankVerifiedAt === null
            && journalEntryId
            && (Number(existingCash.amount) !== payment.amount
              || String(existingCash.date) !== payment.date
              || existingCash.description !== payment.description);
          if (journalChanged) {
            journalEntryId = await replacePayrollCashJournal(tx, existingCash, {
              amount: payment.amount,
              date: payment.date,
              description: payment.description,
            });
          }
          await tx.insert(cashTransactionsTable).values({
            type: "expense",
            category: "Цалин",
            accountId: account?.id ?? null,
            description: payment.description,
            amount: payment.amount,
            date: payment.date,
            sourceType,
            sourceKey: payment.key,
            journalEntryId,
          }).onConflictDoUpdate({
            target: [cashTransactionsTable.sourceType, cashTransactionsTable.sourceKey],
            set: {
              accountId: account?.id ?? null,
              amount: payment.amount,
              date: payment.date,
              description: payment.description,
              journalEntryId,
            },
          });
        } else {
          if (existingCash?.journalEntryId) {
            await voidJournalEntry(tx, { journalEntryId: existingCash.journalEntryId, voidedBy: null });
          }
          await tx.delete(cashTransactionsTable).where(and(
            eq(cashTransactionsTable.sourceType, sourceType),
            eq(cashTransactionsTable.sourceKey, payment.key),
          ));
        }
      }

      return savedAdjustment;
    });
    res.json({
      employeeId: adjustment.employeeId,
      month: adjustment.month,
      taxRelief: Number(adjustment.taxRelief),
      manualDeduction: Number(adjustment.manualDeduction),
      receivableId: adjustment.receivableId,
      paidAmount: Number(adjustment.paidAmount),
      paymentDate: adjustment.paymentDate,
      secondPaidAmount: Number(adjustment.secondPaidAmount),
      secondPaymentDate: adjustment.secondPaymentDate,
      additionalPayments: adjustment.additionalPayments,
    });
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) {
      res.status(Number(error.status)).json({ error: error instanceof Error ? error.message : "Цалингийн тохируулга хадгалж чадсангүй" });
      return;
    }
    next(error);
  }
});

router.delete("/payroll-adjustments/:month/:employeeId/transactions/:sequence", async (req, res, next) => {
  try {
    const { month, employeeId, sequence } = DeletePayrollAdjustmentTransactionParams.parse({
      ...req.params,
      sequence: Number(req.params.sequence),
    });
    const sourceKey = payrollPaymentSourceKey(month, employeeId, sequence);
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const [adjustment] = await tx
        .select()
        .from(payrollAdjustmentsTable)
        .where(and(
          eq(payrollAdjustmentsTable.employeeId, employeeId),
          eq(payrollAdjustmentsTable.month, month),
        ))
        .for("update");
      if (!adjustment) return "missing_adjustment" as const;
      const payments = payrollPayments(adjustment);
      const selectedPayment = payments.find(payment => payment.sequence === sequence);
      const paymentDate = selectedPayment?.date;
      const paidAmount = selectedPayment?.amount ?? 0;
      if (paidAmount <= 0) return "missing_transaction" as const;
      if (paymentDate) {
        await lockCashDate(tx, paymentDate);
        const [closure] = await tx.select({ id: cashClosuresTable.id })
          .from(cashClosuresTable)
          .where(eq(cashClosuresTable.date, paymentDate));
        if (closure) return "cash_closed" as const;
      }
      const [cash] = await tx.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "payroll"),
        eq(cashTransactionsTable.sourceKey, sourceKey),
      )).for("update");
      if (cash && (cash.bankTransactionId !== null || cash.bankVerifiedAt !== null)) {
        return "bank_linked" as const;
      }
      if (cash?.journalEntryId) {
        await voidJournalEntry(tx, { journalEntryId: cash.journalEntryId, voidedBy: null });
      }
      const remainingPaidAmount = payments.filter(payment => payment.sequence !== sequence)
        .reduce((total, payment) => total + payment.amount, 0);
      if (adjustment.journalEntryId) {
        if (remainingPaidAmount <= 0) {
          await voidJournalEntry(tx, { journalEntryId: adjustment.journalEntryId, voidedBy: null });
        }
      }
      await tx
        .update(payrollAdjustmentsTable)
        .set({
          ...(sequence === 1 ? { paidAmount: 0, paymentDate: null }
            : sequence === 2 ? { secondPaidAmount: 0, secondPaymentDate: null }
              : { additionalPayments: adjustment.additionalPayments.filter(payment => payment.sequence !== sequence) }),
          journalEntryId: remainingPaidAmount > 0 ? adjustment.journalEntryId : null,
          updatedAt: new Date(),
        })
        .where(eq(payrollAdjustmentsTable.id, adjustment.id));
      await tx.delete(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "payroll"),
        eq(cashTransactionsTable.sourceKey, sourceKey),
      ));
      return "deleted" as const;
    });
    if (result === "missing_adjustment") {
      res.status(404).json({ error: "Цалингийн тохируулга олдсонгүй" });
      return;
    }
    if (result === "missing_transaction") {
      res.status(404).json({ error: `${sequence}-р гүйлгээ олдсонгүй` });
      return;
    }
    if (result === "cash_closed") {
      res.status(409).json({ error: "Касс өндөрлөсөн өдрийн цалингийн гүйлгээг устгах боломжгүй" });
      return;
    }
    if (result === "bank_linked") {
      res.status(409).json({ error: "Банкны хуулгаар баталгаажсан цалингийн гүйлгээг эхлээд журналаас буцаана уу" });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

router.get("/payroll-advance", async (req, res, next) => {
  try {
    const { month } = GetPayrollAdvanceQueryParams.parse(req.query);
    res.json(GetPayrollAdvanceResponse.parse(await readPayrollAdvanceRegister(month ?? currentMonth())));
  } catch (error) {
    next(error);
  }
});

router.post("/payroll-advance/approve", async (req, res, next) => {
  try {
    const { month, approvalDate, lines } = ApprovePayrollAdvanceBody.parse(req.body);
    if (!isValidCalendarDate(approvalDate)) {
      res.status(400).json({ error: "Урьдчилгаа цалин батлах огноог зөв оруулна уу" });
      return;
    }
    const overrideEmployeeIds = new Set<number>();
    for (const line of lines) {
      if (overrideEmployeeIds.has(line.employeeId)) {
        res.status(400).json({ error: "Нэг ажилтны урьдчилгааны дүн давхар орсон байна" });
        return;
      }
      overrideEmployeeIds.add(line.employeeId);
    }
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const existing = await readPayrollAdvanceRegister(month, tx);
      if (!existing.approved) {
        const currentLines = existing.lines as Array<Record<string, unknown> & {
          employeeId: number;
          advanceAmount: number;
        }>;
        const employeeIds = new Set(currentLines.map((line) => line.employeeId));
        const unknownEmployeeId = lines.find((line) => !employeeIds.has(line.employeeId))?.employeeId;
        if (unknownEmployeeId !== undefined) {
          throw Object.assign(new Error(`Урьдчилгааны жагсаалтад байхгүй ажилтан #${unknownEmployeeId}`), { status: 409 });
        }
        const overrides = new Map(lines.map((line) => [line.employeeId, money(line.advanceAmount)]));
        const approvedLines = currentLines.map((line) => ({
          ...line,
          advanceAmount: overrides.get(line.employeeId) ?? line.advanceAmount,
        }));
        await tx.insert(payrollAdvanceApprovalsTable).values({
          month,
          lines: approvedLines,
          totalAmount: money(approvedLines.reduce((total, line) => total + line.advanceAmount, 0)),
          approvalDate,
        }).onConflictDoNothing();
      }
    });
    res.json(GetPayrollAdvanceResponse.parse(await readPayrollAdvanceRegister(month)));
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 409) {
      res.status(409).json({ error: error.message });
      return;
    }
    next(error);
  }
});

router.delete("/payroll-advance/approval", async (req, res, next) => {
  try {
    if (await getStaffRole(req) !== "admin") {
      res.status(403).json({ error: "Урьдчилгаа цалингийн батлалтыг зөвхөн ерөнхий админ буцаана" });
      return;
    }
    const { month } = RevertPayrollAdvanceApprovalQueryParams.parse(req.query);
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const [approval] = await tx.select().from(payrollAdvanceApprovalsTable)
        .where(eq(payrollAdvanceApprovalsTable.month, month)).for("update");
      if (!approval) return { status: 404, error: "Батлагдсан урьдчилгаа цалин олдсонгүй" } as const;
      const lines = GetPayrollAdvanceResponse.shape.lines.parse(approval.lines);
      if (lines.some((line) => advanceSettledAmount(line) > 0)) return { status: 409, error: "Эхлээд урьдчилгааны олголт болон авлагын суутгалыг буцаана уу" } as const;
      // Validate the saved draft before deletion so failure cannot leave a half-completed reversal.
      const draft = await getPayrollAdvanceSummary(month, tx, { savedOnly: true, ignoreApproval: true });
      await tx.delete(payrollAdvanceApprovalsTable).where(eq(payrollAdvanceApprovalsTable.id, approval.id));
      return { status: 200, draft } as const;
    });
    if (result.status !== 200) { res.status(result.status).json({ error: result.error }); return; }
    res.json(GetPayrollAdvanceResponse.parse(result.draft));
  } catch (error) {
    next(error);
  }
});

router.delete("/payroll-advance/:month/:employeeId/transactions/:sequence", async (req, res, next) => {
  try {
    const { month, employeeId, sequence } = DeletePayrollAdvanceInstallmentParams.parse(req.params);
    await db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const [closure] = await tx.select().from(payrollMonthClosuresTable).where(eq(payrollMonthClosuresTable.month, month));
      if (closure) throw Object.assign(new Error("Цалингийн сар хаалттай"), { status: 409 });
      const [approval] = await tx.select().from(payrollAdvanceApprovalsTable).where(eq(payrollAdvanceApprovalsTable.month, month)).for("update");
      if (!approval) throw Object.assign(new Error("Батлагдсан урьдчилгаа олдсонгүй"), { status: 404 });
      const lines = GetPayrollAdvanceResponse.shape.lines.parse(approval.lines);
      const line = lines.find(row => row.employeeId === employeeId);
      if (!line) throw Object.assign(new Error("Ажилтан олдсонгүй"), { status: 404 });
      const payments = advancePayments(line);
      const payment = payments.find(row => row.sequence === sequence);
      if (!payment) throw Object.assign(new Error("Олголт олдсонгүй"), { status: 404 });
      await lockCashDate(tx, payment.date);
      const [cashClosure] = await tx.select().from(cashClosuresTable).where(eq(cashClosuresTable.date, payment.date));
      if (cashClosure) throw Object.assign(new Error("Касс өндөрлөсөн өдрийн олголтыг буцаах боломжгүй"), { status: 409 });
      const [cash] = await tx.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "payroll_advance"),
        eq(cashTransactionsTable.sourceKey, `${month}:${employeeId}${sequence === 1 ? "" : `:${sequence}`}`),
      )).for("update");
      if (cash?.bankTransactionId || cash?.bankVerifiedAt) throw Object.assign(new Error("Банкны холбоосыг эхлээд журналаас буцаана уу"), { status: 409 });
      if (cash?.journalEntryId) await voidJournalEntry(tx, { journalEntryId: cash.journalEntryId, voidedBy: null });
      if (cash) await tx.delete(cashTransactionsTable).where(eq(cashTransactionsTable.id, cash.id));
      const remaining = payments.filter(row => row.sequence !== sequence);
      const updated = { ...line, payments: remaining, paid: advancePaidAmount({ payments: remaining }) >= advanceNetAmount(line),
        paymentDate: remaining[0]?.date ?? null,
        nextPaymentSequence: Math.max(line.nextPaymentSequence ?? 1, ...payments.map(p => p.sequence + 1)) };
      await tx.update(payrollAdvanceApprovalsTable).set({ lines: lines.map(row => row.employeeId === employeeId ? updated : row) })
        .where(eq(payrollAdvanceApprovalsTable.id, approval.id));
    });
    res.json(GetPayrollAdvanceResponse.parse(await getPayrollAdvanceSummary(month, db, { savedOnly: true })));
  } catch (error) {
    if (error instanceof Error && "status" in error && typeof error.status === "number") {
      res.status(error.status).json({ error: error.message });
    } else next(error);
  }
});

router.put("/payroll-advance/receivable", async (req, res, next) => {
  try {
    const input = UpdatePayrollAdvanceReceivableBody.parse(req.body);
    await updateAdvanceReceivable(input);
    res.json(GetPayrollAdvanceResponse.parse(await getPayrollAdvanceSummary(input.month, db, { savedOnly: true })));
  } catch (error) {
    if (error instanceof Error && "status" in error && typeof error.status === "number") {
      res.status(error.status).json({ error: error.message });
    } else next(error);
  }
});

router.put("/payroll-advance/payment", async (req, res, next) => {
  try {
    const input = UpdatePayrollAdvancePaymentBody.parse(req.body);
    if (input.paid && (!input.paymentDate || !isValidCalendarDate(input.paymentDate))) {
      res.status(400).json({ error: "Урьдчилгаа олгосон огноог зөв оруулна уу" });
      return;
    }
    const [employee] = await db.select().from(employeesTable).where(eq(employeesTable.id, input.employeeId));
    if (!employee) {
      res.status(404).json({ error: "Ажилтан олдсонгүй" });
      return;
    }
    const paymentResult = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const [approval] = await tx
        .select()
        .from(payrollAdvanceApprovalsTable)
        .where(eq(payrollAdvanceApprovalsTable.month, input.month))
        .for("update");
      if (!approval) return "approval_not_found" as const;

      const sourceLines = Array.isArray(approval.lines)
        ? approval.lines as Array<Record<string, unknown>>
        : [];
      if (!sourceLines.some((line) => Number(line.employeeId) === input.employeeId)) {
        return "line_not_found" as const;
      }
      const previousLine = sourceLines.find((line) => Number(line.employeeId) === input.employeeId);
      if (!Array.isArray(previousLine?.payments) && !previousLine?.paymentDate && Number(previousLine?.paidAmount ?? 0) > 0) {
        throw Object.assign(new Error("Өмнөх урьдчилгаа олголтын огноо дутуу байна. Түүхэн олголтыг шалгалгүйгээр дарж өөрчлөхгүй."), { status: 409 });
      }
      if (Number(previousLine?.receivableDeduction ?? 0) > 0 && advanceNetAmount(previousLine!) === 0) {
        throw Object.assign(new Error("Урьдчилгаа авлагын суутгалаар бүрэн хаагдсан. Эхлээд суутгалыг засна уу."), { status: 409 });
      }
      if (input.advanceAmount < Number(previousLine?.receivableDeduction ?? 0)) {
        throw Object.assign(new Error("Урьдчилгааны дүн суутгасан авлагаас бага байж болохгүй"), { status: 400 });
      }
      if (Array.isArray(previousLine?.payments)) {
        throw Object.assign(new Error("Хэсэгчилсэн урьдчилгааг нэг төлөлтөөр дарж засах эсвэл буцаах боломжгүй. Банкны холбоос болон олголт тус бүрийг шалгана уу."), { status: 409 });
      }
      const protectedDates = new Set([
        previousLine?.paid === true && typeof previousLine.paymentDate === "string" ? previousLine.paymentDate : null,
        input.paid ? input.paymentDate : null,
      ].filter((date): date is string => typeof date === "string"));
      for (const date of protectedDates) {
        await lockCashDate(tx, date);
        const [closure] = await tx
          .select({ id: cashClosuresTable.id })
          .from(cashClosuresTable)
          .where(eq(cashClosuresTable.date, date));
        if (closure) return "cash_closed" as const;
      }
      const paymentInput = input.paid ? input : { ...input, advanceAmount: Number(previousLine!.advanceAmount) };
      const { lines, totalAmount, cashTransaction } = planPayrollAdvancePayment(sourceLines, paymentInput);

      await tx
        .update(payrollAdvanceApprovalsTable)
        .set({ lines, totalAmount })
        .where(eq(payrollAdvanceApprovalsTable.id, approval.id));

      if (cashTransaction) {
        const account = await cashAccountForCategory(tx, "Урьдчилгаа цалин");
        const sourceKey = `${input.month}:${input.employeeId}`;
        const [previousCash] = await tx.select().from(cashTransactionsTable)
          .where(and(
            eq(cashTransactionsTable.sourceType, "payroll_advance"),
            eq(cashTransactionsTable.sourceKey, sourceKey),
          ))
          .for("update");
        if (previousCash && (previousCash.bankTransactionId !== null || previousCash.bankVerifiedAt !== null)) {
          throw Object.assign(new Error("Банкны хуулгаар баталгаажсан урьдчилгаа цалинг эх үүсвэрээс өөрчлөх боломжгүй"), { status: 409 });
        }
        const description = `${employee.name} · ${input.month} сарын урьдчилгаа`;
        let journalEntryId = previousCash?.journalEntryId ?? null;
        if (previousCash?.journalEntryId
          && (Number(previousCash.amount) !== cashTransaction.amount
            || String(previousCash.date) !== cashTransaction.date
            || previousCash.description !== description)) {
          journalEntryId = await replacePayrollCashJournal(tx, previousCash, {
            amount: cashTransaction.amount,
            date: cashTransaction.date,
            description,
          });
        }
        await tx.insert(cashTransactionsTable).values({
          type: "expense",
          category: "Урьдчилгаа цалин",
          accountId: account?.id ?? null,
          description,
          amount: cashTransaction.amount,
          date: cashTransaction.date,
          sourceType: cashTransaction.sourceType,
          sourceKey: cashTransaction.sourceKey,
          journalEntryId,
        }).onConflictDoUpdate({
          target: [cashTransactionsTable.sourceType, cashTransactionsTable.sourceKey],
          set: {
            accountId: account?.id ?? null,
            amount: cashTransaction.amount,
            date: cashTransaction.date,
            description,
            journalEntryId,
          },
        });
      } else {
        const sourceKey = `${input.month}:${input.employeeId}`;
        const [cash] = await tx.select().from(cashTransactionsTable)
          .where(and(
            eq(cashTransactionsTable.sourceType, "payroll_advance"),
            eq(cashTransactionsTable.sourceKey, sourceKey),
          ))
          .for("update");
        if (cash && (cash.bankTransactionId !== null || cash.bankVerifiedAt !== null)) {
          throw Object.assign(new Error("Банкны хуулгаар баталгаажсан урьдчилгаа цалинг эхлээд журналаас буцаана уу"), { status: 409 });
        }
        if (cash?.journalEntryId) {
          await voidJournalEntry(tx, { journalEntryId: cash.journalEntryId, voidedBy: null });
        }
        await tx.delete(cashTransactionsTable).where(and(
          eq(cashTransactionsTable.sourceType, "payroll_advance"),
          eq(cashTransactionsTable.sourceKey, sourceKey),
        ));
      }
      return "updated" as const;
    });
    if (paymentResult === "approval_not_found") {
      res.status(409).json({ error: "Эхлээд тухайн сарын урьдчилгаа цалинг батална уу" });
      return;
    }
    if (paymentResult === "line_not_found") {
      res.status(404).json({ error: "Урьдчилгаа цалингийн мөр олдсонгүй" });
      return;
    }
    if (paymentResult === "cash_closed") {
      res.status(409).json({ error: "Касс өндөрлөсөн өдрийн урьдчилгааны гүйлгээг засах боломжгүй" });
      return;
    }
    res.json(GetPayrollAdvanceResponse.parse(await getPayrollAdvanceSummary(input.month, db, { savedOnly: true })));
  } catch (error) {
    if (error instanceof Error && "status" in error && typeof error.status === "number") {
      res.status(error.status).json({ error: error.message });
    } else next(error);
  }
});

export default router;
