import { Router, type IRouter } from "express";
import { isForeignExpensePayment } from "../lib/cash-source-ownership.js";
import { createServer } from "node:http";
import { assertNotInternalTransfer, notInternalTransfer } from "../lib/bank-internal-transfer.js";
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
  PreviewOperatingExpenseEtaxImportBody,
  PreviewOperatingExpenseEtaxImportResponse,
  ConfirmOperatingExpenseEtaxImportBody,
  ConfirmOperatingExpenseEtaxImportResponse,
  ListUnlinkedOperatingExpenseEtaxReceiptsResponse,
  ResolveUnlinkedOperatingExpenseEtaxReceiptParams,
  ResolveUnlinkedOperatingExpenseEtaxReceiptBody,
  ResolveUnlinkedOperatingExpenseEtaxReceiptResponse,
  DeleteOperatingExpenseEtaxReceiptParams,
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
  inventoryPurchasesTable,
  inventorySuppliersTable,
  inventoryPurchaseItemsTable,
  inventoryItemsTable,
  inventoryIssuesTable,
  inventoryIssueConsumptionsTable,
  fixedAssetsTable,
  operatingExpensesTable,
  operatingExpenseEtaxReceiptsTable,
  deletionRequestsTable,
  shiftTemplatesTable,
  chartOfAccountsTable,
  journalLinesTable,
  payrollScheduleSettingsTable,
} from "@workspace/db";
import { getStaffRole, getStaffSession, type StaffRole } from "../lib/hr-session.js";
import { planPayrollAdvancePayment } from "../lib/payroll-advance-payment.js";
import { planShiftPlanCopy } from "../lib/shift-plan-copy.js";
import { bankSuggestionScore } from "../lib/bank-suggestion-score.js";
import {
  cashAccountForCategory,
  isCanonicalCashCategory,
  shouldMirrorCashAsOperatingExpense,
} from "../lib/cash-account.js";
import { postJournalEntry, voidJournalEntry } from "../lib/journal-posting.js";
import { linkSettlementJournal } from "../lib/settlement-journal-link.js";
import * as shared from "../lib/route-shared.js";
import { operatingExpenseAccountingStatuses } from "../lib/operating-expense-accounting.js";
import {
  formatOperatingExpenseEtaxReceipt,
  listUnlinkedOperatingExpenseEtaxReceipts,
  operatingExpenseBankSummaries,
  operatingExpenseEtaxReceipts,
} from "../lib/operating-expense-helpers.js";
import { EtaxImportError, matchEtaxReceiptsToExpenses, parseEtaxWorkbook } from "../lib/etax-import.js";
import type { SalaryHistoryRow, PayrollCalculationData, Tx } from "../lib/route-shared.js";

const router: IRouter = Router();
async function settlementAccount(tx: any, code: string) {
  const [account] = await tx.select().from(chartOfAccountsTable).where(and(
    eq(chartOfAccountsTable.code, code),
    eq(chartOfAccountsTable.type, "asset"),
    eq(chartOfAccountsTable.isActive, true),
  ));
  if (!account) throw new Error(`Journal account ${code} is missing or inactive`);
  return account;
}

async function postOperatingExpenseJournal(tx: any, cash: any, expenseAccountId: number, bankTransactionId: number | null) {
  const [expenseAccount] = await tx.select().from(chartOfAccountsTable).where(and(
    eq(chartOfAccountsTable.id, expenseAccountId),
    eq(chartOfAccountsTable.isActive, true),
  ));
  if (!expenseAccount) throw new Error("Operating expense account is missing or inactive");
  const settlement = await settlementAccount(tx, bankTransactionId == null ? "1000" : "1010");
  const result = await postJournalEntry(tx, {
    date: String(cash.date), description: cash.description.trim(), sourceType: "cash", sourceId: cash.id, createdBy: null,
    lines: [
      { accountId: expenseAccount.id, debit: Number(cash.amount), credit: 0 },
      { accountId: settlement.id, debit: 0, credit: Number(cash.amount) },
    ],
  });
  if (result.status !== "posted") throw new Error("Operating expense journal entry must be balanced");
  return result.journalEntryId;
}
const { dispatchApprovedDeletion, isCashDateClosed, operatingExpenseResponse, operatingExpenseAccountName, inventoryMaterialLabel, defaultChartOfAccounts, operatingExpenseAccountCodes, inventoryPurchaseAccountCodes, reservedAccountTypes, chartOfAccountResponse, ensureDefaultChartOfAccounts, inventoryPurchaseAccount, lockedExpenseAccount, fallbackExpenseAccount, today, currentMonth, money, InventoryBankPaymentConflictError, OperatingExpenseBankPaymentConflictError, calendarDateOffset, descriptionTokens, inventoryBankSuggestionScore, deletionTargetPatterns, roleCanRequestDeletion, deletionRequestResponse, monthlyIncomeTaxRelief, hoursBetween, previousMonth, nextMonth, daysInMonth, isValidCalendarDate, calendarDateText, weekdayCount, monthWeekdays, defaultPayrollSchedule, getPayrollSchedule, scheduleDate, payrollPeriod, selectPayrollScheduleVersion, scheduleVersionAffectsMonth, shiftDailyRate, weekdayDatesBetween, salaryAt, getPayrollSummary, getPayrollAdvanceSummary, calculatePayrollAdvanceLine, InventoryInsufficientStockError, planInventoryFifoConsumption, applyInventoryFifoConsumption, reverseInventoryFifoConsumption, inventoryPurchaseResponse } = shared;



router.get("/operating-expenses", async (_req, res, next) => {
  try {
    const rows = await db.select().from(operatingExpensesTable);
    const accounts = await db.select().from(chartOfAccountsTable);
    const names = new Map(accounts.map((account) => [account.id, account.name]));
    const rowIds = rows.map((row) => row.id);
    const [statuses, bankSummaries, etaxReceiptsByExpense] = await Promise.all([
      operatingExpenseAccountingStatuses(rowIds),
      operatingExpenseBankSummaries(
        rows.map((row) => row.bankTransactionId).filter((id): id is number => id !== null),
      ),
      operatingExpenseEtaxReceipts(rowIds),
    ]);
    res.json(ListOperatingExpensesResponse.parse(await Promise.all(rows.map((row) => {
      const category = names.get(row.accountId);
      if (!category) throw new Error(`Operating expense account ${row.accountId} is missing`);
      const bankSummary = row.bankTransactionId !== null ? (bankSummaries.get(row.bankTransactionId) ?? null) : null;
      return operatingExpenseResponse(row, category, statuses.get(row.id), bankSummary, etaxReceiptsByExpense.get(row.id) ?? []);
    }))));
  } catch (error) { next(error); }
});

router.post("/operating-expenses", async (req, res, next) => {
  try {
    const input = CreateOperatingExpenseBody.parse(req.body);
    if (!isValidCalendarDate(input.date)) { res.status(400).json({ error: "Хуанлийн огноо буруу байна" }); return; }
    if (await isCashDateClosed(input.date)) { res.status(409).json({ error: "Өндөрлөсөн өдөр зардал бүртгэх боломжгүй" }); return; }
    const row = await db.transaction(async (tx) => {
      const account = await lockedExpenseAccount(tx, input.accountId);
      if (!account) return null;
      return (await tx.insert(operatingExpensesTable).values({
        description: input.description.trim(), accountId: account.id, date: input.date, amount: money(input.amount),
      }).returning())[0];
    });
    if (!row) { res.status(400).json({ error: "Зардлын хүчинтэй данс сонгоно уу" }); return; }
    res.status(201).json(CreateOperatingExpenseResponse.parse(await operatingExpenseResponse(row, await operatingExpenseAccountName(row.accountId))));
  } catch (error) { next(error); }
});

router.put("/operating-expenses/:id", async (req, res, next) => {
  try {
    const { id } = UpdateOperatingExpenseParams.parse(req.params);
    const input = UpdateOperatingExpenseBody.parse(req.body);
    if (!isValidCalendarDate(input.date)) { res.status(400).json({ error: "Хуанлийн огноо буруу байна" }); return; }
    const result = await db.transaction(async (tx) => {
      const account = await lockedExpenseAccount(tx, input.accountId);
      if (!account) return "invalid_account" as const;
      const [old] = await tx.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id, id)).for("update");
      if (!old) return null;
      if (old.paymentDate) {
        const sameCore = input.description.trim() === old.description
          && input.date === String(old.date)
          && money(input.amount) === money(Number(old.amount));
        if (!sameCore) return "paid" as const;
        if (account.id === old.accountId) return old;

        const [updated] = await tx.update(operatingExpensesTable).set({
          accountId: account.id,
        }).where(eq(operatingExpensesTable.id, id)).returning();

        const [linkedCash] = old.cashTransactionId !== null
          ? await tx.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, old.cashTransactionId)).for("update")
          : await tx.select().from(cashTransactionsTable).where(and(
              eq(cashTransactionsTable.sourceType, "operating_expense"),
              eq(cashTransactionsTable.sourceKey, `expense:${old.id}`),
            )).for("update");
        const bankId = old.bankTransactionId ?? linkedCash?.bankTransactionId ?? null;
        const [linkedBank] = bankId !== null
          ? await tx.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, bankId)).for("update")
          : [];

        if (linkedBank) {
          await tx.update(bankTransactionsTable).set({ accountId: account.id }).where(eq(bankTransactionsTable.id, linkedBank.id));
        }
        if (linkedCash && linkedCash.sourceType === "bank_transaction") {
          await tx.update(cashTransactionsTable).set({ accountId: account.id }).where(eq(cashTransactionsTable.id, linkedCash.id));
        }
        const journalEntryId = linkedCash?.journalEntryId ?? linkedBank?.journalEntryId ?? null;
        if (journalEntryId !== null) {
          await tx.update(journalLinesTable).set({
            accountId: account.id,
          }).where(and(
            eq(journalLinesTable.journalEntryId, journalEntryId),
            eq(journalLinesTable.accountId, old.accountId),
            gt(journalLinesTable.debit, 0),
          ));
        }
        return updated;
      }
      if (await isCashDateClosed(input.date)) return "closed_new" as const;
      const [oldClosure] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable).where(eq(cashClosuresTable.date, old.date));
      if (oldClosure) return "closed" as const;
      return (await tx.update(operatingExpensesTable).set({
        description: input.description.trim(), accountId: account.id, date: input.date, amount: money(input.amount),
      }).where(eq(operatingExpensesTable.id, id)).returning())[0];
    });
    if (result === null) { res.status(404).json({ error: "Зардал олдсонгүй" }); return; }
    if (result === "paid") { res.status(409).json({ error: "Төлбөр батлагдсан зардлын зөвхөн ангиллыг засах боломжтой" }); return; }
    if (result === "closed_new") { res.status(409).json({ error: "Өндөрлөсөн өдөр зардал бүртгэх боломжгүй" }); return; }
    if (result === "closed") { res.status(409).json({ error: "Өндөрлөсөн өдрийн зардлыг засах боломжгүй" }); return; }
    if (result === "invalid_account") { res.status(400).json({ error: "Зардлын хүчинтэй данс сонгоно уу" }); return; }
    const statuses = await operatingExpenseAccountingStatuses([result.id]);
    res.json(UpdateOperatingExpenseResponse.parse(await operatingExpenseResponse(result, await operatingExpenseAccountName(result.accountId), statuses.get(result.id))));
  } catch (error) { next(error); }
});

router.get("/operating-expenses/:id/payment-bank-suggestions", async (req, res, next) => {
  try {
    const { id } = ListOperatingExpensePaymentBankSuggestionsParams.parse(req.params);
    const [expense] = await db.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id, id));
    if (!expense) { res.status(404).json({ error: "Зардал олдсонгүй" }); return; }
    const start = new Date(`${expense.date}T00:00:00.000Z`); start.setUTCDate(start.getUTCDate() - 7);
    const end = new Date(`${expense.date}T23:59:59.999Z`); end.setUTCDate(end.getUTCDate() + 7);
    const banks = await db.select().from(bankTransactionsTable).where(and(
      notInternalTransfer,
      eq(bankTransactionsTable.type, "expense"), isNull(bankTransactionsTable.cashTransactionId),
      isNull(bankTransactionsTable.transferredAt), isNull(bankTransactionsTable.unclearAt),
      isNull(bankTransactionsTable.journalEntryId),
      gte(bankTransactionsTable.transactionAt, start), lte(bankTransactionsTable.transactionAt, end),
    ));
    const expenseAccountName = await operatingExpenseAccountName(expense.accountId);
    const result = banks.map((bank) => {
      const score = bankSuggestionScore(bank, {
        date: expense.date,
        amount: expense.amount,
        description: `${expense.description} ${expenseAccountName}`,
      });
      return { id: bank.id, transactionAt: bank.transactionAt.toISOString(), amount: Number(bank.amount), description: bank.description, score };
    }).sort((a, b) => b.score - a.score);
    res.json(ListOperatingExpensePaymentBankSuggestionsResponse.parse(result));
  } catch (error) { next(error); }
});

router.put("/operating-expenses/:id/payment", async (req, res, next) => {
  try {
    const { id } = ConfirmOperatingExpensePaymentParams.parse(req.params);
    const input = ConfirmOperatingExpensePaymentBody.parse(req.body);
    if (!isValidCalendarDate(input.date)) { res.status(400).json({ error: "Хуанлийн огноо буруу байна" }); return; }
    if (await isCashDateClosed(input.date)) { res.status(409).json({ error: "Өндөрлөсөн өдрийн төлбөрийг өөрчлөх боломжгүй" }); return; }
    const result = await db.transaction(async (tx) => {
      const [expense] = await tx.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id, id)).for("update");
      if (!expense) return "missing" as const;
      if (expense.paymentDate) return "paid" as const;
      if (input.bankTransactionId) {
        const [bank] = await tx.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, input.bankTransactionId)).for("update");
        if (!bank) return "bank_missing" as const;
        await assertNotInternalTransfer(tx, bank.id);
        const bankDate = calendarDateText(bank.transactionAt);
        if (bank.type !== "expense" || bankDate !== input.date || Number(bank.amount) !== Number(input.amount) || bank.cashTransactionId || bank.transferredAt || bank.unclearAt || bank.journalEntryId !== null) return "bank_conflict" as const;
      }
      const cashAccount = await cashAccountForCategory(tx, "Үйл ажиллагааны зардал");
      const [cash] = await tx.insert(cashTransactionsTable).values({
        type: "expense", category: "Үйл ажиллагааны зардал", description: expense.description,
        accountId: cashAccount?.id ?? null,
        amount: money(input.amount), date: input.date, sourceType: "operating_expense", sourceKey: `expense:${id}`,
        bankTransactionId: input.bankTransactionId ?? null,
        bankVerifiedAt: input.bankTransactionId ? new Date() : null,
      }).returning();
      if (input.bankTransactionId) {
        const [linkedBank] = await tx.update(bankTransactionsTable)
          .set({ cashTransactionId: cash.id, transferredAt: new Date() })
          .where(and(
            eq(bankTransactionsTable.id, input.bankTransactionId),
            isNull(bankTransactionsTable.cashTransactionId),
            isNull(bankTransactionsTable.transferredAt),
          ))
          .returning({ id: bankTransactionsTable.id });
        if (!linkedBank) throw new OperatingExpenseBankPaymentConflictError();
      }
      await tx.update(operatingExpensesTable).set({
        paymentDate: input.date, paymentAmount: money(input.amount),
        bankTransactionId: input.bankTransactionId ?? null, cashTransactionId: cash.id,
      }).where(eq(operatingExpensesTable.id, id));
      const journalEntryId = await postOperatingExpenseJournal(tx, cash, expense.accountId, input.bankTransactionId ?? null);
      await linkSettlementJournal(tx, cash.id, journalEntryId);
      return "ok" as const;
    });
    if (result === "missing") { res.status(404).json({ error: "Зардал олдсонгүй" }); return; }
    if (result === "paid") { res.status(409).json({ error: "Төлбөр аль хэдийн батлагдсан байна" }); return; }
    if (result === "bank_missing") { res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" }); return; }
    if (result === "bank_conflict") { res.status(409).json({ error: "Банкны гүйлгээ тохирохгүй эсвэл холбогдсон байна" }); return; }
    const [row] = await db.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id, id));
    res.json(ConfirmOperatingExpensePaymentResponse.parse(await operatingExpenseResponse(row, await operatingExpenseAccountName(row.accountId))));
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
    if (error instanceof OperatingExpenseBankPaymentConflictError || code === "23505") {
      res.status(409).json({ error: "Банкны гүйлгээ аль хэдийн холбогдсон байна" });
      return;
    }
    next(error);
  }
});

router.delete("/operating-expenses/:id/payment", async (req, res, next) => {
  try {
    const { id } = CancelOperatingExpensePaymentParams.parse(req.params);
    const result = await db.transaction(async (tx) => {
      const [expense] = await tx.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id, id)).for("update");
      if (!expense) return "missing" as const;
      const [expenseClosure] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable).where(eq(cashClosuresTable.date, expense.date));
      if (expenseClosure) return "closed" as const;
      if (expense.paymentDate && await isCashDateClosed(expense.paymentDate)) return "closed" as const;
      const [cash] = await tx.select().from(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.id, expense.cashTransactionId ?? -1),
      )).for("update");
      const [legacyCash] = cash ? [cash] : await tx.select().from(cashTransactionsTable).where(and(eq(cashTransactionsTable.sourceType, "operating_expense"), eq(cashTransactionsTable.sourceKey, `expense:${id}`))).for("update");
      if (legacyCash && isForeignExpensePayment(legacyCash,id)) return "ownership_conflict" as const;
      if (legacyCash?.journalEntryId) await voidJournalEntry(tx, { journalEntryId: legacyCash.journalEntryId, voidedBy: null });
      if (legacyCash?.bankTransactionId) await tx.update(bankTransactionsTable).set({ cashTransactionId: null, transferredAt: null, journalEntryId: null }).where(eq(bankTransactionsTable.id, legacyCash.bankTransactionId));
      await tx.update(operatingExpensesTable).set({ bankTransactionId: null, cashTransactionId: null }).where(eq(operatingExpensesTable.id, id));
      await tx.delete(cashTransactionsTable).where(eq(cashTransactionsTable.id, legacyCash?.id ?? -1));
      await tx.update(operatingExpensesTable).set({ paymentDate: null, paymentAmount: null }).where(eq(operatingExpensesTable.id, id));
      return "ok" as const;
    });
    if (result === "missing") { res.status(404).json({ error: "Зардал олдсонгүй" }); return; }
    if (result === "closed") { res.status(409).json({ error: "Өндөрлөсөн өдрийн төлбөрийг цуцлах боломжгүй" }); return; }
    if (result === "ownership_conflict") { res.status(409).json({ error: "Энэ төлбөр өөр эх баримтад харьяалагдаж байна. Холбоосын зөрүүг эх баримтаар тусад нь шийдвэрлэнэ үү" }); return; }
    const [row] = await db.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id, id));
    res.json(CancelOperatingExpensePaymentResponse.parse(await operatingExpenseResponse(row, await operatingExpenseAccountName(row.accountId))));
  } catch (error) { next(error); }
});

router.delete("/operating-expenses/:id", async (req, res, next) => {
  try {
    const { id } = DeleteOperatingExpenseParams.parse(req.params);
    const deleted = await db.transaction(async (tx) => {
      const [expense] = await tx.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id, id)).for("update");
      if (!expense) return "missing" as const;
      const [expenseClosure] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable).where(eq(cashClosuresTable.date, expense.date));
      if (expenseClosure) return "closed" as const;
      if (expense.paymentDate && await isCashDateClosed(expense.paymentDate)) return "closed" as const;
      const [cash] = await tx.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id, expense.cashTransactionId ?? -1)).for("update");
      const [legacyCash] = cash ? [cash] : await tx.select().from(cashTransactionsTable).where(and(eq(cashTransactionsTable.sourceType, "operating_expense"), eq(cashTransactionsTable.sourceKey, `expense:${id}`))).for("update");
      if (legacyCash && isForeignExpensePayment(legacyCash,id)) return "ownership_conflict" as const;
      if (legacyCash?.journalEntryId) await voidJournalEntry(tx, { journalEntryId: legacyCash.journalEntryId, voidedBy: null });
      if (legacyCash?.bankTransactionId) await tx.update(bankTransactionsTable).set({ cashTransactionId: null, transferredAt: null, journalEntryId: null }).where(eq(bankTransactionsTable.id, legacyCash.bankTransactionId));
      await tx.update(operatingExpensesTable).set({ bankTransactionId: null, cashTransactionId: null }).where(eq(operatingExpensesTable.id, id));
      await tx.delete(cashTransactionsTable).where(eq(cashTransactionsTable.id, legacyCash?.id ?? -1));
      await tx.delete(operatingExpensesTable).where(eq(operatingExpensesTable.id, id));
      return "ok" as const;
    });
    if (deleted === "missing") { res.status(404).json({ error: "Зардал олдсонгүй" }); return; }
    if (deleted === "closed") { res.status(409).json({ error: "Өндөрлөсөн өдрийн зардлыг устгах боломжгүй" }); return; }
    if (deleted === "ownership_conflict") { res.status(409).json({ error: "Энэ төлбөр өөр эх баримтад харьяалагдаж байна. Холбоосын зөрүүг эх баримтаар тусад нь шийдвэрлэнэ үү" }); return; }
    res.status(204).send();
  } catch (error) { next(error); }
});

router.post("/operating-expenses/etax/preview", async (req, res, next) => {
  try {
    const parsed = PreviewOperatingExpenseEtaxImportBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "eTax файлын мэдээлэл буруу байна" });
      return;
    }
    const { contentBase64, month } = parsed.data;
    const buffer = Buffer.from(contentBase64, "base64");
    const allReceipts = await parseEtaxWorkbook(buffer);
    const monthsInFile = [...new Set(allReceipts.map((r) => r.receiptDate.slice(0, 7)))].sort().reverse();
    const filteredReceipts = month
      ? allReceipts.filter((r) => r.receiptDate.startsWith(`${month}-`))
      : allReceipts;

    const [expenses, existingReceipts] = await Promise.all([
      db.select().from(operatingExpensesTable),
      db.select({
        ddtd: operatingExpenseEtaxReceiptsTable.ddtd,
        operatingExpenseId: operatingExpenseEtaxReceiptsTable.operatingExpenseId,
      }).from(operatingExpenseEtaxReceiptsTable),
    ]);
    const bankSummaries = await operatingExpenseBankSummaries(
      expenses.map((row) => row.bankTransactionId).filter((id): id is number => id !== null),
    );
    const existingByDdtd = new Map<string, number>();
    for (const r of existingReceipts) {
      if (r.operatingExpenseId !== null) existingByDdtd.set(r.ddtd, r.operatingExpenseId);
    }
    const candidates = expenses.map((ex) => {
      const bank = ex.bankTransactionId !== null ? bankSummaries.get(ex.bankTransactionId) : undefined;
      return {
        id: ex.id,
        date: String(ex.date),
        amount: Number(ex.amount),
        description: ex.description,
        bankCounterparty: bank?.counterparty ?? "",
        bankDescription: bank?.description ?? "",
      };
    });
    const matched = matchEtaxReceiptsToExpenses(filteredReceipts, candidates, existingByDdtd);
    res.json(PreviewOperatingExpenseEtaxImportResponse.parse({
      totalInFile: allReceipts.length,
      filteredCount: matched.length,
      monthsInFile,
      receipts: matched,
    }));
  } catch (error) {
    if (error instanceof EtaxImportError) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
});

router.post("/operating-expenses/etax/confirm", async (req, res, next) => {
  try {
    const parsed = ConfirmOperatingExpenseEtaxImportBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Баталгаажуулах мэдээлэл буруу байна" });
      return;
    }
    const session = await getStaffSession(req);
    const confirmedBy = session?.id ?? null;

    const result = await db.transaction(async (tx) => {
      let confirmedCount = 0;
      let createdExpenseCount = 0;
      let unlinkedCount = 0;
      let skippedCount = 0;

      const ddtds = parsed.data.items.map((item) => item.ddtd.trim());
      const already = ddtds.length > 0
        ? await tx
            .select({
              id: operatingExpenseEtaxReceiptsTable.id,
              ddtd: operatingExpenseEtaxReceiptsTable.ddtd,
              operatingExpenseId: operatingExpenseEtaxReceiptsTable.operatingExpenseId,
            })
            .from(operatingExpenseEtaxReceiptsTable)
            .where(inArray(operatingExpenseEtaxReceiptsTable.ddtd, ddtds))
        : [];
      const existingByDdtd = new Map(already.map((r) => [r.ddtd, r]));

      for (const item of parsed.data.items) {
        const ddtd = item.ddtd.trim();
        const existing = existingByDdtd.get(ddtd);
        if (existing && existing.operatingExpenseId !== null) {
          skippedCount += 1;
          continue;
        }
        if (!isValidCalendarDate(item.receiptDate)) {
          throw new EtaxImportError(`Баримтын огноо буруу байна: ${item.receiptDate}`);
        }

        if (item.action === "save_unlinked") {
          if (existing) {
            skippedCount += 1;
            continue;
          }
          const [inserted] = await tx.insert(operatingExpenseEtaxReceiptsTable).values({
            operatingExpenseId: null,
            ddtd,
            receiptDate: item.receiptDate,
            vendorName: item.vendorName.trim(),
            vendorTin: item.vendorTin.trim(),
            vatAmount: money(item.vatAmount),
            totalAmount: money(item.totalAmount),
            taxType: item.taxType.trim(),
            source: item.source.trim(),
            status: item.status.trim(),
            matchType: "unlinked",
            confirmedBy,
          }).returning({ id: operatingExpenseEtaxReceiptsTable.id });
          existingByDdtd.set(ddtd, { id: inserted.id, ddtd, operatingExpenseId: null });
          unlinkedCount += 1;
          continue;
        }

        let targetExpenseId: number;
        let matchType: "auto" | "manual" | "created";

        if (item.action === "link") {
          if (!item.operatingExpenseId) {
            throw new EtaxImportError(`ДДТД ${ddtd}: холбох зардал сонгоогүй байна`);
          }
          const [expense] = await tx
            .select({ id: operatingExpensesTable.id })
            .from(operatingExpensesTable)
            .where(eq(operatingExpensesTable.id, item.operatingExpenseId));
          if (!expense) {
            throw new EtaxImportError(`Зардал #${item.operatingExpenseId} олдсонгүй`);
          }
          targetExpenseId = expense.id;
          matchType = item.matchType === "manual" ? "manual" : "auto";
        } else {
          if (!item.accountId) {
            throw new EtaxImportError(`ДДТД ${ddtd}: шинэ зардлын данс сонгоогүй байна`);
          }
          const account = await lockedExpenseAccount(tx, item.accountId);
          if (!account) {
            throw new EtaxImportError(`ДДТД ${ddtd}: зардлын хүчинтэй данс сонгоно уу`);
          }
          const description = (item.description ?? "").trim() || item.vendorName.trim();
          const [created] = await tx
            .insert(operatingExpensesTable)
            .values({
              description,
              accountId: account.id,
              date: item.receiptDate,
              amount: money(item.totalAmount),
            })
            .returning({ id: operatingExpensesTable.id });
          targetExpenseId = created.id;
          matchType = "created";
          createdExpenseCount += 1;
        }

        if (existing) {
          await tx
            .update(operatingExpenseEtaxReceiptsTable)
            .set({
              operatingExpenseId: targetExpenseId,
              matchType,
              confirmedAt: new Date(),
              confirmedBy,
            })
            .where(eq(operatingExpenseEtaxReceiptsTable.id, existing.id));
          existingByDdtd.set(ddtd, { id: existing.id, ddtd, operatingExpenseId: targetExpenseId });
        } else {
          const [inserted] = await tx.insert(operatingExpenseEtaxReceiptsTable).values({
            operatingExpenseId: targetExpenseId,
            ddtd,
            receiptDate: item.receiptDate,
            vendorName: item.vendorName.trim(),
            vendorTin: item.vendorTin.trim(),
            vatAmount: money(item.vatAmount),
            totalAmount: money(item.totalAmount),
            taxType: item.taxType.trim(),
            source: item.source.trim(),
            status: item.status.trim(),
            matchType,
            confirmedBy,
          }).returning({ id: operatingExpenseEtaxReceiptsTable.id });
          existingByDdtd.set(ddtd, { id: inserted.id, ddtd, operatingExpenseId: targetExpenseId });
        }
        confirmedCount += 1;
      }

      return { confirmedCount, createdExpenseCount, unlinkedCount, skippedCount };
    });

    res.json(ConfirmOperatingExpenseEtaxImportResponse.parse(result));
  } catch (error) {
    if (error instanceof EtaxImportError) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
});

router.get("/operating-expenses/etax/unlinked", async (_req, res, next) => {
  try {
    res.json(ListUnlinkedOperatingExpenseEtaxReceiptsResponse.parse(await listUnlinkedOperatingExpenseEtaxReceipts()));
  } catch (error) { next(error); }
});

router.patch("/operating-expenses/etax/:id/resolve", async (req, res, next) => {
  try {
    const { id } = ResolveUnlinkedOperatingExpenseEtaxReceiptParams.parse(req.params);
    const parsed = ResolveUnlinkedOperatingExpenseEtaxReceiptBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Тохируулгын мэдээлэл буруу байна" });
      return;
    }
    const session = await getStaffSession(req);
    const confirmedBy = session?.id ?? null;

    const updated = await db.transaction(async (tx) => {
      const [receipt] = await tx
        .select()
        .from(operatingExpenseEtaxReceiptsTable)
        .where(eq(operatingExpenseEtaxReceiptsTable.id, id))
        .for("update");
      if (!receipt) return null;

      let targetExpenseId: number;
      let matchType: "manual" | "created";

      if (parsed.data.action === "link") {
        if (!parsed.data.operatingExpenseId) {
          throw new EtaxImportError("Холбох зардал сонгоно уу");
        }
        const [expense] = await tx
          .select({ id: operatingExpensesTable.id })
          .from(operatingExpensesTable)
          .where(eq(operatingExpensesTable.id, parsed.data.operatingExpenseId));
        if (!expense) {
          throw new EtaxImportError(`Зардал #${parsed.data.operatingExpenseId} олдсонгүй`);
        }
        targetExpenseId = expense.id;
        matchType = "manual";
      } else {
        if (!parsed.data.accountId) {
          throw new EtaxImportError("Шинэ зардлын данс сонгоно уу");
        }
        const account = await lockedExpenseAccount(tx, parsed.data.accountId);
        if (!account) {
          throw new EtaxImportError("Зардлын хүчинтэй данс сонгоно уу");
        }
        const description = (parsed.data.description ?? "").trim() || receipt.vendorName;
        const [created] = await tx
          .insert(operatingExpensesTable)
          .values({
            description,
            accountId: account.id,
            date: String(receipt.receiptDate),
            amount: money(Number(receipt.totalAmount)),
          })
          .returning({ id: operatingExpensesTable.id });
        targetExpenseId = created.id;
        matchType = "created";
      }

      const [saved] = await tx
        .update(operatingExpenseEtaxReceiptsTable)
        .set({
          operatingExpenseId: targetExpenseId,
          matchType,
          confirmedAt: new Date(),
          confirmedBy,
        })
        .where(eq(operatingExpenseEtaxReceiptsTable.id, id))
        .returning();
      return saved;
    });

    if (!updated) {
      res.status(404).json({ error: "eTax баримт олдсонгүй" });
      return;
    }
    res.json(ResolveUnlinkedOperatingExpenseEtaxReceiptResponse.parse(formatOperatingExpenseEtaxReceipt(updated)));
  } catch (error) {
    if (error instanceof EtaxImportError) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
});

router.delete("/operating-expenses/etax/:id", async (req, res, next) => {
  try {
    const { id } = DeleteOperatingExpenseEtaxReceiptParams.parse(req.params);
    const deleted = await db
      .delete(operatingExpenseEtaxReceiptsTable)
      .where(eq(operatingExpenseEtaxReceiptsTable.id, id))
      .returning({ id: operatingExpenseEtaxReceiptsTable.id });
    if (deleted.length === 0) {
      res.status(404).json({ error: "eTax баримт олдсонгүй" });
      return;
    }
    res.status(204).send();
  } catch (error) { next(error); }
});

export default router;
