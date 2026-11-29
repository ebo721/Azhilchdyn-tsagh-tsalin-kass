import { eq } from "drizzle-orm";
import { payrollAdvanceApprovalsTable } from "@workspace/db";
import { GetPayrollAdvanceResponse } from "@workspace/api-zod";
import { advanceFinancials, advanceNetAmount, advancePaidAmount, advancePayments, advanceSettledAmount } from "./payroll-advance-installments.js";
import { money } from "./date-utils.js";
import type { Tx } from "./route-shared.js";

type AdvanceLine = ReturnType<typeof GetPayrollAdvanceResponse.parse>["lines"][number];

/** Reprice earnings only; no payment, receivable, bank, cash or journal writes. */
export function mergeRecalculatedAdvances(previous: AdvanceLine[], calculated: AdvanceLine[], employeeId?: number): AdvanceLine[] {
  const fresh = new Map(calculated.map(line => [line.employeeId, line]));
  const result: AdvanceLine[] = [];
  for (const old of previous) {
    if (employeeId !== undefined && old.employeeId !== employeeId) { result.push(old); continue; }
    const next = fresh.get(old.employeeId);
    fresh.delete(old.employeeId);
    if (!next && advanceSettledAmount(old) === 0 && !(old.payments?.length) && !old.receivableJournalEntryId) continue;
    const paidAmount = advancePaidAmount(old);
    // Freeze legacy paid amounts before changing advanceAmount. Never invent a
    // missing historical payment date; retain its known amount independently.
    const payments = Array.isArray(old.payments) ? old.payments
      : old.paymentDate ? advancePayments(old) : undefined;
    const merged = {
      ...old, ...(next ?? { daysWorked: 0, dailySalary: 0, totalSalary: 0, advanceAmount: 0 }),
      receivableId: old.receivableId, receivableDeduction: old.receivableDeduction,
      receivableDate: old.receivableDate, receivableJournalEntryId: old.receivableJournalEntryId,
      paymentDate: old.paymentDate, payments, paidAmount, nextPaymentSequence: old.nextPaymentSequence,
    };
    result.push({ ...advanceFinancials(merged), paid: paidAmount >= advanceNetAmount(merged) });
  }
  for (const line of fresh.values()) {
    if (employeeId === undefined || line.employeeId === employeeId) result.push(line);
  }
  return result;
}

/** Caller holds source + balance locks and has rejected a closed month. */
export async function refreshApprovedAdvance(tx: Tx, month: string, calculated: AdvanceLine[], employeeId?: number) {
  const [approval] = await tx.select().from(payrollAdvanceApprovalsTable)
    .where(eq(payrollAdvanceApprovalsTable.month, month)).for("update");
  if (!approval) return;
  const previous = GetPayrollAdvanceResponse.shape.lines.parse(approval.lines);
  const lines = mergeRecalculatedAdvances(previous, calculated, employeeId);
  if (JSON.stringify(previous) === JSON.stringify(lines)) return;
  await tx.update(payrollAdvanceApprovalsTable).set({
    lines, totalAmount: money(lines.reduce((total, line) => total + line.advanceAmount, 0)),
  }).where(eq(payrollAdvanceApprovalsTable.id, approval.id));
}
